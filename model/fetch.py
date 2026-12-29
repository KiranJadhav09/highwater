"""Download daily river flow (USGS) and weather (Open-Meteo) once, and keep it in data/raw."""

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).parent.parent
RAW = ROOT / "data/raw"
USGS = "https://api.waterdata.usgs.gov/ogcapi/v0/collections"
START, END = "2006-01-01", "2025-12-31"
TEST_START = "2024-01-01"  # archived forecasts begin here


def get(url: str, **params) -> dict:
    full = f"{url}?{urllib.parse.urlencode(params)}" if params else url
    for attempt in range(4):
        try:
            with urllib.request.urlopen(full, timeout=90) as reply:
                return json.load(reply)
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 3:
                raise SystemExit(f"Could not download {url}: {error}") from error
            time.sleep(5 * 3**attempt)


def flow(site: str) -> dict:
    """{day: cubic feet per second}, following the pages of the USGS service."""
    page = get(
        f"{USGS}/daily/items", f="json", monitoring_location_id=f"USGS-{site}",
        parameter_code="00060", statistic_id="00003", time=f"{START}/{END}",
        properties="time,value", skipGeometry="true", limit=10000,
    )  # fmt: skip
    out = {}
    while True:
        for item in page["features"]:
            p = item["properties"]
            if p["value"] is not None:
                out[p["time"][:10]] = float(p["value"])
        following = [x["href"] for x in page.get("links", []) if x["rel"] == "next"]
        if not following or not page["features"]:
            return out
        page = get(following[0])


def rain_forecasts(lat: float, lon: float) -> dict:
    """Rain that was forecast one and two days ahead, as issued at the time, in mm per day."""
    names = ["precipitation_previous_day1", "precipitation_previous_day2"]
    hourly = get(
        "https://previous-runs-api.open-meteo.com/v1/forecast", latitude=lat, longitude=lon,
        start_date=TEST_START, end_date=END, hourly=",".join(names), timezone="auto",
    )["hourly"]  # fmt: skip
    out = {}
    for lead, name in enumerate(names, 1):
        days = {}
        for hour, mm in zip(hourly["time"], hourly[name], strict=True):
            days.setdefault(hour[:10], []).append(mm)
        out[str(lead)] = {d: round(sum(v), 2) for d, v in days.items() if None not in v}
    return out


def one(river: dict) -> str:
    path = RAW / f"{river['id']}.json"
    if path.exists() and "forecast" in json.loads(path.read_text()):
        return f"{river['name']}: already here"
    where = get(f"{USGS}/monitoring-locations/items/USGS-{river['id']}", f="json")
    lon, lat = where["geometry"]["coordinates"][:2]
    weather = get(
        "https://archive-api.open-meteo.com/v1/archive", latitude=round(lat, 4),
        longitude=round(lon, 4), start_date=START, end_date=END,
        daily="precipitation_sum,temperature_2m_mean", timezone="auto",
    )["daily"]  # fmt: skip
    days = flow(river["id"])
    data = {
        "lat": round(lat, 4), "lon": round(lon, 4), "flow": days, "weather": weather,
        "forecast": rain_forecasts(round(lat, 4), round(lon, 4)),
    }  # fmt: skip
    path.write_text(json.dumps(data))
    return f"{river['name']}: {len(days)} days of flow"


if __name__ == "__main__":
    RAW.mkdir(parents=True, exist_ok=True)
    rivers = json.loads((ROOT / "model/rivers.json").read_text())
    with ThreadPoolExecutor(3) as pool:
        for line in pool.map(one, rivers):
            print(line, flush=True)
