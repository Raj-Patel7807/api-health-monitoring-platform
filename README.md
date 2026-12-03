# PulseWatch

**Live App:** https://pulse-watch-psi.vercel.app

PulseWatch is an API health monitoring and incident tracking platform. It checks your endpoints on a schedule, records response times and status codes, opens incidents when something breaks, and sends alerts to your team.

---

## What It Does

- **Scheduled API Monitoring**: Check any HTTP/HTTPS endpoint on a custom interval (default: 30s) with configurable timeouts, expected status codes, and failure/recovery thresholds.
- **Smart Incident Detection**: Avoids false alarms by opening an incident only after consecutive failures cross your threshold, then applying exponential backoff and auto-resolving on recovery.
- **Live Dashboard & Check History**: See total, healthy, failing, and unknown monitors at a glance, with failing endpoints sorted to the top. Inspect latency charts (median & P95), status codes, and recent check logs per monitor.
- **Import from API Docs**: Upload an `api.md` file or paste Markdown to automatically extract endpoints, review and edit them, and create monitors in bulk.
- **AI Incident Assistance**: Get advisory root-cause explanations, investigation steps, and prevention tips for open incidents without affecting deterministic monitoring.
- **Notification Channels**: Send alerts via Email, Slack, Discord, or custom Webhooks (with AES-256-GCM encrypted secrets and SSRF protection).
- **Team & Role Management**: Invite team members and manage access with `admin`, `operator`, and `read_only` roles.

---

## How It Works (Architecture & Flow)

PulseWatch is built as a **modular monolith** with separate background workers:

```text
React Web App ──▶ FastAPI API ──▶ PostgreSQL (data + pgvector)
                       │
                       ▼
                     Redis ◀──▶ Celery Beat (scheduler) & Celery Workers
                                  ├── monitoring queue (HTTP health checks)
                                  ├── notifications queue (Email / Slack / Discord / Webhook)
                                  └── ai queue (advisory incident analysis)
```

1. **Scheduling**: Celery Beat polls due monitors every 10 seconds and pushes check jobs to Redis.
2. **Health Checks**: Celery workers run HTTP checks, save status codes and response times to PostgreSQL, and update monitor state.
3. **Incidents & Alerts**: If a monitor fails `failure_threshold` times in a row (default: 3), an incident opens, exponential backoff starts, and alerts are queued to your configured channels. When the endpoint recovers, the incident auto-resolves.
4. **AI Assistance (Advisory)**: When an incident opens, an async job generates a root-cause summary and investigation steps. Monitoring and incident status always stay deterministic.

---

## Project Structure

```text
├── backend/
│   ├── app/
│   │   ├── auth/            # Signup, login, JWT refresh, email verification
│   │   ├── core/            # Config, encryption (AES-256-GCM), logging
│   │   ├── db/              # SQLAlchemy models & session setup
│   │   ├── modules/         # monitors, results, incidents, alerts, channels, dashboard, team, ai, importer
│   │   └── workers/         # Celery app, Beat schedule, background tasks
│   └── alembic/             # Database migrations
├── frontend/
│   └── src/
│       ├── app/pages/       # Dashboard, Monitors, Incidents, Channels, Members, Profile, Auth
│       └── lib/             # API clients, auth helpers, formatting
├── docs/                    # design/, engineering/, planning/, requirements/
├── scripts/                 # init_env.py for local key generation
├── docker-compose.yml       # Postgres, Redis, Backend, Worker, Beat, Frontend
└── vercel.json              # Same-origin routing for Vercel deployment
```

---

## Tech Stack

- **Frontend**: React, TypeScript, Vite, TanStack Query, React Router
- **Backend**: FastAPI, Python 3.12, SQLAlchemy 2, Alembic, Pydantic
- **Database**: PostgreSQL (with pgvector)
- **Queue & Scheduling**: Redis, Celery Worker, Celery Beat
- **Deployment & CI**: Docker Compose, Vercel, Aiven PostgreSQL, GitHub Actions, Playwright

---

## Quick Start (Docker)

You need Docker with Compose and Python 3. From the repository root, generate your local keys once and start all services:

```bash
python scripts/init_env.py
docker compose up --build
```

- **Web App**: `http://localhost:5173`
- **API Health**: `http://localhost:8000/health`
- **API Docs**: `http://localhost:8000/docs`

> Keep the generated `.env` file for future restarts so existing encrypted data stays readable.

---

## Local Development (Without Docker)

Copy the root `.env` to `backend/.env`, then start the backend and frontend separately (with PostgreSQL and Redis running):

```bash
# Backend
cd backend
uv sync
uv run uvicorn app.main:app --reload

# Frontend
cd frontend
npm ci
npm run dev
```

On Windows, if running without `--reload`, start Uvicorn with `--loop asyncio:SelectorEventLoop` for async PostgreSQL support.

---

## Running Checks & Tests

**Backend:**
```bash
cd backend
uv run ruff format --check .
uv run ruff check .
uv run mypy app
uv run pytest tests/unit --cov=app --cov-fail-under=90
```

**Frontend:**
```bash
cd frontend
npm run format:check
npm run lint
npm run typecheck
npm run test:coverage
npm run build
npm run perf:bundle
```

For end-to-end browser tests, run `npx playwright install chromium firefox webkit` and `npm run test:e2e` after building the frontend.

For database integration tests, start PostgreSQL (with pgvector) and Redis, set `DATABASE_URL` and `REDIS_URL`, run `uv run alembic upgrade head`, and run `uv run pytest tests/integration`.

---

## Deployment (Vercel + Aiven + Redis)

`vercel.json` routes both the React frontend and FastAPI backend on the same domain.

1. Set `DATABASE_URL` (`postgresql+psycopg://...`), `REDIS_URL`, `ENCRYPTION_KEY`, `JWT_SECRET_KEY` (32+ chars), and `FRONTEND_URL` in Vercel Production environment variables.
2. Apply migrations before promoting a release: `uv run alembic upgrade head`.
3. Deploy:
   ```powershell
   npx vercel login
   npx vercel link
   npx vercel deploy --prod
   ```
4. Verify `/health`, then sign up or sign in at `/login`.

For Gmail verification and incident emails, see [docs/engineering/CONFIG.md](docs/engineering/CONFIG.md#gmail-delivery-on-vercel). For full architecture, API contracts, and UI guidelines, check `docs/`.
