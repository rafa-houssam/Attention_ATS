"""Reconcile the built client and the complete private HAICK release locally."""
from datetime import datetime, timezone
from math import asinh, atan, degrees, radians, sinh, tan
from pathlib import Path
import sys
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server import app  # noqa: E402


def stamp(iso):
    return int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp())


def verify_comparison(client):
    march = dict(start=stamp("2024-03-01"), end=stamp("2024-03-29"))
    feb = dict(start=stamp("2024-02-01"), end=stamp("2024-02-29"))
    periods = dict(**march, startB=feb["start"], endB=feb["end"])
    # Birkhadem in full screen. Both periods must use the same complete cells.
    lon, lat = 3.05002, 36.71499
    y = degrees(asinh(tan(radians(lat))))
    for zoom, expected in [(12, 7), (13, 9)]:
        scale = 256 * 2**zoom / 360
        bounds = dict(west=lon-960/scale, east=lon+960/scale,
                      south=degrees(atan(sinh(radians(y-540/scale)))),
                      north=degrees(atan(sinh(radians(y+540/scale)))))
        grid = client.get("/api/map", params=dict(**periods, **bounds, res=9)).json()
        assert grid["resolution"] == expected and not grid["truncated"]
        ids = {r[0] for key in ("cells", "baseline") for r in grid[key]}
        assert 0 < len(ids) <= 5000
        for key, window in (("cells", march), ("baseline", feb)):
            single = client.get("/api/map", params=dict(**window, **bounds, res=expected)).json()
            assert grid[key] == single["cells"]

    hour = dict(start=stamp("2024-03-27T22:00"), end=stamp("2024-03-27T23:00"),
                focus="85382987fffffff")
    profile = client.get("/api/profile", params=hour).json()
    for order, seconds in (("contribution", 1596), ("longest", 14)):
        top = client.get("/api/segments", params=dict(**hour, order=order)).json()["rows"][0]
        assert top["selectedSeconds"] == seconds
    assert profile["longest"] == 1596


def verify(client):
    assert 'id="root"' in client.get("/").text
    assert len(client.get("/atlas.json").json()["cities"]) > 300
    for private in ("data/gsm.duckdb", ".git/config", "data/forecast.json", "pipeline.py"):
        assert client.get("/" + private).status_code == 404
    info = client.get("/api/meta").json()
    audit = info["audit"]
    assert audit["events"] == sum(n for _, n in info["days"]) == 16_109_650
    assert audit["raw_rows"] == audit["events"] + audit["invalid_interval"] == 16_113_835
    window = dict(start=info["start"], end=info["end"])
    stat = client.get("/api/stats", params=window).json()
    assert stat["n"] == audit["events"] - audit["suspect"]
    assert sum(r[2] for r in stat["series"]) == stat["seconds"] == sum(r[3] for r in stat["heat"])
    for res in (3, 5):
        cells = client.get("/api/map", params=dict(window, res=res)).json()
        assert not cells["truncated"]
        assert sum(r[1] for r in cells["cells"]) + stat["unmapped"] == stat["n"]
        assert sum(r[2] for r in cells["cells"]) + stat["unmappedSeconds"] == stat["seconds"]
    hours = client.get("/api/rhythm", params=dict(window, weekday=1, hour=11)).json()["series"]
    assert sum(r[1] for r in hours) == stat["heat"][35][2]
    verify_comparison(client)
    projection = client.get("/api/forecast").json()
    assert projection["validation"]["n"] == 6335
    assert len(projection["cells"]) == 1537
    assert all(r["lo"] <= round(r["pred"]) <= r["hi"] for r in projection["cells"])
    print("Verified assets, local-only paths, map scales, paired zoom, intervals, segments and forecasts.")


if __name__ == "__main__":
    with TestClient(app) as client:
        verify(client)
