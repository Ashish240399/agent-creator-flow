# Recon map: Flowise 3.1.4 (web)

Scope: the core loop: build an agent on a canvas, test it in chat, call it from another app. Measured as a gap analysis against the existing Agent Creator app.
For: Agent Creator, the user's own product (a clean-room rebuild).
Date: 2026-11-14

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | PRD: Flowise-equivalent agent builder platform (the user's own doc) | https://claude.ai/artifact/Jp3zdNK2JCutmYhfkpfhnT | Written 2026-11-11 from Flowise's public docs, pricing page and sunset notice. Its section 19 lists the pages. Read in full for this map. |
| 2 | Flowise documentation | https://docs.flowiseai.com/ | Could not be reached from this session (network). The PRD's own sources cover it. |
| 3 | Flowise pricing | https://flowiseai.com/ | Same. The PRD section 13.5 records the plans. |
| 4 | This app's code and phase checklists | `docs/phase-*-checklist.md`, `src/` | What already exists (the `clone` column). |

Not used: Flowise's source code, bundles or network calls. The PRD notes the core is Apache 2.0 but this build stays clean-room (`docs/phase-one-roadmap.md`).

PRD caveat carried forward: the dashboard layout, canvas behaviour, permission matrix, internal API list and some node names in the PRD come from general knowledge of Flowise 3.x and were not re-checked against a running instance. Confidence on those rows is medium.

## Core loop

A builder wires an agent on a canvas, tests it in a side chat, and ships it behind one prediction endpoint (REST, SDK, widget, MCP).

## Screens

IDs are stable. `have` marks what exists in Agent Creator today.

| ID | screen | route / how to reach | purpose | key components | states seen | have |
| --- | --- | --- | --- | --- | --- | --- |
| S01 | Flows list | left nav, Flows | find, open, create and manage flows | search, card/table toggle, flow cards (name, node icons, updated), row menu (rename, duplicate, export, delete), Add New, Import | empty, loading, filled, no match, error | no (a dropdown in the builder) |
| S02 | Agentflow canvas | open a flow | build the graph | palette, node cards, edges, minimap, zoom, top bar (name, save, config, chat), validation checklist | new, unsaved, saving, invalid, read-only | yes |
| S03 | Node settings | select a node | edit parameters | text, variable picker, dropdown, code editor, key-value grid, array sub-forms | default, invalid, credential missing | yes |
| S04 | Test chat | right panel | try the flow | messages, streaming, stop, feedback, starter prompts, source and tool chips, approval buttons | empty, streaming, paused, error | yes (plain text only) |
| S05 | Flow configuration | gear on canvas | security, chat settings, use in your app | tabs, key picker, domains list, rate limit, overrides, snippets | default, saved, error | yes |
| S06 | View Messages | flow menu | read every conversation | session list, transcript, filters, stats, export | empty, filled | no |
| S07 | Executions | left nav | debug runs | table, filters, trace tree, step detail | empty, running, waiting, error | yes |
| S08 | Assistants | left nav | build one agent from a form | form, live chat | new, saved, canvas-only | yes |
| S09 | Marketplace | left nav | start from a template | gallery, filters, read-only preview, Use Template | empty, filled | no |
| S10 | Tools | left nav | custom HTTP, JavaScript and MCP tools | list, editor, test call | empty, filled, error | yes |
| S11 | Credentials, variables, API keys | left nav | shared resources | tables, add dialogs, shown-once key | empty, filled | yes |
| S12 | Document stores | left nav | knowledge bases | store list, loader dialog, chunk preview, retrieval query, history | EMPTY, UPSERTING, UPSERTED, STALE | yes |
| S13 | Widget and public chatbot page | embed, `/chatbot/{id}` | end users chat | bubble, window, streaming, feedback | open, closed, refused | yes |
| S14 | Evaluations (datasets, evaluators, runs) | left nav | measure quality | tables, CSV upload, results charts | pending, running, done | no |
| S15 | Account and team (users, roles, workspaces, billing) | account menu | governance | tables, permission matrix, plan meters | n/a | no |

## Flows

```
F01 Create and ship an agent
    S01 Add New -> S02 Start -> Agent -> S03 model + key -> S04 ask -> S05 copy snippet
    happy path clicks: about 9 (today: no S01, so it starts in the builder)
    edge: no credential yet, invalid graph, run pauses for approval

F02 Manage flows
    S01 search -> row menu -> rename | duplicate | export JSON | delete (confirm)
    S01 Import -> pick JSON file -> new flow opens on S02
    happy path clicks: 3 per action
    edge: duplicate names, file that is not a flow, flow with unknown node types, credential IDs in the file

F03 Debug a bad answer
    S04 execution link -> S07 trace -> fix in S03 -> S04 re-run
    edge: run still in progress, run waiting for input

F04 Build a knowledge base   (S12 -> S03 attach -> S04)        have: yes
F05 Human in the loop       (S04 approve/reject, or API)       have: yes
F06 Read conversations      (S01 or S02 menu -> S06)           have: no
F07 Start from a template   (S09 -> preview -> Use -> S02)     have: no
```

## Components

| component | variants | states | used on |
| --- | --- | --- | --- |
| Button | default, outline, ghost, destructive, link; sizes xs to lg, icon | default, hover, focus-visible, disabled, loading | all |
| Dialog | form, confirm (destructive) | open, submitting, error | S01, S05, S10, S11, S12 |
| Card / table row (flow) | card, row | default, hover, menu open | S01 |
| Row menu | dropdown of actions | open, closed | S01, S10, S12 |
| Search input | with clear | empty, typing, no match | S01, S09 |
| Chat message | user, assistant, system | streaming, done, error, paused | S04, S13 |
| Markdown renderer | paragraph, list, code, table, link | n/a | S04, S13 |
| Tabs, Select, Switch, Textarea, Badge, Tooltip | shadcn/ui | as shadcn | all |

Already in `src/components/ui`. Missing: dropdown menu, confirm dialog pattern, Markdown renderer.

## Inferred data model

The app already has the core entities in MongoDB. Only the new parts are listed.

```
Flow (exists)  id, workspaceId, name, kind, graph {nodes, edges, viewport}, config, updatedAt
               evidence: src/lib/server/flows.ts; PRD 14 ChatFlow
               confidence: high

FlowExport     { format: "agent-creator-flow", version: 1, name, kind, graph }
               graph with credential IDs, API key ID and secrets removed
               evidence: PRD 5.2 "export flow to JSON (credential IDs stripped)", 4 Global behaviours
               confidence: high (format is ours to define)

CustomTemplate (later, S09)  id, workspaceId, name, description, graph, usecases
               evidence: PRD 14 CustomTemplate
               confidence: medium

ChatMessage (exists, used by S06)  flowId, chatId, role, content, chatType, feedback, createdAt
               evidence: src/lib/server/chat-messages.ts
               confidence: high
```

Relationships: Workspace 1-n Flow, Flow 1-n ChatMessage, Flow 1-n Execution.

## Feature matrix

See `features.csv`. 81 rows: must 37, should 18, could 26 (3 of them skip).
Parity today: 59.2. Must-haves done: 30 of 37.

## Out of scope (cannot or should not be cloned)

- Flowise's name, logo, UI copy and icons (trademark; PRD section 1). Already rebranded as Agent Creator.
- The 250-node integration library as a whole. Each provider is a separate integration with its own account, added on demand.
- Flowise Cloud's users and data.
- The commercially licensed enterprise directory. Teams, roles and SSO get written fresh (phase 4) if wanted.
- The Chatflow builder (LangChain component canvas): an open question in the PRD (section 18). Skipped for now. Agentflow covers the use cases.

## Size

Screens 15 (10 built), flows 7 (4 built), new entities 2. Hard parts left: chat uploads (vision, files), evaluations, teams and billing. The gaps in the core loop are small: flow management and Markdown are S, View Messages and templates are M. Phase 4 (teams, billing, queue) is L.
