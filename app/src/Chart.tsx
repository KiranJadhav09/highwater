import type { Outlook } from "../server/outlook.ts";

const W = 640;
const H = 250;
const LEFT = 8;
const FLOOR = 214;
const TOP = 26;

/** Flow as a line on a log scale, rain as bars, and the high-water mark. */
export function Chart({ river }: { river: Outlook }) {
  const step = (W - LEFT * 2) / river.recent.length;
  const x = (i: number) => LEFT + step * (i + 0.5);
  const flows = river.recent.flatMap((d) => (d.flow === null ? [] : [d.flow]));
  const low = Math.log(Math.min(river.high / 4, ...flows) + 1);
  const top = Math.log(Math.max(river.high, ...flows) * 1.25 + 1);
  const y = (flow: number) => FLOOR - ((Math.log(flow + 1) - low) / (top - low)) * (FLOOR - TOP);
  const wettest = Math.max(25, ...river.recent.map((d) => d.rain ?? 0));
  const line = river.recent
    .flatMap((d, i) => (d.flow === null ? [] : [`${x(i)},${y(d.flow)}`]))
    .join(" ");
  const summary = `Daily flow of ${river.name} over two weeks, with rain and a two-day rain forecast.`;
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary}>
        {river.recent.map((d, i) => {
          const height = ((d.rain ?? 0) / wettest) * 90;
          return (
            <g key={d.day}>
              <title>{`${d.day}: ${d.rain === null ? "no" : d.rain.toFixed(1)} mm rain${d.forecast ? " (forecast)" : ""}${d.flow === null ? "" : `, ${Math.round(d.flow)} cubic feet per second`}`}</title>
              <rect x={x(i) - step / 2} y={TOP} width={step} height={FLOOR - TOP} fill="transparent" />
              <rect className={d.forecast ? "rain next" : "rain"} x={x(i) - step * 0.32} y={FLOOR - height} width={step * 0.64} height={height} />
              {(i % 3 === 1 || i === 14) && i !== 13 && (
                <text x={x(i)} y={H - 14} textAnchor="middle">
                  {d.day.slice(8)}/{d.day.slice(5, 7)}
                </text>
              )}
            </g>
          );
        })}
        <line className="high" x1={LEFT} x2={W - LEFT} y1={y(river.high)} y2={y(river.high)} />
        <text x={LEFT} y={y(river.high) - 7}>
          High water
        </text>
        <polyline className="flow" points={line} />
      </svg>
      <figcaption>
        <i className="k flow" /> River flow <i className="k rain" /> Rain <i className="k next" /> Forecast rain
      </figcaption>
    </figure>
  );
}
