# Two cells tell different stories

Run `python scripts/findings.py` after preprocessing to reproduce these aggregates. Use **Exclude GPS flags** in the dashboard. All event times below are summed across overlapping records. The fleet logs only signal drops below 30%, so these totals depend on traffic, reporting and signal conditions.

## Compare four weeks with four weeks

Select **1–28 February 2024** and **1–28 March 2024**, inclusive. Each period contains four of every weekday. We count each event that overlaps the window once and clip its duration at both boundaries.

| Selection | February events | March events | Change | February event hours | March event hours | Change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Entire fleet | 1,564,611 | 1,418,324 | −9.3% | 90,209.5 | 81,781.6 | −9.3% |
| Near Tamanghasset · `855974c3fffffff` | 9,316 | 7,981 | −14.3% | 295.6 | 436.0 | +47.5% |
| Near Chebli · `85382987fffffff` | 20,222 | 20,949 | +3.6% | 1,534.6 | 1,423.0 | −7.3% |

**Tamanghasset warrants a telemetry check.** Switch to local events and inspect the longest segment. One interval with endpoints within 100 m contributes 43.4% of March event time in that cell. Across all displacement classes the median barely changes, from 66 to 65 seconds. Removing the longest interval in **each** month changes the time comparison from +47.5% to −16.2%. Check whether a device stayed parked, returned to the same place or reported recovery late before sending a repair crew.

**Chebli warrants a different check.** More events coincide with a shorter median duration, down from 134 to 126 seconds. Removing each month's longest interval leaves the time change at −7.3% after rounding. Compare route use and repeated drive tests before interpreting this as an improvement.

These are deliberately selected contrasts. Among 73 H3 resolution 5 cells with at least 500 overlapping events and starts on all 28 dates in both periods, we selected the largest absolute change in seconds for each direction where count and time moved oppositely. The labels name nearby towns. A cell aggregates event starts, including moving vehicles.

## Explorer checks across the full history

- **Map visibility.** Of 16,070,652 events, 3,403,129 lack a usable start. They account for 21.2% of events and 30.1% of event time. In the four-week comparisons, the unmapped share of time rises from 28.7% to 29.6%. Compare map totals with the fleet totals before drawing conclusions.
- **Concentration.** One resolution 5 cell near Algiers (`85395a4bfffffff`) has 1,283,406 events on 333 start dates. It accounts for 10.1% of mapped events and 9.0% of mapped time. This makes it a candidate for repeat testing. Ranking risk per trip would require counts of trips with normal signal too.
- **Time of week.** Tuesday 11:00–12:00 has the most active events in the weekly heatmap. Tuesday 10:00–11:00 has the most event seconds. At 11:00 the median count per date with reporting is 7,937 on Tuesdays and 635 on Fridays. Check fleet schedules before attributing the difference to signal quality.
- **Segment types.** Moving events have a median duration of 132 seconds and account for 62.7% of event time. Local events have a median of 36 seconds and contribute 7.2%. The remaining 30.1% lack a usable endpoint pair. Endpoint displacement alone cannot establish the route or prove that a vehicle was stationary.
