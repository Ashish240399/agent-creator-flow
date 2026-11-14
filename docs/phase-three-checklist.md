# Phase 3 checklist: ship surfaces

PRD section 17 defines Phase 3 as: the API dialog, widget, SDKs, flow configuration and API keys (section 11), executions (12.1), human in the loop, and the Assistant builder.

**Gate:** an external web page embeds the widget against a key-protected flow, and a paused run resumes through the API.

## Decisions

| Question | Decision |
|---|---|
| Product name | **Agent Creator** (app, page titles, docs). |
| Widget name | **agentstudio**: the script, web component and global object use this name, for example `<agentstudio-chatbot>` and `AgentStudio.init({...})`. |
| SDKs | TypeScript only for now. Python later. |
| Sandbox for user code | An isolated VM inside the app, free to run: QuickJS compiled to WebAssembly (`quickjs-emscripten`, MIT licence). It has no Node, file or network access, and runs with memory and time limits. It also works on serverless hosting, where native add-ons such as `isolated-vm` are fragile. This turns on Custom Function and JavaScript custom tools. |

## Slice 1: API keys and flow configuration (done)

| Item | Status | Notes |
|---|---|---|
| API keys (8.3) | Done | Created in Resources → API keys. A key is 256 random bits prefixed `ac_`, stored as a SHA-256 hash and shown once. The list shows a prefix, the flows using the key, and when it was last used. Keys can be renamed; deleting one in use is blocked and names the flows. **Differs from the PRD:** there is no reveal toggle, because a hashed key cannot be revealed. |
| Key-protected flows (11.3) | Done | Assign a key in Configuration → Security. Calls must send `Authorization: Bearer <key>` (401 otherwise). The key is compared in constant time. |
| Public flows | Done | **Differs from the PRD's "public by default":** a flow with no key is private until the owner turns on Make public, so a flow ID alone cannot spend the owner's model credits. The owner's own signed-in session (the test chat) always works. |
| Allowed domains (11.3) | Done | Checked against the `Origin` header (403, with an optional custom message). CORS headers and preflight answers are sent only for allowed origins. A request with no Origin is refused when a list is set. |
| Rate limit (11.2, 11.3) | Done | Per flow and caller IP, with a fixed window and a custom message (429 with `Retry-After`). Counters live in MongoDB with a TTL index, so the limit holds across serverless instances. Set `TRUSTED_PROXY_COUNT` to the number of proxies in front of the app (1 on Vercel); with 0, all callers share one counter. |
| Override allow-list (10, 11.2) | Done | Off by default. The owner allows start state, specific workspace variables, and node parameters per node. A bare value applies to every allowed node; an object keyed by node ID targets one node. Anything else is ignored. `sessionId` is always accepted. Overridden variables must already exist. This also finishes the Phase 2 leftovers `overrideConfig.vars` and `startState`. |
| Starter prompts (11.2) | Done | Shown in the test chat; the widget will use them too. |
| Chat feedback (10, 11.2) | Done | Thumbs up or down on each answer: `POST /api/v1/feedback`, stored in `chat_feedback`, using the same access rules as the prediction endpoint. |
| API code dialog (11) | Done | Configuration → Use in your app gives cURL, JavaScript and Python snippets pre-filled with the host, flow ID and key header, with an option to show the allowed override keys. |
| Own model keys | Done | Every user brings their own model API key, as PRD section 1a requires ("builder supplies their own provider key"). Model nodes and semantic stores must select a workspace credential, and the validator says so. The server's keys are a fallback only under `npm run dev` with `ALLOW_SERVER_MODEL_KEYS=true`, for local testing. Production builds (`NODE_ENV=production`) and Vercel deployments never use them, whatever the setting says. |
| Chat type | Done | Messages from the test chat are `INTERNAL`; key or public calls are `EXTERNAL`. |
| Prediction response | Done | Adds `sourceDocuments` and `usedTools` (JSON) and the matching stream events. |

## Slice 2: executions, human in the loop, widget, SDK, sandbox, MCP and assistants (done)

