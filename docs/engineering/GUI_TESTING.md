# GUI Testing Guide & Coverage

This document describes how GUI testing is structured for PulseWatch (`frontend/`) and catalogs every user flow, route, browser target, and component suite covered.

---

## 1. Testing Architecture

GUI testing is split into two complementary layers:

1. **End-to-End Browser Tests (Playwright)** — `frontend/e2e/`
   - Configured in [`frontend/playwright.config.ts`](../../frontend/playwright.config.ts).
   - Runs against the production Vite preview build (`npm run build` followed by `npm run preview -- --host 127.0.0.1 --strictPort --port 4173`).
   - Executes across three browser engines: **Chromium** (`Desktop Chrome`), **Firefox** (`Desktop Firefox`), and **WebKit** (`Desktop Safari`).
   - Uses `page.route(...)` API interception for deterministic, self-contained execution without requiring a live backend.
   - Retains traces (`retain-on-failure`) and screenshots (`only-on-failure`) on failures.

2. **Component & Page Integration Tests (Vitest + React Testing Library + MSW)** — `frontend/src/`
   - Runs in `jsdom` via `npm test` (`vitest run`).
   - Verifies component rendering, form validation, loading/error/empty states, role-aware UI controls, and API client contracts.

---

## 2. Playwright E2E Coverage (`frontend/e2e/`)

Total: **16 test cases × 3 browsers = 48 E2E tests**.

| Spec File | Covered Flows & Assertions |
| :--- | :--- |
| [`home.spec.ts`](../../frontend/e2e/home.spec.ts) | • Public landing page (`/`) heading and region rendering.<br>• SVG signal path animation and `prefers-reduced-motion: reduce` behavior on `/`, `/login`, and `/signup`.<br>• Interactive demo (`#demo`): inspecting failing untimed endpoints (`No HTTP response`) and healthy endpoints (`HTTP 200`, latency stats).<br>• Theme persistence (`monitor-theme` in `localStorage`) and landing vs auth page background styling. |
| [`layout.spec.ts`](../../frontend/e2e/layout.spec.ts) | • Responsive layout on a `320×700` mobile viewport in both **dark** and **light** color schemes.<br>• Verifies no horizontal overflow (`scrollWidth <= innerWidth`), visible `<h1>`, page title (`PulseWatch`), and home link across `/`, `/login`, `/signup`, `/verify-email`, and `/missing-page`. |
| [`monitor-flow.spec.ts`](../../frontend/e2e/monitor-flow.spec.ts) | • Signup form submission → redirect to `/monitors`.<br>• Creating a monitor via `/monitors/new` and verifying it appears in the monitors list.<br>• Navigating to `/monitors/:monitorId` and verifying status, `next_check_at`, consecutive failure counts, and backoff display. |
| [`pulse-workspace.spec.ts`](../../frontend/e2e/pulse-workspace.spec.ts) | • Dashboard (`/dashboard`) fleet status and real API contract shapes.<br>• Interactive **API constellation** `<canvas>` endpoint picker and rotation controls.<br>• Monitor comparison and pausing/undoing a monitor via `PATCH /api/v1/monitors/:id`. |
| [`roles.spec.ts`](../../frontend/e2e/roles.spec.ts) | • Role-Based Access Control (RBAC) end-to-end:<br>  1. Admin signs up, creates a monitor, and invites a `read_only` member on `/members`.<br>  2. Logs in as the `read_only` user.<br>  3. Verifies Add, Edit, Delete controls and the Members nav link are hidden.<br>  4. Verifies direct navigation to `/members` is blocked. |
| [`session.spec.ts`](../../frontend/e2e/session.spec.ts) | • Persistent browser context session renewal via `/api/v1/auth/refresh`.<br>• Authenticated redirects from `/`, `/login`, and `/signup` to `/dashboard`.<br>• Multi-tab explicit logout (`Log out` button) invalidating both tabs back to `/login` and blocking `/dashboard`. |
| [`full-journey.spec.ts`](../../frontend/e2e/full-journey.spec.ts) | • **Notification Channels CRUD** (`/channels`, `/channels/new`, `/channels/:id/edit`): empty state, creating a Slack channel, editing its name, and deleting it with confirmation dialog.<br>• **Incidents & AI Diagnosis** (`/incidents`, `/incidents/:id`): status filtering (`open` / `resolved`), incident detail view, re-running AI Incident Diagnosis (`POST /api/v1/incidents/:id/ai-analysis`), and verifying Alert Deliveries.<br>• **Profile & Password** (`/profile`): account overview, updating full name, password mismatch validation alert, and successful password change.<br>• **Authenticated 404**: unknown route rendering the 404 page and navigating back to `/dashboard`. |
| [`gui-edge-cases.spec.ts`](../../frontend/e2e/gui-edge-cases.spec.ts) | • **Mobile Workspace & Drawer** (`375×812`): verifies zero horizontal overflow on `/dashboard`, `/monitors`, `/incidents`, `/channels`, and `/profile`, plus opening and navigating via the `Workspace` drawer.<br>• **Keyboard Navigation**: skip link (`Skip to workspace content`) focus transfer and `Escape` dismissal of confirmation dialogs.<br>• **Error & Retry Recovery**: `500` server error on `/api/v1/monitors` rendering `role="alert"` and recovering when clicking `Try again`. |
| [`password-recovery-and-checks.spec.ts`](../../frontend/e2e/password-recovery-and-checks.spec.ts) | • **Password Recovery** (`/login` → `/forgot-password` → `/reset-password#token=...`): requesting a reset link, missing-token guard, password mismatch validation, and completing password reset.<br>• **Recent Checks Controls** (`/monitors/:id`): switching `Recent check sample` (`Last 5 checks`) and clicking `Refresh latest check`. |

