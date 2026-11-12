# Phase 2 checklist: knowledge and tools

PRD section 17 defines Phase 2 as: section 8 (credentials, variables, custom tools, MCP), section 9 (document stores), the P0 nodes from section 7 that apply to Agentflow, and the remaining Agentflow nodes from section 6.

**Gate:** an agent answers from an uploaded PDF and calls a custom tool and an MCP tool. Unit tests cover the gate (`test/agentflow-run.test.mjs`). The live walkthrough is in the README.

Status key: **Done**, **Partial** (works, with a stated limit), **Deferred** (with the phase or reason).

## Section 6: remaining Agentflow nodes

| Node | Status | Notes |
|---|---|---|
| Tool | Done | Built-in, custom HTTP or MCP tool. Arguments are mapped per parameter to text or variables, or given as a JSON object. Supports Update Flow State. |
| Retriever | Done | One or more stores, a query, top K, and output as text or as text with metadata (JSON `{ pageContent, metadata }`). |
| HTTP | Done | Bearer, basic or API-key-header credential; GET, POST, PUT, PATCH, DELETE; query params; headers; body as JSON, raw, form data or x-www-form-urlencoded; response as JSON, text or base64. Hosts must be in `OUTBOUND_ALLOWED_HOSTS`. |
| Condition Agent | Done | Model, instructions, input, scenarios; one handle per scenario plus else. |
| Iteration | Done | A container on the canvas. Children read `{{ $iteration }}`, `{{ $iteration.<path> }}` and `{{ $iteration.index }}`. The output is a JSON array of each item's last result. At most 50 items. The validator blocks nested Iterations, a Start node inside one, and edges that cross the container. |
| Loop | Done | Loop count is tracked per run. The target must be in the same scope (top level or the same Iteration). |
| Sticky Note | Done | Canvas only; never executed or validated. |
| Execute Flow | Done | Runs another workspace flow, at most 4 levels deep and with no cycles. |
| LLM: JSON structured output | Done | Fields of type string, number, boolean, enum, array or object. Later nodes read a field with `{{ nodeId.output.key }}`. |
| LLM and Agent: memory type | Partial | All messages, or a window of recent turns. Summary and summary-buffer memory are not built yet (PRD P1). |
| Agent: knowledge | Done | Document stores either as context added to every request, or as a `search_knowledge` tool the agent calls. Top K and a return-sources switch. |
| Agent: Require Human Input per tool | Deferred | Phase 3 (human in the loop). |
| Human Input node | Deferred | Phase 3 (human in the loop). |
| Custom Function | Deferred | Needs an isolated sandbox. The PRD allows leaving user JavaScript out of the mock, so the node is visible but blocked by the validator. |

## Section 7: P0 nodes that apply to Agentflow

| Category | Status | Notes |
|---|---|---|
| Chat models | Partial | OpenAI, Azure OpenAI, Anthropic and Google Generative AI. Any model name can be typed. Google Vertex AI, AWS Bedrock and Ollama are not built: they need cloud signing or a private host. |
| Embeddings | Partial | OpenAI `text-embedding-3-small` with Atlas Vector Search, as the PRD's mock stack specifies. Google, Bedrock and Ollama embeddings are not built. |
| Vector stores | Partial | Atlas Vector Search, per the mock stack. pgvector, Pinecone, Qdrant and in-memory stores are not built. |
| Document loaders | Done | File (PDF, DOCX, TXT, MD, CSV, JSON, JSONL, HTML), web page (Cheerio, with an optional CSS selector), plain text. |
| Text splitters | Done | Recursive character, character, token (cl100k), Markdown, code (15 languages), HTML to Markdown. |
| Memory | Done | Buffer (all messages) and buffer window. |
| Tools | Done | Calculator, custom tool, Request GET, POST, PUT and DELETE, retriever tool (`search_knowledge`), web search (Brave), current date and time. |
| Tools (MCP) | Done | Custom MCP over streamable HTTP or SSE. |

## Section 8: shared resources

