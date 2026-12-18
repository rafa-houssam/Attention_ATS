"""Synthetic reports only. No private source files or built database needed."""

import csv
from datetime import date
from pathlib import Path
from uuid import uuid4

import duckdb
from h3.api.basic_int import latlng_to_cell
import pytest

from pipeline import RESOLUTIONS, build


@pytest.fixture
def folder():
    # Use a fresh project-local directory that inherits the workspace permissions.
    root = Path(".scratch") / f"pipeline-{uuid4().hex}"
    root.mkdir(parents=True)
    try:
        yield root
    finally:
        for path in root.iterdir():
            path.unlink()
        root.rmdir()


def report(path, rows, delim=",", extra=False):
    header = ["EventDescription", "EventStartDate", "EventStartTime", "EventEndDate",
              "EventEndTime", "TotalDuration", "StartLongLat", "EndLongLat"]
    if extra:
        header.insert(1, "EventType")
    with path.open("w", encoding="utf-8-sig" if extra else "utf-8", newline="") as fp:
        writer = csv.writer(fp, delimiter=delim)
        writer.writerow(header)
        for row in rows:
            writer.writerow([row[0], "Detail", *row[1:]] if extra else row)


def row(start="3 , 36", end="3 , 36"):
    return ["Signal GSM < 30%", "29/02/2024", "01:00:00", "29/02/2024",
            "01:01:00", "00:01:00", start, end]


def test_mixed_csv_encodings_leap_day_and_multiday_intervals(folder):
    report(folder / "a.csv", [
        ["Signal GSM < 30%", "28/02/2024", "23:59:30", "29/02/2024", "00:00:00",
         "00:00:30", "3.0 , 36.0", "3.0 , 36.0"],
        ["Signal GSM < 30%", "28/02/2024", "23:59:30", "01/03/2024", "00:00:30",
         "24:01:00", "3.0 , 36.0", "3.2 , 36.0"],
    ])
    report(folder / "b.csv", [row(), row()], delim=";", extra=True)
    output = folder / "a.duckdb"
    audit = build(folder, output)
    assert audit["cross_hour"] == audit["cross_midnight"] == audit["day_or_more"] == 1
    assert audit["total_seconds"] == 86400 + 210
    assert audit["duration_mismatch"] == 0
    assert audit["events"] == 4  # Identical logs cannot be attributed to the same device.
    with duckdb.connect(str(output), read_only=True) as con:
        assert con.execute("SELECT * FROM source_days ORDER BY day").fetchall() == [
            (date(2024, 2, 28), 2), (date(2024, 2, 29), 2)
        ]
        assert con.execute("SELECT count(DISTINCT id) FROM events").fetchone() == (4,)
        assert con.execute("SELECT cell3, cell5, cell7, cell9 FROM events WHERE dur>86400").fetchone() == (
            tuple(latlng_to_cell(36, 3, r) for r in RESOLUTIONS)
        )
        assert dict(con.execute("SELECT * FROM audit").fetchall()) == audit


def test_coordinate_integrity_jitter_speed_and_region(folder):
    report(folder / "one.csv", [
        row(end="3 , 36.0008"),  # ~89 m, falls within tolerance
        row(end="3 , 36.002"),   # ~222 m in a minute
        row(end="3 , 36.05"),    # ~5.6 km in a minute
        row(start="0,0"), row(start="???"), row(end="3 , 91"),
        row(start="100,30", end="100,30"),  # globally valid but off region
        row(start=""), row(end=""), row(start="", end=""),
    ])
    out = folder / "a.duckdb"
    audit = build(folder, out)
    assert audit["suspect"] == 5
    assert audit["outside_region"] == 1
    assert audit["bad_start"] == 2 and audit["bad_end"] == 1
    assert audit["unlocated"] == 4 and audit["missing_both"] == 1
    assert audit["unknown_count"] == 3
    assert audit["local_count"] == audit["moving"] == 1
    with duckdb.connect(str(out), read_only=True) as con:
        assert con.execute("SELECT count(*) FROM events WHERE cell5 IS NULL").fetchone() == (4,)
        assert con.execute("SELECT meters FROM events WHERE kind='moving'").fetchone()[0] == pytest.approx(222.39, abs=0.01)
        assert con.execute("SELECT count(*) FROM events WHERE kind='unknown' AND meters IS NOT NULL").fetchone() == (0,)


def test_rejections_and_reported_duration_audit(folder):
    report(folder / "a.csv", [
        ["Other", *row()[1:]], [*row()[:4], "01:00:00", *row()[5:]],
        [*row()[:4], "00:59:59", *row()[5:]], [*row()[:4], "", *row()[5:]],
        [*row()[:5], "00:01:01", "", ""], [*row()[:5], "bad", "", ""],
    ])
    audit = build(folder, folder / "a.duckdb")
    assert audit["raw_rows"] == 6 and audit["events"] == 2
    assert audit["other_event"] == 1 and audit["invalid_interval"] == 3
    assert audit["zero_duration"] == audit["reversed"] == audit["missing_time"] == 1
    assert audit["invalid_reported"] == audit["duration_mismatch"] == 1
    assert audit["total_seconds"] == 120


def test_failed_rebuild_preserves_existing_output(folder):
    out = folder / "a.duckdb"
    out.write_bytes(b"previous")
    with pytest.raises(FileNotFoundError):
        build(folder, out)
    (folder / "a.csv").write_text("bad_header\n")
    with pytest.raises(ValueError, match="invalid header"):
        build(folder, out)
    report(folder / "a.csv", [["Other", *row()[1:]]])
    with pytest.raises(ValueError, match="No positive"):
        build(folder, out)
    assert out.read_bytes() == b"previous"
    assert not list(folder.glob("*.building*"))
