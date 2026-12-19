# Signal Atlas changelog

## 18 December 2026 · `mero` · Unreleased

These changes build on commit `893613c` for the HAICK 2026 Spatio-Temporal GSM Visualization challenge. The main improvements keep dense map views complete, distinguish missing reports from zero events and let an operator trace a change in event hours to the interval behind it.

**Forecast calculations are unchanged.** The shared display settings apply to Forecast, but the model, training, predictions, uncertainty bands and validation results remain the same.

## What changed in the dashboard

### Dense maps and the legend

- The old map kept the 5,000 cells with the most recorded time. Now, when a view exceeds 5,000 distinct cells, the server groups starts into larger H3 hexagons. Zooming in reveals finer cells as the area gets smaller. **Layers** shows the actual resolution, and the legend tells you when to zoom in.
- **Compare** uses one grid for both periods, including locations that appear in only one period. Hexagon size reflects the larger event count in A or B. Colour shows how total event time changed from B to A.
- The numeric size legend shows example counts on the same logarithmic scale as the map. Updated light and dark colours keep the existing duration thresholds. Tooltips show both periods’ counts and event time.
- Hollow hexagons flag fewer than 10 events in Explorer or in either comparison period. The tooltip identifies the sparse period, and the **Sparse cells** control follows the same rule.

Every matching start with a usable position contributes to its group in the requested area. The map still requires a known start position. **Mapped** shows how much event count and time lack one. The 5,000-cell threshold applies to map detail. The ranked list still shows up to 40 zones, and the segment list shows up to 100 events.

### Reporting gaps and selected cells

| What you see | How to read it |
| --- | --- |
| **Fleet start days** | Dates with any recorded start anywhere in the fleet, across the whole date and before filters, divided by calendar dates in the window. |
| **Cell start days** | Replaces **Mapped** when a zone is selected. Counts dates with a matching start in that cell during the selected hours. Open the card to compare the cell with the fleet, including both A and B in Compare. |
| **No reporting in A** or **No baseline in B** | The fleet recorded no starts on the dates in that period. Change percentages are withheld, and the map legend explains why. |
| **No B events** | The fleet reported during B, but the selected cell or filter had no matching B events. There is no percentage baseline for that selection. |
| **Partial reporting** or unequal windows | The dashboard warns about the comparison and keeps the raw totals. It does not extrapolate missing days or rescale unequal periods. |

Partial dates count as calendar dates. An event that began earlier can still contribute hours while adding **zero new start days**. The timeline also flags missing B dates on hover. A blank cell or a day without starts cannot establish vehicle traffic or signal quality.

### Event hours and segment inspection

- **Longest in selection** is the new dashboard default. It ranks events by time inside the selected window. **Longest overall** uses full duration, and **Latest** uses start time. Events crossing a window boundary show both durations.
- **Hours excl. top 1** removes the single largest contribution from each period independently. Select the highlighted row in either the bars or **Exact values** view to restore contribution order, focus the excluded A event and inspect its endpoints on the map.
- Short durations now display in minutes and seconds across summary cards, map tooltips, rankings, comparisons, the timeline and weekly activity. The **Event hours** tooltip also describes the weekday breakdown correctly.

### Operator recommendations

The collapsible **Next check** panel stays above the scrolling zone details. It shows one suggested action and the evidence behind it. The rules flag reporting gaps, fewer than 10 events, a majority of GPS flags, unequal windows and changes that reverse after excluding each period’s longest event.

The panel also highlights intervals contributing at least 24 hours or a single interval contributing at least 25% of selected event time. Other prompts cover missing endpoints, parked vehicles, drive tests and fleet schedules. These suggestions guide the next investigation. Confirming a network fault requires additional evidence.

### Presentation and dark theme

