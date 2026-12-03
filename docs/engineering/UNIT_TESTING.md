# Unit Testing in PulseWatch

**Project** API Health Monitoring Platform  
**Source revision** `fd1598d`  
**Coverage run** 3 December 2026

PulseWatch tests its Python backend and TypeScript frontend with separate unit suites. The backend tests exercise probe classification, monitor scheduling, incident transitions, account rules, and notification behavior. The frontend tests exercise data utilities, API clients, and the behavior users see in React. Each suite controls its external dependencies so tests can reproduce success and failure on demand.

## 1. Results at a glance

| Suite | Tests | Test files | Measured line coverage | Required line coverage | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| Backend `pytest tests/unit` | 543 passed | 38 | **90.80%** (2,812 / 3,097) | 90% | Tests and coverage passed |
| Frontend `vitest run --coverage` | 216 passed | 34 | **82.57%** (2,109 / 2,554) | 80% | Tests and coverage passed |

The backend run used Python 3.12.16. The frontend run used Node.js 22.19.0 and one Vitest worker. Both ran on Windows against the pinned revision with locked dependencies. The measurement includes the repository’s unit suites. PostgreSQL, Redis, browser, and mutation tests have their own workflows and results. The backend emitted one dependency deprecation warning from Starlette’s test client while all assertions passed.

## 2. Languages, tools, and responsibilities

| Layer | Language and runtime | Tool | Role |
| --- | --- | --- | --- |
| Backend | Python 3.12 in CI | `uv` and `backend/uv.lock` | Set up the Python environment and install the locked application and test packages. |
| Backend | Python | pytest 8.4.2 and pytest-asyncio 0.26.0 | Discover `test_*.py` files, provide fixtures and parametrization, and execute asynchronous tests. |
| Backend | Python | `unittest.mock` and pytest `monkeypatch` | Replace functions, HTTP clients, environment settings, providers, or Celery dispatch at the boundary under test. |
| Backend | Python | HTTPX 0.28.1, FastAPI test client, and `ASGITransport` | Exercise API contracts in-process and make assertions about status codes and response bodies. |
| Backend | Python and SQL | SQLAlchemy 2.0.54, SQLite, and aiosqlite 0.22.1 | Give selected tests an isolated in-memory database for model and service behavior. |
| Backend | Python | pytest-cov 6.3.0 and Coverage.py 7.16.1 | Trace application execution, list unexecuted statements, generate reports, and enforce the coverage gate. |
| Frontend | TypeScript 5.6.3, React 18.3.1, and Node.js 22 | npm and `frontend/package-lock.json` | Install locked dependencies and run the test scripts in `package.json`. |
| Frontend | TypeScript and TSX | Vitest 5.1.1, Vite, and jsdom 25.0.1 | Transform modules and JSX, run tests, provide mocks, and supply a browser-like DOM. |
| Frontend | TypeScript and TSX | React Testing Library 16.3.3 and jest-dom 6.9.1 | Render components, dispatch user interactions, and assert on accessible, visible behavior. |
| Frontend | TypeScript and TSX | `@vitest/coverage-v8` 5.1.1 | Measure statements, branches, functions, and lines and generate frontend reports. |

[Pinned backend dependencies](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/uv.lock) · [Pytest configuration](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/pyproject.toml) · [Pinned frontend dependencies](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/package-lock.json) · [Vitest configuration](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/vitest.config.ts)

## 3. Backend unit testing

The unit suite lives in `backend/tests/unit/`. Pytest discovers the test functions and supplies fixtures by parameter name. The backend configuration sets `pythonpath = ["."]` and `asyncio_mode = "auto"`. Selecting `tests/unit` explicitly targets the unit directory, since the general discovery configuration points at `tests`, which also contains integration tests.

### 3.1 How a test is built

1. **Arrange.** Create the smallest input or fixture that expresses the case. A calculation needs a few values. An incident transition may need a monitor, an incident, and a temporary session. Time-dependent rules can use a known UTC value.
2. **Act.** Call the function, service, or route. When testing a FastAPI endpoint, an in-process client can exercise the route with the service and database dependencies replaced.
3. **Assert.** Check the actual behavior that matters, such as a classified failure, a persisted state change, a response code, a queue dispatch, or a retry delay. For side effects, verify when the call happens and whether repeat execution produces a duplicate.
4. **Clean up.** Close temporary sessions, restore patched settings, and clear any FastAPI dependency overrides. Pytest fixtures and `monkeypatch` help keep test state local to each case.

