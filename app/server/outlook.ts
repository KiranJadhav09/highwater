// Fetch the latest river and weather readings and turn them into an outlook for each river.
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { CUT, features, rate, reasons, RIVERS, score, type Rating, type River } from "./model.ts";

// Node gives each address 250 ms to connect, which is too short for a server on another continent.
setDefaultAutoSelectFamilyAttemptTimeout(3000);

const DAY = 86_400_000;
const MAX_AGE_DAYS = 3; // older river readings are not good enough to warn from

export type Status = "high" | "rise" | "quiet" | "no-data";
export interface Outlook {
  id: string;
  name: string;
  place: string;
  status: Status;
  asOf?: string;
  flow?: number;
  high: number;
  score?: number; // for sorting only
  rating?: Rating;
  record?: { days: number; rose: number };
  reasons?: { reason: string; effect: number }[];
  recent: { day: string; flow: number | null; rain: number | null; forecast: boolean }[];
}
export interface Report {
  madeAt: string;
  stale: boolean;
  rivers: Outlook[];
}

export interface Weather {
  time: string[];
  precipitation_sum: (number | null)[];
  temperature_2m_mean: (number | null)[];
}
type Flow = Map<string, number>;

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const shift = (day: string, days: number) => iso(Date.parse(day) + days * DAY);

export function outlook(river: River, flow: Flow, weather: Weather, now: Date): Outlook {
  const rain = new Map(weather.time.map((d, i) => [d, weather.precipitation_sum[i] ?? null]));
  const temp = new Map(weather.time.map((d, i) => [d, weather.temperature_2m_mean[i] ?? null]));
  const last = [...flow.keys()].sort().at(-1);
  const end = last ?? iso(now.getTime());
  const recent = Array.from({ length: 16 }, (_, i) => {
    const day = shift(end, i - 13);
    return { day, flow: flow.get(day) ?? null, rain: rain.get(day) ?? null, forecast: i > 13 };
  });
  const base = { id: river.id, name: river.name, place: river.place, high: river.high, recent };
  if (!last || now.getTime() - Date.parse(last) > (MAX_AGE_DAYS + 1) * DAY) return { ...base, status: "no-data" };

  const today = flow.get(last)!;
  const known = { ...base, asOf: last, flow: today };
  if (today > river.high) return { ...known, status: "high" };

  const flows = [-3, -2, -1, 0].map((d) => flow.get(shift(last, d)));
  const rains = Array.from({ length: 32 }, (_, i) => rain.get(shift(last, i - 29)) ?? null);
  const warmth = temp.get(last) ?? null;
  // Never fill a gap with a guess: a missing reading means no outlook.
  if (flows.includes(undefined) || rains.includes(null) || warmth === null) return { ...known, status: "no-data" };

  const x = features(
    { flow: flows as number[], rain: rains as number[], temp: warmth, day: new Date(last) },
    river,
  );
  const p = score(x);
  const { rating, ...record } = rate(p);
  return { ...known, status: p >= CUT ? "rise" : "quiet", score: p, rating, record, reasons: reasons(x) };
}

async function getJson<T>(url: string, params: Record<string, string>): Promise<T> {
  const reply = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(20_000) });
  if (!reply.ok) throw new Error(`${new URL(url).hostname} answered ${reply.status}`);
  return (await reply.json()) as T;
}

interface UsgsPage {
  features: { properties: { monitoring_location_id: string; time: string; value: string | null } }[];
}

export async function fetchReport(now = new Date()): Promise<Report> {
  const [usgs, weather] = await Promise.all([
    getJson<UsgsPage>("https://api.waterdata.usgs.gov/ogcapi/v0/collections/daily/items", {
      f: "json",
      monitoring_location_id: RIVERS.map((r) => `USGS-${r.id}`).join(","),
      parameter_code: "00060",
      statistic_id: "00003",
      time: `${iso(now.getTime() - 20 * DAY)}/${iso(now.getTime())}`,
      skipGeometry: "true",
      limit: "1000",
    }),
    getJson<{ daily: Weather }[]>("https://api.open-meteo.com/v1/forecast", {
      latitude: RIVERS.map((r) => r.lat).join(","),
      longitude: RIVERS.map((r) => r.lon).join(","),
      daily: "precipitation_sum,temperature_2m_mean",
      past_days: "40",
      forecast_days: "4",
      timezone: "auto",
    }),
  ]);
  const flows = new Map<string, Flow>(RIVERS.map((r) => [r.id, new Map()]));
  for (const { properties: p } of usgs.features) {
    const value = Number(p.value);
    // Some gauges send large negative codes, for example when ice blocks the reading.
    if (p.value !== null && Number.isFinite(value) && value >= 0)
      flows.get(p.monitoring_location_id.replace("USGS-", ""))?.set(p.time.slice(0, 10), value);
  }
  return {
    madeAt: now.toISOString(),
    stale: false,
    rivers: RIVERS.map((r, i) => outlook(r, flows.get(r.id)!, weather[i]!.daily, now)),
  };
}

/** Ask the public services at most once an hour, and keep the last good report if they fail. */
export function cached(load: () => Promise<Report>, clock = Date.now, keep = 3_600_000, retry = 60_000) {
  let good: Report | undefined;
  let next = 0;
  let running: Promise<Report> | undefined;
  return (): Promise<Report> => {
    if (good && clock() < next) return Promise.resolve(good);
    running ??= load()
      .then((report) => {
        next = clock() + keep;
        return (good = report);
      })
      .catch((error: unknown) => {
        console.error("refresh failed:", error instanceof Error ? error.message : error);
        next = clock() + retry;
        if (!good) throw error;
        return (good = { ...good, stale: true });
      })
      .finally(() => (running = undefined));
    return running;
  };
}
