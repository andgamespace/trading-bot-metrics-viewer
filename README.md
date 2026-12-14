# Trading Bot Metrics Viewer

A full-stack dashboard for **streaming, querying, and exporting ML training metrics** from the crypto trading bot. Training jobs (LightGBM, DeepLOB, MLPLOB, PPO) run on RunPod and push metric batches to a Cloudflare Worker, which stores them in D1. The React SPA shows live runs, renders sparklines, and can upload a finished run to Google Drive before pruning it from the database.

Production: <https://trading-bot-metrics-viewer.anshxc.workers.dev>

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | React 19 + TypeScript, Vite 8, hand-written CSS |
| API | Cloudflare Worker (`src/worker/index.ts`) |
| Storage | Cloudflare D1 (SQLite) |
| Hosting | Workers Static Assets (`./dist`) with SPA fallback |
| Auth | Ingest API key (primary) or Google Identity Services ID token, exchanged for a signed 12h session |
| Export | Google Drive `drive.file` scope, uploaded directly from the browser |

## Architecture

```
RunPod training job
  └─ POST /api/ingest (Bearer INGEST_API_KEY)
        └─ Cloudflare Worker ── env.DB.batch() ── D1 (runs, metrics)
                                                  ▲
Browser (React SPA, static assets from ./dist) ───┘
  ├─ /api/runs, /api/runs/:id/metrics (session bearer token)
  └─ Google Drive: JSON + CSV uploaded from the browser, then DELETE /api/runs/:id
```

- `run_worker_first: ["/api/*"]` sends only API traffic to the Worker. Everything else is served
  from `./dist`, falling back to `index.html` (`single-page-application`).
- Ingestion uses one `env.DB.batch()` per request — a single D1 subrequest — so a batch of 1,000
  points stays cheap on the free tier.
- Timestamps are **epoch milliseconds** everywhere.

## Project layout

```
src/
  client/            React SPA (login gate, dashboard tabs, sparkline, export flow)
  worker/            Worker router, auth sessions, D1 queries
  shared/            Types shared by the client and Worker
migrations/          D1 migrations (0001_init.sql)
scripts/             Helper scripts used by npm run dev
wrangler.jsonc       Worker, static assets and D1 bindings
```

## Local quickstart

Requirements: Node.js 22.12+ and npm.

```bash
npm install
cp .dev.vars.example .dev.vars     # then edit the values
npm run db:migrate:local           # applies migrations/0001_init.sql to local D1
npm run dev
```

`npm run dev` starts two processes:

- `wrangler dev` on <http://127.0.0.1:8787> — the Worker, local D1 and the built assets.
- `vite` on <http://localhost:5173> — the SPA with HMR, proxying `/api` to Wrangler.

Open <http://localhost:5173>. The **Ingest API key** form is the primary sign-in method — paste the
`INGEST_API_KEY` value from `.dev.vars`. On a fresh `.dev.vars` you can also click **Continue in
local dev mode** (the bypass only exists while `GOOGLE_CLIENT_ID` is unset). Google sign-in appears
as a secondary button only when `GOOGLE_CLIENT_ID` is configured.

## npm scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite + `wrangler dev` together (API proxied) |
| `npm run dev:api` | Worker only on port 8787 |
| `npm run dev:web` | Vite only on port 5173 |
| `npm run build` | Type-check all three TS projects, then build `./dist` |
| `npm run preview` | Build, then serve Worker + built assets with Wrangler |
| `npm run deploy` | Build and `wrangler deploy` |
| `npm run db:migrate:local` | Apply migrations to the local D1 database |
| `npm run db:migrate:remote` | Apply migrations to the production D1 database |
| `npm run types` | Regenerate Workers types with `wrangler types` |

## Configuration and secrets

Set these locally in `.dev.vars` and in production with `wrangler secret put`.

| Name | Required | Purpose |
| --- | --- | --- |
| `INGEST_API_KEY` | Yes | Bearer token for `POST /api/ingest`; also accepted by the login form |
| `SESSION_SECRET` | Yes | HMAC key for 12h browser session tokens (long random string) |
| `GOOGLE_CLIENT_ID` | No | Enables Google sign-in and Drive export; also returned by `/api/config` |
| `ALLOWED_EMAILS` | No | Comma-separated Google account allowlist |
| `DEV_BYPASS` | No | `1` enables local dev sign-in **only when `GOOGLE_CLIENT_ID` is unset** |

Generate secrets with `openssl rand -hex 32`.

## Create the D1 database and deploy

```bash
npx wrangler login
npx wrangler d1 create trading-bot-metrics-db
# copy the returned database_id into wrangler.jsonc (REPLACE_WITH_D1_ID)
npm run db:migrate:remote
npx wrangler secret put INGEST_API_KEY
npx wrangler secret put SESSION_SECRET
# optional, for Google sign-in + Drive export
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put ALLOWED_EMAILS
npm run deploy
```