---

## 3. Route Coverage Matrix

| Route | Component | E2E Spec(s) | Vitest Suite(s) |
| :--- | :--- | :--- | :--- |
| `/` | `HomePage` | `home.spec.ts`, `layout.spec.ts`, `session.spec.ts` | — |
| `/login` | `LoginPage` | `home.spec.ts`, `layout.spec.ts`, `roles.spec.ts`, `session.spec.ts` | `AccountFlow.test.tsx` |
| `/signup` | `SignupPage` | `home.spec.ts`, `layout.spec.ts`, `monitor-flow.spec.ts`, `roles.spec.ts` | `AccountFlow.test.tsx` |
| `/verify-email` | `VerifyEmailPage` | `layout.spec.ts` | `AccountFlow.test.tsx` |
| `/dashboard` | `DashboardPage` | `pulse-workspace.spec.ts`, `session.spec.ts`, `full-journey.spec.ts` | `DashboardPage.test.tsx` |
| `/monitors` | `MonitorsPage` | `monitor-flow.spec.ts`, `roles.spec.ts` | `MonitorsPage.test.tsx`, `MonitorsPage.roles.test.tsx` |
| `/monitors/new`, `/monitors/:id/edit` | `MonitorFormPage` | `monitor-flow.spec.ts`, `roles.spec.ts` | `MonitorFormPage.test.tsx` |
| `/monitors/:id` | `MonitorDetailPage` | `monitor-flow.spec.ts` | `MonitorDetailPage.test.tsx` |
| `/incidents` | `IncidentsPage` | `full-journey.spec.ts` | `IncidentsPage.test.tsx` |
| `/incidents/:id` | `IncidentDetailPage` | `full-journey.spec.ts` | `IncidentDetailPage.test.tsx` |
| `/channels`, `/channels/new`, `/channels/:id/edit` | `ChannelsPage`, `ChannelFormPage` | `full-journey.spec.ts` | `ChannelFormPage.test.tsx` |
| `/members` | `MembersPage` | `roles.spec.ts` | `MembersPage.test.tsx` |
| `/profile` | `ProfilePage` | `full-journey.spec.ts` | `ProfilePage.test.tsx` |
| `*` (404) | `MissingPage` | `layout.spec.ts`, `full-journey.spec.ts` | — |

---

## 4. Running GUI Tests

Run all commands from the `frontend/` directory:

```powershell
# 1. Install Playwright browser binaries (first time only)
npx playwright install

# 2. Build the production bundle required by vite preview
npm run build

# 3. Run the full Playwright E2E suite across Chromium, Firefox, and WebKit
#    (Use --workers=2 on constrained machines to avoid CPU contention timeouts)
npx playwright test --workers=2

# 4. Run a single browser or spec
npx playwright test --project=chromium
npx playwright test e2e/full-journey.spec.ts --project=chromium

# 5. Run Vitest component & UI unit tests
npm test
```
