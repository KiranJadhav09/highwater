import assert from "node:assert/strict";
import { test } from "node:test";
import { CUT, features, rate, reasons, RIVERS, score } from "../server/model.ts";
import cases from "./parity.json" with { type: "json" };

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

test(`TypeScript and Python agree on ${cases.length} real days, from raw readings to the final score`, () => {
  assert.ok(cases.length > 200);
  for (const c of cases) {
    const river = RIVERS.find((r) => r.id === c.river)!;
    const x = features({ ...c.series, day: new Date(c.day) }, river);
    x.forEach((v, i) => assert.ok(near(v, c.x[i]!), `${c.river} ${c.day} feature ${i}: ${v} is not ${c.x[i]}`));
    assert.ok(near(score(x), c.p));
  }
});

test("the reasons add up to the score", () => {
  const { x } = cases[0]!;
  const total = reasons(x).reduce((sum, r) => sum + r.effect, 0);
  const p = score(x);
  const average = score(x.map(() => 0)); // any two points share the same constant
  const shift = reasons(x.map(() => 0)).reduce((sum, r) => sum + r.effect, 0);
  assert.ok(near(Math.log(p / (1 - p)) - total, Math.log(average / (1 - average)) - shift));
});

test("a wrong number of days is refused", () => {
  assert.throws(() => features({ flow: [1], rain: [], temp: 0, day: new Date() }, RIVERS[0]!));
});

test("a warning starts exactly where the rating becomes possible", () => {
  assert.equal(rate(CUT).rating, "possible");
  assert.equal(rate(CUT - 1e-9).rating, "unlikely");
  assert.equal(rate(0).rating, "very unlikely");
  assert.equal(rate(1).rating, "likely");
});
