# Highwater

**Which rivers may rise next?** A two-day outlook for 11 US rivers, from live gauges and rain forecasts, with the reasons and the track record behind every rating.

**[Open the live site](https://highwater-xi.vercel.app)**

![Highwater showing a rating, two weeks of flow and rain, and what moves the rating](docs/images/home.png)

**The problem.** People who close roads, move equipment or check on campsites need a day or two of notice that a river will rise. Forecasts and gauges are public, but reading them together for many rivers is slow.

**A demonstration, not an official warning.** For real flood warnings use [weather.gov](https://www.weather.gov).

## Results
Tested once on 2024 and 2025, after the model was frozen, using the rain forecasts that were issued at the time and not the rain that later fell.

| | Highwater | Heavy-rain rule | River level only |
|---|---|---|---|
| Rises warned of, one or two days ahead | **76 of 81** | 59 of 81 | 41 of 81 |
| False alarm days per river per year | 8.7 | 8.8 | 15.1 |
| Critical success index (1 is perfect) | **0.36** | 0.23 | 0.11 |

All figures are in `results/model.json`.

## How it works
```mermaid
flowchart LR
    A[USGS river gauges] --> C[TypeScript service]
    B[Open-Meteo forecast] --> C
    C --> D[Rating, reasons, track record]
    D --> E[React app]
    subgraph Offline, in Python
      F[20 years of flow and rain] --> G[Train and test] --> H[model.json]
    end
    H --> C
```

| Part | Built with |
|---|---|
| App | React, TypeScript, Vite |
| Service | TypeScript on Node.js. No packages at run time |
| Model | Python, pandas, scikit-learn. Exported as plain numbers and run in TypeScript |
| Running it | Docker, Kubernetes, Vercel, GitHub Actions |

**Design choices**
- **The simple model won.** Boosted trees and logistic regression scored about the same on the tuning years, so the one that can explain itself was chosen.
- **One model, two languages.** A test compares TypeScript with Python on 246 real days, from raw readings to the final score.
- **No guessing.** If a reading is missing or older than three days, the app says so and gives no rating.
- **Gentle on public services.** They are asked at most once an hour per running copy. If one fails, the last good outlook is shown and marked.

## What went wrong
- **The percentages were too confident.** The first version showed "83% chance". On the test years, rivers scored above 80% rose only 62 of 119 times, because the model learned from rain that fell and now works from forecasts. The app shows the track record instead.
- **It worked on a laptop and failed in Kubernetes.** Node allows 250 ms to connect to each address, and the US river service can take longer from another continent. The limit is now 3 seconds.
- **The old river service was down** during development, so the project uses its replacement.

## Limits
- "High water" is the flow a river passed on 2% of days from 2006 to 2018. It is **not** the official flood stage, and most such days do no damage.
- About 6 in 10 warning days were false alarms.
- It is weakest on the South Fork Kentucky River (8 of 17 days caught) and the La Moine River (1 of 2).
- Daily averages hide short flash floods. Daily readings can also arrive a day late, so part of the two days may already have passed.
- After the test, the ratings and their track record were taken from those same two years, so the record has not been checked on new data.

## Run it
You need Node.js 24 or later.
```bash
cd app
npm ci && npm run build
npm run serve          # http://localhost:8080
npm test
```

**Docker:** `docker build -t highwater:local app && docker run --rm -p 8080:8080 highwater:local`

**Kubernetes**, on your own computer with [kind](https://kind.sigs.k8s.io):
```bash
kind create cluster --name highwater
kind load docker-image highwater:local --name highwater
k8s/check.sh           # deploys, then updates it under constant requests and fails if any are lost
kubectl port-forward service/highwater 8080:80
```

**Model**, with [uv](https://docs.astral.sh/uv/):
```bash
uv run python model/fetch.py    # about 8 MB
uv run python model/train.py --test
uv run pytest
```

## Sources
River data: [US Geological Survey](https://api.waterdata.usgs.gov), public domain; recent readings are provisional. Weather: [Open-Meteo](https://open-meteo.com), CC BY 4.0, free for non-commercial use.

The idea comes from the extreme weather project at [AUT's AI Research Centre](https://airc.aut.ac.nz/our-projects). This is independent work and is not connected to the centre.

## More projects
- [BijakVidhi](https://github.com/KiranJadhav09/bijakvidhi): turns messy invoice exports into valid European e-invoices
- [Redline](https://github.com/KiranJadhav09/redline): finds and tests what companies change in their yearly risk reports
- [CareGap](https://github.com/KiranJadhav09/caregap): finds patients overdue for preventive care, without showing the AI any record