The Cloudflare Workers Builds project for this repository is already configured with:

- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler deploy`

Pushes to `main` therefore build and deploy automatically; `npm run deploy` above is the manual
equivalent.

The Worker is deployed as `trading-bot-metrics-viewer` and served from
`https://trading-bot-metrics-viewer.anshxc.workers.dev`.

## Google OAuth and Drive export

1. In Google Cloud Console, configure an OAuth consent screen (External is fine; add test users
   while the app is unverified).
2. Enable the **Google Drive API**.
3. Create an **OAuth client ID** of type **Web application**.
4. Add these **Authorized JavaScript origins**:
   - `http://localhost:5173`
   - `http://localhost:8787`
   - `https://trading-bot-metrics-viewer.anshxc.workers.dev`
5. Store the client ID as the `GOOGLE_CLIENT_ID` secret (never hardcode it in the bundle).

The browser sign-in button receives a Google **ID token**, which the Worker verifies against
`https://oauth2.googleapis.com/tokeninfo` (audience, expiry, verified email, optional allowlist).
When you export a run, the browser separately requests a `drive.file` access token, uploads the
files directly to Drive, and only then asks the Worker to delete the run. Files created with
`drive.file` are the only ones this app can see.

## API reference

All responses are JSON. Session-protected endpoints expect
`Authorization: Bearer <session token>` returned by the login calls.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/ingest` | `INGEST_API_KEY` | Insert up to 1,000 points (`value`/`ts`, stage, balance) in one D1 batch |
| `POST` | `/api/auth/key` | none | `{ "apiKey": "..." }` → session token |
| `POST` | `/api/auth/google` | none | `{ "credential": "<ID token>" }` → session token |
| `POST` | `/api/auth/dev` | none | Local bypass (requires `DEV_BYPASS=1` and no Google client ID) |
| `GET` | `/api/config` | none | `{ appName, googleClientId, devBypassEnabled }` |
| `GET` | `/api/runs` | session | Up to 50 runs with per-metric summaries and latest values |
| `GET` | `/api/runs/:id/metrics` | session | `?metric=&split=&limit=&before_step=&before_id=` → ascending points |
| `DELETE` | `/api/runs/:id` | session | Delete a run's metrics and row (used after Drive export) |

`GET /api/runs/:id/metrics` returns the newest `limit` points (max 5,000, default 500) in
ascending step order plus the `next_before_step` / `next_before_id` cursors. Passing `before_step`
pages by step value; passing `before_id` pages by the unique row id — the export flow uses the id
cursor so runs with many points sharing a step are downloaded completely.

### Ingest payload

This is the shared live-streaming contract used by
`backtest-engine-reusable-rust/ml-train/src/ml_train/tracking.py`:

```json
{
  "run_id": "42",
  "run_meta": {
    "name": "PPO BTC/USDT 5m",
    "stage": "coarse_search",
    "model_type": "ppo",
    "status": "running",
    "remaining_balance_usd": 3.54
  },
  "points": [
    {
      "step": 1,
      "epoch": 1,
      "metric_name": "train_loss",
      "value": 0.42,
      "split": "train",
      "ts": 1765700000000
    }
  ]
}
```

Rules:

- `points[].value` and `points[].ts` are the canonical field names. The legacy `metric_value` /
  `timestamp` names are still accepted; if both are present the legacy field wins.
- `ts`/`timestamp` is epoch **milliseconds** and defaults to the server time. `step` and `epoch`
  are non-negative integers.
- `run_meta.status` is normalized case-insensitively to `running`, `completed`, `failed`,
  `pruned`, or `rejected`. The engine's `PROMOTED` maps to `completed`; any other value is a
  `400`.
- `run_id` is created on first sight and upserted afterwards. `run_meta` is optional on later
  calls; omitted fields keep their stored values. `stage` and `remaining_balance_usd` are stored
  and shown in the dashboard; the balance may also be sent at the top level of the payload.
- A status-only flush is allowed (`"points": []` plus `run_meta`), so the final `completed` /
  `failed` update does not need a synthetic metric.
- `split` must be `train`, `val`, `test`, `eval`, or `paper` (or omitted). Use `eval` for
  walk-forward validation rounds and `paper` for live/paper-trading rounds.
- `run_meta.timestamp` may be an ISO-8601 string (the engine sends one); it is used as the run's
  start time when `started_at` is absent. Terminal statuses set `ended_at` to the server time when
  it is not supplied.
- Send `run_meta.status = "completed"` (or `failed`) in a final flush so the dashboard stops
  live-polling the run.
- Maximum 1,000 points per request. Flush at least that often.

## Streaming metrics from RunPod

### curl

```bash
curl -X POST https://trading-bot-metrics-viewer.anshxc.workers.dev/api/ingest \
  -H "Authorization: Bearer $INGEST_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "run_id": "ppo-2026-12-13-001",
    "run_meta": {
      "name": "PPO BTC/USDT 5m",
      "stage": "coarse_search",
      "model_type": "PPO",
      "status": "running",
      "remaining_balance_usd": 3.54,
      "config_json": {"learning_rate": 0.0003, "batch_size": 256}
    },
    "points": [
      {"step": 100, "epoch": 1, "split": "train", "metric_name": "loss", "value": 0.4213},
      {"step": 100, "epoch": 1, "split": "val", "metric_name": "sharpe", "value": 1.87}
    ]
  }'
