# Forecasting the next seven days of logged starts

The model ranks places where another week of field observations is likely to produce many GSM signal drops below 30%. It supports decisions about where to investigate first. A busy fleet corridor can rank high because vehicles visit it frequently. The logs contain no measure of total traffic, so the ranking cannot estimate the probability of losing signal on a trip.

## What the dashboard shows

The final source day is 30 March 2024. The forecast covers **31 March through 6 April 2024**, the week immediately after the dataset. It assumes broadly similar traffic and reporting. The forecast is a fixed historical projection, independent of exploratory dashboard filters.

- The unit is one logged start per H3 resolution 5 cell, assigned to the start date. A long interval contributes one start, even across midnight. Records without a usable start location and records flagged as suspect are excluded. A missing endpoint alone does not prevent the assignment.
- Each forecast uses only cells with at least one eligible start in the preceding 28 days. The final ranking includes 1,537 cells. A missing cell has insufficient recent evidence. A predicted zero refers only to the projected count.
- Each row includes counts for four consecutive weeks, the number of active days and a prediction interval. Active days count days with logged starts, which cannot establish how many days the fleet visited.
- The surprise flag compares the last **observed** week with the band calculated before that week. High and low flags identify counts outside that earlier band. A new cell had no logged starts in the preceding four weeks. These are leads for investigation. A change in vehicle routes could produce the same pattern as a network change.

## How the model works

**Calendar integrity.** We reconstruct a complete calendar and form seven-day blocks backwards from the last source date. The initial partial week is discarded. A day with no retained starts anywhere is treated as unobserved. A day with fewer than 15% of the median nationwide starts on the previous eight available matching weekdays is flagged as unusually sparse, provided at least four comparisons exist. This treats routinely quiet Fridays differently from sudden reporting dips. The heuristic can also flag genuine changes in fleet activity. We marked 62 missing days and 10 unusually sparse days. All five weeks in a validation window must pass these checks, including the target week. This deliberately limits the evaluation to periods with sufficient reporting. A forecast requires four complete recent weeks.

**Volume-adjusted exponential smoothing.** For each cell we weight four weekly counts, newest first, by 1, 0.6, 0.36 and 0.216, normalized to sum to one. Before weighting, we multiply each weekly count by

```text
0.5 + 0.5 × (latest national weekly total / that week's national total)
```

National totals use the same eligible starts as the model. This partially adapts older observations to recent changes in nationwide log volume while retaining local variation. The decay and adjustment above minimized mean absolute error across the first 17 eligible rolling weekly targets. Candidate decays were 0, 0.2, 0.4, 0.6, 0.8 and 1. Candidate adjustment weights were 0, 0.5 and 1. The parameters were then frozen.

**Prediction intervals.** For each forecast, the preceding eight eligible out-of-sample weeks provide residuals. We compute the absolute difference between log(1 + actual) and log(1 + prediction), grouped by predicted weekly count with boundaries at 1, 5, 25, 100 and 500. Each group uses the score of rank ⌈0.9 × (sample size + 1)⌉, capped at the sample size. Groups with fewer than 30 observations use the pooled scores. We invert the log transform around the point forecast and retain the nonnegative integer outcomes inside the band, including the nearest rounded prediction. These are empirical 90% prediction intervals. Spatial dependence, reporting changes and changing traffic can all reduce coverage.

## Rolling holdout

The final four complete targets were held out from parameter selection. Each week uses outcomes only through the preceding week to create lagged inputs and calibrate its band. Once scored, that week can inform the next forecast. The baseline repeats the preceding seven-day count in each eligible cell.

| Target week in March 2024 | Cell-weeks | Model MAE | Baseline MAE | Interval coverage | Top 10 recovered |
| --- | ---: | ---: | ---: | ---: | ---: |
| 3–9 | 1,596 | 23.88 | 25.71 | 90.7% | 10 |
| 10–16 | 1,588 | 33.17 | 35.92 | 87.0% | 10 |
| 17–23 | 1,586 | 23.61 | 21.60 | 88.3% | 9 |
| 24–30 | 1,565 | 19.06 | 20.15 | 92.7% | 10 |
| **Overall** | **6,335** | **24.95** | **25.86** | **89.6%** | **39 of 40** |

Mean absolute error (MAE) measures the average absolute difference in starts per cell-week. The model lowered this error by **3.54%** relative to persistence, calculated before rounding. The baseline performed better during 17–23 March. Top-10 recall measures the fraction of the ten busiest eligible cells that appeared in the predicted top ten each week. The model recovered 97.5% versus 95% for persistence. The mean upper minus lower endpoint was 153.3 starts across all scored cells. Dense cells can have much wider bands.

The scored cells contained 1,110,698 eligible starts during the holdout. A further 616 starts appeared in cells without recent history and fell outside the ranking. These numbers describe four weeks with recurring hotspots. They provide limited evidence about new routes or abrupt shifts in logging.

## Reproduce the result

Run the following from the repository root after preprocessing in the project environment.

```sh
python forecast.py
python -m pytest -q tests/test_forecast.py
```

The script reads `data/gsm.duckdb` in read-only mode and writes `data/forecast.json` locally. Its console summary includes the chosen parameters, fold counts, weekly baseline comparisons and interval coverage. Tests cover missing days, weekday effects, exclusions, calendar alignment, the smoothing equation, interval bounds and the influence of future observations.
