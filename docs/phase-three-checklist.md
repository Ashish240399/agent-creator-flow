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

## Remaining Phase 3 work, in order

1. **Executions screen (12.1):** list with filters and bulk delete; run detail with a node tree, inputs, outputs, state, tool calls, sources and timing; links from test-chat messages.
2. **Human in the loop:** Human Input node and Require Human Input on agent tools; the run pauses as a checkpoint and returns `action`; `humanInput` on a later prediction resumes it, even after a restart. Plus `PUT /api/v1/chatmessage/abort/{flowId}/{chatId}`.
3. **agentstudio widget (11.1):** dependency-free web component with popup and full-page modes, theming, streaming, sources, feedback, starter prompts and approval buttons. Also a public chatbot page at `/chatbot/{flowId}`.
4. **TypeScript SDK:** `createPrediction()` returning a promise, or an async iterator when streaming.
5. **Sandbox:** QuickJS for Custom Function and JavaScript custom tools.
6. **Flow as MCP server (8.5)**, using a flow's API key.
7. **Assistant builder (5.1).**
8. **Gate test** and this checklist updated.
