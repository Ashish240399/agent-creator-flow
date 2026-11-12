# Agent Builder

A clean-room visual agent builder based on the attached Flowise-equivalent PRD. The workspace includes an Agentflow canvas, streamed test chat, prediction API, credentials, variables, document stores, and remote tools.

## Local setup

1. Use Node.js 20 or newer.
2. Run `npm ci`.
3. Copy `.env.example` to `.env.local`, add the MongoDB URI, and set `APP_SESSION_SECRET` and `CREDENTIALS_ENCRYPTION_KEY` to independent random values with at least 32 characters. `OPENAI_API_KEY` remains an optional server-wide fallback; workspace OpenAI credentials can be configured in Credentials and Variables. For remote HTTP and MCP tools, set `OUTBOUND_ALLOWED_HOSTS` to an exact comma-separated list of public HTTPS hostnames you trust, for example `api.example.com,mcp.example.com`.
4. Run `npm run dev`.

The interface uses Tailwind CSS v4 with shadcn/ui components in `src/components/ui`. The theme follows your device setting by default; use the toolbar switch to choose light or dark mode, and the app remembers that choice.

Environment values are server-only. Never commit `.env.local` or provider secrets.

## Knowledge and tools

Create document stores from the workspace sidebar and upload PDF, DOCX, TXT, MD, CSV, JSON, or HTML files up to 5 MB. Stores with semantic search use OpenAI `text-embedding-3-small` and create an Atlas Vector Search index named `document_chunks_vector` on the `document_chunks` collection. Atlas builds that index asynchronously; the app uses bounded text ranking while it becomes available. A local MongoDB instance can use the text ranking path by creating a store with semantic search off. Attach stores to Agent or Retriever nodes.

Create a Custom HTTP tool or a remote streamable HTTP MCP connection in Tools. Headers use `{{ $vars.NAME }}` references so secrets stay in encrypted workspace variables. Discover MCP actions, select the actions to expose, and save the tool. Agent nodes can plan calls to enabled tools; Tool nodes execute one action directly. The built-in Calculator uses an arithmetic parser. Remote requests require the host allowlist above and reject local or private addresses and redirects. JavaScript custom tools and local-command MCP servers are not enabled.

Run `npm test`, `npm run typecheck`, and `npm run build` before reviewing a branch.
Remote MCP connections support streamable HTTP and SSE transports.
The optional built-in web search action uses the Brave Search API. Create a workspace variable named `BRAVE_API_KEY` and add `api.search.brave.com` to `OUTBOUND_ALLOWED_HOSTS` before enabling it.

### Phase 2 acceptance walkthrough

1. Start the app with MongoDB, a usable OpenAI API key or workspace credential, `CREDENTIALS_ENCRYPTION_KEY`, and the exact public hostnames for the two remote tools in `OUTBOUND_ALLOWED_HOSTS`.
2. In **Document stores**, create a store and upload a PDF. For a MongoDB server without Atlas Vector Search, turn off semantic search when creating the store. Confirm that **Test retrieval** returns a passage from the PDF.
3. In **Tools**, create a Custom HTTP tool with a public HTTPS endpoint and a small input schema. Add any authentication header through an encrypted workspace variable. Create an MCP server tool, discover its actions, enable one, and save it. Run each tool's **Test call**.
4. On the canvas, connect **Start → Agent**. Attach the document store and both tools to the Agent. Save the flow, then ask a PDF-specific question in the test chat that requires both tools. The answer should use the PDF passage, and the Agent execution event should list both tool calls and the PDF source.

## Branch flow

Feature branches are developed in separate worktrees and merged into `dev`. `main` is reserved for a later promotion from `dev`.
