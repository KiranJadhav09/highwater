// The trained model, run in TypeScript. tests/parity.json holds Python's answers to compare with.
import saved from "./model.json" with { type: "json" };

export type River = (typeof saved.rivers)[number];
export const RIVERS: River[] = saved.rivers;
export const CUT = saved.cut;

/** One value per day, oldest first. The last flow value is "today"; rain runs two days further. */
export interface Series {
  flow: number[]; // 4 days, cubic feet per second
  rain: number[]; // 30 days up to today, then the 2 forecast days, in mm
  temp: number; // today's mean, °C
  day: Date; // today, UTC
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** The same 14 numbers, in the same order, as features() in model/data.py. */
export function features({ flow, rain, temp, day }: Series, river: River): number[] {
  if (flow.length !== 4 || rain.length !== 32) throw new Error("4 days of flow and 32 of rain are needed");
  const level = flow.map((f) => Math.log((f + 1) / (river.high + 1))) as [number, number, number, number];
  const past = rain.slice(0, 30);
  const [next1, next2] = rain.slice(30) as [number, number];
  const both = (next1 + next2) / river.rain_3d;
  const month = sum(past) / river.rain_30d;
  const dayOfYear = Math.round((day.getTime() - Date.UTC(day.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
  const angle = (2 * Math.PI * dayOfYear) / 365.25;
  return [
    level[3],
    level[3] - level[2],
    level[3] - level[0],
    next1 / river.rain_3d,
    both,
    past[29]! / river.rain_3d,
    sum(past.slice(-3)) / river.rain_3d,
    sum(past.slice(-7)) / river.rain_3d,
    month,
    temp,
    Math.sin(angle),
    Math.cos(angle),
    both * level[3],
    both * month,
  ];
}

const push = (x: number[]) => x.map((v, i) => ((v - saved.mean[i]!) / saved.spread[i]!) * saved.weights[i]!);

/** The raw score, 0 to 1. It is too sure of itself, so show rate() to people and not this. */
export function score(x: number[]): number {
  return 1 / (1 + Math.exp(-(saved.base + sum(push(x)))));
}

export type Rating = "very unlikely" | "unlikely" | "possible" | "likely";
const NAMES: Rating[] = ["very unlikely", "unlikely", "possible", "likely"];

/** The rating for a score, and how often rivers with that rating really rose in 2024-2025. */
export function rate(score: number): { rating: Rating; days: number; rose: number } {
  const i = saved.record.findLastIndex((r) => score >= r.from);
  const { days, rose } = saved.record[i]!;
  return { rating: NAMES[i]!, days, rose };
}

// Related inputs overlap, so their effects are only meaningful added together.
const GROUPS: [string, number[]][] = [
  ["Rain forecast for the next two days", [3, 4, 12, 13]],
  ["River level and how fast it is changing", [0, 1, 2]],
  ["Rain that has already fallen", [5, 6, 7, 8]],
  ["Season and temperature", [9, 10, 11]],
];

/** How far each group moves the score from an average day. Above 0 raises the chance. */
export function reasons(x: number[]): { reason: string; effect: number }[] {
  const each = push(x);
  return GROUPS.map(([reason, ids]) => ({ reason, effect: sum(ids.map((i) => each[i]!)) })).sort(
    (a, b) => Math.abs(b.effect) - Math.abs(a.effect),
  );
}
