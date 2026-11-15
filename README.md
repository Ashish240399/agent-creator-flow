# Agent Creator

A clean-room visual agent builder based on the attached Flowise-equivalent PRD. The workspace includes an Agentflow canvas, streamed test chat, prediction API, credentials, variables, document stores, and remote tools.

**Start here:** [docs/status-and-next-steps.md](docs/status-and-next-steps.md) says what is built, how to check it and what to do next.

## Local setup

1. Use Node.js 20 or newer.
2. Run `npm ci`.
3. Copy `.env.example` to `.env.local`, add the MongoDB URI, and set `APP_SESSION_SECRET` and `CREDENTIALS_ENCRYPTION_KEY` to independent random values with at least 32 characters. Each user adds their own model API keys in Credentials; the app does not spend a shared key. For local testing only, `ALLOW_SERVER_MODEL_KEYS=true` under `npm run dev` lets nodes without a key fall back to the server's `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `GOOGLE_API_KEY`. Production builds and Vercel deployments never use the server's keys, whatever this setting says. For remote HTTP and MCP tools, set `OUTBOUND_ALLOWED_HOSTS` to an exact comma-separated list of public HTTPS hostnames you trust, for example `api.example.com,mcp.example.com`.
4. Run `npm run dev`.

The interface uses Tailwind CSS v4 with shadcn/ui components in `src/components/ui`. The theme follows your device setting by default; use the toolbar switch to choose light or dark mode, and the app remembers that choice.

Environment values are server-only. Never commit `.env.local` or provider secrets.

## Knowledge and tools

Phase 2 coverage against the PRD, item by item, is in [docs/phase-two-checklist.md](docs/phase-two-checklist.md).

**Credentials.** Add OpenAI, Azure OpenAI, Anthropic or Google Generative AI keys for model nodes, and bearer, basic or API-key-header credentials for HTTP nodes. Values are encrypted with `CREDENTIALS_ENCRYPTION_KEY` and never returned. Every model node and every semantic document store must use the workspace's own key; new nodes pick it automatically. Server keys are used only in development with `ALLOW_SERVER_MODEL_KEYS=true`, never in production.

**Document stores.** Add loaders from a file (PDF, DOCX, TXT, MD, CSV, JSON, JSONL, HTML up to 5 MB), a web page, or pasted text. Choose a splitter (recursive, character, token, Markdown, code, HTML to Markdown), add metadata, preview chunks, then process. A record manager stores a hash per chunk, so re-processing skips unchanged chunks and reports added, skipped and deleted counts. Chunks can be edited, added or deleted by hand. Source files are kept in GridFS so **Refresh all** can re-run every loader. Semantic stores use OpenAI `text-embedding-3-small` and create an Atlas Vector Search index named `document_chunks_vector` on `document_chunks`. Atlas builds that index asynchronously, so text ranking is used until it is ready. With a local MongoDB server, turn semantic search off. Attach stores to Agent nodes (as context, or as a `search_knowledge` tool) or to Retriever nodes. Programmatic upserts use `POST /api/v1/document-store/upsert/{storeId}` and `POST /api/v1/document-store/refresh/{storeId}`; each loader's **View API** button shows the request.

**Tools.** Create a custom HTTP tool (input table or pasted JSON schema, icon and colour, import and export as JSON) or a remote MCP server over streamable HTTP or SSE. Headers use `{{ $vars.NAME }}` references so secrets stay in encrypted workspace variables. Discover MCP actions, select the ones to expose, and save. Built-in tools are Calculator, current date and time, Brave web search, and Request GET, POST, PUT and DELETE. Remote requests require `OUTBOUND_ALLOWED_HOSTS` and reject local or private addresses and redirects. JavaScript tools run in the QuickJS sandbox. Local-command MCP servers are not enabled. For web search, create a workspace variable named `BRAVE_API_KEY` and add `api.search.brave.com` to `OUTBOUND_ALLOWED_HOSTS`.

**Nodes.** Iteration is a container: select it and add nodes from the palette, or drag a node onto it. Children read `{{ $iteration }}`, `{{ $iteration.field }}` and `{{ $iteration.index }}`. LLM nodes can return structured JSON that later nodes read as `{{ nodeId.output.field }}`. Sticky Notes annotate the canvas and never run.

Run `npm test`, `npm run typecheck`, and `npm run build` before reviewing a branch.

## Using a flow from your app

Phase 3 progress is tracked in [docs/phase-three-checklist.md](docs/phase-three-checklist.md). Templates, Conversations and the Flows list are described in [replica/build-log.md](replica/build-log.md).

Every saved flow is callable at `POST /api/v1/prediction/{flowId}`. Open a flow's **Configuration** (sliders icon in the top bar) to choose who can call it:

- **API key:** create keys in Resources → API keys (each is shown once), then assign one to the flow. Callers send `Authorization: Bearer <key>`.
- **Make public:** without a key, outside callers are refused unless the flow is public. Your own test chat always works.
- **Allowed domains:** browser requests from other sites get 403. Use this to protect a widget, since a page can't keep a key secret.
- **Rate limit:** messages per window per caller IP. Set `TRUSTED_PROXY_COUNT` (1 on Vercel) so the real caller IP is used.
- **Overrides:** off by default; allow start state, specific variables, or node parameters that callers may change through `overrideConfig`.

The **Use in your app** tab gives cURL, JavaScript, Python, TypeScript SDK, widget embed and MCP client snippets for the flow.

**Embed the widget.** Add the site to Allowed domains, then:

```html
<script src="https://YOUR-APP/agentstudio.js" defer></script>
<agentstudio-chatbot flow-id="FLOW_ID"></agentstudio-chatbot>
```

