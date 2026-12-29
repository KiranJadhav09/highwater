"""Train on 2006-2018, choose settings on 2019-2023, and save the model for the service.

Usage: train.py          train and score on the tuning years
       train.py --test   also open the 2024-2025 test. Do this once.
"""

import json
import sys

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from data import FEATURES, RAW, ROOT, TEST, TRAIN, TUNE, load, rivers, split


def counts(y, warn) -> dict:
    y, warn = np.asarray(y, bool), np.asarray(warn, bool)
    hit, false, missed = (y & warn).sum(), (~y & warn).sum(), (y & ~warn).sum()
    return {
        "hits": int(hit),
        "false_alarms": int(false),
        "missed": int(missed),
        "caught": round(float(hit / (hit + missed)), 3),
        "alarms_that_were_right": round(float(hit / max(hit + false, 1)), 3),
        "csi": round(float(hit / (hit + false + missed)), 3),
    }


def best_cut(y, score) -> float:
    """The cut with the best critical success index, the usual score for rare weather events."""
    cuts = np.unique(np.quantile(score, np.linspace(0.9, 0.9995, 300)))
    return float(max(cuts, key=lambda c: counts(y, score >= c)["csi"]))


def report(y, score, cut) -> dict:
    return {"average_precision": round(float(average_precision_score(y, score)), 3)} | counts(
        y, score >= cut
    )


def rises(table, warn) -> dict:
    """The planner's view: was each rise above high water warned of, on either of the two days?"""
    caught = total = 0
    for _, part in table.assign(warn=warn).groupby("river"):
        for day in part.index[part["rise"] == 1]:
            total += 1
            caught += bool(part["warn"].reindex([day, day - pd.Timedelta(days=1)]).any())
    years = (table.index.max() - table.index.min()).days / 365.25 * table["river"].nunique()
    false = int((np.asarray(warn) & (table["y"] == 0).to_numpy()).sum())
    return {
        "rises": total,
        "warned": caught,
        "false_alarm_days_per_river_per_year": round(false / years, 1),
    }


def export(pipe, cut, scales) -> dict:
    """Plain numbers, so the TypeScript service needs no Python."""
    scaler, model = pipe[0], pipe[1]
    return {
        "features": FEATURES,
        "mean": scaler.mean_.tolist(),
        "spread": scaler.scale_.tolist(),
        "weights": model.coef_[0].tolist(),
        "base": float(model.intercept_[0]),
        "cut": cut,
        "rivers": [river | scales[river["id"]] for river in rivers()],
    }


def record(y, score, cut) -> list[dict]:
    """How often rivers really rose at each rating, on the test years.

    The raw score is too sure of itself with real forecasts: above 0.8 it was right about half
    the time. The app therefore shows this record and never the score.
    """
    y, score, edges = np.asarray(y), np.asarray(score), [0, 0.05, cut, 0.8, 1.01]
    out = []
    for low, high in zip(edges, edges[1:], strict=False):
        here = (score >= low) & (score < high)
        out.append({"from": low, "days": int(here.sum()), "rose": int(y[here].sum())})
    return out


def series(raw: dict, day: pd.Timestamp) -> dict:
    """The raw readings behind one row, so the service's own feature code can be checked too."""
    w = raw["weather"]
    at = w["time"].index(str(day.date()))
    flow_days = [str((day - pd.Timedelta(days=d)).date()) for d in (3, 2, 1, 0)]
    return {
        "flow": [raw["flow"][d] for d in flow_days],
        "rain": w["precipitation_sum"][at - 29 : at + 3],
        "temp": w["temperature_2m_mean"][at],
    }


def main() -> None:
    tables, scales = [], {}
    for river in rivers():
        table, scales[river["id"]] = load(river)
        river_raw = json.loads((RAW / f"{river['id']}.json").read_text())
        scales[river["id"]] |= {"lat": river_raw["lat"], "lon": river_raw["lon"]}
        tables.append(table)
    rows = pd.concat(tables)
    train, tune, test = (split(rows, years) for years in (TRAIN, TUNE, TEST))
    tree = HistGradientBoostingClassifier(
        learning_rate=0.05, max_iter=150, max_leaf_nodes=8, min_samples_leaf=60,
        l2_regularization=5, early_stopping=False, random_state=0,
    )  # fmt: skip
    line = make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000))
    models = {}
    for name, m in {"logistic_regression": line, "boosted_trees": tree}.items():
        m.fit(train[FEATURES].to_numpy(), train["y"])
        models[name] = lambda t, m=m: m.predict_proba(t[FEATURES].to_numpy())[:, 1]
    models["rain_only"] = lambda t: t["rain_next_2d"].to_numpy()
    models["river_level_only"] = lambda t: t["level"].to_numpy()

    cuts = {name: best_cut(tune["y"], score(tune)) for name, score in models.items()}
    out = {
        "rows": {"train": len(train), "tune": len(tune), "test": len(test)},
        "tune": {n: report(tune["y"], s(tune), cuts[n]) for n, s in models.items()},
    }
    print(json.dumps(out, indent=1))
    (ROOT / "app/server").mkdir(parents=True, exist_ok=True)
    saved = export(line, cuts["logistic_regression"], scales)
    saved["record"] = record(
        test["y"], models["logistic_regression"](test), cuts["logistic_regression"]
    )
    (ROOT / "app/server/model.json").write_text(json.dumps(saved, indent=1) + "\n")

    chosen, _cut = models["logistic_regression"], cuts["logistic_regression"]
    sample = pd.concat([tune[tune["y"] == 1].head(150), tune[tune["y"] == 0].iloc[::200]])
    raw = {r["id"]: json.loads((RAW / f"{r['id']}.json").read_text()) for r in rivers()}
    check = [
        {
            "river": row["river"],
            "day": str(day.date()),
            "series": series(raw[row["river"]], day),
            "x": row[FEATURES].astype(float).tolist(),
            "p": float(p),
        }
        for (day, row), p in zip(sample.iterrows(), chosen(sample), strict=True)
    ]
    (ROOT / "app/tests").mkdir(parents=True, exist_ok=True)
    (ROOT / "app/tests/parity.json").write_text(json.dumps(check) + "\n")

    if "--test" in sys.argv:
        out["test"] = {n: report(test["y"], s(test), cuts[n]) for n, s in models.items()}
        for n in models:
            out["test"][n] |= rises(test, models[n](test) >= cuts[n])
        out["test_by_river"] = {
            river["name"]: counts(
                part["y"], models["logistic_regression"](part) >= cuts["logistic_regression"]
            )
            for river in rivers()
            if (part := test[test["river"] == river["id"]])["y"].any()
        }
        print(json.dumps({k: v for k, v in out.items() if k.startswith("test")}, indent=1))
        (ROOT / "results/model.json").write_text(json.dumps(out, indent=2) + "\n")


if __name__ == "__main__":
    main()