| Item | Status | Notes |
|---|---|---|
| Credential types | Done | OpenAI, Azure OpenAI, Anthropic, Google Generative AI, HTTP bearer, HTTP basic, HTTP API key. Each type is a small field schema in `src/lib/agentflow/credential-types.ts`, so adding a provider is one entry. |
| Encryption at rest | Done | AES-256-GCM with `CREDENTIALS_ENCRYPTION_KEY`. Phase 2 records with one OpenAI key are still read. |
| Secrets never returned | Done | Only non-secret fields (such as an Azure instance name) are returned. A blank secret on edit keeps the stored one. |
| Delete warns about flows | Done | Deletion is blocked and names the flows or document store that use the credential. |
| OAuth2 credentials | Deferred | No Phase 2 provider needs OAuth2. Add it with the first Google Workspace or Microsoft tool. |
| Share credentials across workspaces | Deferred | Phase 4 (multiple workspaces). |
| Variables: static and runtime | Done | Static values are encrypted; runtime values are read from the server environment. |
| Variables: `overrideConfig.vars` | Deferred | Phase 3. It depends on the flow's override settings in the Flow Configuration dialog. |
| Custom tools | Done | Name, description, icon URL, colour, input table or pasted JSON schema, test call, import and export as JSON. |
| Custom tool JavaScript body | Deferred | Needs the same sandbox as Custom Function. Custom tools call an HTTPS endpoint instead. |
| MCP | Done | Remote servers by URL with `{{ $vars.NAME }}` headers. Discover actions and choose the ones the agent may use. |
| MCP over stdio | Deferred | The PRD rules out local commands on serverless hosting. |
| Flow as MCP server | Deferred | Phase 3. It needs the per-flow tokens that arrive with API keys. |
| API keys (8.3) | Deferred | Phase 3, as the roadmap lists them under ship surfaces. |

## Section 9: document stores

| Item | Status | Notes |
|---|---|---|
| Create, rename, delete store | Done | Deleting a store also deletes its loaders, chunks, vectors, source files and history. |
| Add loader with metadata and Omit Metadata Keys | Done | Default keys are `source`, `loader` and `chunk`. |
| Choose text splitter | Done | Type, chunk size, overlap, separator, code language. |
| Preview chunks | Done | The first N chunks with character counts and metadata, without saving. |
| Process | Partial | Runs inside the request (up to 5 minutes) rather than as a background job. The loader row shows SYNCING, then SYNC or ERROR. |
| Edit chunks | Done | Edit text and metadata, delete, or add chunks by hand. Edited chunks are re-embedded. |
| Configure upsert | Partial | Each store has one fixed embedding (OpenAI) and vector store (Atlas). |
| Upsert with counts | Done | Added, updated, skipped and deleted. |
| Record manager | Done | Chunk hashes are stored in MongoDB per loader, as the PRD suggests for the mock. Cleanup is `none` or `incremental`; a whole-store refresh re-runs every loader. |
| Retrieval query | Done | Top K, optional metadata filter, scores and metadata. |
| Store states | Done | EMPTY, UPSERTING, UPSERTED and STALE (a loader failed). |
| Flows using the store | Done | Shown on the store. Deleting a store in use is blocked. |
| Refresh all loaders | Done | Uploaded source files are kept in GridFS (`store_files`) so they can be re-processed. |
| View API per loader | Done | Shows the exact `curl` request and the overridable keys. |
| Programmatic upsert, four cases | Done | `POST /api/v1/document-store/upsert/{storeId}` and `POST /api/v1/document-store/refresh/{storeId}`. Until Phase 3 API keys exist, they use the signed-in session. |
| Upsert history | Done | Per store, with date filtering and deletion. |
| Storage meter | Done | Database data plus index size against the 512 MB M0 quota. |

## Not verifiable in the build environment

The cloud session that built this could not reach MongoDB Atlas or the OpenAI API. Everything above is covered by type checks, unit tests with mocked models and storage, and a browser check of the canvas. Run the README walkthrough against a real cluster before signing off the gate.

## Fixes from the first local test run

A local run of 57 API checks found these problems. All are fixed, with regression tests in `test/phase-two-fixes.test.mjs`.

| Problem | Fix |
|---|---|
| Small PDFs often failed with "Could not read this document" (PDF.js: "bad XRef entry"). | Replaced `pdf-parse` 1.1.1 (bundling PDF.js from 2017) with `unpdf`, which also repairs broken cross-reference tables. Errors now say why a file could not be read. |
| Saving an MCP tool accepted action names the server no longer lists, which broke every flow using it. | Saving checks the selected actions against the server's current list. The runtime error names the missing actions. |
| Structured output fields resolved to empty strings with OpenAI's Responses API. | OpenAI and Azure use tool calling for structured output. Results are normalised from objects, JSON text or content parts, and missing fields are reported. |
| Re-processing a loader without options reset its splitter to defaults. | Settings left out of a re-process request keep the loader's saved values. |
| Security: runtime variables could read any server environment variable, including secrets. | Runtime variables may only read names listed in `RUNTIME_VARIABLES_ALLOWED`. Server secrets and `NODE_`, `NEXT_`, `VERCEL`, `AWS_` names are always refused, also for variables saved earlier. |
