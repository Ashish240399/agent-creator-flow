# Status and next steps

Last updated 2026-11-15 (Phase 4 in progress). Start here when you pick the project up again.

## Phase 4 and 5: where it stopped (2026-11-15)

Plan and decisions: `docs/superpowers/plans/2026-11-15-phase-4-and-5.md`. Everything below is on branch
`claude/zealous-tesla-7qv2kh`, not yet merged into `dev`. 242 tests pass.

**Built (Phase 4):**
- Workspaces and roles (owner, admin, editor, viewer), checked on every request; a test fails if a new route forgets the role check.
- Team page (`/workspace/team`): invite links, members, role changes, leave, create / rename / switch / delete workspaces; workspace switcher in the builder header.
- Plans (Free, Pro, Business in `src/lib/agentflow/plans.ts`), monthly message metering and quotas on workspaces, seats and flows; Plan and usage page (`/workspace/billing`).
- Single sign-on with OpenID Connect, DNS-verified domains, Require SSO (the owner keeps a password).
- Queue mode: durable job queue in MongoDB (`src/lib/server/jobs.ts`); document processing and evaluation runs run on it; daily cron in `vercel.json`.
- Hardening: audit log (Activity on the Team page), password change, sign out everywhere, sign-in rate limits, security headers.

**Built (Phase 5):**
- **Flow categories:** labels on flows and assistants. Edit them with the tag button in the Flows list, filter the list by one, search matches them. Kept by canvas saves and duplicates, carried in exported files (`src/lib/agentflow/flow-categories.ts`).
- **Analytics providers:** Langfuse and LangSmith credential types, and an Analytics tab in each flow's Configuration. Every run (finished, paused or failed) is sent as a trace with a span per step after the response; a provider that is down never affects the run. The tab shows whether the last trace arrived and can send a test trace. Cloud hosts work as they are; a self-hosted Langfuse or LangSmith host must be in `OUTBOUND_ALLOWED_HOSTS` (`src/lib/agentflow/analytics.ts`, `src/lib/server/analytics.ts`).
- **Evaluations** (`/workspace/evaluations`, flask icon in the builder): datasets (rows of input and expected output, CSV import and export, up to 500 rows), evaluators (exact match, contains, regular expression with a time limit, valid JSON, LLM judge), runs of a flow over a dataset on the job queue, pass rates per evaluator, timing, each row's answer linked to its execution, and comparing two runs row by row. A run counts as one evaluation run and each row as one message on the owner's plan (`src/lib/agentflow/evaluations.ts`, `src/lib/server/evaluations.ts`).

**Remaining, in this order:**
1. **Stripe billing (needs you).** Install the Stripe integration from the Vercel Marketplace on the `agent-creator-flow` project (it needs your Stripe account). Then build Checkout, the Customer Portal and the signed webhook against the env vars it adds; `saveBillingAccount` in `src/lib/server/billing.ts` is what the webhook calls. Until then `billingConnected` is false and everyone gets `DEFAULT_PLAN`.
2. **Before deploying, set `DEFAULT_PLAN`** in Vercel (production and preview). Without it every existing account falls to the Free limits (500 messages a month, 1 workspace, 2 seats, 5 evaluation runs). Set `business` to keep today's behaviour until billing is live. Also set `CRON_SECRET` (16+ random characters).
3. **Check by hand** with your real database and real services:
   - invite a second account, switch workspaces, try a viewer;
   - set up SSO against a test identity provider (Google Workspace or Okta developer account);
   - add a PDF to a semantic store (queued);
   - send a test trace to Langfuse and LangSmith with real keys (this session had no network route to them; the payloads follow their ingestion and batch APIs and are covered by tests, but no real service has accepted one yet);
   - run an evaluation with an LLM judge using a real model key.
4. **Later ideas, not started:** scheduled evaluation runs, evaluating a single Agent node instead of a whole flow, more analytics providers (for example Arize Phoenix or Helicone), saved evaluator presets.

**Not verified here:** a real MongoDB (this session uses an in-memory stand-in), a real identity provider, Stripe, Langfuse, LangSmith and real model calls from the LLM judge.

## Where we are

Phases 1, 2 and 3 of the PRD are built and on `dev`. The Phase 3 gate (an external page embeds the widget against a key-protected flow, and a paused run resumes through the API) passed on 2026-11-13. What is left for Phase 3 is checking it by hand against a real database and in real browsers (see "Next" below).

