"""Reconcile the built client and the complete private HAICK release locally."""
from pathlib import Path
import sys
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server import app  # noqa: E402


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
    projection = client.get("/api/forecast").json()
    assert projection["validation"]["n"] == 6335
    assert len(projection["cells"]) == 1537
    assert all(r["lo"] <= round(r["pred"]) <= r["hi"] for r in projection["cells"])
    print("Verified web assets, local-only file paths, both map scales, interval hours and forecasts.")


if __name__ == "__main__":
    with TestClient(app) as client:
        verify(client)
