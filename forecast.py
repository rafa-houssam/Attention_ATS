"""Backtest and project one week of logged GSM degradation starts per H3 cell."""

import argparse
import json
import math
from datetime import date, timedelta
from itertools import product
from pathlib import Path

import duckdb
import h3
import numpy as np


LAGS, CAL_WEEKS, TEST_WEEKS = 4, 8, 4
COVERAGE = 0.90
BANDS = (1, 5, 25, 100, 500)
EPOCH = date(1970, 1, 1)
DATA = Path(__file__).resolve().parent / "data"


def read_panel(con):
    """Calendar-indexed count matrix. Missing source days are marked separately."""
    days = con.execute("SELECT day, n FROM source_days ORDER BY day").fetchall()
    if not days:
        raise ValueError("No source days. Run pipeline.py first.")
    first = days[0][0]
    counts = np.zeros((days[-1][0] - first).days + 1, dtype=np.int64)
    for day, n in days:
        counts[(day - first).days] = n
    rows = con.execute("""
        SELECT ts // 86400 AS day_no, cell5, count(*) AS n
        FROM events WHERE cell5 IS NOT NULL AND kind <> 'suspect'
        GROUP BY 1, 2
    """).fetchnumpy()
    cells, column = np.unique(rows["cell5"], return_inverse=True)
    daily = np.zeros((len(counts), len(cells)), dtype=np.int32)
    row = rows["day_no"] - (first - EPOCH).days
    if len(row) == 0 or row.min() < 0 or row.max() >= len(counts):
        raise ValueError("Check eligible starts and source_days date range.")
    daily[row, column] = rows["n"]
    return first, counts, cells, daily


def observed_days(counts):
    """Exclude calendar gaps and severe reporting dips using only earlier weekdays."""
    ok = counts > 0
    for i, n in enumerate(counts):
        # Compare Fridays to previous Fridays, for example. Low fleet volume
        # on a regular day off is not evidence of a logging problem.
        history = counts[i % 7:i:7]
        history = history[history > 0][-8:]
        if history.size >= 4 and n < 0.15 * np.median(history):
            ok[i] = False
    return ok


def predict(lags, decay, adjustment):
    """Lags are oldest to newest. Rescale older weeks toward the latest fleet volume."""
    volume = lags.sum(axis=1)
    weights = decay ** np.arange(len(lags) - 1, -1, -1)
    weights = weights / weights.sum()
    scale = 1.0 + adjustment * (volume[-1] / volume - 1.0)
    return np.sum(lags * (scale * weights)[:, None], axis=0)


def choose_model(weeks, origins):
    """Optimise rolling-origin MAE on the tuning period only."""
    def loss(params):
        total = 0.0
        for t in origins:
            history = weeks[t - LAGS:t]
            active = history.sum(axis=0) > 0
            errors = predict(history, *params) - weeks[t]
            total += np.abs(errors[active]).sum()
        return total

    return min(product((0, .2, .4, .6, .8, 1), (0, .5, 1)), key=loss)


def bands(calibration, pred):
    """Empirical 90% prediction bands, conditional on the predicted count range."""
    fitted, actual = np.concatenate(calibration, axis=1)
    errors = np.abs(np.log1p(actual) - np.log1p(fitted))
    strata = np.searchsorted(BANDS, fitted, side="right")
    q = []
    for band in range(len(BANDS) + 1):
        scores = errors[strata == band]
        if len(scores) < 30:
            scores = errors
        k = min(len(scores), math.ceil((len(scores) + 1) * COVERAGE))
        q.append(np.partition(scores, k - 1)[k - 1])
    radius = np.array(q)[np.searchsorted(BANDS, pred, side="right")]
    # Include exactly the nonnegative integer outcomes inside the log band.
    lo = np.maximum(0, np.ceil(np.expm1(np.log1p(pred) - radius) - 1e-8))
    hi = np.floor(np.expm1(np.log1p(pred) + radius) + 1e-8)
    return np.minimum(lo, np.rint(pred)).astype(int), np.maximum(hi, np.rint(pred)).astype(int)


def score(actual, pred, last, lo, hi):
    k = min(10, len(actual))
    top = set(np.argsort(-actual, kind="stable")[:k])

    def recall(ranking):
        return len(top.intersection(np.argsort(-ranking, kind="stable")[:k])) / k

    return {
        "n": len(actual),
        "mae": float(np.abs(pred - actual).mean()),
        "baselineMae": float(np.abs(last - actual).mean()),
        "coverage": float(((actual >= lo) & (actual <= hi)).mean()),
        "meanWidth": float((hi - lo).mean()),
        "top10Recall": recall(pred),
        "baselineTop10Recall": recall(last),
        "actualTotal": int(actual.sum()),
    }


