"""Synthetic data only. No access to the competition files is required."""

from concurrent.futures import ThreadPoolExecutor

import duckdb
from fastapi.testclient import TestClient
from h3.api import basic_int as h3
import pytest

import api


H, D = 3600, 86400
MON = 1704067200  # Monday, January 1 2024, midnight on the source clock
TUE = MON + D
A = format(h3.latlng_to_cell(36.7, 3, 5), "x")
B = format(h3.latlng_to_cell(36.7, 5, 5), "x")

# Start and end in seconds relative to Tuesday midnight. Include events sharing
# a boundary, a missing start location, and an interval spanning a report gap.
EVENTS = [
    (-300, 300, "moving", 3.0),
    (-H, 0, "local", 3.01),
    (300, 360, "unknown", None),
    (-60, 60, "suspect", 5.0),
    (40, 2 * D + H + 120, "local", 3.0),
    (-600, -300, "moving", 3.0),
]


@pytest.fixture
def client(monkeypatch):
    caches = (api._metadata, api._statistics, api._profile, api._cells, api._segments)
    for f in caches:
        f.cache_clear()
    with duckdb.connect(":memory:") as db:
        db.execute("""
            CREATE TABLE events (
                id BIGINT, ts BIGINT, te BIGINT, dur INT, lon DOUBLE, lat DOUBLE,
                elon DOUBLE, elat DOUBLE, meters REAL, kind VARCHAR,
                cell3 BIGINT, cell5 BIGINT, cell7 BIGINT, cell9 BIGINT
            );
            CREATE TABLE audit AS SELECT 'events' AS key, 6 AS value;
        """)
        for i, (start, end, kind, x) in enumerate(EVENTS, 1):
            cells = [h3.latlng_to_cell(36.7, x, r) if x else None for r in (3, 5, 7, 9)]
            db.execute("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
                i, TUE + start, TUE + end, end - start, x, 36.7 if x else None,
                3.0, 36.7, 100 if x else None, kind, *cells,
            ])
        db.execute("""
            CREATE TABLE source_days AS
            SELECT make_timestamp(ts * 1000000)::DATE AS day, count(*) AS n
            FROM events GROUP BY 1
        """)
        monkeypatch.setattr(api, "_connect", lambda: db)
        with TestClient(api.app) as http:
            yield http
    for f in caches:
        f.cache_clear()


def test_metadata_keeps_unobserved_days_and_carry_in(client):
    info = client.get("/meta").json()
    assert info == {
        "start": MON, "end": MON + 4 * D, "audit": {"events": 6},
        "days": [[MON, 4], [TUE, 2], [TUE + D, 0], [TUE + 2 * D, 0]],
    }
    empty = client.get("/stats", params={"start": TUE + D, "end": TUE + D + H}).json()
    assert empty["activeDays"] == 0 and empty["n"] == 1 and empty["seconds"] == H


def test_midnight_clipping_half_open_boundaries_and_quality(client):
    p = {"start": TUE - 300, "end": TUE + 300}
    result = client.get("/stats", params=p).json()
    # The 300s unknown and -300s moving boundaries are excluded.
    assert result["n"] == 3 and result["seconds"] == 600 + 300 + 260
    assert result["local"] == 2 and result["moving"] == 1 and result["suspect"] == 0
    assert result["series"] == [[TUE - H, 2, 600], [TUE, 2, 560]]
    assert result["heat"][23:25] == [[0, 23, 2, 600], [1, 0, 2, 560]]
    assert result["activeDays"] == 2
    inclusive = client.get("/stats", params={**p, "kind": "all"}).json()
    assert inclusive["n"] == 4 and inclusive["seconds"] == 1280 and inclusive["suspect"] == 1
    missing = client.get("/stats", params={"start": TUE, "end": TUE + H, "kind": "unknown"}).json()
    assert missing["n"] == missing["unknown"] == missing["unmapped"] == 1
    assert missing["unmappedSeconds"] == 60
    assert result["unmappedSeconds"] == 0
    partial = client.get("/stats", params={"start": TUE + 320, "end": TUE + 340}).json()
    assert partial["unmappedSeconds"] == 20 and partial["seconds"] == 40


def test_rhythm_shares_stats_cache_and_preserves_zero_hours(client):
    p = {"start": TUE + 100, "end": TUE + 15 * D}
    data = client.get("/stats", params=p).json()
    assert data["step"] == D
    result = client.get("/rhythm", params={**p, "weekday": 1, "hour": 0}).json()
    assert result["series"] == [
        [TUE, 3, 200 + 60 + 3500], [TUE + 7 * D, 0, 0], [TUE + 14 * D, 0, 0],
    ]
    assert [sum(row[i] for row in result["series"]) for i in (1, 2)] == data["heat"][24][2:]
    assert api._statistics.cache_info().misses == api._statistics.cache_info().hits == 1
    p.update(weekday=1, hour=0, end=TUE + 225, focus=A, kind="local")
    assert client.get("/rhythm", params=p).json() == {"series": [[TUE, 1, 125]]}
    p.update(hour=1)
    assert client.get("/rhythm", params=p).json() == {"series": []}


