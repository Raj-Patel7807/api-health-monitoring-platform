# PulseWatch frontend audit

## Changes applied

| Finding | Fix | Files |
| --- | --- | --- |
| The public pages and workspace used a blue palette and photography. | Near-black and white surfaces use Storm Green and Vivid Cyan accents. Alert states retain readable status colors. The landing page uses a fixed dark treatment, while authentication and the workspace follow the saved theme. | [Palette](../../frontend/src/app/pulse.css), [identity](../../frontend/src/app/components/Identity.tsx) |
| The side rail took width from tables and made narrow layouts scroll sideways. | The active tabs sit in a persistent top bar. Phones have three core tabs and a drawer. Data tables reflow into labeled cards and retain table semantics. | [Shell](../../frontend/src/app/components/WorkspaceLayout.tsx), [navigation](../../frontend/src/app/components/AppNav.tsx), [responsive styles](../../frontend/src/app/workspace.css) |
| The summary strip had square dividers and gave every value the same emphasis. | Five rounded tiles use status markers, fixed-width figures, and a short tick when a value changes. Hover light only animates opacity. | [Dashboard](../../frontend/src/app/pages/DashboardPage.tsx), [tiles](../../frontend/src/app/analysis.css) |
| The dashboard mixed health and latency without telling the reader which checks were counted. | The fleet pulse shows up to 30 recently checked active endpoints. Percentiles use one latest timed response per active endpoint and show the sample size. The 3D constellation lets users filter failing endpoints, select a node or use the picker, see its latest check, and open its monitor or incident. | [Fleet pulse](../../frontend/src/app/components/FleetSnapshot.tsx), [constellation](../../frontend/src/app/components/Constellation.tsx) |
| The monitor page exposed individual results with little context for trends. | Time presets, custom bounds, and an optional preceding-period comparison feed P50, P95, P99 and pass counts. Missing timings remain visible in the check history. LTTB caps the measured trace to 80 points. | [Check history](../../frontend/src/app/components/CheckHistory.tsx), [percentile chart](../../frontend/src/app/components/HistoricalAnalytics.tsx), [time windows](../../frontend/src/lib/historyWindow.ts) |
| Button widths changed during requests. The alternate monitor action took a second primary slot. | Buttons keep their labels centered with room for pending and success icons. Workspace primary actions have a neutral white hover. The Add monitor split action has one focus ring and a keyboard-operable menu. | [Button](../../frontend/src/app/components/ActionButton.tsx), [split menu](../../frontend/src/app/components/AddMonitorSplit.tsx), [interaction styles](../../frontend/src/app/interactions.css) |
| Generic illustrations, emoji, and an AI import label gave some screens the appearance of placeholders. | The import action describes Markdown extraction. It opens a keyboard-accessible dialog and previews the real results. Diagnostic icons and demo labels describe their actual purpose. | [Import dialog](../../frontend/src/app/components/ImportMarkdownModal.tsx), [demo](../../frontend/src/app/components/ProductDemo.tsx), [verification](../../frontend/src/app/pages/VerifyEmailPage.tsx) |
| Password controls were repeated and had different behavior on each screen. | A shared field handles visibility, Caps Lock, length and nonblank requirements, and a separate strength estimate. Password managers can fill it and passwords are accepted as pasted. | [Password field](../../frontend/src/app/components/PasswordField.tsx), [signup](../../frontend/src/app/pages/SignupPage.tsx), [profile](../../frontend/src/app/pages/ProfilePage.tsx) |
| Loading rows, retry messages, and empty states varied between screens. | Shared feedback supplies cool skeletons and copyable error references. Failed widgets can retry independently. First-run setup reflects the saved endpoint, channel, and team records. | [Feedback](../../frontend/src/app/components/PageFeedback.tsx), [widget boundary](../../frontend/src/app/components/ContentBoundary.tsx), [setup checklist](../../frontend/src/app/components/SetupChecklist.tsx) |
| The homepage introduction was broad and the demo loaded with the first screen. | The lead states what PulseWatch checks and when it alerts. The primary CTA starts onboarding and the second opens an explicitly labeled sample. A compact sample panel connects three diagram nodes. The interactive demo remains deferred. | [Homepage](../../frontend/src/app/pages/HomePage.tsx), [sample preview](../../frontend/src/app/components/HeroPreview.tsx), [demo loader](../../frontend/src/app/components/LazyDemo.tsx) |

