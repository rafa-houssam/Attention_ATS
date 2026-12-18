# How the linked views count events

The local server reads a fixed DuckDB file. Restart it after rebuilding the database. All times use the reports' wall clock, represented as integer Unix seconds without applying a timezone conversion.

## Intervals

For selection `[start, end)`, include an event when `ts < end` and `te > start`. Its contribution in seconds is `min(te, end) − max(ts, start)`. The total is summed **event time**. Concurrent records can overlap and vehicle identities are unavailable. This total cannot establish elapsed time without network service.

An interval from 23:55 to 00:05 contributes one event and 600 seconds to the overall selection. Each day gets one active event and 300 seconds. Adding the daily counts would double-count the event. An interval ending exactly at midnight does not touch the next day.

DuckDB groups the clipped starts and ends by their first and last occupied hours. The API computes the active count with a running sum, then subtracts unused prefixes and suffixes from each hour's capacity. This avoids generating a row per event per hour. A daily count combines the first hour's active count with later starts that day. The hour-of-week heatmap adds active counts for each matching hour, so a long event may contribute to several slots.

## Local API

Read-only GET routes under `/api` use the following conventions. Except for `/meta`, these analytics routes require `start` and `end`. Optional filters are `kind` (default `clean` excludes suspect events, or choose `all`, `local`, `moving`, `unknown`, `suspect`) and `focus` (hexadecimal H3 cell at resolution 3, 5, 7 or 9).

| Route | Interpretation |
| --- | --- |
| `/meta` | Day-aligned extent through the final interval end. Each day includes its count of retained starts before dashboard filters. A zero means no recorded starts. Carry-ins can still exist. |
| `/stats` | `n` counts overlapping rows once. `seconds` clips their durations. `activeDays` counts distinct dates with starts inside the window. `unmapped` counts rows lacking a usable start position and `unmappedSeconds` sums their clipped event time. `series` uses calendar hours through 14 days, then days. `heat` starts on Monday at hour zero. |
| `/rhythm` | Requires `weekday` (Monday 0 through Sunday 6) and `hour` (0–23). Each `series` row gives the calendar hour's start, active count and clipped seconds. Includes zero rows for matching hours even on dates without a source report. An empty list means that hour never falls in the window. The totals match the corresponding heatmap slot and share its cached query. |
| `/profile` | Requires `focus`. Durations use clipped seconds. `median` averages the middle two observations for even counts. `p90` uses nearest rank. `longest` is the maximum. `longCount` and `longSeconds` count and sum intervals contributing at least 86,400 seconds **within this selection**. All fields return zero for an empty selection. |
| `/map` | Each row gives H3 index, count, seconds, active start days and suspect count. The location is the recorded start for the whole interval. No coordinate imputation or path reconstruction. Supply both `startB` and `endB` for a second period with the same movement and focus filters. |
| `/segments` | Up to 100 overlapping events. The dashboard requests `order=contribution` to rank by `selectedSeconds`, the clipped duration. The API default `order=longest` ranks by full `dur`. Use `order=recent` for start time. The endpoint times, distance and speed always refer to the full interval. |

The map accepts `res` and a viewport (`west`, `south`, `east`, `north`, required for resolutions 7 and 9). The query pads the viewport before aggregation to avoid splitting visible cells in the study area. It keeps complete cells whose bounding rectangles intersect the viewport. The map viewport affects only the map request. Focusing a cell restricts the underlying events using the original resolution, even if the map scale changes.

The response contains `cells` for A, optional `baseline` for B, and the actual `resolution`. The API counts distinct H3 IDs across both lists. Above 5,000 IDs it repeats the aggregation on the next coarser index, stepping through 9, 7, 5 and 3. At resolution 3 completeness takes priority even if a different dataset exceeds the budget. The API keeps `truncated: false` for compatibility. Counts at viewport edges can change between resolutions because broader cells include starts beyond the screen.

A source day contains at least one retained start across the fleet. A window without source days suppresses change estimates even if an earlier interval carries into it. A cell with no matching B events on reporting dates has no percentage baseline. Partial reporting and unequal windows keep raw totals with a warning. Hollow cells flag fewer than 10 events in either period.

**Hours excl. top 1** subtracts one maximum clipped duration per period. Selecting the row opens A’s first contribution-ranked event. Equal contributions break ties by longer full duration, later start and then lowest event ID. At Chebli on 27 March 2024, 22:00–23:00, the longest full event contributes only 14 seconds. The top contribution is 26 minutes 36 seconds.

## Verification

Run `python -m pytest -q tests/test_api.py`. Synthetic cases check the optimized interval calculations against direct intersections, including sub-hour selections, cross-midnight intervals, multi-day gaps and simultaneous requests. Each query uses a separate cursor on one shared read-only connection. Bounded in-memory caches reuse per-period grids and serialized results for repeated selections.
