import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { makeApi } from "../server/api.ts";
import { RIVERS } from "../server/model.ts";
import { cached, fetchReport, outlook, type Report, type Weather } from "../server/outlook.ts";

const NOW = new Date("2026-03-20T15:00:00Z");
const river = RIVERS[0]!;
const day = (offset: number) => new Date(Date.UTC(2026, 2, 19 + offset)).toISOString().slice(0, 10);

function weather(change: Partial<Record<number, number | null>> = {}): Weather {
  const days = Array.from({ length: 44 }, (_, i) => i - 40);
  return {
    time: days.map(day),
    precipitation_sum: days.map((d) => (d in change ? change[d]! : 1)),
    temperature_2m_mean: days.map(() => 10),
  };
}
const flow = (last = 0, value = 100) => new Map([-3, -2, -1, 0].map((d) => [day(d + last), value]));

test("heavy forecast rain on a raised river gives a warning, and no rain does not", () => {
  const raised = flow(0, river.high * 0.7);
  assert.equal(outlook(river, raised, weather({ 1: 90, 2: 60 }), NOW).status, "rise");
  assert.equal(outlook(river, raised, weather({ 1: 0, 2: 0 }), NOW).status, "quiet");
});

test("a river above high water is reported as high, without a rating", () => {
  const got = outlook(river, flow(0, river.high + 1), weather(), NOW);
  assert.equal(got.status, "high");
  assert.equal(got.rating, undefined);
});

test("missing or old readings give no outlook, never a guess", () => {
  assert.equal(outlook(river, new Map(), weather(), NOW).status, "no-data");
  assert.equal(outlook(river, flow(-5), weather(), NOW).status, "no-data");
  assert.equal(outlook(river, flow(), weather({ [-10]: null }), NOW).status, "no-data");
  const gap = flow();
  gap.delete(day(-1));
  assert.equal(outlook(river, gap, weather(), NOW).status, "no-data");
});

afterEach(() => mock.restoreAll());

test("gauge error codes are not read as flow", async () => {
  mock.method(globalThis, "fetch", async (url: string) =>
    Response.json(
      url.includes("usgs")
        ? {
            features: [...flow()].map(([time]) => ({
              properties: { monitoring_location_id: `USGS-${river.id}`, time, value: "-999999" },
            })),
          }
        : RIVERS.map(() => ({ daily: weather() })),
    ),
  );
  const report = await fetchReport(NOW);
  assert.equal(report.rivers.length, RIVERS.length);
  assert.equal(report.rivers[0]!.status, "no-data");
});

const good: Report = { madeAt: "x", stale: false, rivers: [] };

test("the public services are asked once an hour, even by many visitors at once", async () => {
  let calls = 0;
  let time = 0;
  const get = cached(async () => (calls++, good), () => time);
  await Promise.all(Array.from({ length: 50 }, get));
  assert.equal(calls, 1);
  time = 3_600_001;
  await get();
  assert.equal(calls, 2);
});

test("if a refresh fails, the last good report is kept and marked", async () => {
  mock.method(console, "error", () => {});
  let time = 0;
  let broken = false;
  const get = cached(async () => {
    if (broken) throw new Error("down");
    return good;
  }, () => time);
  assert.equal((await get()).stale, false);
  broken = true;
  time = 3_600_001;
  assert.equal((await get()).stale, true);
  broken = false;
  time += 60_001;
  assert.equal((await get()).stale, false);
});

test("the API answers clearly when nothing works", async () => {
  const api = makeApi(async () => {
    throw new Error("secret detail");
  });
  const call = (path: string, method = "GET") => api(new Request(`http://x${path}`, { method }));
  const failed = await call("/api/outlook");
  assert.equal(failed.status, 503);
  assert.ok(!(await failed.text()).includes("secret"));
  assert.equal((await call("/api/health")).status, 200);
  assert.equal((await call("/api/other")).status, 404);
  assert.equal((await call("/api/outlook", "POST")).status, 405);
});
