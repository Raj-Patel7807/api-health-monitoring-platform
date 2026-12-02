# PulseWatch

A course project for monitoring API endpoints, recording health results, opening confirmed incidents, and sending useful alerts. It is a modular monolith: one FastAPI service, a React web app, PostgreSQL, Redis, and separate Celery worker processes.

Accounts, team roles, monitors, check history, incident tracking, the dashboard, and incident notifications are implemented. The platform also includes API documentation import (`api.md` or OpenAPI JSON/YAML) with SSRF-safe candidate extraction, and advisory AI-powered incident assistance with root-cause analysis and remediation steps.

When you sign in, the browser remembers your session for that site. Reopening the same address in the same browser profile takes you to the dashboard. By default the app renews a 15-minute access token using a refresh token valid for seven days after sign-in or the last successful renewal. Choose **Log out** to end the session in that browser.

## Quick start

Install Docker with Compose and Python 3. From the repository root, generate independent local signing and encryption keys once, then start the stack. Keep the generated `.env` for subsequent starts. For an existing database, reuse its encryption and signing keys.

```bash
python scripts/init_env.py
docker compose up --build
```

Open `http://localhost:5173`. The API health check is at `http://localhost:8000/health` and API documentation is at `http://localhost:8000/docs`.

For host-based development, copy the generated root `.env` to `backend/.env`, and install Node.js 22 and uv. Run `cd backend && uv sync` then `uv run uvicorn app.main:app --reload`, and `cd frontend && npm ci && npm run dev`.

On Windows, when starting the backend without the development reloader, use `uv run uvicorn app.main:app --loop asyncio:SelectorEventLoop` so the PostgreSQL driver can use asynchronous connections.

## Deploy to Vercel

Configure the Gmail sender mailbox for signup verification and incident email before deploying the worker. [Gmail setup for Vercel](docs/engineering/CONFIG.md#gmail-delivery-on-vercel)

Link the repository root to one Vercel project. The root `vercel.json` routes the dashboard and API on the same domain. In the project's Production environment, set `DATABASE_URL` to the Aiven PostgreSQL URI using `postgresql+psycopg://`, and reuse the deployment's `ENCRYPTION_KEY` and `JWT_SECRET_KEY`. Enter these as server-side sensitive variables. The frontend build uses relative API URLs. For a new release with database changes, apply `alembic upgrade head` to the target database before promoting the release.

```powershell
npx vercel login
npx vercel link
npx vercel deploy --prod
```

Check `/health`, open `/login` and sign in with an existing account. Set the Production `REDIS_URL` to the broker’s TCP connection URL for scheduled checks and alerts. The deployment runs one Celery worker and one Beat scheduler in `iad1`. When moving from a local stack, stop the local Beat scheduler at cutover so only one scheduler queues checks.

If Vercel logs show `EncryptionConfigError: ENCRYPTION_KEY is not set`, set the production API's `ENCRYPTION_KEY` to the original key for its database. For a new installation, generate it privately from the backend directory with `uv run python -m app.core.crypto`. Set an independent `JWT_SECRET_KEY` of at least 32 characters. Keep both values server-side. A worker or Beat log referencing `localhost:6379` means the deployed daemon needs the hosted broker's TCP `REDIS_URL`. Set `FRONTEND_URL` to the public site origin so verification emails return users to the deployed app. Apply the environment settings in a new deployment. Verify a successful `/health` response, then sign up, follow the email link, and sign in.

## Checks

```bash
cd backend
uv run ruff format --check .
uv run ruff check .
uv run mypy app
uv run pytest tests/unit --cov=app --cov-fail-under=90
```

```bash
cd frontend
npm run format:check
npm run lint
npm run typecheck
npm run test:coverage
npm run build
npm run perf:bundle
```

New monitors default to a 30-second schedule and open an incident after three consecutive failures. The scheduler polls every 10 seconds. During normal operation, the next check stays on its planned schedule even if the previous probe took several seconds. Queue and network latency can shift individual completion times. Exponential backoff starts at confirmation. Existing monitor intervals are preserved.

For browser tests, run `npx playwright install chromium firefox webkit` and `npm run test:e2e` after the frontend build.

For database integration tests, start disposable PostgreSQL with pgvector and a Redis broker, apply `uv run alembic upgrade head` with `DATABASE_URL` and `REDIS_URL` set, then run `uv run pytest tests/integration`. CI sets this up automatically.

Read `AGENT.md` before contributing. The design, configuration, tests, and sprint plan are in `docs/`.

### Frontend walkthrough

Open the public homepage to explore how checks, incidents, and notifications work. Use the theme selector for System, Light, or Dark appearance. After email verification or sign-in, the dashboard groups fleet totals above a failing-first monitor list. Open a monitor to inspect recorded checks, HTTP results, latency, and configuration. Open an incident to follow its notification and recovery history.

The public demo uses labeled sample endpoints. Inside the workspace, Fleet analysis summarizes the latest recorded response per active endpoint. On a monitor, select the last 5, 10, or 20 checks to inspect observed results. Median and nearest-rank P95 exclude checks with no measured response time.

See the [PulseWatch frontend audit](docs/engineering/PULSEWATCH_UI.md) for the responsive and accessibility changes, analytics definitions, and performance budgets.