| Item | Status | Notes |
|---|---|---|
| Executions screen (12.1) | Done | Workspace → Executions (history icon). Filter by flow, state, session ID and date range; page through results; select rows and bulk delete. A run's detail shows a node tree (Iteration children grouped by item) with each step's input, output, flow state, tool calls with arguments and results, sources, timing and errors. Test-chat runs link to their execution. APIs: `GET/DELETE /api/executions`, `GET/DELETE /api/executions/{id}`. Tool-call arguments are recorded for runs from now on; older runs show tool names only. |
| Human Input node | Done | Pauses the run with a message and two buttons (labels editable), with optional feedback. The run continues on the Proceed or Reject branch; feedback becomes the step's output. |
| Require approval on agent tools | Done | Agent → Tools → **Ask first** per tool. The run pauses before that tool runs and lists the calls; Reject tells the model the call was refused (with the feedback) and the tool never runs. Other tools in the same round still run. |
| Pause and resume | Done | A paused run's response has `action` and the execution is `WAITING`. Its checkpoint (step outputs, state, loop counts and, for an Agent, the stored model messages) is saved with the execution, together with the flow as it ran. A later prediction with the same `chatId` and `humanInput: { type, feedback?, actionId? }` claims it atomically and continues, in any instance, after a restart, and even if the flow was edited since. A stale `actionId` or a second answer gets 409. Tested across a real server restart. |
| Abort (`PUT /api/v1/chatmessage/abort/{flowId}/{chatId}`) | Done | Same access rules as prediction. Stops a running flow (at once on the same instance; another instance sees a flag within about 1.5 seconds) and ends a run waiting for input. The test chat's stop button and the widget call it. |
| agentstudio widget (11.1) | Done | `public/agentstudio.js`, no dependencies: `<agentstudio-chatbot flow-id="…">` or `AgentStudio.init({ … })`. Popup bubble or full-page mode; colour, title, welcome message, placeholder, light/dark/auto and left/right position; streaming; sources; thumbs feedback; starter prompts; approval buttons with feedback; stop; new conversation; the conversation survives a reload. Defaults come from Configuration → Chat via `GET /api/v1/public-chatbotConfig/{flowId}` (same access rules). The embed code is in Configuration → Use in your app. Answers render as Markdown (added 2026-11-14, see B3). |
| Public chatbot page | Done | `/chatbot/{flowId}` for public flows without a key (and for the owner). A key-protected flow can only be embedded with its key. The app's own origin is always allowed, so the page works with an allowed-domains list. |
| TypeScript SDK | Done | `packages/sdk` (`agent-creator-sdk`, not yet published to npm). `createPrediction()` resolves to the answer, or with `streaming: true` to an async iterator of events; also `abort()`, `sendFeedback()` and `collectText()`. Errors are `AgentCreatorError` with the HTTP status. |
| Sandbox | Done | QuickJS compiled to WebAssembly (`quickjs-emscripten`). A fresh VM per run, no Node, file or network access, 2 second limit and 32 MB memory. **Custom Function** gets `$input`, `$flow`, `$vars`, `$iteration` and its own input variables; **JavaScript tools** (new tool type) get `$args` and the `$vars` they name. Code may use `await` on its own promises. `next.config.ts` keeps the `.wasm` file out of the bundle and ships it with the functions. |
| Flow as MCP server (8.5) | Done | `POST /api/v1/mcp/{flowId}`, streamable HTTP, stateless. One tool, `ask_<flow name>`, takes `question`, `chatId`, `sessionId` and `humanInput`, so paused runs can be answered through MCP too. Only the flow's own API key is accepted; a flow without a key cannot be served. The rate limit applies; allowed domains do not, since MCP clients are not browsers. Client config is in Configuration → Use in your app. |
| Assistant builder (5.1) | Done | Workspace → Assistants. A form for one Agent (name, description, model and key, instructions, knowledge, tools with approvals, memory, conversation starters) with a live chat beside it. An assistant is an ordinary flow (Start → Agent, `kind: "assistant"`), so the API, widget, MCP and Executions work the same. **Open on canvas** adds more steps; after that the form shows it as canvas-only. |
| Gate | Passed | See below. |

**Limits worth knowing.** Human Input and tools that need approval cannot run inside an Iteration or a subflow; validation flags this. Allowed domains apply to browsers only: a request with the flow's valid API key and no `Origin` header is treated as a server and skips the list (B1, done 2026-11-14). An unlisted browser origin is still refused, with or without the key.

## Gate test

`npm run gate` (`scripts/gate-test.mjs`) runs against a live server and needs no model key: the flow is Start → Custom Function → Human Input → Direct Reply. It creates a throwaway account, so point `GATE_APP_URL` at a test deployment. It checks, from an external page origin (`GATE_PAGE_ORIGIN`): the widget script is served; CORS preflight only for the allowed page; widget config needs the key and the domain; wrong or missing keys get 401; the streamed widget request pauses with `action` after the sandboxed code ran; the run is `WAITING` in Executions; a stale action ID gets 409; `humanInput` through the API resumes it on the right branch; a second answer gets 409; the execution finished with every step; abort ends a waiting run; and the MCP endpoint lists and runs the flow, including resuming through MCP. `--pause-only file` and `--resume file` split the run so the server can be restarted in between.

