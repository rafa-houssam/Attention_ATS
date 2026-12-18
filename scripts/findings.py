"""Reproduce the aggregate checks in docs/findings.md without exporting records."""

from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]


def show(db, heading, sql):
    result = db.execute(sql)
    print("\n" + heading)
    print(" | ".join(field[0] for field in result.description))
    for row in result.fetchall():
        print(" | ".join(str(value) for value in row))


def full_history(db):
    show(db, "Clean selection and its unmapped share", """
        SELECT count(*) AS n, sum(dur) AS seconds,
               countif(cell5 IS NULL) AS unmapped,
               round(100 * countif(cell5 IS NULL) / count(*), 1) AS pct_n_unmapped,
               round(100 * sum(dur) FILTER (WHERE cell5 IS NULL) / sum(dur), 1) AS pct_time_unmapped
        FROM clean
    """)
    show(db, "Displacement classes", """
        SELECT kind, count(*) AS n, median(dur) AS median_s, quantile_disc(dur, .90) AS p90_s,
               round(100 * sum(dur) / sum(sum(dur)) OVER (), 1) AS pct_time
        FROM clean GROUP BY kind ORDER BY n DESC
    """)
    show(db, "Highest total event time at resolution 5", """
        SELECT lower(hex(cell5)) AS cell, count(DISTINCT ts // 86400) AS days,
               count(*) AS n, round(sum(dur) / 3600, 1) AS hours,
               round(100 * count(*) / sum(count(*)) OVER (), 1) AS pct_mapped_n,
               round(100 * sum(dur) / sum(sum(dur)) OVER (), 1) AS pct_mapped_time
        FROM clean WHERE cell5 IS NOT NULL GROUP BY cell5 ORDER BY hours DESC LIMIT 1
    """)
    # Enumerating occupied hours is an independent cross-check of the API's
    # more efficient prefix sum implementation. Endpoints are half-open.
    db.execute("""
        CREATE TEMP TABLE hours AS
        WITH expanded AS (
            SELECT unnest(range(ts // 3600, (te - 1) // 3600 + 1)) AS h, ts, te
            FROM clean
        )
        SELECT h // 24 AS d, (h // 24 + 3) % 7 AS weekday, h % 24 AS clock_hour,
               count(*) AS n, sum(least(te, (h+1)*3600) - greatest(ts, h*3600)) AS seconds
        FROM expanded GROUP BY 1, 2, 3
    """)
    show(db, "Weekly peaks (Monday = 0) and Friday at 11", """
        SELECT weekday, clock_hour, sum(n) AS active, sum(seconds) AS event_seconds
        FROM hours GROUP BY 1, 2
        QUALIFY rank() OVER (ORDER BY sum(n) DESC) = 1
             OR rank() OVER (ORDER BY sum(seconds) DESC) = 1
             OR (weekday = 4 AND clock_hour = 11)
        ORDER BY active DESC
    """)
    show(db, "11:00 by weekday including zero observations on reporting dates", """
        WITH observed AS (SELECT epoch(day)::BIGINT // 86400 AS d FROM source_days WHERE n > 0)
        SELECT (d + 3) % 7 AS weekday, count(*) AS dates, median(coalesce(n, 0)) AS median_active
        FROM observed LEFT JOIN (SELECT * FROM hours WHERE clock_hour = 11) USING (d)
        GROUP BY 1 ORDER BY weekday
    """)


def compare(db):
    # Using exactly four weeks in both periods removes weekday-composition effects.
    db.execute("""
        CREATE TEMP TABLE comparison AS
        WITH windows AS (
            SELECT label, epoch(day)::BIGINT AS a, epoch(day)::BIGINT + 28 * 86400 AS b
            FROM (VALUES ('Feb', DATE '2024-02-01'), ('Mar', DATE '2024-03-01')) p(label, day)
        )
        SELECT label, cell5, kind, least(te, b) - greatest(ts, a) AS elapsed,
               CASE WHEN ts >= a THEN ts // 86400 END AS start_day
        FROM windows JOIN clean ON ts < b AND te > a
    """)
    show(db, "First 28 days of each month in 2024", """
        SELECT label, count(DISTINCT start_day) AS days, count(*) AS n,
               round(sum(elapsed) / 3600, 1) AS hours, round(avg(elapsed), 1) AS mean_s,
               round(100 * countif(cell5 IS NULL) / count(*), 1) AS pct_n_unmapped,
               round(100 * sum(elapsed) FILTER (WHERE cell5 IS NULL) / sum(elapsed), 1)
                   AS pct_time_unmapped
        FROM comparison GROUP BY label ORDER BY label
    """)
    db.execute("""
        CREATE TEMP TABLE paired AS
        WITH supported AS (
            SELECT label, cell5, count(*) AS n, sum(elapsed) AS secs,
                   median(elapsed) AS med, max(elapsed) AS peak,
                   arg_max(kind, elapsed) AS peak_kind,
                   round(100 * sum(elapsed) FILTER (WHERE kind='local') / sum(elapsed), 1)
                       AS local_pct
            FROM comparison WHERE cell5 IS NOT NULL GROUP BY 1, 2
            HAVING count(*) >= 500 AND count(DISTINCT start_day) = 28
        )
        SELECT lower(hex(cell5)) AS cell, a.n AS feb_n, b.n AS mar_n,
               round(100 * (b.n / a.n - 1), 1) AS change_n_pct,
               round(a.secs / 3600, 1) AS feb_h, round(b.secs / 3600, 1) AS mar_h,
               round(100 * (b.secs / a.secs - 1), 1) AS change_time_pct,
               a.med AS feb_median_s, b.med AS mar_median_s,
               a.local_pct AS feb_local_pct, b.local_pct AS mar_local_pct,
               b.peak_kind AS mar_max_kind, round(100 * b.peak / b.secs, 1) AS mar_max_pct,
               round(100 * ((b.secs-b.peak) / (a.secs-a.peak) - 1), 1) AS drop_max_change_pct,
               b.secs - a.secs AS delta_s
        FROM supported a JOIN supported b USING (cell5)
        WHERE a.label = 'Feb' AND b.label = 'Mar'
    """)
    show(db, "Resolution 5 support", "SELECT count(*) AS eligible_cells FROM paired")
    show(db, "Largest opposite movements in absolute event seconds for each direction", """
        SELECT * EXCLUDE (delta_s) FROM paired
        WHERE (mar_n > feb_n AND delta_s < 0) OR (mar_n < feb_n AND delta_s > 0)
        QUALIFY row_number() OVER (PARTITION BY sign(delta_s) ORDER BY abs(delta_s) DESC, cell) = 1
        ORDER BY delta_s DESC
    """)


if __name__ == "__main__":
    with duckdb.connect(str(ROOT / "data/gsm.duckdb"), read_only=True,
                        config={"threads": 4, "memory_limit": "3GB"}) as db:
        db.execute("CREATE TEMP VIEW clean AS SELECT * FROM events WHERE kind <> 'suspect'")
        full_history(db)
        compare(db)
