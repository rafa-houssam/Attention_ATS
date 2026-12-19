"""Read-only interval and map analytics for the fleet dashboard."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from math import cos, radians
from pathlib import Path
from threading import Lock
from typing import Annotated, Literal

import duckdb
from fastapi import Depends, FastAPI, HTTPException, Query, Response
from h3.api import basic_int as h3
import orjson

DB = Path(__file__).resolve().parent / "data" / "gsm.duckdb"
HOUR, DAY = 3600, 86400
RESOLUTIONS = (3, 5, 7, 9)
MAP_LIMIT = 5000
Kind = Literal["clean", "all", "local", "moving", "unknown", "suspect"]
app = FastAPI(title="Fleet interval analytics", docs_url=None, redoc_url=None, openapi_url=None)


# Share the buffer pool and worker limit, never a query cursor. The database is
# immutable while the server runs. Restart after rebuilding the input data.
_connection_lock = Lock()


@lru_cache(maxsize=1)
def _connect():
    if not DB.is_file():
        raise HTTPException(503, "No local database. Run pipeline.py and restart the server.")
    return duckdb.connect(str(DB), read_only=True, config={
        "threads": 5, "memory_limit": "3GB",
    })


def _cursor():
    with _connection_lock:
        return _connect().cursor()


def _json(payload: bytes):
    return Response(content=payload, media_type="application/json")


@app.get("/meta")
def meta():
    return _json(_metadata())


@lru_cache(maxsize=1)
def _metadata():
    with _cursor() as con:
        counts = dict(con.execute("SELECT epoch(day)::BIGINT, n FROM source_days").fetchall())
        audit = dict(con.execute("SELECT key, value FROM audit").fetchall())
        last = con.execute("SELECT max(te) FROM events").fetchone()[0]
    start, end = min(counts), (last + DAY - 1) // DAY * DAY
    return orjson.dumps({
        "start": start, "end": end, "audit": audit,
        "days": [(d, counts.get(d, 0)) for d in range(start, end, DAY)],
    })


@dataclass(frozen=True)
class Window:
    start: int
    end: int
    kind: Kind
    focus: int | None

    def condition(self):
        """Bind all inputs. Only supported H3 resolution numbers enter SQL."""
        clauses = ["ts < $stop", "te > $start"]
        args = {"start": self.start, "stop": self.end}
        if self.kind == "clean":
            clauses.append("kind <> 'suspect'")
        elif self.kind != "all":
            clauses.append("kind = $kind")
            args["kind"] = self.kind
        if self.focus is not None:
            clauses.append(f"cell{h3.get_resolution(self.focus)} = $focus")
            args["focus"] = self.focus
        return " AND ".join(clauses), args


def _validate_period(start: int, end: int):
    if not 0 < end - start <= 5 * 366 * DAY:
        raise HTTPException(422, "Select a positive time window of at most five years.")


def _window(
    start: Annotated[int, Query(ge=0, le=2**34)],
    end: Annotated[int, Query(gt=0, le=2**34)],
    kind: Kind = "clean",
    focus: Annotated[str | None, Query(pattern="^[0-9a-fA-F]{15}$")] = None,
):
    _validate_period(start, end)
    cell = int(focus, 16) if focus else None
    if cell is not None and (not h3.is_valid_cell(cell) or h3.get_resolution(cell) not in RESOLUTIONS):
        raise HTTPException(422, "Select an H3 cell at resolution 3, 5, 7 or 9.")
    return Window(start, end, kind, cell)


Selection = Annotated[Window, Depends(_window)]


@dataclass(frozen=True)
class Statistics:
    summary: bytes
    rhythms: tuple[bytes, ...]


# The two routes can mount together. A bounded set of locks lets them share a
# single cold query for the same window while unrelated windows run in parallel.
_stats_locks = [Lock() for _ in range(64)]


def _shared_statistics(window: Window) -> Statistics:
    with _stats_locks[hash(window) % len(_stats_locks)]:
        return _statistics(window)


@app.get("/stats")
def stats(window: Selection):
    return _json(_shared_statistics(window).summary)


@app.get("/rhythm")
def rhythm(
    window: Selection,
    weekday: Annotated[int, Query(ge=0, le=6)],
    hour: Annotated[int, Query(ge=0, le=23)],
):
    return _json(_shared_statistics(window).rhythms[weekday * 24 + hour])


@lru_cache(maxsize=96)
def _statistics(window):
    where, args = window.condition()
    # Group on both boundary hours before expanding anything. For each hour,
    # seconds = active intervals * 3600 - unused prefixes - unused suffixes.
    # A multi-day event therefore costs two boundary updates, even across gaps.
    with _cursor() as con:
        rows = con.execute(f"""
            WITH clipped AS (
                SELECT greatest(ts, $start) AS a, least(te, $stop) AS b,
                       ts >= $start AS began, kind, cell3 IS NULL AS missing
                FROM events WHERE {where}
            )
            SELECT a // 3600, (b - 1) // 3600, count(*), sum(began),
                   sum(a % 3600), sum(3599 - (b - 1) % 3600),
                   sum(kind='local'), sum(kind='moving'), sum(kind='unknown'), sum(missing),
                   sum(if(missing, b - a, 0))
            FROM clipped GROUP BY 1, 2
        """, args).fetchall()

    base = window.start // HOUR
    size = (window.end - 1) // HOUR + 1 - base
    delta, unused, starts = [0] * (size + 1), [0] * size, [0] * size
    n = local = moving = unknown = unmapped = unmapped_seconds = 0
    for first, last, count, began, prefix, suffix, fixed, mobile, other, missing, lost in rows:
        i, j = first - base, last - base
        delta[i] += count
        delta[j + 1] -= count
        unused[i] += prefix
        unused[j] += suffix
        starts[i] += began
        n += count
        local += fixed
        moving += mobile
        unknown += other
        unmapped += missing
        unmapped_seconds += lost

    step = HOUR if window.end - window.start <= 14 * DAY else DAY
    heat = [[d, h, 0, 0] for d in range(7) for h in range(24)]
    rhythms = [[] for _ in heat]
    series, active_days = [], set()
    active = total = 0
    for i in range(size):
        hour = base + i
        day, clock = divmod(hour, 24)
        active += delta[i]
        seconds = active * HOUR - unused[i]
        total += seconds
        if starts[i]:
            active_days.add(day)
        # 1970-01-01 was Thursday. Monday occupies index zero.
        index = ((day + 3) % 7) * 24 + clock
        rhythms[index].append((hour * HOUR, active, seconds))
        slot = heat[index]
        slot[2] += active
        slot[3] += seconds
        bucket = hour * HOUR // step * step
        if not series or series[-1][0] != bucket:
            series.append([bucket, active, seconds])
        else:
            # Carry-ins have already been counted at this day's first hour.
            series[-1][1] += starts[i]
            series[-1][2] += seconds

    summary = orjson.dumps({
        "n": n, "seconds": total, "local": local, "moving": moving,
        "unknown": unknown, "suspect": n - local - moving - unknown,
        "unmapped": unmapped, "unmappedSeconds": unmapped_seconds,
        "activeDays": len(active_days),
        "series": series, "step": step, "heat": heat,
    })
    return Statistics(summary, tuple(orjson.dumps({"series": slot}) for slot in rhythms))


# Keep the interval removed by "Hours excl. top 1" identical to the first
# contribution-ranked segment, including ties across a window boundary.
_SELECTED_SECONDS = "least(te, $stop) - greatest(ts, $start)"
_SEGMENT_ORDER = {
    "contribution": "selectedSeconds DESC, dur DESC, ts DESC, id",
    "longest": "dur DESC, ts DESC, id",
    "recent": "ts DESC, id",
}


@app.get("/profile")
def profile(window: Selection):
    if window.focus is None:
        raise HTTPException(422, "Select a cell before requesting its duration profile.")
    return _json(_profile(window))


@lru_cache(maxsize=96)
def _profile(window):
    where, args = window.condition()
    with _cursor() as con:
        median, p90, longest, count, seconds = con.execute(f"""
            WITH clipped AS (
                SELECT {_SELECTED_SECONDS} AS selectedSeconds
                FROM events WHERE {where}
            )
            SELECT median(selectedSeconds), quantile_disc(selectedSeconds, .90), max(selectedSeconds),
                   countif(selectedSeconds >= 86400),
                   sum(selectedSeconds) FILTER (WHERE selectedSeconds >= 86400)
            FROM clipped
        """, args).fetchone()
    return orjson.dumps({
        "median": median or 0, "p90": p90 or 0, "longest": longest or 0,
        "longCount": count or 0, "longSeconds": seconds or 0,
    })


# Keep both period reads concurrent, as they were in separate HTTP requests.
# Cursors share the database's existing five-thread limit.
_baseline_reads = ThreadPoolExecutor(max_workers=2)


@app.get("/map")
def map_cells(
    window: Selection, res: int = 5, west: float | None = None,
    south: float | None = None, east: float | None = None, north: float | None = None,
    start_b: Annotated[int | None, Query(alias="startB", ge=0, le=2**34)] = None,
    end_b: Annotated[int | None, Query(alias="endB", gt=0, le=2**34)] = None,
):
    if res not in RESOLUTIONS:
        raise HTTPException(422, "Resolution must be 3, 5, 7 or 9.")
    bbox = (west, south, east, north)
    if all(value is None for value in bbox) and res <= 5:
        bbox = None
    elif None in bbox or not (-90 <= south < north <= 90 and -540 <= west < east <= 540):
        raise HTTPException(422, "Provide west, south, east, north for a valid map window.")
    baseline = None
    if start_b is not None or end_b is not None:
        if start_b is None or end_b is None:
            raise HTTPException(422, "Provide both startB and endB for a comparison.")
        _validate_period(start_b, end_b)
        baseline = Window(start_b, end_b, window.kind, window.focus)

    # Use a common grid even when only the union exceeds the display budget.
    # Re-query the indexed starts at each step: H3 parent boundaries can differ.
    for level in reversed(RESOLUTIONS[:RESOLUTIONS.index(res) + 1]):
        other = (_baseline_reads.submit(_cells, baseline, level, bbox)
                 if baseline is not None and baseline != window else None)
        cells = _cells(window, level, bbox)
        prior = other.result() if other is not None else cells
        if cells is None or prior is None:
            continue
        payload = {"cells": cells, "resolution": level, "truncated": False}
        if baseline is not None:
            if level > RESOLUTIONS[0] and len(cells) + len(prior) > MAP_LIMIT:
                if len({row[0] for grid in (cells, prior) for row in grid}) > MAP_LIMIT:
                    continue
            payload["baseline"] = prior
        return _json(orjson.dumps(payload))


@lru_cache(maxsize=32768)
def _bounds(cell):
    ys, xs = zip(*h3.cell_to_boundary(cell))
    return min(xs), min(ys), max(xs), max(ys)


@lru_cache(maxsize=64)
def _cells(window, res, bbox):
    """Cache a complete visible grid per period, or None to request coarser cells."""
    where, args = window.condition()
    if bbox is not None:
        # Include a generous margin so panning does not split the observations
        # of a cell at the viewport edge. Remove offscreen cells after grouping.
        west, south, east, north = bbox
        dy = 4 * h3.average_hexagon_edge_length(res, unit="km") / 110
        dx = dy / max(.001, cos(radians(max(abs(south), abs(north)) + dy)))
        where += " AND lat BETWEEN $s AND $n AND lon BETWEEN $w AND $e"
        args.update(s=south - dy, n=north + dy, w=west - dx, e=east + dx)

    cells = []
    with _cursor() as con:
        result = con.execute(f"""
            SELECT cell{res} AS cell, count(*) AS n,
                   sum({_SELECTED_SECONDS})::BIGINT AS seconds,
                   count(DISTINCT ts // 86400) FILTER (WHERE ts >= $start),
                   count(*) FILTER (WHERE kind='suspect')
            FROM events WHERE {where} AND cell{res} IS NOT NULL
            GROUP BY 1 ORDER BY seconds DESC, n DESC, cell
        """, args)
        while batch := result.fetchmany(1024):
            for cell, n, seconds, days, suspect in batch:
                if bbox is not None:
                    x0, y0, x1, y1 = _bounds(cell)
                    if x0 > east or x1 < west or y0 > north or y1 < south:
                        continue
                # The coarsest index always returns every visible cell, even if
                # an unusual dataset exceeds the soft display limit there.
                if res > RESOLUTIONS[0] and len(cells) == MAP_LIMIT:
                    return None
                cells.append((format(cell, "x"), n, seconds, days, suspect))
    return cells


@app.get("/segments")
def segments(window: Selection, order: Literal["longest", "recent", "contribution"] = "longest"):
    return _json(_segments(window, order))


@lru_cache(maxsize=64)
def _segments(window, order):
    where, args = window.condition()
    with _cursor() as con:
        result = con.execute(f"""
            SELECT id, ts, te, dur, lon, lat, elon, elat, meters, kind,
                   {_SELECTED_SECONDS} AS selectedSeconds
            FROM events WHERE {where}
            ORDER BY {_SEGMENT_ORDER[order]} LIMIT 100
        """, args)
        fields = [c[0] for c in result.description]
        rows = [dict(zip(fields, row)) for row in result.fetchall()]
    return orjson.dumps({"rows": rows})