Use `AgentStudio.init({ flowId, mode: "full", target: "#chat", theme: { primaryColor: "#4f46e5" } })` for a full-page chat. Titles, colours, welcome text and starter prompts come from Configuration → Chat. A public flow without a key also gets a page at `/chatbot/{flowId}`.

**Chat uploads.** Switch on **Accept image uploads** on an Agent or LLM node (with a model that reads images) and people can attach PNG, JPEG, GIF or WebP images; turn on Configuration → Chat → **File upload** and they can attach documents (PDF, DOCX, TXT, MD, CSV, JSON, JSONL, HTML), whose text is added to the message. Up to 4 images and 5 files, 4 MB each and 8 MB in all. Through the API send `"uploads": [{ "type": "file" | "url" | "file:full", "name", "mime", "data" }]`, where `data` is a base64 data URL (or an https link for `url`); the SDKs have `fileUpload`/`imageUrl` and `file_upload`/`image_url`. Only names and sizes are stored, never the files.

**More chat features.** Configuration → Chat → **Follow-up prompts** suggests up to three next questions after each answer (the API sends them as `followUpPrompts`). A Start node set to **A form** starts each run from a form instead of a message: steps read `{{ $form.name }}`, and the API takes `"form": { "name": value }`. Agent and LLM nodes also offer **Summary** and **Summary buffer** memory.

**Chat message API.** `GET /api/v1/chatmessage/{flowId}` lists stored messages (filters: `chatId`, `sessionId`, `chatType`, `feedbackType`, `startDate`, `endDate`, `order`, `limit`) and `DELETE` with the same filters removes them. It needs the flow's API key (or your signed-in session); being public is not enough.

**Canvas.** Ctrl+Z / Ctrl+Shift+Z undo and redo any edit, and Ctrl+C / Ctrl+V copy and paste the selected nodes with the links between them.

**Human in the loop.** A Human Input node, or an Agent tool marked **Ask first**, pauses the run. The response has `action`; send `{ "chatId": "<same chatId>", "humanInput": { "type": "proceed" } }` (or `"reject"`, with optional `"feedback"`) to continue it, even after a restart. `PUT /api/v1/chatmessage/abort/{flowId}/{chatId}` stops a run.

**TypeScript SDK.** `packages/sdk` has `AgentCreatorClient` with `createPrediction()` (a promise, or an async iterator with `streaming: true`). See [packages/sdk/README.md](packages/sdk/README.md).

**MCP server.** A flow with an API key is also an MCP server at `/api/v1/mcp/{flowId}` (streamable HTTP, `Authorization: Bearer <key>`).

**Custom code.** Custom Function nodes and JavaScript tools run in a QuickJS WebAssembly sandbox with no network, file or Node access, a 2 second limit and 32 MB of memory.

**Flows and conversations.** Workspace → Flows lists every flow and assistant: search, rename, duplicate, export as JSON (credentials and deployment settings are left out) and import, or delete. Each flow's **Conversations** page shows every chat from the test chat, the API and the widget, with ratings and comments, filters by source, feedback and date, and export or delete.

**Markdown answers.** The test chat and the widget render answers as Markdown. Both use `src/lib/markdown.ts`; after changing it, run `npm run build:widget` to copy it into `public/agentstudio.js` (a test fails until you do).

**Executions and assistants.** Workspace → Executions lists every run with filters, bulk delete and a step-by-step detail view. Workspace → Assistants builds a single-agent flow from a form.

Run `npm run gate` against a test deployment (`GATE_APP_URL=…`) to check the Phase 3 gate. It creates a throwaway account.

Run `npm run e2e` against a running app (`E2E_APP_URL=…`, default `http://localhost:3000`) to check the Flows list and Conversations against its real database: create, rename, duplicate, export, import and delete a flow, chat with it, rate an answer, filter, read, export and delete conversations, and check that another account sees none of it. It creates two throwaway accounts and deletes the flows it made. It needs no model key.

Run `npm run e2e:browser` to watch the same journey in a real browser window: it opens your installed Chrome or Edge and clicks through the Flows list, the builder's test chat (Markdown and Copy code), Conversations (transcript, filters, export, delete), a phone-width check and dark mode, naming each step in a banner at the bottom of the page. A screenshot of every step goes to `e2e-screens/`. `E2E_HEADLESS=1 E2E_SLOWMO=0` runs it fast without a window.



1. Start the app with MongoDB, a usable OpenAI API key or workspace credential, `CREDENTIALS_ENCRYPTION_KEY`, and the exact public hostnames for the two remote tools in `OUTBOUND_ALLOWED_HOSTS`.
2. In **Document stores**, create a store and add a PDF loader. Use **Preview chunks** to check the split, then **Process and upsert**. For a MongoDB server without Atlas Vector Search, turn off semantic search when creating the store. Confirm that **Retrieval query** returns a passage from the PDF.
3. In **Tools**, create a Custom HTTP tool with a public HTTPS endpoint and a small input schema. Add any authentication header through an encrypted workspace variable. Create an MCP server tool, discover its actions, enable one, and save it. Run each tool's **Test call**.
4. On the canvas, connect **Start → Agent**. Attach the document store and both tools to the Agent. Save the flow, then ask a PDF-specific question in the test chat that requires both tools. The answer should use the PDF passage, and the Agent execution event should list both tool calls and the PDF source.

## Branch flow

Feature branches are merged into `dev`, which gets Vercel preview deployments. `main` is the production branch: merging `dev` into `main` deploys to production on Vercel. Deployment details and the environment variables to set are in [docs/status-and-next-steps.md](docs/status-and-next-steps.md#deployment).
