![Signal Atlas — Team Attention, HAICK 2026](docs/cover.png)

# Signal Atlas

**Where should an operator investigate a GSM drop first?** Signal Atlas connects a map of low-signal starts to time, movement and the underlying event intervals. It works locally with the confidential reports from the [HAICK 2026 challenge](https://www.kaggle.com/competitions/haick-2026-spatio-temporal-gsm-visualization/overview).

[Methodology report](REPORT.md) · [Five-minute demo](docs/DEMO.md) · [Findings](docs/findings.md) · [Forecast evaluation](docs/forecast.md)

## Run locally

Use **Python 3.14** and **Node.js 24 with npm**. The project was tested on 64-bit Windows. Allow several GB of free space for the reports, working files, dependencies and the approximately 705 MiB database. The first setup downloads packages. The prepared dashboard runs offline.

1. Clone the repository and open its root folder.
2. As an authorized participant, download the [competition archive](https://www.kaggle.com/competitions/haick-2026-spatio-temporal-gsm-visualization/data). Extract it into `haick-2026-spatio-temporal-gsm-visualization/` beside `pipeline.py`. Keep just one copy of each CSV under that directory. Nested month folders are expected.
3. Double-click **Start Signal Atlas.cmd** on Windows, or run the command below. The launcher creates a local Python environment if needed, builds the client, prepares DuckDB, fits the model and opens the dashboard.

```sh
python run.py
```

The dashboard listens on **[http://127.0.0.1:8765](http://127.0.0.1:8765)**. Leave the terminal open during the demo. Ctrl+C stops a server started from that terminal. If a copy is already active the launcher reopens it. On systems where the Python executable is named `python3`, use that name.

For a different source directory or a fresh dataset, stop the server and run

```sh
python run.py --input "/path/to/extracted/reports" --rebuild
```

`--install` refreshes dependencies and recompiles the dashboard. `--build` recompiles the interface only. `--no-browser` suppresses browser launch. After changing preprocessing or forecast code, use `--rebuild`. Existing artifacts are reused by default.

## Try three investigations

| Question | Where to start |
| --- | --- |
| Which cells accumulate the most low-signal time? | **Explorer** → Priority zones → choose a row. Compare the median, 90th percentile and longest interval. Hover a map cell for counts and hours. |
| Can fewer events mean more accumulated hours? | **Compare** → Tamanghasset. Check the change in hours, then look at **Hours excl. top 1**. Select the longest segment. |
| Which places are likely to have the most logged starts next week? | **Forecast** → pick a ranked cell. Check the prediction band, last four weeks and out-of-sample error. The forecast is relative to the historical dataset. |

Drag across the timeline to zoom. Click a day, then an hour, or choose a weekly heatmap square to compare matching hours. The arrows move by one selected span. **Reset** returns to the mode’s defaults. **Field guide** explains missingness, GPS flags and the current selection’s unmapped time.

## Reproduce each step manually

The commands below assume an activated Python environment. The launcher's environment is `.venv`. The Python dependencies are listed in [requirements.txt](requirements.txt).

```sh
python -m pip install -r requirements.txt
npm ci
npm run build
python pipeline.py
python forecast.py
python scripts/findings.py
python server.py
```

Run `python -m pytest -q` for synthetic tests without competition files. With the complete archive available, `python run.py --check` also verifies the built application, time and map reconciliations, and predictions. For frontend development run `npm run dev` with the API running on port 8765.

| Code | Responsibility |
| --- | --- |
| [pipeline.py](pipeline.py) | Parse mixed CSV formats, validate intervals, classify displacement, build H3 indexes and audit counts. [Details](docs/pipeline.md) |
| [api.py](api.py) | Read-only SQL, time splitting, spatial filters, daily and hourly comparisons. [Details](docs/analytics.md) |
| [forecast.py](forecast.py) | Rolling validation, weekly forecasts and empirical prediction intervals. [Details](docs/forecast.md) |
| [src/](src/) | React and TypeScript interface with a Canvas map and coordinated charts. |
| [server.py](server.py) | Serve the compiled client and API on loopback. |
| [scripts/findings.py](scripts/findings.py) | Reproduce the measured examples and selection criteria independently. |

## Data and credits

The organizers restrict the supplied reports to HAICK participants. Raw reports, local databases and model outputs are excluded from this repository. Keep the server on loopback. It provides individual event endpoints to the local browser. Never expose it as a public data service.

The included basemap uses [Natural Earth](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/) country boundaries, administrative lines, roads and cities, clipped and simplified for display. The Algerian place names come from the [GeoNames Algeria extract](https://download.geonames.org/export/dump/), filtered to populated places with at least 500 residents or administrative seats and distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The map is illustrative at street scale. Place labels indicate proximity. They do not establish municipal boundaries or the actual route taken.

The prepared map needs no API key or tile server. To refresh public geography only, install `pyshp==3.2.0` and `shapely==2.2.0`, run `python scripts/basemap.py`, then rebuild the client. Public upstream datasets can change. The cover is a synthetic illustration generated by [scripts/cover.mjs](scripts/cover.mjs). Fonts are Inter and Manrope via Fontsource. Icons are from Lucide. H3 provides the spatial grid.

