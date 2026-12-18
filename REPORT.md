# Signal Atlas · Methodology and design

**Team Attention · HAICK 2026 · Spatio-Temporal GSM Data Visualization**

## 1. What should an operator do first?

Near Tamanghasset, the first four weeks of March 2024 recorded **14.3% fewer incidents** than the first four weeks of February. Summed low-signal hours rose **47.5%**. Removing the longest event in each period changes that increase to a **16.2% decrease**. Before scheduling a field visit, an operator should check whether the long interval reflects a parked terminal, a return to the same position, or a delayed recovery message.

This example motivates our design. A frequency map alone would have hidden the duration increase. A duration map alone would have overstated the evidence for a persistent fault. Signal Atlas lets an operator inspect both measurements, compare like periods, and trace the aggregate back to individual intervals.

## 2. Hypotheses and first checks

We started with three questions.

1. **Do repeated drops and long drops identify the same places?** We ranked cells separately by frequency and duration. We found both kinds of reversal in matched four-week windows.
2. **Could the fleet schedule explain apparent seasonality?** Tuesday at 11:00 had the highest number of active event observations. At that hour the median across reporting Tuesdays was 7,937 compared with 635 on Fridays. Checking fleet schedules is a prerequisite for interpreting that contrast as a network effect.
3. **How much evidence disappears on a map?** In the default view, 21.2% of intervals lack start coordinates. Those intervals contribute 30.1% of total event time. Assigning them to their recovery points would systematically shift the spatial evidence.

The logs only contain GSM drops below 30%. No trip counts, normal-signal samples or reliable device IDs are available. An empty cell could mean good signal, no passing vehicles or incomplete reporting. We therefore measure **recorded events and accumulated event time**. Estimating risk per trip or the fraction of time without service would require an independent exposure denominator.

## 3. Reproducible preparation

[The pipeline](pipeline.py) inspects every header, identifies comma and semicolon dialects, and handles an extra field in two reports. It reads dates as day/month/year and keeps the source clock unchanged. We retained repeated-looking rows because several vehicles could produce identical observations.

| Check | Result |
| --- | ---: |
| Reports | 334 |
| Input rows | 16,113,835 |
| Invalid intervals | 4,185 |
| Retained intervals | 16,109,650 |
| GPS flags, excluded by default | 38,998 |
| Default analysis | 16,070,652 |
| Mappable starts in that analysis | 12,667,523 |

The exclusions cover 4,076 zero durations, 106 missing timestamps and three reversed intervals. Elapsed time agrees with the supplied duration for all retained records. We preserve the long tail, including 51 intervals of at least a day. The optional signal value plays no role.

Each record occupies a half-open interval. In a window, we count each overlapping event once and sum only the seconds inside it. For example, a drop from 23:55 to 00:05 contributes five minutes to each date. Each day has one overlapping record, while a window covering both dates has one record in total. This matters for 935,438 intervals that cross an hour and 2,493 that cross midnight. Simultaneous reports from different vehicles add together.

We parse longitude first, check global bounds and reject null-island sentinels. We flag malformed fixes, positions outside the broad study envelope and displacements above 100 m implying speeds above 200 km/h. These are screening rules. The GPS-only filter lets the operator inspect them. Missing endpoints remain unknown. A displacement of at most 100 m is **local**, tolerating modest GPS jitter. A larger plausible displacement is **moving**. Local endpoints can conceal a round trip. The straight line between endpoints represents displacement only.

See the [audit and location thresholds](docs/pipeline.md) and [interval algorithm](docs/analytics.md) for the exact implementation.

## 4. Visual and interaction choices

| Design choice | Reason and limitation |
| --- | --- |
| H3 at resolutions 3, 5, 7 and 9 | Each event contributes to one start cell at the current scale. Recomputing assignments at each resolution avoids city overplotting and keeps the national overview readable. Fine cells can cross coarse boundaries. |
| First view | A skippable tour introduces the controls. Four compact summaries open detailed breakdowns on demand. Event-type slices filter the selection. Paired rings show why the share of events that can be mapped differs from the share of time that can be mapped. |
| Zone comparisons | Sortable bars rank cells by one measure. A scatterplot puts count and mean duration on logarithmic axes so less frequent, long events remain visible. Hover links either chart to the map. Filtering by colour narrows the visible cells while leaving the time series and overall totals unchanged. |
| Map inspection | Light and dark backgrounds share the same thresholds. A 2.5× lens enlarges an area without changing the grid resolution or moving nearby cells. Zooming the map changes the resolution at defined scales. |
| Size and colour | Hexagon radius grows with the log of frequency relative to the largest returned count. Colour encodes mean duration with breaks at 2, 4 and 7 minutes. The alternative total-time view uses 1 hour, 1 day and 10 days. Fixed colour breaks keep time selections comparable. Use hover values for exact comparisons across changing size scales. |
| Perceptual checks | The map opens in light mode. Teal and blue mark shorter intervals. Amber and burnt orange mark longer intervals. The dark map uses brighter colours for the same thresholds. Numeric tooltips, sortable values, separate series shapes and hollow outlines provide other cues. |
| Sparse observations | Hollow cells indicate fewer than 10 events in Explorer or in either comparison period. This threshold flags cells for review. It has no statistical significance interpretation. Hover shows counts and event times for both periods. The field guide quantifies the time lost to missing positions. |
| Linked historical views | Drag the daily series to select a window. At 14 days or less it becomes hourly. Weekly cells open the matching hours ranked across dates. Hatching marks dates with no source starts, and pale shading marks fewer than 500. Carry-in remains visible. |
| Temporal comparisons | A and B start with 28 days each, matching weekday composition. A can show bars or a trend. B overlays a line when the bucket sizes and counts match. Diverging bars show the direction and size of each change, with an optional table for the two source values. The map colours total-time decreases and increases beyond ±10% separately. A missing baseline has its own colour. This tolerance is descriptive. |
| Investigation | A focused cell filters statistics, the map, charts and event list. Inspect up to 100 intervals ranked by contribution, full duration or recency. Selecting **Hours excl. top 1** opens A’s largest contribution. Each period removes its own maximum. |

