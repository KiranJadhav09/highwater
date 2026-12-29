import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Outlook, Report, Status } from "../server/outlook.ts";
import { Chart } from "./Chart.tsx";
import "./style.css";

const LABEL: Partial<Record<Status, string>> = { high: "High now", "no-data": "No recent data" };
const ORDER: Status[] = ["high", "rise", "quiet", "no-data"];
const REPO = "https://github.com/KiranJadhav09/highwater";

const date = (day: string) =>
  new Date(day).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });

function Details({ river }: { river: Outlook }) {
  const largest = Math.max(1, ...(river.reasons ?? []).map((r) => Math.abs(r.effect)));
  return (
    <section className="details" aria-live="polite">
      <h2>{river.name}</h2>
      <p className="soft">{river.place}</p>
      <p className="headline">
        {river.status === "high" && "This river is already above high water."}
        {river.status === "no-data" && "The gauge has sent no complete readings lately, so there is no outlook."}
        {river.rating && (
          <>
            <strong>{river.rating[0]!.toUpperCase() + river.rating.slice(1)}</strong> to pass high water by{" "}
            {date(river.recent.at(-1)!.day)}
          </>
        )}
      </p>
      {river.record && (
        <p className="soft">
          Track record: in 2024 and 2025, rivers rated “{river.rating}” passed high water on {river.record.rose} of{" "}
          {river.record.days.toLocaleString("en")} days.
        </p>
      )}
      <Chart river={river} />
      {river.reasons && (
        <>
          <h3>What moves the rating</h3>
          <ul className="reasons">
            {river.reasons.map(({ reason, effect }) => (
              <li key={reason}>
                <span>{reason}</span>
                <span className="track">
                  <span
                    className={effect > 0 ? "up" : "down"}
                    style={{ width: `${(50 * Math.abs(effect)) / largest}%` }}
                  />
                </span>
                <span>{effect > 0 ? "raises it" : "lowers it"}</span>
              </li>
            ))}
          </ul>
          <p className="soft">Compared with an average day across all 11 rivers.</p>
        </>
      )}
    </section>
  );
}

function App() {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<string>();

  useEffect(() => {
    fetch("/api/outlook")
      .then(async (reply) => {
        const body = await reply.json();
        if (!reply.ok) throw new Error(body.error);
        setReport(body);
      })
      .catch((e: Error) => setError(e.message || "The outlook could not be loaded."));
  }, []);

  const rivers = report?.rivers.toSorted(
    (a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (b.score ?? 0) - (a.score ?? 0),
  );
  const pick = (id: string) => {
    setPicked(id);
    // On a phone the details sit below the list.
    if (matchMedia("(max-width: 860px)").matches) document.querySelector(".details")?.scrollIntoView();
  };
  const river = rivers?.find((r) => r.id === picked) ?? rivers?.[0];
  return (
    <>
      <header>
        <p className="brand">Highwater</p>
        <h1>Which rivers may rise next?</h1>
        <p>
          A two-day outlook for 11 US rivers, from live gauges and rain forecasts. In 2024 and 2025 it would have warned
          of 76 of 81 rises, with about 9 false alarm days per river each year.
        </p>
      </header>
      <main>
        {error && <p role="alert">{error}</p>}
        {!error && !rivers && <p>Reading the gauges…</p>}
        {report?.stale && <p role="alert">A data service is not answering. This is the last good outlook.</p>}
        {rivers && river && (
          <div className="columns">
            <nav aria-label="Rivers">
              {rivers.map((r) => (
                <button key={r.id} aria-pressed={r.id === river.id} onClick={() => pick(r.id)}>
                  <span>
                    <b>{r.name}</b>
                    <small>{r.place}</small>
                  </span>
                  <span className={`tag ${r.status}`}>
                    {r.rating ? r.rating[0]!.toUpperCase() + r.rating.slice(1) : LABEL[r.status]}
                  </span>
                </button>
              ))}
            </nav>
            <Details river={river} />
          </div>
        )}
      </main>
      <footer>
        <p>
          <b>A demonstration, not an official warning.</b> For real flood warnings use{" "}
          <a href="https://www.weather.gov">weather.gov</a>. “High water” is the flow a river passed on 2% of days from
          2006 to 2018. It is not the official flood stage.
        </p>
        <p>
          {river?.asOf && <>River readings to {date(river.asOf)}. </>}
          River data: <a href="https://api.waterdata.usgs.gov">US Geological Survey</a>, provisional. Weather:{" "}
          <a href="https://open-meteo.com">Open-Meteo</a> (CC BY 4.0). <a href={REPO}>Code</a> ·{" "}
          <a href={`${REPO}/issues/new`}>Tell me what is wrong or missing</a>
        </p>
      </footer>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
