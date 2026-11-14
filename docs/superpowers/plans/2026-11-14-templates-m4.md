# Templates (M4, S09) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Templates gallery at `/workspace/templates` with four built-in Agentflow patterns and the workspace's own saved templates, a read-only preview, "Use template" (creates a flow and opens it), and "Save as template" from the Flows list.

**Architecture:** Built-in templates are TypeScript modules (not JSON: the test loader only transpiles `.ts`) under `src/lib/agentflow/templates/`, pure data checked by the same schema and validator as any flow. Custom templates live in a new `custom_templates` collection, scoped by `workspaceId` in the data layer like every other collection. "Use template" reuses `POST /api/flows`, so no new route is needed for it.

**Tech Stack:** Next.js 15 App Router, TypeScript, zod, MongoDB, React Flow (`@xyflow/react`), Tailwind v4 + shadcn primitives in `src/components/ui`, `node:test`.

**Spec:** `replica/architecture.md` (sections "M4: templates (F07)", "Schema", "The parts that bite", "Build order" item 4), `replica/recon.md` row S09 and flow F07, PRD section 6 "Reference patterns to ship as templates".

## Global Constraints

- Every data-layer function takes `workspaceId` from the session and filters on it. Never look a custom template up by `id` alone.
- `custom_templates` document: `id, workspaceId, name, description, usecases[], flowData, createdAt`; index `{workspaceId: 1, createdAt: -1}` and `{id: 1, workspaceId: 1}` unique.
- A template never holds a credential: `stripCredentialReferences` on save, and again on use. Deployment settings (`config`) are never copied.
- Template names: 1–80 characters (`MAX_FLOW_NAME_LENGTH`), description ≤ 500, at most 6 use-case tags, each 1–30 characters.
- Built-in template IDs start with `builtin-`; custom template IDs are `randomUUID()`. Built-ins cannot be deleted (404 from the data layer, since they are not in the collection).
- Built-ins are written fresh. No copy, names or graphs taken from Flowise's marketplace.
- Clean-room UI copy, tokens only (no raw hex or px in components), works at 390px and 1440px, keyboard reachable, no console errors.
- Agent/LLM/Condition Agent nodes in built-ins use the defaults from `makeNode` in `src/components/agent-builder.tsx`: `provider: "openai"`, `model: "gpt-6-luna"`, no `credentialId`.

## Review Focus

- **Using a template the person has no store for** (agentic RAG): the flow is created anyway and the canvas validator says "select a document store". Pinned in Task 1 by asserting that the only errors are that message.
- **Saving a flow that was deleted in another tab:** `createTemplate` returns 404 "Flow not found", not 500. Pinned in Task 2.
- **Saving a flow from another workspace by guessing its ID:** 404, nothing written. Pinned in Task 2.
- **A 60-character template name and long descriptions** on a card at 390px: the name truncates with a `title`, the description clamps to 3 lines, no sideways scroll. Pinned in Task 5's browser checks.
- **Use-case tags typed with stray commas and spaces** (`" support,, triage ,"`): saved as `["support", "triage"]`, duplicates dropped case-insensitively. Pinned in Task 1 (`normalizeUsecases`).

---

### Task 1: Template model and the four built-ins

**Files:**
- Create: `src/lib/agentflow/templates.ts`
- Create: `src/lib/agentflow/templates/support-router.ts`, `approved-reply.ts`, `structured-extraction.ts`, `rag-rewrite-loop.ts`, `index.ts`
- Test: `test/templates.test.mjs`

**Interfaces:**
- Produces, in `src/lib/agentflow/templates.ts`:
  - `type FlowTemplate = { id: string; name: string; description: string; usecases: string[]; builtIn: boolean; flowData: FlowDefinition; createdAt?: string }`
  - `const templateInputSchema` (zod): `{ flowId: string (1–120), name: string trim 1–80, description?: string trim ≤500, usecases?: string ≤200 }` — `usecases` arrives as the raw comma-separated text from the form.
  - `normalizeUsecases(raw: string | string[] | undefined): string[]` — split on commas, trim, drop empty, clamp each to 30 chars, de-duplicate case-insensitively keeping first spelling, keep the first 6.
  - `templateFlowData(flowData: FlowDefinition): FlowDefinition` — `stripCredentialReferences` + drops `status` from every node's `data`; returns a deep copy.
- Produces, in `src/lib/agentflow/templates/index.ts`: `BUILT_IN_TEMPLATES: FlowTemplate[]` (the four, in the order below, `builtIn: true`).

The four patterns (from PRD section 6). Node IDs `<kind>-<n>`, edges `type: "smoothstep"`, `sourceHandle: "output"` / `targetHandle: "input"` except the handles noted. Lay nodes out left to right at x steps of 340, y 240; branches at y 80 / 400.

