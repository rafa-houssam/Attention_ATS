# From fleet reports to intervals

Every row records an episode when GSM signal fell below 30%. The reports contain no device identifier, vehicle exposure, or independent signal samples. Two similar episodes may belong to different vehicles. Keeping both preserves the recorded frequency. Even a perfectly located start gives no evidence of the path traveled before or during the interval.

## Rebuild locally

Extract the competition ZIP once. From the project root, with the project Python environment active, run

```sh
python pipeline.py
python -m pytest -q tests/test_pipeline.py
```

The default input is `haick-2026-spatio-temporal-gsm-visualization/`. Use `python pipeline.py --input "path/to/extracted/reports"` for a different location. The input should contain only one copy of each original report. The scanner reads every CSV below that path. Neither the source reports nor the locally generated data belong in the public repository.

Close the dashboard before rebuilding. The script builds a new file alongside `data/gsm.duckdb`, reconciles the counts, closes the connection, then replaces the previous database. Old and new files must fit on disk together during a rebuild. One local run on the complete extract took about 46 seconds to process the batches and produced a 705 MiB database. Time and size can vary. The script sets six DuckDB threads and a 4 GB buffer limit. Python and sorting operations can require additional memory. Regenerate the [forecast](forecast.md) after a rebuild and restart the dashboard.

## Parsing and reconciliation

The input has **334 CSVs**. Of these, 184 use commas and 150 use semicolons. Two semicolon files include an additional `EventType` column. The reader strips a UTF-8 byte order mark from headers, checks required fields, and groups reports by delimiter and column layout. DuckDB reads fields as strings in batches of up to 18 files. It fails on invalid CSV structure. The event label selects the below-threshold records. `EventValue` is optional and has no influence on the analysis.

| Audit checkpoint | Rows |
| --- | ---: |
| Raw reports combined | 16,113,835 |
| Other event type | 0 |
| Missing end time or date | 106 |
| End before start | 3 |
| Zero elapsed seconds | 4,076 |
| **Positive intervals retained** | **16,109,650** |

The three time exclusions total 4,185. A zero-length record cannot contribute to an interval-overlap calculation. An incomplete endpoint in **time** cannot establish the outage duration. The script leaves these records out and counts them separately in `audit`.

Dates follow day/month/year. Times use the source clock encoded as integer seconds relative to 1970-01-01, without applying a local time-zone offset. The actual source time zone is unspecified. The elapsed time between the endpoints agreed with `TotalDuration` for **all retained rows**. The parser allows hour values above 23. It counts malformed or mismatched reported durations if future reports differ, and uses elapsed time consistently.

## What a day or an hour represents

Each event occupies the half-open range `[ts, te)`. A record ending exactly at midnight has no seconds on the following day. The dashboard [clips intervals to each window](analytics.md). This matters for the 935,438 events crossing an hour boundary, including 2,493 spanning midnight. Fifty-one intervals reach at least 24 hours. The median is 110 seconds and the longest is 2,757,028 seconds, nearly 32 days. The pipeline preserves that tail. Long records merit investigation for stale telemetry before inferring persistent network failure.

Across the retained logs, 3,413,096,523 event-seconds accumulate. Different vehicles may report simultaneously, so this sum can exceed calendar time.

The `source_days` table counts retained starts by date. There are 334 dates with starts between 1 March 2023 and 30 March 2024 inclusive. **October and November 2023 and 15 December 2023** have no starts. Only 14 starts appear on 11 December, against a median of 60,375.5 per observed date. These changes could reflect incomplete reporting, different vehicle activity, or a change in signal. The latest recorded end extends into 31 March 2024, which provides evidence of carry-over only.

## Location and motion

Coordinate strings use longitude first. The parser rejects malformed pairs, values outside global longitude/latitude limits and the sentinel (0, 0). A missing start stays missing even when an end is known. Substituting the endpoint would systematically shift incidents toward locations where low signal ended.

**21.12%** of retained records lack a start location (3,403,129). They account for **30.01%** of all recorded seconds, making the spatial omission disproportionately large for duration. There are 16,749 missing end locations, including 16,502 rows with both points absent.

For complete pairs the great-circle distance uses the haversine formula with a mean Earth radius of 6,371,008.8 m. Dividing straight-line displacement by elapsed time gives a lower bound on mean travel speed when both fixes are accurate. We assign mutually exclusive labels in this order.

| Label | Decision | Count |
| --- | --- | ---: |
| Suspect | Malformed nonempty coordinate, any fix outside the study envelope, or displacement above 100 m and implied speed above 200 km/h | 38,998 |
| Unknown | A missing endpoint prevents computing displacement | 3,403,376 |
| Local | Start and end within 100 m of each other | 3,352,407 |
| Moving | Remaining pairs with displacement above 100 m | 9,314,869 |

The study envelope spans longitudes −10° to 13° and latitudes 18° to 39°. It surrounds the main geographic cluster with a margin. Four intervals have fixes beyond it, two of which also exceeded the speed criterion. The broad 200 km/h cutoff prioritizes obvious discontinuities. The 100 m tolerance reduces false alarms from jitter during short intervals. Both thresholds are heuristics. A local event can include a round trip or an idle device. A suspect pair may represent a real journey. The original valid fixes remain inspectable.

H3 uses the start latitude and longitude directly at each of resolutions 3, 5, 7 and 9. Coarse cells preserve legibility and finer cells reveal local clusters. Indexing each resolution independently avoids assigning a start to a coarse parent whose physical boundary misses the point. As a result, a more detailed cell need not sit wholly within a coarse one. Changing resolution can reassign starts near cell edges. No intermediate route points are invented.

Among records outside the suspect category, **12,667,523** have mappable starts. They occupy 134, 1,980, 24,230 and 167,712 distinct H3 cells from coarsest to finest. Blank cells cannot establish healthy coverage or absence of traffic.

## Verify a build

The database contains `events`, `source_days` and the key/value table `audit`. The integer `id` identifies a generated event record within a build. It must never be used to reconstruct a vehicle trajectory. The following DuckDB queries reproduce the main checks.

```sql
SELECT * FROM audit ORDER BY key;
SELECT count(*) AS observed_days, sum(n) AS retained_starts FROM source_days;
SELECT count(*) AS intervals, count(DISTINCT id) AS distinct_ids,
       countif(te <= ts OR te - ts <> dur) AS bad_times,
       countif((cell5 IS NULL) <> (lat IS NULL)) AS bad_assignment,
       100.0 * sum(dur) FILTER (WHERE lat IS NULL) / sum(dur) AS unlocated_pct_seconds
FROM events;
```

The complete build had 16,109,650 distinct IDs, zero time inconsistencies and zero location-to-cell nullability mismatches at all four resolutions. The synthetic tests also cover leap day, exact midnight, multi-day records, alternate column layouts, invalid coordinates, all-missing locations, speed and region flags, and failed rebuilds.