```


### Python (`requests`) from a RunPod notebook

```python
import os
import time

import requests

INGEST_URL = "https://trading-bot-metrics-viewer.anshxc.workers.dev/api/ingest"
INGEST_API_KEY = os.environ["INGEST_API_KEY"]
RUN_ID = os.environ.get("RUN_ID", f"ppo-{int(time.time())}")


class MetricsStreamer:
    """Buffers metric points and flushes them to the Worker in batches."""

    def __init__(self, run_id=RUN_ID, batch_size=100):
        self.run_id = run_id
        self.batch_size = batch_size
        self.buffer = []

    def log(self, step, metric_name, value, *, epoch=None, split=None):
        self.buffer.append(
            {
                "step": int(step),
                "epoch": None if epoch is None else int(epoch),
                "split": split,
                "metric_name": metric_name,
                "value": float(value),
                "ts": int(time.time() * 1000),
            }
        )
        if len(self.buffer) >= self.batch_size:
            self.flush()

    def flush(self, run_meta=None, status=None):
        if not self.buffer and not run_meta:
            return
        payload = {"run_id": self.run_id, "points": self.buffer}
        meta = dict(run_meta or {})
        if status:
            meta["status"] = status
        if meta:
            payload["run_meta"] = meta

        response = requests.post(
            INGEST_URL,
            json=payload,
            headers={"Authorization": f"Bearer {INGEST_API_KEY}"},
            timeout=30,
        )
        response.raise_for_status()
        self.buffer.clear()


streamer = MetricsStreamer(batch_size=100)
streamer.flush(
    run_meta={
        "name": "PPO BTC/USDT 5m",
        "stage": "coarse_search",
        "model_type": "PPO",
        "remaining_balance_usd": 3.54,
        "started_at": int(time.time() * 1000),
        "config_json": {"learning_rate": 3e-4, "batch_size": 256},
    }
)

for step in range(1, 10_001):
    # ... training step ...
    streamer.log(step, "loss", 1.0 / (step ** 0.5), epoch=step // 1_000, split="train")
    if step % 500 == 0:
        streamer.log(step, "sharpe", 1.2 + 0.1 * (step % 7), epoch=step // 1_000, split="val")
        streamer.flush()

streamer.flush(status="completed")
```

Set `INGEST_API_KEY` as a RunPod secret/environment variable — never bake it into notebooks or
the frontend bundle.

## Dashboard

- **Live runs & metrics** polls `/api/runs` and the selected run's metrics every 5 seconds while a
  run is `running`. Filter runs by name/ID/stage/model, then switch metric and split filters to
  inspect the sparkline and latest points. The table is capped at 200 recent points per poll.
- **Export to Drive & prune DB** requests a `drive.file` token, pages every point through the
  `before_id` cursor, uploads `<run>.json` and `<run>.csv` to Google Drive from the browser, and
  only after both uploads succeed deletes the run from D1. The button is disabled until
  `GOOGLE_CLIENT_ID` is configured.
- **Setup & README** renders this document inside the app.

## Security notes

- The ingest key is compared in constant time and is never stored in the browser; the login form
  exchanges it for an HMAC-signed session token valid for 12 hours. Both `INGEST_API_KEY` and
  `SESSION_SECRET` are trimmed before comparison/signing, so a secret pasted with a trailing
  newline still works.
- If either secret is missing, auth endpoints return `500 {"error":"Server auth secret not
  configured"}` instead of a generic failure.
- Google ID tokens are verified server-side; set `ALLOWED_EMAILS` to restrict who can open the
  dashboard.
- The dev bypass requires both `DEV_BYPASS=1` and an unset `GOOGLE_CLIENT_ID`. Production should
  always configure `GOOGLE_CLIENT_ID` plus a strong `SESSION_SECRET`.
- Sessions live in `localStorage`; treat XSS as a session compromise and keep dependencies
  patched. The only rendered HTML is this repository's own README.
- Pruning is destructive. Export first; the UI confirms before deleting.

## Free-tier notes

- `idx_metrics_run_metric_step` keeps per-metric polling on the composite index, and each ingest
  request is a single D1 subrequest regardless of how many points it carries.
- Keep flushes at 1,000 points or fewer and use `limit` plus the `before_step`/`before_id` cursors
  when exporting large runs.
- Static assets are served without invoking the Worker, so only `/api/*` traffic counts as Worker
  requests.