| id | name (write fresh) | use cases | graph |
| --- | --- | --- | --- |
| `builtin-support-router` | Support desk router | support, routing | Start → Condition Agent (scenarios: billing question; technical problem) → `condition-0`: Agent "Billing" (system prompt for billing help), `condition-1`: Agent "Technical support", `else`: Direct Reply asking the person to rephrase |
| `builtin-approved-reply` | Reply with human approval | approval, email | Start → LLM "Draft" writes a reply to `{{ question }}` → Human Input (`description` shows the draft via `{{ input }}`, `enableFeedback: true`) → `proceed` handle: LLM "Final reply" (memory on, applies the reviewer's feedback to the draft); `reject` handle: Direct Reply saying the draft was discarded |
| `builtin-structured-extraction` | Extract fields from text | extraction, data | Start → LLM with `structuredOutput` `[{key:"name",type:"string"},{key:"email",type:"string"},{key:"topic",type:"enum",enumValues:"sales,support,other"},{key:"urgent",type:"boolean"}]` |
| `builtin-rag-rewrite-loop` | Answer from documents, retry on miss | knowledge, rag | Start → Retriever (`storeIds: []`, `query: "{{ input }}"`, `topK: 5`) → Condition Agent "Relevant?" (`inputMessage: "Question: {{ question }}\n\nPassages:\n{{ input }}"`, scenario: the passages answer the question; it passes that text on) → `condition-0`: Agent answers from the passages; `else`: LLM rewrites `{{ question }}` as a better search query (output: the query only) → Loop (`loopBackTo: "retriever-1"`, `maxLoopCount: 2`); Loop's exit → Direct Reply saying nothing relevant was found |

- [ ] **Step 1: Write the failing tests** in `test/templates.test.mjs`:

```js
test("every built-in is a valid flow with one Start and unique IDs", () => {
  for (const template of BUILT_IN_TEMPLATES) {
    assert.ok(FlowDefinitionSchema.safeParse(template.flowData).success, template.id);
    assert.equal(template.flowData.nodes.filter((n) => n.data.nodeType === "start").length, 1);
    assert.equal(new Set(template.flowData.nodes.map((n) => n.id)).size, template.flowData.nodes.length);
    assert.match(template.id, /^builtin-/);
    assert.ok(template.usecases.length >= 1 && template.builtIn);
  }
  assert.equal(BUILT_IN_TEMPLATES.length, 4);
});

test("built-ins pass the validator; the RAG one only asks for a store", () => {
  for (const template of BUILT_IN_TEMPLATES) {
    const errors = collectFlowIssues(template.flowData).filter((i) => i.severity === "error").map((i) => i.message);
    if (template.id === "builtin-rag-rewrite-loop") assert.deepEqual(errors, ["Retriever: select a document store."]);
    else assert.deepEqual(errors, [], template.id);
    assert.deepEqual(collectFlowIssues(template.flowData).filter((i) => i.severity === "warning"), [], template.id);
  }
});

test("built-ins hold no credential references", () => {
  assert.doesNotMatch(JSON.stringify(BUILT_IN_TEMPLATES), /credentialId/);
});

test("normalizeUsecases trims, drops empties and duplicates, caps count and length", () => {
  assert.deepEqual(normalizeUsecases(" support,, triage , Support,"), ["support", "triage"]);
  assert.deepEqual(normalizeUsecases("a,b,c,d,e,f,g"), ["a", "b", "c", "d", "e", "f"]);
  assert.equal(normalizeUsecases("x".repeat(40))[0].length, 30);
  assert.deepEqual(normalizeUsecases(undefined), []);
});

test("templateFlowData strips credentials and run status, and copies", () => {
  const flow = { nodes: [{ id: "a", position: { x: 0, y: 0 }, data: { nodeType: "agent", status: "FINISHED", config: { credentialId: "c", model: "m" } } }], edges: [] };
  const copy = templateFlowData(flow);
  assert.equal(copy.nodes[0].data.status, undefined);
  assert.equal(copy.nodes[0].data.config.credentialId, undefined);
  assert.equal(flow.nodes[0].data.config.credentialId, "c");
});
```

The label in the RAG assertion must match the Retriever node's `data.label` ("Retriever"). If the validator emits other errors for a built-in, fix the template, not the test.

- [ ] **Step 2: Run** `npm test -- --test-name-pattern="built-in|normalizeUsecases|templateFlowData"` (or `node --loader ./test/ts-loader.mjs --test test/templates.test.mjs`). Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `templates.ts` and the five template files with the signatures above.
- [ ] **Step 4: Run** `node --loader ./test/ts-loader.mjs --test test/templates.test.mjs` and `npm run typecheck`. Expected: 5 pass, no type errors.
- [ ] **Step 5: Commit** `git commit -m "templates: four built-in Agentflow patterns and the template model"`

### Task 2: Data layer and API routes

**Files:**
- Create: `src/lib/server/templates.ts`
- Create: `src/app/api/templates/route.ts` (GET, POST), `src/app/api/templates/[templateId]/route.ts` (DELETE)
- Create: `test/fake-mongo.mjs` (the in-memory stand-in from `test/flows-data.test.mjs`, exported as `installFakeMongo(): Map<string, collection>`; also support `find(filter, options)` ignoring `options`, and `sort` on `createdAt`). Do not change existing tests.
- Test: `test/templates-data.test.mjs`

**Interfaces:**
- Consumes: `FlowTemplate`, `templateInputSchema`, `normalizeUsecases`, `templateFlowData` (Task 1); `BUILT_IN_TEMPLATES`; `getFlow(workspaceId, flowId)` from `src/lib/server/flows.ts`; `AppError` from `src/lib/server/errors.ts`.
- Produces:
  - `listTemplates(workspaceId: string): Promise<{ builtIn: FlowTemplate[]; custom: FlowTemplate[] }>` — custom newest first, `createdAt` as ISO string, no `_id`/`workspaceId` in the result.
  - `createTemplate(workspaceId: string, input: unknown): Promise<FlowTemplate>` — parses with `templateInputSchema`, loads the flow with `getFlow` (404 "Flow not found" when missing), stores `templateFlowData(flow.flowData)`.
  - `deleteTemplate(workspaceId: string, templateId: string): Promise<void>` — 404 "Template not found" when nothing deleted.
  - `GET /api/templates` → `{ builtIn, custom }`; `POST /api/templates` → `{ template }` 201; `DELETE /api/templates/{id}` → `{ success: true }`. All 401 `{ error: "Authentication required" }` without a session, errors through `errorResponse`. Same shape as `src/app/api/flows/[flowId]/duplicate/route.ts`.

- [ ] **Step 1: Write the failing tests** in `test/templates-data.test.mjs` (install the fake before importing `src/lib/server/templates.ts`; create flows with `createFlow`):
  - `"save a flow as a template, then list it"`: `createTemplate("ws-a", { flowId, name: "  My  template ", description: "d", usecases: "a, b" })` → `name === "My template"`, `usecases` `["a","b"]`, no `credentialId` in `JSON.stringify(template)`; `listTemplates("ws-a")` → `builtIn.length === 4`, `custom[0].id === template.id`.
  - `"another workspace cannot see, save from or delete it"`: `listTemplates("ws-b").custom` is `[]`; `createTemplate("ws-b", { flowId: <ws-a flow>, name: "x" })` rejects `{ status: 404 }`; `deleteTemplate("ws-b", template.id)` rejects `{ status: 404 }`; ws-a still lists it.
  - `"saving a deleted flow is a 404"`: delete the flow, then `createTemplate` rejects `{ status: 404, message: "Flow not found" }`.
  - `"built-ins cannot be deleted"`: `deleteTemplate("ws-a", "builtin-support-router")` rejects `{ status: 404 }`.
  - `"bad input is refused"`: empty name and 81-char name reject `{ name: "ZodError" }`.
- [ ] **Step 2: Run** `node --loader ./test/ts-loader.mjs --test test/templates-data.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `src/lib/server/templates.ts` (`import "server-only"`, collection helper with lazily-created indexes as in `flows.ts`) and the two route files.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`. Expected: all pass (existing suites included).
- [ ] **Step 5: Commit** `git commit -m "templates: custom templates per workspace and the templates API"`

### Task 3: S09 Templates gallery

**Files:**
- Create: `src/app/workspace/templates/page.tsx` (metadata title `Templates · Agent Creator`, renders `<TemplatesGallery />`)
- Create: `src/components/templates-gallery.tsx`
- Create: `src/components/flow-preview.tsx`
- Modify: `src/components/agent-builder.tsx` (left nav: a Templates button after Flows, `LayoutTemplate` icon, `router.push("/workspace/templates")`)
- Modify: `src/components/flows-manager.tsx` (header: a "Templates" link beside "New flow")

**Interfaces:**
- Consumes: `GET /api/templates`, `DELETE /api/templates/{id}`, `POST /api/flows` with `{ name, flowData: template.flowData, kind: "agentflow", description }` → `{ flow }`; `FlowNode` and `CanvasNode` from `src/components/flow-nodes.tsx`.
- Produces: `FlowPreview({ flowData }: { flowData: FlowDefinition })` — read-only React Flow: `nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}`, `fitView`, `nodeTypes={{ agentFlowNode: FlowNode }}`, no minimap, `aria-label="Template preview"`. Nodes without `type` get `type: "agentFlowNode"`.

Screen behaviour (copy written fresh; these are the decisions, wording is yours within them):
- Header: back link to the builder, title "Templates", one-line subtitle.
- Tabs (`src/components/ui/tabs.tsx`): "Built-in" and "Yours (n)". Search input (filters name, description, use cases; case-insensitive) and use-case chips built from the visible tab's tags; one chip active at a time, click again to clear.
- Cards: name (truncate + `title`), description (3-line clamp), use-case badges, "Preview" and "Use template" buttons; on Yours, a delete icon button with `aria-label="Delete <name>"` and a confirm dialog that says flows made from it are not affected.
- Preview dialog: `FlowPreview` at 60vh (full-width on phones), name, description, node count, "Use template".
- Use template: `POST /api/flows`, then `router.push("/?flowId=<id>")`. Button shows a busy state and is disabled while the request runs; on failure, an inline error in the card or dialog.
- States: loading (card skeletons), Yours empty (explains Save as template from the Flows list, links there), no match (with a "Clear filters" button), load error (with Retry), signed out (401 → the same signed-out panel as the Flows list: "Go to sign in").

- [ ] **Step 1: Implement** the files above.
- [ ] **Step 2: Run** `npm run typecheck && npm run lint && npm run build`. Expected: no errors; `/workspace/templates` listed in the build output.
- [ ] **Step 3: Commit** `git commit -m "build: S09 Templates gallery with preview and Use template"`

### Task 4: Save as template from the Flows list

**Files:**
- Modify: `src/components/flows-manager.tsx` (row actions in card and table views: a "Save as template" icon button, `BookmarkPlus` icon, `aria-label="Save <name> as a template"`)
- Create: `src/components/save-template-dialog.tsx`

**Interfaces:**
- Consumes: `POST /api/templates` `{ flowId, name, description, usecases }` → `{ template }`.
- Produces: `SaveTemplateDialog({ flow, open, onOpenChange }: { flow: { id: string; name: string; description?: string } | null; open: boolean; onOpenChange(open: boolean): void })`.

Decisions: name prefilled with the flow name (maxLength 80, required), description prefilled (maxLength 500), use cases as one comma-separated input with a hint. Submit disabled while saving; Escape closes; on success the dialog closes and a status line on the Flows list says it was saved with a link to `/workspace/templates`. Server errors show inside the dialog. Only `kind === "agentflow"` flows get the button (assistants open in a different builder).

- [ ] **Step 1: Implement** the dialog and the buttons.
- [ ] **Step 2: Run** `npm run typecheck && npm run lint`. Expected: clean.
- [ ] **Step 3: Commit** `git commit -m "build: Save as template from the Flows list"`

### Task 5: Browser checks, feature matrix, build log

**Files:**
- Create (scratchpad, not committed): a Playwright script that runs against `npm run build && npm start`, with `/api/auth/me`, `/api/templates*`, `/api/flows*` mocked via `page.route` (as for S01, since this session cannot reach MongoDB Atlas).
- Create: `replica/clone-screens/S09.png`, `S09-preview.png`, `S09-mine-empty.png`, `S09-mobile.png`, `S09-dark.png`, `S01-save-template.png`
- Modify: `replica/features.csv`, `replica/build-log.md`

- [ ] **Step 1: Run browser checks**, each must pass with no console errors: built-in tab shows 4 cards; search "extract" leaves 1; a chip filters and a second click clears; no-match state and Clear filters; preview dialog renders nodes and closes on Escape; Use template posts the template's `flowData` and lands on `/?flowId=`; Use failure shows the error and re-enables the button; Yours empty state; Yours with a 60-character name truncates; delete with confirm calls DELETE and the card goes; load error and Retry; 401 → signed-out panel; keyboard only: Tab to a card's Use template and press Enter; 390px has `scrollWidth <= innerWidth`; dark mode; from the Flows list, Save as template posts `{ flowId, name, description, usecases }` and shows the saved line; the S01 checks still pass.
- [ ] **Step 2: Update `replica/features.csv`**: "Marketplace of templates" → `yes` (note: 4 built-in patterns; Yours tab; no sharing across workspaces), "Save a flow as a template" → `yes`.
- [ ] **Step 3: Add the S09 row and a "How S09 was verified" section to `replica/build-log.md`**, listing what is missing: the other five PRD patterns (supervisor/workers, SQL agent, deep research, agent as tool, handoff) need nodes or parallel branches that do not exist yet; Save as template from the canvas gear menu; and that the routes were not run against a real database.
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run lint`. Expected: all pass.
- [ ] **Step 5: Commit** `git commit -m "Templates: browser checks, feature matrix and build log"` and push to `claude/serene-clarke-pcfqwe`.
