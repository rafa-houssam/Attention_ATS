from datetime import date
import json

import duckdb
import h3
import numpy as np
import pytest

from forecast import bands, fit, observed_days, predict, read_panel


def history():
    rng = np.random.default_rng(21)
    cells = [h3.str_to_int(h3.latlng_to_cell(35, i / 2, 5)) for i in range(12)]
    daily = rng.poisson(np.arange(1, 13), (7 * 32, 12))
    return date(2023, 1, 1), daily.sum(axis=1), np.array(cells), daily


def test_start_filter_and_missing_report_day():
    with duckdb.connect() as con:
        con.execute("""
            CREATE TABLE source_days(day DATE, n INT);
            INSERT INTO source_days VALUES ('1970-01-01', 4), ('1970-01-03', 1);
            CREATE TABLE events(ts BIGINT, cell5 BIGINT, kind VARCHAR);
            INSERT INTO events VALUES
              (0, 123, 'local'), (1, 123, 'suspect'), (2, NULL, 'unknown'),
              (86399, 123, 'unknown'), (172800, 456, 'moving');
        """)
        first, counts, cells, daily = read_panel(con)
    assert first == date(1970, 1, 1)
    assert counts.tolist() == [4, 0, 1]
    assert cells.tolist() == [123, 456]
    assert daily.tolist() == [[2, 0], [0, 0], [0, 1]]


def test_reporting_dips_and_gaps_are_not_silent_zeros():
    counts = np.tile([100, 100, 100, 100, 100, 5, 20], 10)
    counts[28] = 0
    counts[29] = 3
    assert np.flatnonzero(~observed_days(counts)).tolist() == [28, 29]
    after_gap = np.r_[counts, np.zeros(9 * 7), 1]
    assert not observed_days(after_gap)[-1]
    first, counts, cells, daily = history()
    counts[7 * 5] = 0
    result = fit(first, counts, cells, daily)
    # One missing week rules out itself and the next four model windows.
    assert result["tuningWeeks"] == 32 - 4 - 8 - 4 - 5
    counts[-1] = 0
    with pytest.raises(ValueError, match="28 recent"):
        fit(first, counts, cells, daily)


def test_decay_and_volume_adjustment():
    lags = np.array([[20, 80], [40, 60], [60, 40], [160, 40]])
    np.testing.assert_allclose(predict(lags, 0, 0), [160, 40])
    np.testing.assert_allclose(predict(lags, 1, 0), [70, 55])
    np.testing.assert_allclose(predict(lags, 1, 1), [100, 100])


def test_unseen_cells_and_late_spike_cannot_leak():
    first, counts, cells, daily = history()
    daily[:-7, -1] = 0
    before = fit(first, counts, cells, daily)
    daily[-7:, -1] = 10_000
    after = fit(first, counts, cells, daily)
    # The new cell enters the future ranking only after its first recorded week.
    for key in ("mae", "baselineMae", "n", "actualTotal", "coverage", "meanWidth", "top10Recall"):
        assert before["validation"][key] == after["validation"][key]
    assert after["validation"]["outsideTotal"] == 70_000
    assert after["cells"][0]["surprise"] == "new"
    assert after["cells"][0]["days"] == 7
    daily[-7:, 0] = 9000
    spike = fit(first, counts, cells, daily)
    assert after["decay"] == spike["decay"]
    assert after["volumeAdjustment"] == spike["volumeAdjustment"]
    assert after["validation"]["byWeek"][:-1] == spike["validation"]["byWeek"][:-1]
    assert after["validation"]["mae"] < spike["validation"]["mae"]
    assert next(c for c in spike["cells"] if c["cell"] == h3.int_to_str(int(cells[0])))["surprise"] == "high"


def test_bands_and_output_contract():
    calibration = [np.array([[4, 9], [4, 9]]) for _ in range(8)]
    lo, hi = bands(calibration, np.array([0, 4, 9]))
    assert lo.tolist() == hi.tolist() == [0, 4, 9]
    result = fit(*history())
    json.dumps(result, allow_nan=False)
    assert result["start"] == "2023-08-13" and result["end"] == "2023-08-19"
    assert result["validation"]["end"] == result["asOf"]
    assert result["validation"]["n"] == 4 * 12
    items = result["cells"]
    assert items == sorted(items, key=lambda x: -x["pred"])
    assert all(0 <= c["lo"] <= c["hi"] and c["last"] == c["history"][-1] for c in items)