def fit(first, counts, cells, daily):
    ok = observed_days(counts)
    # Group backwards from the newest date so that the last bin ends on it.
    offset = len(counts) % 7
    weeks = daily[offset:].reshape(-1, 7, len(cells)).sum(axis=1)
    valid = ok[offset:].reshape(-1, 7).all(axis=1) & (weeks.sum(axis=1) > 0)
    future = len(weeks)
    origins = [t for t in range(LAGS, future) if valid[t - LAGS:t + 1].all()]
    if len(origins) < CAL_WEEKS + TEST_WEEKS + 1 or not valid[-LAGS:].all():
        raise ValueError("Need enough complete historical folds and 28 recent observed days.")
    tune = origins[:-(CAL_WEEKS + TEST_WEEKS)]
    decay, adjustment = choose_model(weeks, tune)

    def start(t):
        return first + timedelta(days=offset + 7 * t)

    def window(t):
        return {"start": start(t).isoformat(), "end": (start(t + 1) - timedelta(days=1)).isoformat()}

    calibration, tests = [], []
    surprise = np.full(len(cells), "unavailable", dtype=object)
    for t in origins[len(tune):] + [future]:
        history = weeks[t - LAGS:t]
        active = history.sum(axis=0) > 0
        pred = predict(history, decay, adjustment)[active]
        if len(calibration) >= CAL_WEEKS:
            lo, hi = bands(calibration[-CAL_WEEKS:], pred)
        if t == future:
            break
        actual = weeks[t, active]
        if len(calibration) >= CAL_WEEKS:
            metrics = score(actual, pred, history[-1, active], lo, hi)
            metrics["outsideTotal"] = int(weeks[t, ~active].sum())
            tests.append({**window(t), **metrics})
            if t == future - 1:
                surprise[~active] = "new"
                surprise[active] = np.where(actual > hi, "high", np.where(actual < lo, "low", "within"))
        # The current outcome can influence only subsequent intervals.
        calibration.append(np.array([pred, actual]))

    n = sum(m["n"] for m in tests)
    validation = {
        "weeks": len(tests), "n": n, "baseline": "Repeat previous 7 days",
        "start": tests[0]["start"], "end": tests[-1]["end"], "byWeek": tests,
    }
    for key in ("top10Recall", "baselineTop10Recall"):
        validation[key] = sum(m[key] for m in tests) / len(tests)
    for key in ("actualTotal", "outsideTotal"):
        validation[key] = sum(m[key] for m in tests)
    for key in ("mae", "baselineMae", "coverage", "meanWidth"):
        validation[key] = sum(m[key] * m["n"] for m in tests) / n

    active_indices = np.flatnonzero(active)
    days = (daily[-7 * LAGS:] > 0).sum(axis=0)
    results = []
    for j in np.argsort(-pred, kind="stable"):
        i = active_indices[j]
        cell = h3.int_to_str(int(cells[i]))
        lat, lon = h3.cell_to_latlng(cell)
        results.append({
            "cell": cell, "lat": round(lat, 6), "lon": round(lon, 6),
            "pred": round(float(pred[j]), 2), "lo": int(lo[j]), "hi": int(hi[j]),
            "last": int(history[-1, i]), "days": int(days[i]),
            "history": history[:, i].tolist(), "surprise": surprise[i],
        })
    return {
        "asOf": (start(future) - timedelta(days=1)).isoformat(), **window(future),
        "model": "Volume-adjusted exponential smoothing",
        "decay": decay, "volumeAdjustment": adjustment, "tuningWeeks": len(tune),
        "targetCoverage": COVERAGE, "calibrationWeeks": CAL_WEEKS,
        "missingDays": int((counts == 0).sum()), "lowDays": int(((counts > 0) & ~ok).sum()),
        "validation": validation, "cells": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DATA / "gsm.duckdb")
    parser.add_argument("--out", type=Path, default=DATA / "forecast.json")
    args = parser.parse_args()
    with duckdb.connect(str(args.db), read_only=True) as con:
        panel = read_panel(con)
    result = fit(*panel)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    tmp = args.out.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(result, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(args.out)
    print(json.dumps({**result, "cells": len(result["cells"])}, indent=2))


if __name__ == "__main__":
    main()