The Replica gap work against Flowise (`replica/`) is done for all the screens it planned: S01 Flows list, M2 Markdown, S06 Conversations and S09 Templates. The feature matrix is `replica/features.csv` and the build log is `replica/build-log.md`.

## Deployment

- **Vercel project:** `agent-creator-flow` in your team, linked to this GitHub repository.
- **Production branch: `main`.** Every push to `main` deploys to production; pushes to other branches (such as `dev`) get preview deployments.
- **Production address:** https://agent-creator-flow.vercel.app (first deployed 2026-11-14 from `main`, build ready in about 1.5 minutes)
- **Environment variables (production and preview), set 2026-11-14:** `MONGODB_URI` (the same Atlas database as local development), `MONGODB_DB`, `APP_SESSION_SECRET`, `CREDENTIALS_ENCRYPTION_KEY` (the same as local development, so credentials saved from either place decrypt in both), `OUTBOUND_ALLOWED_HOSTS`, `TRUSTED_PROXY_COUNT=1`, `ALLOW_SERVER_MODEL_KEYS=false`. Secrets are stored as Sensitive. No server model keys: every user adds their own in Credentials.
- **Checked live:** the app reaches MongoDB from Vercel (a lookup of an unknown flow answers "Flow not found"), with no runtime errors.
- **To change a value:** Vercel, Project Settings, Environment Variables, then redeploy the latest production deployment. Never change `CREDENTIALS_ENCRYPTION_KEY` once credentials are saved: they could no longer be decrypted.
- **Branch flow:** work on feature branches, merge into `dev` (preview), then merge `dev` into `main` to release.

## What is built

| Area | What you get | Where |
| --- | --- | --- |
| Builder | Agentflow canvas with 15 node types, validation, test chat with streaming, stop, Markdown and code copy | `src/components/agent-builder.tsx`, `src/lib/agentflow/` |
| Flows list (S01) | Search, cards or table, rename, duplicate, export and import JSON, delete, Save as template | `/workspace/flows` |
| Templates (S09) | 9 built-in patterns (support router, human approval, extraction, documents with retry, research in parts, supervisor with workers, SQL agent, call a specialist flow, front desk handoff), your own templates, preview, Use template; Save as template from the Flows list and the canvas | `/workspace/templates`, `src/lib/agentflow/templates/` |
| Conversations (S06) | Every chat per flow, with filters, stats, ratings, delete and export | `/workspace/flows/{id}/messages` |
| Knowledge and tools | Credentials, variables, document stores (PDF, Word, web, text), custom HTTP and JavaScript tools, remote MCP tools | `/workspace/resources`, `/workspace/document-stores`, `/workspace/tools` |
| Engine | Human Input and tool approval with pause and resume; Loop; Iteration, optionally running up to 5 items at once; HTTP node that can pass error responses on; Custom Function in a QuickJS sandbox | `src/lib/agentflow/engine.ts` |
| Ship surfaces | Prediction API with streaming, API keys, allowed domains, rate limits, abort, feedback, MCP server per flow, embeddable widget (`public/agentstudio.js`) with footer, "Powered by" switch and launcher icon, public chatbot page | `src/app/api/v1/` |
| SDKs | TypeScript (`packages/sdk`) and Python (`packages/sdk-python`); both built and tested, neither published | `packages/` |
| Chat uploads | Images for vision models (switch **Accept image uploads** on an Agent or LLM node) and documents read into the message (Configuration > Chat > File upload), in the test chat, the widget, the chatbot page, the API (`uploads`) and both SDKs; Conversations lists what was attached | `src/lib/agentflow/uploads.ts`, `src/lib/server/flow-runner.ts` |
| Chat extras | Follow-up prompts after each answer; a Start node that starts from a form (`{{ $form.name }}`); summary and summary-buffer memory | Configuration > Chat; Start and Agent/LLM node settings |
| Canvas | Undo and redo (Ctrl+Z, Ctrl+Shift+Z, toolbar), copy and paste nodes (Ctrl+C, Ctrl+V) | `src/lib/canvas-history.ts`, `src/components/use-canvas-history.ts` |
| Chat message API | `GET`/`DELETE /api/v1/chatmessage/{flowId}` with Flowise filters; owner session or the flow's API key only | `src/app/api/v1/chatmessage/[flowId]/route.ts` |
| Executions | Every run with its steps; live refresh, answer or end a waiting run, stop a running one, export as JSON | `/workspace/executions` |
| Assistant builder | Form-based agent with stores and tools | `/workspace/assistants` |