Dates with no starts include October, November and 15 December 2023. Several December dates are unusually sparse. The final partial day contains only carry-in. Daily absence and spatial absence have different meanings, so the application marks them separately. Daily bars use the selected population. For windows of 45 days or more, the line uses a trailing mean of seven consecutive days with source starts. A missing date restarts that calculation, so a reporting gap cannot appear as a fall in recorded activity. The reporting calendar always reflects the source.

In Compare, the size legend uses the higher event count across A and B. A period without any source starts suppresses change estimates. The interface distinguishes a missing source period from a cell with no matching events in B. Partial periods keep their unadjusted totals and display a warning.

The suggested next check uses the selected cell’s existing statistics. Priorities include reporting gaps, sparse samples, a reversal after removing one maximum per period, and a single interval contributing at least a quarter of the time. Movement and GPS prompts use a majority of the selected events. These rules guide field checks and cannot diagnose network faults.

## 5. Cases for field triage

We screened 73 resolution-5 cells with at least 500 overlapping records and starts on all 28 dates in each period. We selected the largest absolute time change in each direction where frequency moved oppositely.

- **Near Tamanghasset**, the median shifted only from 66 to 65 seconds. One local interval supplied 43.4% of March time. Check telemetry before dispatch.
- **Near Chebli**, count rose 3.6% and hours fell 7.3%. Removing each maximum barely changes the conclusion. Check repeated routes and drive-test both periods before inferring a network improvement.

These are deliberately selected examples. The [findings](docs/findings.md) and [reproduction script](scripts/findings.py) show how to verify the selection and totals.

## 6. Forecast and uncertainty

The forecast estimates next-week **logged starts** per recently active resolution-5 cell. It excludes GPS flags and missing start positions. It weights four prior weeks by recency and partially adjusts them for fleet-wide volume changes. We tuned the decay and volume adjustment using 17 earlier rolling targets. Eight prior eligible residual weeks calibrate log-scale prediction bands by volume. Missing weeks and severe reporting dips are screened using past observations. Last-week anomaly flags compare actual counts with the band available before that week.

The final four eligible targets, 3–30 March 2024, were held out from tuning. Each weekly forecast uses only information available before the target week.

| Measure | Repeat previous week | Model |
| --- | ---: | ---: |
| Mean absolute error in starts per cell-week | 25.86 | 24.95 |
| Top-ten recall | 95.0% | 97.5% |
| Empirical coverage of nominal 90% prediction bands | — | 89.6% |

The model reduced error by **3.54%** across 6,335 cell-weeks. The baseline won one of the four weeks. The projection for 31 March–6 April 2024 covers 1,537 cells with recent starts. It assumes similar fleet activity and cannot reliably anticipate newly visited routes. The [forecast report](docs/forecast.md) includes weekly results, the exact equation and validation limitations.

## 7. Live operation and verification

DuckDB groups interval boundaries before Python computes hourly totals. This avoids expanding millions of intervals into one row per hour. The read-only server caches repeated selections. The map requests viewport data at finer scales and switches to a coarser grid if the view exceeds 5,000 distinct cells. Both periods share the same grid so all mapped starts contribute. The interface uses local geometry and fonts so a network outage during judging does not interrupt the demo.

Run `python run.py --check` with the authorized archive prepared. Synthetic tests compare interval logic with direct intersections and test date parsing, H3, concurrency, forecast leakage and uncertainty bands. Run `npm test` to exercise the tour, linked charts, filters, date navigation and forecast details. Full-data checks reconcile map totals plus unmapped contributions with the time series. The [README](README.md) includes dependencies, local startup, public map credits and data handling.