## Layout stability and theme checks

- An active navigation tab now keeps its width while routes load. Link hover and keyboard focus warm up route code and safe read queries. Cached lists stay visible during refresh.
- Early theme selection, fixed image geometry, and instant tab text colors remove the light-on-light frame that appeared during theme changes.
- Pending button text, auth forms, and chart placeholders reserve space. The auth shell now stays mounted while form code loads. Mobile Lighthouse measurements moved from roughly 0.058 CLS on the auth routes to zero in the follow-up checks. Live rows keep their monitor IDs as keys so a status update retains focus.
- Signal dots travel along the homepage and auth paths on entry, then settle. The paths and fixed dots remain visible when reduced motion is enabled.
- Desktop tables preserve their column and number alignment. Narrow layouts label each field and provide a drawer for workspace settings. Toasts and sheets can be dismissed by a scoped swipe.
- The homepage, signup, dashboard, and check history were inspected in Chromium at desktop and phone widths. The status menu, mobile navigation, sample workspace, endpoint picker, and chart controls were exercised with their real interaction paths.

## Data boundaries

Percentile analysis uses the most recent 300 matching records in each period. The UI reports how many records matched and how many measured latencies were present. A previous period has the same length and ends immediately before the current range. Phase timings, SLO targets, and error-budget figures require their own measurements or configuration.

The monitor can refresh its latest saved result and display the response excerpt from that record. Manual execution and incident acknowledgment and resolution require operations that the current API does not expose. Pause and resume use the existing monitor update operation, with rollback on failure and undo after confirmation.

## Premium ideas ranked by impact and effort

| Rank | Idea | Impact | Effort |
| --- | --- | --- | --- |
| 1 | Use the health totals as shortcuts to filtered monitor views. | High | Low |
| 2 | Restore keyboard focus to the selected row after returning from a detail page. | High | Low |
| 3 | Put elapsed time and the last confirmed update beside any stale-data notice. | High | Low |
| 4 | Add lightweight keyboard shortcuts to jump between monitors and incidents. | High | Medium |
| 5 | Collapse completed setup steps into a single completion sentence. | Medium | Low |
| 6 | Group monitor lists by endpoint hostname when teams have many checks. | High | Medium |
| 7 | Pin the active check readout while scrubbing a dense chart. | Medium | Low |
| 8 | Show all durations and status codes with tabular monospace figures. | Medium | Low |
| 9 | Add a compact density setting for large monitor fleets. | Medium | Medium |
| 10 | Offer a one-click copy of the visible incident summary for handoffs. | Medium | Medium |

## Performance checks

The frontend build emits a Vite manifest for the bundle check. The initial route budget is 125 KiB of gzipped code. The complete build has a 195 KiB gzipped code budget. The landing illustration is included in the initial code budget.

Lighthouse CI checks the production build's homepage, login, and signup at a mobile viewport. The median performance score must reach 90, and median cumulative layout shift must stay at or below 0.05. These checks and their reports stay local to the CI runner. [Lighthouse CI assertions](https://github.com/GoogleChrome/lighthouse-ci/blob/main/docs/configuration.md#assertions)

## Release verification

The landing page uses white route markers and corner details above a background that fades from deep charcoal to a softer gray. Sign-in uses the same fade in dark mode and a white-to-pale-mint fade in light mode. Authentication and the workspace use the selected theme. Monitor and channel edit pages distinguish a failed request from a missing record and keep retry available. Notification channel forms page through the monitor inventory and send write-only credentials directly to the API.

The local release check used a fresh PostgreSQL database, Redis, the scheduler and worker, and a local SMTP inbox. It exercised account creation, verification email delivery, verification, sign-out, password sign-in, and monitor creation. The six workspace tabs fit 320 px, 390 px, and 1280 px viewports in light and dark themes. Playwright also checks navigation, role-based actions, session restoration, and responsive public pages in Chromium, Firefox, and WebKit.

Run `npm run test:coverage` in the frontend to generate the line coverage report under `coverage/unit`. Run `uv run pytest tests/unit --cov=app --cov-report=term-missing` in the backend to list its uncovered lines. CI requires 80% frontend and 90% backend line coverage. A deployed signup check additionally requires the correct production environment settings. [Deployment guide](../../README.md#deploy-to-vercel)
