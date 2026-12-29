"""Checks that a row holds nothing that was unknown on its day. Uses made-up rivers, no download."""

import json

import numpy as np
import pandas as pd
import pytest
from train import counts, rises

import data


@pytest.fixture
def river(tmp_path, monkeypatch):
    days = pd.date_range(data.TRAIN[0], data.TEST[1])
    rng = np.random.default_rng(1)
    names = [str(d.date()) for d in days]
    raw = {
        "flow": dict(zip(names, (rng.gamma(1, 100, len(days))).tolist(), strict=True)),
        "weather": {
            "time": names,
            "precipitation_sum": rng.gamma(0.3, 10, len(days)).tolist(),
            "temperature_2m_mean": rng.normal(10, 5, len(days)).tolist(),
        },
        "forecast": {k: {d: 5.0 for d in names if d >= data.TEST[0]} for k in "12"},
    }
    monkeypatch.setattr(data, "RAW", tmp_path)

    def table(change=None):
        if change:
            change(raw)
        (tmp_path / "x.json").write_text(json.dumps(raw))
        return data.load({"id": "x"})

    return table


def test_later_readings_do_not_change_earlier_rows(river):
    before, scale = river()

    def alter(raw):
        for i, day in enumerate(raw["weather"]["time"]):
            if day > "2025-06-10":
                raw["flow"][day] = 1.0
                raw["weather"]["precipitation_sum"][i] = 99.0
                raw["weather"]["temperature_2m_mean"][i] = -50.0

    after, scale_after = river(alter)
    assert scale == scale_after
    old = before.loc["2024-01-05":"2025-06-08", data.FEATURES]
    pd.testing.assert_frame_equal(old, after.loc["2024-01-05":"2025-06-08", data.FEATURES])


def test_test_years_use_the_forecast_and_not_the_rain_that_fell(river):
    table, scale = river()
    assert np.allclose(table.loc[data.TEST[0] :, "rain_next_1d"], 5 / scale["rain_3d"])
    assert table.loc[: data.TUNE[1], "rain_next_1d"].nunique() > 100


def test_days_already_high_are_left_out(river):
    table, scale = river()
    assert (table["flow"] <= scale["high"]).all()


def test_periods_do_not_share_answers(river):
    table, _ = river()
    assert data.split(table, data.TRAIN).index.max() <= pd.Timestamp("2018-12-29")


def test_counts():
    got = counts([1, 1, 0, 0], [True, False, True, False])
    assert (got["hits"], got["missed"], got["false_alarms"]) == (1, 1, 1)
    assert got["csi"] == round(1 / 3, 3)


def test_a_rise_counts_as_warned_on_either_day():
    days = pd.date_range("2024-01-01", periods=6)
    table = pd.DataFrame({"river": "a", "rise": [0, 0, 1, 0, 0, 1], "y": [0, 1, 1, 0, 1, 1]}, days)
    got = rises(table, np.array([False, True, False, False, False, False]))
    assert (got["rises"], got["warned"]) == (2, 1)