Result on 2026-11-13 against a production build (`next start`) with a fresh MongoDB: all 14 checks passed, and a run paused before a full server restart resumed after it (4 of 4 resume checks). The real `agentstudio.js` was also driven in jsdom on a page at another origin: it loaded the flow's settings, streamed an answer that paused with Send and Discard buttons, resumed on Send with feedback, saved a thumbs up, kept the conversation for a reload, and showed the refusal message on a page whose domain was not allowed. That jsdom check is not in the repository, and no real browser was available, so the widget still needs a manual look in Chrome, Safari and Firefox.

## Start here next

Status on 2026-11-14: every Phase 3 feature is built and committed, and the automated gate passed on 2026-11-13. What is left needs a real database or real browsers, which the cloud sessions could not reach: the manual tests below (T1 to T12), a fresh `npm run gate` run against a test deployment, and publishing the two SDKs (your npm and PyPI accounts). Automated checks that do run without a database: `npm test` (148 unit tests), `npm run test:widget` (8 widget checks in Chromium against a stand-in API) and `npm run test:python` (8 Python SDK tests).

### 1. Still to test (manual, in a real browser)

None of these have been clicked through in a browser yet. Use `npm run dev` with MongoDB and your own model key.

| # | What to test | How | Pass when |
|---|---|---|---|
| T1 | Human Input on the canvas | Add Start → LLM → Human Input; connect Proceed and Reject to two Direct Replies. Send a message in the test chat. | The node shows Proceed and Reject handles; the chat shows the message with two buttons and a feedback box; each button continues on its branch; the node dot turns pink while waiting. |
| T2 | Tool approval with a real model | On an Agent, select Calculator and tick **Ask first**. Ask "What is 17 × 23?". Try Approve, then a new chat with Reject and feedback. | The run pauses and lists `calculator(...)`; Approve gives the answer; Reject never runs the tool and the agent says it did not. |
| T3 | Custom Function and JavaScript tools | Add a Custom Function that uses `$input`, `$flow.state` and an input variable. Create a JavaScript tool on the Tools page, run **Test call**, then attach it to an Agent. | Output is correct; an infinite loop fails after about 2 seconds with a clear message. |
| T4 | Executions screen | Open Executions from the left nav and from a test-chat message's "execution" link. Try every filter, paging, bulk delete and a run that used an Iteration. | Filters narrow the list; the detail shows input, output, state, tool calls, sources and timing; Iteration children are grouped by item. |
| T5 | Stop | Send a long request and press stop in the test chat and in the widget. | The run ends as Stopped in Executions. |
| T6 | Widget in real browsers | Make a plain HTML page on another port that embeds the widget (popup and full mode); add that origin to Allowed domains. Test in Chrome, Safari and Firefox, on desktop and a phone-width window, in light and dark mode. | Bubble opens and closes (Escape too); answers stream; sources, thumbs and approval buttons work; reload keeps the conversation; "new conversation" clears it; an unlisted origin shows the refusal message. |
| T7 | Public chatbot page | Make a flow public with no key and open `/chatbot/{flowId}` in a private window. Then assign a key. | Works while public; shows "not available" once a key is assigned. |
| T8 | Configuration dialog | Chat tab: title, colour, welcome text, placeholder. Use in your app: each of the six snippet tabs. | Widget picks up the settings; copied snippets run as written (try the SDK and MCP ones). |
| T9 | MCP from a real client | Add the MCP snippet to Claude Desktop, Claude Code or the MCP Inspector, with the flow's key. | The client lists `ask_<flow name>`, gets answers, and can answer a paused run with `humanInput`. |
| T10 | Assistant builder | Create an assistant with a document store and a tool; chat with it on the right; reopen it; open it on the canvas, add a node, and come back. | It saves and chats; starter prompts appear; after the canvas edit the form says it is canvas-only. |
| T11 | Stop across instances | Run two `next start` processes on different ports against the same database; start a long run on one and call the abort endpoint on the other. | The run stops within about 2 seconds. |
| T12 | Deploy | Deploy a preview to Vercel and run `GATE_APP_URL=<preview URL> npm run gate`. | 14 checks pass, which also proves the QuickJS `.wasm` file ships with the functions. |
| T13 | Lint | `npm run lint` | **Passes, 2026-11-14.** `next lint` was never configured (it opened a setup prompt and is deprecated), so lint now runs the ESLint CLI with `eslint-config-next` (`eslint.config.mjs`). Fixed: a variable named `module` in the sandbox, an unused constant. The widget keeps its older-JavaScript style, with two TypeScript style rules off for `public/*.js`. |

### 2. Still to build or decide

