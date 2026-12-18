"""Convert the extracted competition reports to a local, queryable DuckDB file."""

import argparse
import csv
from collections import Counter
from datetime import datetime
from itertools import groupby
from pathlib import Path
import time
from uuid import uuid4

import duckdb
from h3.api.basic_int import latlng_to_cell
import numpy as np

INPUT = Path("haick-2026-spatio-temporal-gsm-visualization")
OUTPUT = Path("data/gsm.duckdb")
RESOLUTIONS = (3, 5, 7, 9)
FIELDS = {
    "EventDescription", "EventStartDate", "EventStartTime", "EventEndDate",
    "EventEndTime", "TotalDuration", "StartLongLat", "EndLongLat",
}


def inventory(root):
    """Group compatible CSVs while keeping the database roughly date-ordered."""
    reports = []
    for path in sorted(root.rglob("*.csv")):
        with path.open(encoding="utf-8-sig", newline="") as stream:
            header = stream.readline().rstrip("\r\n")
            delim = ";" if ";" in header else ","
            names = tuple(next(csv.reader([header], delimiter=delim)))
            missing = FIELDS.difference(names)
            if missing or len(names) != len(set(names)):
                raise ValueError(f"{path}: invalid header, check {missing or 'duplicate columns'}")
            first = next(csv.reader(stream, delimiter=delim), None)
            try:
                date = datetime.strptime(first[names.index("EventStartDate")], "%d/%m/%Y")
            except (ValueError, IndexError, TypeError):
                date = datetime.max
            reports.append((date, (delim, names), str(path)))
    if not reports:
        raise FileNotFoundError(f"No CSV reports found under {root}. Extract the competition ZIP first.")
    return sorted(reports)


# All dates use the report clock. Epoch arithmetic deliberately avoids host DST.
PARSE = """
CREATE OR REPLACE TEMP TABLE parsed AS
WITH raw AS (
    SELECT
        coalesce(trim(EventDescription)='Signal GSM < 30%', false) AS target,
        epoch(try_strptime(EventStartDate||' '||EventStartTime, '%d/%m/%Y %H:%M:%S'))::BIGINT AS ts,
        epoch(try_strptime(EventEndDate||' '||EventEndTime, '%d/%m/%Y %H:%M:%S'))::BIGINT AS te,
        CASE WHEN regexp_full_match(TotalDuration, '[0-9]+:[0-5][0-9]:[0-5][0-9]')
            THEN try_cast(split_part(TotalDuration, ':', 1) AS BIGINT)*3600
                + try_cast(split_part(TotalDuration, ':', 2) AS INT)*60
                + try_cast(split_part(TotalDuration, ':', 3) AS INT) END AS reported,
        nullif(trim(StartLongLat), '') AS s,
        nullif(trim(EndLongLat), '') AS e
    FROM reports
), coords AS (
    SELECT *,
        try_cast(split_part(s, ',', 1) AS DOUBLE) AS x,
        try_cast(split_part(s, ',', 2) AS DOUBLE) AS y,
        try_cast(split_part(e, ',', 1) AS DOUBLE) AS ex,
        try_cast(split_part(e, ',', 2) AS DOUBLE) AS ey
    FROM raw
), validated AS (
    SELECT *,
        coalesce(x BETWEEN -180 AND 180 AND y BETWEEN -90 AND 90
            AND (x<>0 OR y<>0) AND len(string_split(s, ','))=2, false) AS valid_s,
        coalesce(ex BETWEEN -180 AND 180 AND ey BETWEEN -90 AND 90
            AND (ex<>0 OR ey<>0) AND len(string_split(e, ','))=2, false) AS valid_e
    FROM coords
)
SELECT target, ts, te, te-ts AS dur, reported,
    CASE WHEN valid_s THEN x END AS lon, CASE WHEN valid_s THEN y END AS lat,
    CASE WHEN valid_e THEN ex END AS elon, CASE WHEN valid_e THEN ey END AS elat,
    s IS NOT NULL AND NOT valid_s AS bad_start,
    e IS NOT NULL AND NOT valid_e AS bad_end
FROM validated
"""

CLASSIFY = """
CREATE OR REPLACE TEMP TABLE batch AS
WITH segments AS (
    SELECT *,
        CASE WHEN lat IS NOT NULL AND elat IS NOT NULL THEN
            12742017.6 * asin(sqrt(least(1,
                sin(radians(elat-lat)/2)**2
                + cos(radians(lat))*cos(radians(elat))*sin(radians(elon-lon)/2)**2
            ))) END AS meters
    FROM parsed
    WHERE target AND dur BETWEEN 1 AND 2147483647
), categories AS (
    SELECT ts, te, dur, lon, lat, elon, elat, meters,
        CASE WHEN bad_start OR bad_end OR lon NOT BETWEEN -10 AND 13 OR lat NOT BETWEEN 18 AND 39
              OR elon NOT BETWEEN -10 AND 13 OR elat NOT BETWEEN 18 AND 39 THEN 'suspect'
             WHEN meters IS NULL THEN 'unknown'
             WHEN meters <= 100 THEN 'local'
             WHEN meters*3.6 > 200*dur THEN 'suspect'
             ELSE 'moving' END AS kind
    FROM segments
)
SELECT row_number() OVER (ORDER BY ts, te, lon, lat, elon, elat, kind) + ? AS id, *
FROM categories
"""

