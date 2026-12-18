# Signal Atlas · Five-minute jury demo

Start with `python run.py` or **Start Signal Atlas.cmd**. Maximize the browser. Select **Present** in the header for the projector. On a first visit, follow the tour during rehearsal and choose **Finish**. Replay it with **Tour** in the header. Choose **Explorer → Reset**. Keep the prepared machine offline if desired. Run `python run.py --check` before rehearsal.

## 0:00–0:40 · State the decision

> We want to decide where a network engineer should investigate first. The fleet only logs signal drops below 30%. A blank area could be a healthy road or a road no vehicle visited. We keep that uncertainty visible throughout.

Open **Mapped**. Compare the rings for events and hours. Roughly one in five events is absent from the map, accounting for three in ten recorded hours. Close the summary.

## 0:40–1:30 · Go from a region to a segment

Point to the legend. Larger cells mean more recorded events on a log scale. The warm colours show longer average episodes. Switch **Mean duration** to **Total time**, then switch back. Use the magnifier over Algiers. In **Priority zones**, switch to **Scatterplot** and hover over a point. Its zone lights up on the map. Switch back to **Ranked bars**.

Choose the first row of **Priority zones** near Birkhadem. Show the finer grid and explain that the dashed outline is the selected cell. Open **Cell start days** to distinguish dates with matching starts in the cell from reporting dates across the fleet. Close the summary. Compare the median and longest event. Choose **Moving > 100 m**, then select a segment. The endpoint line shows the minimum displacement we can establish. We cannot infer the route. Press **Reset**.

## 1:30–2:25 · Expose gaps and recurring hours

Point to the break in the seven-day trend during the hatched October–November gap. Choose **Bars** to show the thin December reporting. Click the Tuesday 11:00 square in **Weekly rhythm**, then choose the top reporting date. The time window, map and ranking now cover one hour. Choose **All** to restore the full history. Switch the heatmap from Events to Hours. The peak shifts from Tuesday at 11:00 to 10:00.

> Before calling this a network pattern, we would check shift schedules and comparable vehicle exposure.

## 2:25–3:45 · Make a field decision

Choose **Compare**, then **Tamanghasset** under *Investigate a reversal*. A is 1–28 March. B is 1–28 February. Each period includes four of every weekday.

> The count fell by 14%, but the hours rose by almost 48%. The median moved by just one second. What happens if we remove each period’s single longest event?

Show **Next check** at the top of the panel. The longest March drop accounts for 43.4% of the cell’s event hours in A. Point out the reversed bar for **Hours excl. top 1**. Choose **Exact values** to inspect both periods. Time now falls 16%. Click **Hours excl. top 1** to jump to the interval removed from A. Its endpoints are close together. Verify the terminal and its recovery timestamps before deploying a repair crew. If ahead of time, clear the zone and show Chebli as the contrasting example.

## 3:45–4:40 · Test the forecast

Choose **Forecast**. The projection begins immediately after the historical logs. Pick the leading zone. Show the previous four weekly counts, prediction and 90% band. Return to **All forecasts** and select **Above band** to inspect recent surprises.

> Across four held-out weeks we recovered 39 of 40 top-ten positions. The repeat-last-week baseline recovered 38. Error improved by 3.54%, and 89.6% of observations fell in the nominal 90% bands.

## 4:40–5:00 · Close

> Our recommendation is to validate unusually long records first, repeat measurements along consistently affected corridors, and collect normal trips as well as failures. That exposure data would let us estimate how often drivers actually encounter weak signal.

## Questions worth rehearsing

- **Why no route interpolation?** We only have two endpoint fixes. Interpolation would assign time to unobserved locations.
- **Why does event time exceed calendar time?** Simultaneous intervals from the fleet each contribute seconds. We measure cumulative event hours.
- **Why can a high-count cell be healthy for most trips?** We do not know the number of successful trips. The same problem affects the forecast.
- **What is the difference between a hollow and a blank cell?** A hollow cell has fewer than ten observed events in Explorer or in at least one comparison period. A blank area has no displayed cell. Neither establishes healthy signal.
- **Why keep long intervals?** They may be real. We show how the conclusion changes when the longest record is removed instead of discarding the whole tail.
- **Why does the model use weeks?** Weeks preserve weekday composition. Four weeks give nearby history, while rolling validation tests how well it transfers to later reports.

