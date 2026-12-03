# PulseWatch white-box unit testing report

## Summary

On 3 December 2026, **all 844 unit tests passed** for PulseWatch, an API health monitoring platform with a Python backend and a React frontend. The measured suites achieved **99.89% combined application line coverage**. Each suite also passed its own continuous integration (CI) coverage threshold. The results apply to [commit `1b9ea86`](https://github.com/Raj-Patel7807/api-health-monitoring-platform/tree/1b9ea86db2b71c993f722819457dc7e66eef03a9).

| Unit suite | Tests passed | Executed / executable lines | Line coverage | Run time |
| --- | ---: | ---: | ---: | ---: |
| Backend · pytest | 586 | 3,097 / 3,097 | 100.00% | 79.51 s |
| Frontend · Vitest | 258 | 2,523 / 2,529 | 99.76% | 178.52 s |
| **Combined** | **844** | **5,620 / 5,626** | **99.89%** | — |

## Objective and scope

The white-box question was how much application code the existing unit tests execute and which implementation decisions those tests verify. Two kinds of evidence answer it. Coverage instrumentation records execution, while test assertions specify expected behavior for selected inputs and states.

- **Backend.** pytest selected `backend/tests/unit`, and coverage.py measured the Python application package under `backend/app`. This includes HTTP handlers, monitoring logic, incident services, and workers. Some tests in this suite use an in-memory SQLite database to observe state across several function calls. [Backend test configuration](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/backend/pyproject.toml)
- **Frontend.** Vitest ran 41 test files. Its coverage scope includes application TypeScript and TSX under `frontend/src`. Test files, type declarations, mocks, test setup, and generated build output are outside that scope. The repository runs database integration tests and Playwright browser tests separately. [Vitest configuration](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/frontend/vitest.config.ts) · [Repository testing strategy](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/docs/engineering/TESTING.md)

## Tools used

| Tool | How it was used |
| --- | --- |
| Python 3.12.16, pytest 8.4.2, pytest-asyncio | Executed synchronous and asynchronous backend tests. Parameterized fixtures exercised several input combinations against the same implementation. |
| pytest-cov 6.3.0 and coverage.py | Instrumented the application package during pytest execution and exported line counts to JSON. pytest also wrote a JUnit XML record of test outcomes. |
| Node.js 22.19.0, Vitest 5.1.1, V8 coverage provider | Executed the frontend suite and mapped runtime coverage to the original TypeScript and TSX files. Vitest produced a terminal summary, JSON totals, and an HTML report. |
| React Testing Library and jsdom | Rendered components in a simulated DOM so tests could enter text, click controls, wait for asynchronous updates, and assert what appeared on screen. |
| Python mocks, SQLite, and Vitest mocks | Controlled dependencies at the point each test needed them. The examples below use a mocked account lookup, an in-memory incident store, and a simulated frontend API response. |

## Backend test implementation

### Monitoring intervals and boundary values

The backoff tests call `calculate_exponential_backoff` directly with a 60-second base interval. They assert that one consecutive failure schedules the next check after 120 seconds and two failures after 240 seconds. Separate cases pass zero and negative failure counts and expect 60 seconds. To verify that the upper bound takes precedence over exponential growth, a test supplies five failures and a custom maximum of 500 seconds and expects exactly 500. These assertions distinguish a wrong multiplier from a missing cap. [Backoff tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/backend/tests/unit/test_backoff.py#L81)

### Incident recovery and transaction behavior

The recovery tests use an in-memory SQLite database and configure a monitor to require two consecutive successful checks for recovery. After the first success, the test verifies that the incident stays open. After the second, it verifies resolution. Another test inserts a failure between successes and checks that recovery progress resets. The suite also observes when the resolution callback fires: committing triggers it once, while rolling back produces no callback. This checks both the decision to resolve and the timing of its side effect. [Incident state-machine tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/backend/tests/unit/test_incident_state_machine.py#L79)

### Authentication decisions

The account tests vary password validity, account activation, and email verification independently. A mocked database session supplies the account, and a replacement token generator makes successful login observable. The assertions distinguish four outcomes. [Account lifecycle tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/backend/tests/unit/test_account_lifecycle.py)

| Password | Account | Email | Expected login outcome |
| --- | --- | --- | --- |
| Invalid | Active | Verified | HTTP 401 |
| Valid | Inactive | Verified | HTTP 403 |
| Valid | Active | Unverified | HTTP 403 |
| Valid | Active | Verified | Handler returns the token generator’s result |

The refresh tests also check an internal side effect. When a decoded token has an absent or malformed user identifier, the handler must return HTTP 401 before issuing a database query. The test verifies both the status code and the mock session’s call history. [Refresh tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/backend/tests/unit/test_account_lifecycle.py#L24)

## Frontend test implementation

### Latency calculations

The analytics test supplies `[null, 0, 100, 10, 20]` to `latencyStats`. It expects four valid observations, a median of 15, a nearest-rank 95th percentile of 100, and a peak of 100. The distinction between zero and a missing measurement matters for the dashboard: dropping zero would change both the sample count and the median. A separate assertion supplies only `null` and expects a count of zero with null statistics. [Latency tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/frontend/src/lib/latency.test.ts)

### Markdown import interaction

The import tests render the modal and replace the extraction API with a controlled response containing one endpoint named **Health Ping**. The test enters Markdown, clicks **Extract endpoints**, and checks the displayed name and URL. It then confirms the import and verifies one batch creation call and a success callback receiving `1`. This ties a visible interaction to the component’s API call and its notification to the parent. Another case exercises a failed save and verifies that the edited selection is retained for retry. [Import component tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/frontend/src/app/components/ImportMarkdownModal.test.tsx)

### Role-dependent monitor controls

The monitor-page test sets the role hook to `read_only`, supplies a known monitor through a mocked fetch, and renders the page inside a router and query provider. It waits for the monitor name to appear before checking that add, edit, and delete controls are absent. Waiting for the data matters: an assertion made during loading could pass before the controls for any role have rendered. [Role-based monitor tests](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/frontend/src/app/pages/MonitorsPage.roles.test.tsx)

## Coverage calculation and interpretation

Each runner counts an executable line once when a test reaches it, regardless of how often later tests repeat it. The combined result uses the raw counts from each runner so each measured line has the same weight.

```text
Combined line coverage
  = 100 × (backend executed + frontend executed) / (backend executable + frontend executable)
  = 100 × (3,097 + 2,523) / (3,097 + 2,529)
  = 99.89% rounded to two decimal places
```

A passing test and an executed line answer different questions. For example, executing the incident resolution code shows that the suite reached it. The assertions after the first and second successful checks establish that resolution occurred at the configured threshold. The same distinction applies to the latency calculation, where an exact expected median can detect an incorrect result even when the same arithmetic lines execute.

## Reproducing the measurement

Use Git, uv, Python 3.12, and Node.js 22. Start in a fresh directory and check out the measured revision so the source, tests, and dependency lockfiles correspond to this report.

```sh
git clone https://github.com/Raj-Patel7807/api-health-monitoring-platform.git
cd api-health-monitoring-platform
git checkout --detach 1b9ea86db2b71c993f722819457dc7e66eef03a9
```

**Backend.** From the repository root, install the locked dependencies and run the unit suite with the 90% CI threshold. The JSON report records coverage, and the JUnit file records the test outcomes. [Backend CI workflow](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/.github/workflows/backend-ci.yml)

```sh
cd backend
uv sync --frozen --all-groups
uv run --frozen pytest tests/unit --cov=app --cov-report=term --cov-report=json:backend-line-coverage.json --cov-fail-under=90 --junitxml=backend-unit-results.xml
```

**Frontend.** From the backend directory, switch to the frontend and run the repository’s coverage script. Its Vitest configuration applies the 80% line threshold. [Frontend CI workflow](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/.github/workflows/frontend-ci.yml) · [Frontend package scripts](https://github.com/Raj-Patel7807/api-health-monitoring-platform/blob/1b9ea86db2b71c993f722819457dc7e66eef03a9/frontend/package.json)

```sh
cd ../frontend
npm ci
npm run test:coverage
```

To verify the combined percentage, take the backend numerator and denominator from `totals.covered_lines` and `totals.num_statements` in `backend/backend-line-coverage.json`. Take the frontend values from `total.lines.covered` and `total.lines.total` in `frontend/coverage/unit/coverage-summary.json`. Add the two numerators, add the two denominators, then apply the formula above.