COUNTS = """
SELECT count(*) AS raw_rows,
    countif(NOT target) AS other_event,
    countif(target AND (dur IS NULL OR dur NOT BETWEEN 1 AND 2147483647)) AS invalid_interval,
    countif(target AND dur=0) AS zero_duration,
    countif(target AND dur<0) AS reversed,
    countif(target AND dur IS NULL) AS missing_time,
    countif(target AND dur BETWEEN 1 AND 2147483647 AND reported IS NULL) AS invalid_reported,
    countif(target AND dur BETWEEN 1 AND 2147483647 AND reported <> dur) AS duration_mismatch,
    countif(bad_start) AS bad_start,
    countif(bad_end) AS bad_end
FROM parsed
"""


def count_into(con, query, audit):
    # DuckDB countif can produce NULL for a batch of entirely unknown coordinates.
    result = con.execute(query)
    audit.update({col[0]: n or 0 for col, n in zip(result.description, result.fetchone())})


def index_starts(con):
    """Index each point directly at every scale, avoiding H3 parent edge effects."""
    points = con.execute("SELECT id, lat, lon FROM batch WHERE lat IS NOT NULL").fetchnumpy()
    ids = points["id"]
    cells = {"id": ids}
    for res in RESOLUTIONS:
        cells[f"cell{res}"] = np.fromiter(
            (latlng_to_cell(y, x, res) for y, x in zip(points["lat"], points["lon"])),
            dtype=np.int64,
            count=len(ids),
        )
    con.register("cells", cells)
    con.execute("""
        INSERT INTO events
        SELECT b.*, cell3, cell5, cell7, cell9
        FROM batch b LEFT JOIN cells USING (id)
        ORDER BY b.id
    """)
    con.unregister("cells")


def populate(con, files):
    audit = Counter(files=len(files))
    con.execute("""
        CREATE TABLE events(
            id BIGINT, ts BIGINT, te BIGINT, dur INTEGER,
            lon DOUBLE, lat DOUBLE, elon DOUBLE, elat DOUBLE, meters REAL, kind VARCHAR,
            cell3 BIGINT, cell5 BIGINT, cell7 BIGINT, cell9 BIGINT
        )
    """)
    done = 0
    start = time.perf_counter()
    for (delim, names), group in groupby(files, key=lambda f: f[1]):
        paths = [f[2] for f in group]
        for offset in range(0, len(paths), 18):
            block = paths[offset:offset+18]
            # Fail visibly if a file is malformed. Never silently skip bad records.
            reports = con.read_csv(block, delimiter=delim, header=True,
                                   columns={name: "VARCHAR" for name in names},
                                   auto_detect=False)
            reports.create_view("reports", replace=True)
            con.execute(PARSE)
            count_into(con, COUNTS, audit)
            con.execute(CLASSIFY, [audit["kept"]])
            audit["kept"] += con.execute("SELECT count(*) FROM batch").fetchone()[0]
            index_starts(con)
            done += len(block)
            print(f"{done:3d}/{len(files)} files   {audit['kept']:,} events   "
                  f"{time.perf_counter()-start:.1f}s", flush=True)
    if not audit["kept"]:
        raise ValueError("No positive low-signal intervals found. Check the source schema.")
    con.execute("""
        CREATE TABLE source_days AS
        SELECT CAST(make_timestamp(ts*1000000) AS DATE) AS day, count(*)::INT AS n
        FROM events GROUP BY 1 ORDER BY 1
    """)
    count_into(con, """
        SELECT count(*) AS events, countif(lat IS NULL) AS unlocated,
            countif(elat IS NULL) AS no_end,
            countif(lat IS NULL AND elat IS NULL) AS missing_both,
            countif(lon NOT BETWEEN -10 AND 13 OR lat NOT BETWEEN 18 AND 39
              OR elon NOT BETWEEN -10 AND 13 OR elat NOT BETWEEN 18 AND 39) AS outside_region,
            countif(kind='suspect') AS suspect, countif(kind='moving') AS moving,
            countif(kind='local') AS local_count, countif(kind='unknown') AS unknown_count,
            countif(ts // 86400 <> (te-1) // 86400) AS cross_midnight,
            countif(ts // 3600 <> (te-1) // 3600) AS cross_hour,
            countif(dur>=86400) AS day_or_more,
            sum(dur)::BIGINT AS total_seconds
        FROM events
    """, audit)
    if audit["events"] != audit.pop("kept") or (
        audit["events"] + audit["invalid_interval"] + audit["other_event"] != audit["raw_rows"]
    ):
        raise RuntimeError("Input and output row counts do not reconcile")
    con.execute("CREATE TABLE audit(key VARCHAR, value BIGINT)")
    con.executemany("INSERT INTO audit VALUES (?, ?)", sorted(audit.items()))
    return dict(audit)


def build(root=INPUT, output=OUTPUT):
    """Publish only a fully closed database. A failed build leaves the old file intact."""
    files = inventory(Path(root))
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = output.with_name(f".{output.name}.{uuid4().hex}.building")
    try:
        with duckdb.connect(str(temp), config={"threads": 6, "memory_limit": "4GB"}) as con:
            con.execute("SET enable_progress_bar = false")
            audit = populate(con, files)
        temp.replace(output)
    finally:
        temp.unlink(missing_ok=True)
        Path(f"{temp}.wal").unlink(missing_ok=True)
    return audit


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=INPUT, help="Directory containing extracted CSVs")
    parser.add_argument("--output", type=Path, default=OUTPUT, help="Target local database")
    args = parser.parse_args()
    print(build(args.input, args.output))