Ordered by how much they matter. None of these block the gate.

| # | Item | Why | Notes |
|---|---|---|---|
| B1 | Requests without `Origin` when a flow has allowed domains | **Done 2026-11-14.** | `domainCheckPasses` in `src/lib/agentflow/flow-config.ts`, used by `authorizeFlowRequest`: a valid key with no `Origin` skips the domain list; an unlisted browser origin is still refused. Unit test in `test/phase-three-access.test.mjs`; `scripts/gate-test.mjs` now calls the API without `Origin` and checks a wrong key still gets 401. |
| B2 | Automated browser test for the widget | **Done 2026-11-14.** | `npm run test:widget` (`scripts/widget-browser.mjs`): the real `agentstudio.js` embedded on a page at another origin, against a stand-in API with real cross-origin requests. Checks settings, streaming, pause and approve with a note, thumbs, reload, new conversation, Escape, full mode, 390px dark mode, footer and launcher icon, and a refused origin. Chromium only: Safari and Firefox are still T6. |
| B3 | Markdown in widget answers | **Done 2026-11-14.** | One parser, `src/lib/markdown.ts`, builds a tree; the test chat renders it with React (`src/components/markdown.tsx`) and the widget with DOM calls. `npm run build:widget` compiles the same parser to ES5 into `public/agentstudio.js`, and a test fails if that copy is stale. No `innerHTML` on model text; links only http, https and mailto. Headings, lists, code blocks with a copy button, tables, quotes, links, bare URLs. |
| B4 | Publish the SDKs | Yours to do: needs your npm and PyPI accounts. | `packages/sdk` builds (`npx tsc -p packages/sdk`); `packages/sdk-python` has a `pyproject.toml`. Pick the package names and licence, add a CI build, publish. |
| B5 | Python SDK | **Done 2026-11-14.** | `packages/sdk-python`, standard library only: `create_prediction` (with `streaming=True` and `human_input`), `abort`, `send_feedback`, `collect_text`. Tested against a local server: `npm run test:python`. |
| B6 | Human Input inside an Iteration or a subflow | **Decided: not in Phase 3.** Flowise blocks this too, so it is not a parity gap. | Refused with a validation error, and a subflow that pauses fails the run with a clear message. Allowing it needs the checkpoint to store Iteration progress (harder now that items can run in parallel) and nested-run state. Revisit if users ask. |
| B7 | Executions polish | **Done 2026-11-14.** | A running run refreshes itself (detail and list); answer a waiting run from its detail with an optional note; stop a running run or end a waiting one; export a run as JSON (`/api/executions/{id}/export`). |
| B8 | Widget extras | **Partly done 2026-11-14.** | Built: footer text and link, "Powered by" on or off, custom launcher icon (Configuration, Chat tab; https only). Not built, because each needs new server work and is tracked as its own row in `replica/features.csv`: image and file upload, voice input, text-to-speech, the lead form, follow-up prompts. |

### 3. Where the code is

| Area | Files |
|---|---|
| Run service (prediction, resume, abort, MCP all use it) | `src/lib/server/flow-runner.ts` |
| Engine: pause, resume, approvals, Custom Function | `src/lib/agentflow/engine.ts`, `src/lib/agentflow/nodes.ts` |
| Executions storage and API | `src/lib/server/executions.ts`, `src/app/api/executions/` |
| Executions page | `src/components/executions-manager.tsx` |
| Sandbox | `src/lib/server/sandbox.ts`, `next.config.ts` |
| Widget, public page, widget config API | `public/agentstudio.js`, `src/app/chatbot/[flowId]/page.tsx`, `src/app/api/v1/public-chatbotConfig/` |
| Abort and MCP endpoints | `src/app/api/v1/chatmessage/abort/`, `src/app/api/v1/mcp/` |
| SDK | `packages/sdk/` |
| Assistant builder | `src/components/assistant-builder.tsx`, `src/lib/agentflow/assistant.ts` |
| Tests | `test/phase-three-hitl.test.mjs`, `test/sandbox.test.mjs`, `test/sdk.test.mjs`, `scripts/gate-test.mjs` |

### 4. Also added on 2026-11-14 (beyond the Phase 3 list)

- **HTTP node: pass error responses on.** A setting on the node; a 4xx or 5xx becomes `{"error", "status", "body"}` for a Condition to branch on, instead of ending the run. Tests: `test/http-node.test.mjs`.
- **Iteration: run items at the same time.** Up to 5 at once, results in item order, each item with its own `$iteration`, step outputs and Loop counts. Tests: `test/iteration-parallel.test.mjs`.
- **Templates (S09)**: see `replica/build-log.md`.