[Testing strategy](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/docs/engineering/TESTING.md) · [Monitor router fixtures and in-process request](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/tests/unit/test_monitor_router.py#L50)

### 3.2 How dependencies are controlled

| Boundary | How the unit suite exercises it |
| --- | --- |
| Outbound health probe | Controlled DNS and HTTP test doubles return an expected reply, a failure status, or a transport exception. The test checks the classification, timing fields, and error flags. |
| Database-backed logic | In-memory SQLAlchemy sessions create disposable records. Async service tests can use `sqlite+aiosqlite`. Router tests can use an `AsyncMock` and dependency overrides to focus on the HTTP contract. |
| FastAPI routing | An HTTPX client with `ASGITransport` sends requests directly to the app. For example, the monitor creation test supplies a fake team context and a mocked create service, then checks the `201` response and response fields. |
| Queue and worker | Worker tests call tasks or scheduling functions with controlled collaborators. They assert queue routing, retry countdowns, recovery paths, task-record limits, and redaction of sensitive fields. |
| Slack, Gmail, Google identity, and AI | Tests replace the provider or underlying HTTP client. A fake provider can return a success, exception, or unexpected payload without requiring service credentials. |
| Transaction hooks | Incident tests can explicitly commit or roll back an in-memory transaction, then verify whether the registered callback fires. PostgreSQL-specific database behavior is covered by the integration suite. |

[Probe mock pattern](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/tests/unit/test_checker.py) · [Worker tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/tests/unit/test_workers.py) · [Notification tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/tests/unit/test_alert_dispatch.py) · [Incident commit and rollback tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/tests/unit/test_incident_state_machine.py#L223)

### 3.3 What the backend suite covers

| Area | Representative scenarios |
| --- | --- |
| Monitoring and scheduling | Expected status, wrong status, timeout, connection or TLS failure, failure counters, a pending check claim, and the next scheduled check. |
| Backoff and recovery | Exponential growth, minimum and maximum bounds, the configured threshold before backoff applies, and restoring the normal interval after recovery. |
| Incident state | Consecutive failures, the required run of successes, a failed probe during recovery, a subsequent incident after resolution, and hooks that run after a commit. |
| Alert dispatch | Monitor-specific channel precedence, fallback to team-wide channels, disabled channels, repeated delivery requests, independent channel failures, and sanitized error details. |
| Accounts and access | Password hashing, token validation, login and verification states, role checks, and active-team scoping. |
| Results, import, and diagnosis | Check history filtering and pagination, persisting check results, extracting documentation candidates, URL validation, and rule-based or mocked diagnostic behavior. |

[Backend unit tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/tree/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/tests/unit)

### 3.4 Example of a calculation test

The existing backoff tests check progressive delays and the maximum interval. This equivalent parametrized example shows how to express the cases as input and expected output pairs.

```python
import pytest

from app.modules.monitors.backoff import calculate_exponential_backoff


@pytest.mark.parametrize(
    ("failures", "expected_seconds"),
    [(0, 60), (1, 120), (3, 480), (20, 86_400)],
)
def test_backoff_interval(failures: int, expected_seconds: int) -> None:
    interval = calculate_exponential_backoff(60, consecutive_failures=failures)

    assert interval == expected_seconds
```

Each row becomes its own pytest case. The first three establish the base interval and doubling rule. The last checks the cap. Separate tests exercise the configured failure threshold that controls when a real monitor begins using the calculation.

[Existing backoff tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/tests/unit/test_backoff.py#L81) · [Backoff implementation](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/app/modules/monitors/backoff.py)

## 4. Frontend unit and component testing

Frontend tests are colocated with implementation code under `frontend/src/`. Utility and API-client tests use `.test.ts`. React component and page tests use `.test.tsx`. Vitest uses jsdom for DOM APIs and loads `src/test/setup.ts`, which installs jest-dom matchers, configures async query timeouts, and provides canvas and dialog shims. Playwright browser tests live separately in `frontend/e2e/`.

### 4.1 How a component test is built

1. **Set up controlled inputs.** API-client and page tests often stub `fetch` with `vi.stubGlobal()`. Components can mock an imported API module with `vi.mock()` and return a small synthetic response. The repository also contains MSW handler definitions in `src/mocks/handlers.ts`.
2. **Render at the right boundary.** A page can use `MemoryRouter` with a test route and a fresh `QueryClientProvider`. A new query client and disabled retries make response transitions easier to observe and keep caches independent.
3. **Act through the rendered UI.** Find controls by accessible role or label and trigger the relevant event, such as selecting a range or submitting a form.
4. **Assert the visible result and API contract.** Check loading, success, empty, and error states as applicable. For asynchronous transitions, use `findBy...` or `waitFor()`. Inspect the request when the test is about its method, payload, header, or query parameter.
5. **Restore the test environment.** Reset mocked modules, undo global stubs, and clear browser storage where the test set it. Keep fake tokens and mock response data scoped to the test.

[Frontend setup](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/test/setup.ts) · [Dashboard harness](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/app/pages/DashboardPage.test.tsx) · [Recent-check component tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/app/components/RecentChecks.test.tsx#L40) · [MSW handlers](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/mocks/handlers.ts)

### 4.2 Representative frontend tests

| Area | Examples |
| --- | --- |
| Forms and validation | The monitor form reports bad input, checks the exact POST or PATCH payload, maps a server validation error to its field, and handles connection or permission failures. |
| Account flow | Verification, resend, and password-recovery views use mocked HTTP responses. A Strict Mode case checks that the verification link is used once. |
| Permissions | The monitors page checks which controls a read-only team member can see. The server remains the authority for access checks. |
| Dashboard and incidents | Tests cover loading and empty states, prioritization of failing monitors, open incident links, and alert delivery statuses. |
| Check history and analytics | Switching the recent sample among 5, 10, and 20 records verifies both the new request limit and the visible chart items. A latency utility test covers missing data, zero latency, and nearest-rank P95. |
| HTTP clients | Tests inspect the URL, method, authorization header, request body, response mapping, and handling of expected error responses. |

[Monitor form](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/app/pages/MonitorFormPage.test.tsx) · [Account flow](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/app/pages/AccountFlow.test.tsx) · [Role-aware controls](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/app/pages/MonitorsPage.roles.test.tsx) · [Incident detail](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/app/pages/IncidentDetailPage.test.tsx) · [Latency utility](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/lib/latency.test.ts) · [Monitor HTTP client](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/lib/monitorsApi.test.ts)

### 4.3 Example of an asynchronous UI assertion

This excerpt follows the existing `RecentChecks` test. Its fixture renders the component with a mounted query client and a mocked `getMonitorResults()` function that returns objects from a fixed set of 20 records.

```tsx
const sample = screen.getByRole("combobox", {
    name: "Recent check sample",
});

fireEvent.change(sample, { target: { value: "5" } });

expect(await screen.findByText(/5 recorded checks/)).toBeVisible();
await waitFor(() => {
    expect(getMonitorResults).toHaveBeenCalledWith(
        "mon-1",
        expect.objectContaining({ page_size: 5 }),
    );
});
```

The visible text confirms the component displayed the new sample. The request assertion confirms it asked for five records. Together they exercise both the interaction and its data dependency.

[Full RecentChecks test](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/src/app/components/RecentChecks.test.tsx#L51)

## 5. Coverage and how to read it

Coverage divides the number of executed items by the number of eligible items in the measured source, then multiplies by 100. The coverage provider determines which items belong in each category. The backend’s default unit run measured Python executable statements reported by source line under `app`. The frontend’s V8 provider measured application TypeScript and TSX under `src`, excluding test files, declarations, test setup, mocks, and generated or dependency directories according to its configuration.

| Metric | What the percentage counts |
| --- | --- |
| Lines | Eligible source lines executed at least once. |
| Statements | Individual executable statements recorded as executed. Several statements can share a source line. |
| Branches | Alternatives exercised, such as both outcomes of a condition or branches of an expression. |
| Functions | Functions called at least once. |

The Python gate is applied to the aggregate `app` result and the frontend gate is applied to the aggregate line result. The frontend also reports statement, branch, and function coverage. Use the individual file rows and missed lines to see where the overall percentage hides gaps. Coverage tells you where execution reached. Assertions tell you which outcomes the test verifies.

### 5.1 Backend coverage by selected file

The run executed 2,812 of 3,097 measured statements and left 285 unexecuted. Coverage.py displayed the total as `91%` in its rounded table and reported `90.80%` when evaluating the gate.

| File relative to `backend/` | Executed / eligible | Coverage |
| --- | ---: | ---: |
| `app/modules/monitors/checker.py` | 147 / 149 | 98.66% |
| `app/modules/monitors/scheduler.py` | 40 / 41 | 97.56% |
| `app/modules/incidents/service.py` | 114 / 116 | 98.28% |
| `app/modules/alerts/dispatcher.py` | 27 / 27 | 100.00% |
| `app/workers/tasks.py` | 108 / 144 | 75.00% |
| `app/auth/router.py` | 165 / 232 | 71.12% |
| `app/modules/importer/router.py` | 13 / 23 | 56.52% |
| `app/modules/ai/router.py` | 16 / 32 | 50.00% |

This is the repository’s standard statement coverage run. Add `--cov-branch` for a separate branch-inclusive diagnostic. Its total uses a different denominator from the standard gate.

### 5.2 Frontend V8 coverage

| Metric | Executed / eligible | Reported coverage |
| --- | ---: | ---: |
| Statements | 2,230 / 2,770 | 80.50% |
| Branches | 1,698 / 2,301 | 73.79% |
| Functions | 587 / 777 | 75.54% |
| Lines | 2,109 / 2,554 | **82.57%** |

The line result cleared the 80% gate. Branch coverage was the lowest of the four metrics, with 603 eligible branches unexecuted. That makes conditional behavior a useful place to inspect when adding tests.

| File relative to `frontend/` | Executed / eligible lines | Line coverage |
| --- | ---: | ---: |
| `src/lib/authenticatedFetch.ts` | 42 / 44 | 95.45% |
| `src/lib/monitorsApi.ts` | 90 / 95 | 94.73% |
| `src/app/components/RecentChecks.tsx` | 14 / 15 | 93.33% |
| `src/app/pages/DashboardPage.tsx` | 38 / 42 | 90.47% |
| `src/app/pages/ChannelsPage.tsx` | 21 / 38 | 55.26% |
| `src/app/components/ContentBoundary.tsx` | 3 / 6 | 50.00% |
| `src/app/components/AppNav.tsx` | 9 / 24 | 37.50% |

These are selected files from the same V8 run. Use the HTML detail to inspect cases such as channel list actions, navigation states, and error-boundary recovery. The unit run recorded no executed lines in the browser bootstrap file `src/main.tsx`. Browser smoke tests are the direct check that the application mounts from that entry point.

### 5.3 Practical interpretation

- **Look at behavior first.** A strong test of an incident transition asserts the resulting status, counters, and whether a callback runs on commit or rollback. A test that only calls the service can execute the same lines with fewer guarantees.
- **Use the per-file report.** Start with a missed line, look up its enclosing condition, and test the observable outcome. The backend snapshot points to additional route and worker cases around account recovery, import responses, advisory routes, and notification tasks. Some of those boundaries also have dedicated integration tests.
- **Match the claim to the suite.** In-memory SQLite is useful for isolated service behavior. The integration suite checks the deployed database engine, migrations, and Redis-backed worker flows. jsdom is useful for component behavior. Browser engines are used to check rendering, browser APIs, and the dimensions of the UI.
- **Distinguish coverage from mutation score.** The repository’s historical backend mutation report records 553 of 588 mutants killed or timed out across 16 modules, reported as 94.0%. Mutation testing changes code in a temporary copy and checks whether the tests detect the change. That historical figure uses a different method and scope from the measurements in this guide.

[Backend coverage gate](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/.github/workflows/backend-ci.yml) · [Frontend coverage configuration](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/vitest.config.ts) · [Integration workflow](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/.github/workflows/integration-ci.yml) · [Historical mutation report](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/docs/engineering/MUTATION_TESTING.md)

## 6. How to run the tests and reproduce coverage

Use Python 3.12 with `uv` for the backend and Node.js 22 with npm for the frontend. Run each block from the specified project subdirectory. The unit suites use controlled responses and disposable local fixtures.

### 6.1 Backend from `backend/`

```bash
uv sync --frozen --all-groups
uv run pytest tests/unit
uv run pytest tests/unit --cov=app --cov-report=term-missing --cov-report=xml --cov-report=html --cov-fail-under=90
```

- `--cov=app` includes the application package in the report.
- `--cov-report=term-missing` shows the missed lines next to the result for each file.
- `--cov-report=xml` writes `coverage.xml` for tools that consume XML.
- `--cov-report=html` writes a browsable report starting at `htmlcov/index.html`.
- `--cov-fail-under=90` gives the command a failing exit status when the total is below 90%.

To rerun a focused file or select by a name fragment, use either of these commands.

```bash
uv run pytest tests/unit/test_incident_state_machine.py -vv
uv run pytest tests/unit -k "backoff" -q
```

### 6.2 Frontend from `frontend/`

```bash
npm ci
npm run test
npm run test:coverage
```

Open `coverage/unit/index.html` for source-level results or read `coverage/unit/coverage-summary.json` for totals. Vitest also prints a coverage table in the terminal. On a busy machine, the single-worker command used for this report is reproducible with `npm run test:coverage -- --maxWorkers=1`.

```bash
npm run test -- src/app/components/RecentChecks.test.tsx
npm run test -- -t "keeps zero latency"
```

[Backend quick start and checks](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/README.md#checks) · [Backend test configuration](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/backend/pyproject.toml) · [Frontend scripts](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/package.json) · [Frontend coverage configuration](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/frontend/vitest.config.ts)

## 7. Continuous integration and test layers

| Check | Workflow behavior |
| --- | --- |
| Backend unit quality gate | The Ubuntu job installs the locked Python 3.12 environment, checks formatting and lint with Ruff, types with mypy, then runs the unit suite with terminal and XML coverage reports and a 90% minimum. The engineering strategy also records an initial 80% goal. The checked-in workflow enforces 90%. |
| Frontend unit quality gate | The Ubuntu job reads Node.js 22 from `.nvmrc`, installs with `npm ci`, runs formatting, lint, and TypeScript checks, and executes `npm run test:coverage`. Vitest enforces an 80% line minimum. Build, bundle, and Lighthouse checks follow in the workflow. |
| Backend integration | The integration workflow starts disposable PostgreSQL with pgvector and Redis, applies Alembic migrations, and runs `backend/tests/integration/`. It includes a worker alert cycle with simulated provider calls. |
| Browser and stack verification | Playwright runs separate browser scenarios in Chromium, Firefox, and WebKit. The Docker smoke workflow builds and starts the service stack and checks service liveness and HTTP endpoints. |

[Backend CI](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/.github/workflows/backend-ci.yml) · [Frontend CI](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/.github/workflows/frontend-ci.yml) · [Integration and browser CI](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/.github/workflows/integration-ci.yml) · [Docker smoke CI](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/.github/workflows/docker-smoke.yml) · [Engineering strategy](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/docs/engineering/TESTING.md)

## 8. Adding a new unit test

1. Identify the behavior and an observable outcome. Use a name that explains the scenario and expected result.
2. Place the test beside a related frontend module or in the matching backend unit file.
3. Build an isolated fixture and use a fake at boundaries such as time, network, persistence, or provider calls. Use only the fixture data the case needs.
4. Exercise the normal case, then add the meaningful boundary or error case. For a regression, make the test expose the original bug before verifying the fix.
5. Run the focused test and the full unit suite for that layer. Review any newly uncovered lines or branches and add an integration test when the change depends on infrastructure behavior.

[Repository working guide](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/AGENT.md) · [Testing strategy](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/fd1598de4d1f9c76bf64f5a80eff5bf7a69996c5/docs/engineering/TESTING.md)