- **Present** enlarges key figures, map labels, legend symbols, tooltips, comparison values, scatterplot axes, heatmap labels and the timeline. It increases contrast and adjusts spacing for projection. Filters and the selected zone stay in place. On short screens, use full screen or scroll to see the entire timeline.
- The **moon or sun beside Present** switches the whole dashboard, including dialogs, charts and the guided tour. Light is the initial default. The browser restores the saved theme before the first screen appears. If browser storage is blocked, the toggle still works in the current tab.
- The **map’s own moon or sun** changes its background independently. **Reset** restores the map to the dashboard theme. Dark mode and Present work together.

## How to verify the changes

Start the prepared app with `python run.py` and open [Signal Atlas](http://127.0.0.1:8765/).

| Try this | Expected result |
| --- | --- |
| **Compare → Tamanghasset** with the built-in dates | For 1–28 March versus 1–28 February 2024, events fall 14.3% and event hours rise 47.5%. One March event contributes 43.4% of A’s hours. Removing each period’s largest contribution changes the result to **−16.2%**. Select **Hours excl. top 1** to inspect it. |
| **Compare → Chebli**, then set A to 27 March 2024, 22:00–23:00 | The longest full event contributes only 14 seconds in this hour. The largest contribution inside the window is **26 minutes 36 seconds**. Switch segment order to see the difference. |
| Set B from 1 November 2023 at 00:00 until 29 November 2023 at 00:00 | The dashboard reports a missing baseline and suppresses percentage changes. |
| **Explorer → Priority zones**, then select a zone and open **Cell start days** | The dialog separates cell and fleet counts. Clear the zone to restore **Mapped**. |
| Turn on **Present** and dark mode, then reload | The dashboard remembers the theme. Present can be switched on again for the demo. |

## Implementation and verification

- **Map API** — `/api/map` accepts `startB` and `endB` together. It returns A’s `cells`, optional B `baseline` and the actual `resolution`. The server checks distinct cell IDs across both periods and can step down through H3 resolutions 9, 7, 5 and 3. At resolution 3 it returns all matching cells even above the threshold. The API retains `truncated: false` for compatibility. It reuses cached grids and reads different periods concurrently.
- **Segment API** — `/api/segments` adds `selectedSeconds` and `order=contribution`. The API default remains `longest`. Profile and segment calculations share the same window boundaries. Ties favour longer full duration, then later start, then lower event ID.
- **Local setup** — The prepared environment uses `.venv/` and `node_modules/`. The launcher stores the local database and forecast in `data/` and the compiled dashboard in `dist/`. These generated folders are ignored by Git. Keep the competition reports and generated data private.
- **Documentation** — Updated the [README](README.md), [methodology report](REPORT.md), [analytics reference](docs/analytics.md), [five-minute demo](docs/DEMO.md), field guide and guided tour.

| Check performed | Result |
| --- | --- |
| `npm.cmd run build` | TypeScript and production build passed. |
| `python run.py --check` | 52 Python tests passed. Full-data checks reconciled totals, compared paired and individual grids, and verified interval ordering. |
| `npm.cmd test` | 15 dashboard tests passed with sample data. |
| `$env:ATLAS_LIVE='1'` followed by `npm.cmd test` in PowerShell | The same 15 tests passed against the local server. |
| Chrome review | Checked desktop, projector and mobile layouts, theme persistence, blocked storage, zone selection and event inspection. |

### Files changed

| Area | Files |
| --- | --- |
| Local analytics and shared types | `api.py`, `src/model.ts` |
| Map and legend | `src/Atlas.tsx`, `src/MapLegend.tsx`, `src/legend.css` |
| Summaries, charts and zone details | `src/Summary.tsx`, `src/Charts.tsx`, `src/Zones.tsx`, `src/Insights.tsx`, `src/advice.css`, `src/visual.css` |
| App controls, tour and appearance | `index.html`, `src/main.tsx`, `src/Tour.tsx`, `src/presentation.css`, `src/theme.css` |
| Verification | `scripts/verify.py`, `tests/test_api.py`, `tests/dashboard.test.mjs` |
| Documentation | `README.md`, `REPORT.md`, `docs/analytics.md`, `docs/DEMO.md`, `CHANGELOG.md` |