def test_rhythm_and_stats_share_concurrent_cold_query(client):
    p = {"start": MON, "end": TUE, "weekday": 0, "hour": 23}
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(
            lambda route: client.get(route, params=p).json(), ["/stats", "/rhythm"] * 2
        ))
    assert responses[0]["series"][-1] == responses[1]["series"][0]
    assert api._statistics.cache_info().misses == 1


@pytest.mark.parametrize("bad", [
    {"weekday": 1}, {"hour": 13}, {"weekday": 7, "hour": 0},
    {"weekday": -1, "hour": 0}, {"weekday": 0, "hour": 24}, {"weekday": 0, "hour": -1},
])
def test_rhythm_requires_valid_weekday_and_hour(client, bad):
    assert client.get("/rhythm", params={"start": MON, "end": TUE, **bad}).status_code == 422


@pytest.mark.parametrize("left,right", [
    (-8 * D, 8 * D), (-12, 65), (-H, D * 3), (360, 361), (D * 4, D * 7),
    (-12, 17 * D), (123, 16 * D + 3599),
])
def test_series_and_heat_match_direct_interval_intersections(client, left, right):
    def measure(a, b):
        overlaps = [max(0, min(y, b, right) - max(x, a, left)) for x, y, *_ in EVENTS]
        return [sum(v > 0 for v in overlaps), sum(overlaps)]

    p = {"start": TUE + left, "end": TUE + right, "kind": "all"}
    data = client.get("/stats", params=p).json()
    assert [data["n"], data["seconds"]] == measure(left, right)
    step = data["step"]
    assert step == (D if right - left > 14 * D else H)
    assert data["series"] == [
        [TUE + t, *measure(t, t + step)] for t in range(left // step * step, right, step)
    ]
    heat = [[d, h, 0, 0] for d in range(7) for h in range(24)]
    for t in range(left // H * H, right, H):
        n, secs = measure(t, t + H)
        bin_ = heat[(t // H + 24) % 168]  # Tuesday starts at index 24
        bin_[2] += n
        bin_[3] += secs
    assert data["heat"] == heat
    assert sum(row[-1] for row in data["series"]) == data["seconds"]
    assert sum(row[-1] for row in data["heat"]) == data["seconds"]


def test_map_complete_edge_cells_and_segment_focus(client):
    p = {"start": TUE - 300, "end": TUE + 300, "kind": "all"}
    result = client.get("/map", params=p).json()
    assert result == {
        "cells": [[A, 3, 1160, 2, 0], [B, 1, 120, 1, 1]], "resolution": 5, "truncated": False,
    }
    # Location 3.01 lies beyond the view, yet belongs to a visible cell.
    bbox = {"west": 2.999, "east": 3.001, "south": 36.699, "north": 36.701}
    visible = client.get("/map", params={**p, **bbox}).json()
    assert visible["cells"] == [[A, 3, 1160, 2, 0]]
    focus = {**p, "focus": A}
    assert client.get("/stats", params=focus).json()["n"] == 3
    assert client.get("/map", params=focus).json()["cells"] == visible["cells"]
    assert [r["id"] for r in client.get("/segments", params=focus).json()["rows"]] == [5, 2, 1]
    rows = client.get("/segments", params={**focus, "order": "recent"}).json()["rows"]
    assert [r["id"] for r in rows] == [5, 1, 2]
    assert rows[0]["dur"] == 2 * D + H + 80  # full interval, not clipped
    assert rows[0]["selectedSeconds"] == 260


def test_map_coarsest_grid_retains_every_cell_even_over_budget(client, monkeypatch):
    monkeypatch.setattr(api, "MAP_LIMIT", 1)
    p = {"start": TUE - 300, "end": TUE + 300, "kind": "all"}
    a3, b3 = (format(h3.latlng_to_cell(36.7, x, 3), "x") for x in (3, 5))
    expected = [[a3, 3, 1160, 2, 0], [b3, 1, 120, 1, 1]]
    result = client.get("/map", params=p).json()
    assert result == {"cells": expected, "resolution": 3, "truncated": False}
    paired = client.get("/map", params={**p, "startB": TUE, "endB": TUE + 60}).json()
    assert paired == {**result, "baseline": [[a3, 2, 80, 1, 0], [b3, 1, 60, 0, 1]]}


def test_map_coarsens_on_union_and_keeps_complete_viewport_edges(client, monkeypatch):
    monkeypatch.setattr(api, "MAP_LIMIT", 1)
    # The periods each fit at r9, but their two distinct cells only fit together at r7.
    # A start at 3.01 lies outside this box in a cell intersecting its eastern edge.
    p = {"start": TUE, "end": TUE + 300, "res": 9, "west": 2.999, "east": 3.0099,
         "south": 36.699, "north": 36.701}
    same = client.get("/map", params={**p, "startB": TUE, "endB": TUE + 300}).json()
    assert same["resolution"] == 9 and same["cells"] == same["baseline"]
    past = {"startB": TUE - H, "endB": TUE - 600}
    key = format(h3.latlng_to_cell(36.7, 3, 7), "x")
    result = client.get("/map", params={**p, **past}).json()
    assert result == {
        "cells": [[key, 2, 560, 1, 0]], "baseline": [[key, 1, 3000, 1, 0]],
        "resolution": 7, "truncated": False,
    }
    # When B alone is too large, both periods must still use the same grid.
    both = {"startB": TUE - 300, "endB": TUE + 300}
    paired = client.get("/map", params={**p, **both}).json()
    assert paired == {**result, "baseline": [[key, 3, 1160, 2, 0]]}
    single = client.get("/map", params={**p, "start": TUE - 300}).json()
    assert single == {"cells": paired["baseline"], "resolution": 7, "truncated": False}


@pytest.mark.parametrize("filters", [{"kind": "all"}, {"kind": "all", "focus": A},
                                     {"kind": "moving"}, {"kind": "suspect", "focus": B}])
def test_paired_map_reuses_single_period_queries_with_same_filters(client, filters):
    a = {"start": TUE - 300, "end": TUE + 300, **filters}
    b = {"start": TUE - 60, "end": TUE + 60, **filters}
    current = client.get("/map", params=a).json()
    prior = client.get("/map", params=b).json()
    paired = client.get("/map", params={**a, "startB": b["start"], "endB": b["end"]}).json()
    assert paired == {**current, "baseline": prior["cells"]}
    assert api._cells.cache_info().hits == 2
    empty = client.get("/map", params={**a, "startB": TUE + 4 * D, "endB": TUE + 5 * D}).json()
    assert empty == {**current, "baseline": []}


def test_segment_contribution_matches_clipped_profile(client):
    p = {"start": TUE - 300, "end": TUE + 300, "focus": A}
    rows = client.get("/segments", params={**p, "order": "contribution"}).json()["rows"]
    assert [(r["id"], r["selectedSeconds"]) for r in rows] == [(1, 600), (2, 300), (5, 260)]
    profile = client.get("/profile", params=p).json()
    assert rows[0]["selectedSeconds"] == profile["longest"]
    assert client.get("/segments", params={**p, "order": "invalid"}).status_code == 422


def test_segment_ties_break_by_full_duration_then_start_then_id(client):
    # Two later copies of row 2 tie for first ahead of row 2 and shorter row 1.
    api._connect().execute("""
        INSERT INTO events
        SELECT events.* REPLACE (i AS id, ts + 30 AS ts, te + 30 AS te)
        FROM events CROSS JOIN range(7, 9) t(i) WHERE id = 2
    """)
    p = {"start": TUE - 60, "end": TUE, "focus": A}
    rows = client.get("/segments", params={**p, "order": "contribution"}).json()["rows"]
    assert [r["id"] for r in rows] == [7, 8, 2, 1]
    assert all(r["selectedSeconds"] == 60 for r in rows)
    assert client.get("/profile", params=p).json()["longest"] == rows[0]["selectedSeconds"]


def test_concurrent_queries_keep_distinct_filters(client):
    def query(kind):
        p = {"start": MON, "end": MON + 4 * D, "kind": kind}
        return client.get("/stats", params=p).json()["n"]

    with ThreadPoolExecutor(max_workers=5) as pool:
        results = pool.map(query, ["clean", "all", "moving", "local", "suspect", "unknown"] * 4)
        assert list(results) == [5, 6, 2, 2, 1, 1] * 4


def test_profile_requires_focus_and_clips_long_intervals(client):
    p = {"start": TUE - 300, "end": TUE + 300}
    assert client.get("/profile", params=p).status_code == 422
    assert client.get("/profile", params={**p, "focus": A}).json() == {
        "median": 300, "p90": 600, "longest": 600, "longCount": 0, "longSeconds": 0,
    }
    # B only has a suspect interval, excluded by default.
    assert client.get("/profile", params={**p, "focus": B}).json() == {
        "median": 0, "p90": 0, "longest": 0, "longCount": 0, "longSeconds": 0,
    }
    p.update(focus=A, end=TUE + D + 40, kind="local")
    assert client.get("/profile", params=p).json() == {
        "median": (300 + D) / 2, "p90": D, "longest": D,
        "longCount": 1, "longSeconds": D,
    }
    p.update(end=TUE + D + 39)
    result = client.get("/profile", params=p).json()
    assert result["longCount"] == result["longSeconds"] == 0
    assert result["median"] == (299 + D) / 2


@pytest.mark.parametrize("bad", [
    {"end": MON}, {"start": -1}, {"kind": "bogus"}, {"focus": "000000000000000"},
    {"focus": "invalid"}, {"res": 7}, {"res": 4}, {"west": 2.4},
    {"startB": MON}, {"endB": TUE}, {"startB": -1, "endB": TUE},
    {"startB": MON, "endB": MON}, {"startB": TUE, "endB": MON},
    {"startB": MON, "endB": MON + 5 * 366 * D + 1}, {"startB": 2**34, "endB": 2**34 + 1},
])
def test_invalid_map_requests(client, bad):
    assert client.get("/map", params={"start": MON, "end": TUE, **bad}).status_code == 422
