"""Build one row per river and day. A row uses only what was known at the end of that day."""

import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).parent.parent
RAW = ROOT / "data/raw"
TRAIN = ("2006-01-01", "2018-12-31")
TUNE = ("2019-01-01", "2023-12-31")
TEST = ("2024-01-01", "2025-12-31")
HIGH = 0.98  # "high water": the flow a river passed on 2% of training days

# The service in app/ builds the same list, and app/tests/parity.json checks that they agree.
FEATURES = [
    "level", "level_change_1d", "level_change_3d", "rain_next_1d", "rain_next_2d", "rain_today",
    "rain_3d", "rain_7d", "rain_30d", "temp_today", "season_sin", "season_cos",
    "rain_on_high_river", "rain_on_wet_ground",
]  # fmt: skip


def rivers() -> list[dict]:
    return json.loads((ROOT / "model/rivers.json").read_text())


def features(flow: pd.Series, rain: pd.Series, temp: pd.Series, next1, next2, scale: dict):
    """All series share one daily index. next1 and next2 are rain for the next two days.

    Rain is measured against what is heavy for that river, as 40 mm means more in some places.
    """
    level = np.log((flow + 1) / (scale["high"] + 1))
    angle = 2 * np.pi * flow.index.day_of_year / 365.25
    heavy, both, month = scale["rain_3d"], next1 + next2, rain.rolling(30).sum()
    return pd.DataFrame(
        {
            "level": level,
            "level_change_1d": level.diff(),
            "level_change_3d": level.diff(3),
            "rain_next_1d": next1 / heavy,
            "rain_next_2d": both / heavy,
            "rain_today": rain / heavy,
            "rain_3d": rain.rolling(3).sum() / heavy,
            "rain_7d": rain.rolling(7).sum() / heavy,
            "rain_30d": month / scale["rain_30d"],
            "temp_today": temp,
            "season_sin": np.sin(angle),
            "season_cos": np.cos(angle),
            "rain_on_high_river": both / heavy * level,
            "rain_on_wet_ground": both / heavy * month / scale["rain_30d"],
        },
        index=flow.index,
    )[FEATURES]


def load(river: dict) -> tuple[pd.DataFrame, dict]:
    raw = json.loads((RAW / f"{river['id']}.json").read_text())
    w = raw["weather"]
    index = pd.to_datetime(w["time"])
    rain = pd.Series(w["precipitation_sum"], index, dtype=float)
    temp = pd.Series(w["temperature_2m_mean"], index, dtype=float)
    flow = pd.Series(raw["flow"], dtype=float)
    flow.index = pd.to_datetime(flow.index)
    flow = flow.reindex(index)
    first, last = TRAIN
    scale = {
        "high": float(flow[first:last].quantile(HIGH)),
        "rain_3d": float(rain.rolling(3).sum()[first:last].quantile(HIGH)),
        "rain_30d": float(rain.rolling(30).sum()[first:last].quantile(HIGH)),
    }
    high = scale["high"]

    # Training rows use the rain that fell. Test rows use the rain that was forecast at the time.
    real1, real2 = rain.shift(-1), rain.shift(-2)
    said = {k: pd.Series(v, dtype=float) for k, v in raw["forecast"].items()}
    for series in said.values():
        series.index = pd.to_datetime(series.index)
    said1, said2 = said["1"].reindex(index).shift(-1), said["2"].reindex(index).shift(-2)
    test = index >= TEST[0]
    table = features(
        flow, rain, temp, real1.where(~test, said1), real2.where(~test, said2), scale
    )  # fmt: skip
    ahead = pd.concat([flow.shift(-1), flow.shift(-2)], axis=1)
    table["y"] = (ahead.max(axis=1) > high).astype(int)
    table["river"], table["flow"] = river["id"], flow
    table["rise"] = (flow.shift(-1) > high).astype(int)  # the river goes high the next day
    # Only days when the river is not already high: the question is whether it will rise.
    keep = (flow <= high) & ahead.notna().all(axis=1)
    return table[keep].dropna(), scale


def split(table: pd.DataFrame, years: tuple[str, str]) -> pd.DataFrame:
    # Leave out the last two days, whose answer lies in the next period.
    end = pd.Timestamp(years[1]) - pd.Timedelta(days=2)
    return table[(table.index >= years[0]) & (table.index <= end)]