## How to check it

| Command | What it runs | Needs |
| --- | --- | --- |
| `npm test` | 187 unit and engine tests (templates run end to end with a stand-in model) | nothing |
| `npm run typecheck`, `npm run lint` | TypeScript and ESLint | nothing |
| `npm run test:widget` | 11 widget checks in Chromium against a stand-in API | nothing |
| `npm run test:python` | 10 Python SDK tests against a local server | Python 3.9+ |
| `npm run gate` | The Phase 3 gate, 14 checks | a running app and a test database |
| `npm run e2e`, `npm run e2e:browser` | Flows, test chat and Conversations end to end | a running app and a test database |

## Next

In this order.

1. **Check Phase 3 by hand.** Production is live with the real database, but nothing below has been clicked through yet.
   - Run `npm run dev` with your MongoDB and your own model key, and work through T1 to T12 in `docs/phase-three-checklist.md`.
   - Run `GATE_APP_URL=https://agent-creator-flow.vercel.app npm run gate` (T12). It creates a throwaway account in the shared database.
   - Try the new pieces once: save a flow as a template and use it; open each built-in template; run the SQL template against a read-only test endpoint; answer a waiting run from Executions; turn on "Run items at the same time" on an Iteration.
   - Look at the widget in Safari and Firefox (the automated test covers Chromium only).
   - Try the 2026-11-15 additions with a real model and database: follow-up prompts (Configuration > Chat), a Start node set to **A form**, an Agent with **Summary buffer** memory over a long chat, undo/redo and copy/paste on the canvas, and adding a PDF to a semantic document store (it now processes in the background).
   - Try chat uploads with a real model: turn on **Accept image uploads** on an Agent with a vision model and **File upload** in Configuration > Chat, then attach a photo and a PDF in the test chat and in the widget, and ask about both.
2. **Publish the SDKs** (yours: needs your npm and PyPI accounts). Choose the package names and licence, add a CI build, publish `packages/sdk` and `packages/sdk-python`.
3. **Keep `main` as the release branch.** `main` now exists and deploys to production; merge `dev` into it whenever a set of changes has passed the checks in step 1.
4. ~~**Remaining should-haves**~~: all built on 2026-11-15 (chat uploads, follow-up prompts, Start node form, summary memory, chat message API, canvas undo/redo and copy/paste, background document processing). See `replica/build-log.md`, U1 to U3. Only publishing the Python SDK (step 2) is left among the should-haves.
5. **Phase 4: teams and billing** (PRD section 13): roles, workspaces, invites, SSO, plans and metering (needs your Stripe account), queue mode, security hardening. Gate: a paying team of three with different roles works in two workspaces under quota.
6. **Could-haves** when there is demand: text-to-speech and speech-to-text, lead form, input moderation, OAuth2 credentials, analytics providers, evaluations, flow categories, workspace export, Flowise JSON import (Phase 5).

## Decisions to remember

- Human Input inside an Iteration or a subflow stays refused (Flowise blocks it too).
- The chat message API needs the owner's session or the flow's API key. A public flow without a key is refused there, unlike the prediction API, so strangers can't read everyone's chats.
- Follow-up prompts reuse one of the flow's own Agent or LLM nodes (its model and key) instead of a separate key picker.
- A Start node set to a form needs `form` on every run; each submission starts a new run.
- The Document stores page processes in the background; the public upsert API (`/api/v1/document-store/upsert`) still waits and returns counts, as Flowise's does.
- Built-in templates are TypeScript modules, not JSON, because the test loader only transpiles `.ts`.
- Templates that need something from your workspace (a document store, a query endpoint, a flow to call) open with that one field empty, and the validator asks for it.
- The SQL template only ever sends one read-only query; the endpoint should still use a read-only database user.
- A secret typed straight into a node's settings (an HTTP header, code) is copied into templates and exports, like in Flowise; only credential references are stripped. Use credentials or variables for secrets.
