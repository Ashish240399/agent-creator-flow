# Architecture: Agent Creator (a rebuild of Flowise's core features)

The app already exists. This plan covers only the gaps found in `recon.md`.
Nothing in the stack changes.

## Stack

| layer | choice | why |
| --- | --- | --- |
| web | Next.js 15 App Router + TypeScript | already in place; route handlers serve the API and the UI |
| styling | Tailwind v4 + shadcn/ui (`src/components/ui`) | already in place; new screens reuse the primitives |
| canvas | React Flow (`@xyflow/react`) | already in place |
| database | MongoDB Atlas (M0 for the mock) | already in place; one collection per entity (PRD 1a) |
| auth | own email + password sessions (`src/lib/server/session.ts`) | already in place |
| vectors | Atlas Vector Search | already in place |
| jobs | none: work runs inside the request | free tier (PRD 1a); revisit with queue mode in phase 4 |
| hosting | Vercel Hobby | already in place; paid plan before charging anyone |

Payments and email are not needed for any gap in this plan.

## Schema

MongoDB, not SQL, so there is no `schema.sql`. Access rule: **one workspace check per query in the data layer**. Every function in `src/lib/server/*` takes `workspaceId` from the session and filters on it, which is the existing pattern.

New or changed collections, by milestone:

| collection | change | indexes |
| --- | --- | --- |
| `flows` | none for M1. Duplicate, import and export reuse it | existing `{workspaceId, updatedAt}`, `{id, workspaceId}` unique |
| `custom_templates` (M4) | new: `id, workspaceId, name, description, usecases[], flowData, createdAt` | `{workspaceId, createdAt}` |
| `chat_messages` (M3) | none; read for View Messages | add `{flowId, chatId, createdAt}` if not present |

### Export format (M1)

```json
{
  "format": "agent-creator-flow",
  "version": 1,
  "exportedAt": "2026-11-14T00:00:00.000Z",
  "name": "Support agent",
  "kind": "agentflow",
  "description": "",
  "flowData": { "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }
}
```

- Every `credentialId` anywhere in node data is removed, at any depth. A credential belongs to one workspace and is a secret reference. The validator then asks the importer to pick their own.
- Deployment settings (`config`: API key, domains, rate limit) are not exported. They are a property of a deployment, not of the flow.
- Store, tool and sub-flow IDs are kept. They resolve when importing into the same workspace (backup, restore, duplicate). In another workspace the validator flags them.
- Import accepts this format, or a bare `{ nodes, edges }` object. It is checked with `FlowDefinitionSchema` (250 nodes, 1000 edges) and stripped of `credentialId` again, since the file is untrusted. Flowise's own JSON format is **not** imported in M1: it needs a node-type mapping (PRD 5, gate of phase 5).

## API

### M1: flow management (F02)

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /api/flows | list (exists) | signed-in session | none | `{ flows }` | F02 |
| PATCH /api/flows/{id} | rename | session, own workspace | `{ name }` | `{ flow }` | F02 |
| DELETE /api/flows/{id} | delete (exists) | session, own workspace | none | `{ success }` | F02 |
| POST /api/flows/{id}/duplicate | copy as "Name (copy)" | session, own workspace | none | `{ flow }` 201 | F02 |
| GET /api/flows/{id}/export | download JSON | session, own workspace | none | file, `Content-Disposition: attachment` | F02 |
| POST /api/flows/import | create from JSON | session | export JSON (max 2 MB) | `{ flow }` 201 | F02 |

Deleting a flow also has to stop it being used: a flow called by another flow's Execute Flow node, or with chat history. M1 deletes the flow only, as today's API does, and the confirm dialog says what is lost. Cleanup of executions and messages goes in the "parts that bite" list.

### M2: chat Markdown (F01)

No API. A small renderer in `src/components/markdown.tsx` used by the test chat and the Assistant chat; `public/agentstudio.js` gets the same subset in plain DOM.

### M3: View Messages (F06)

| method path | does | who | input | output |
| --- | --- | --- | --- | --- |
| GET /api/flows/{id}/messages | sessions and transcripts, filters | session, own workspace | `chatType`, `feedback`, `from`, `to`, `page` | `{ sessions, stats }` |
| DELETE /api/flows/{id}/messages | delete one chat or all | session, own workspace | `chatId?` | `{ deleted }` |
| GET /api/flows/{id}/messages/export | download all as JSON | session, own workspace | none | file |

### M4: templates (F07)

| method path | does | who |
| --- | --- | --- |
| GET /api/templates | built-in plus the workspace's own | session |
| POST /api/templates | save a flow as a template | session |
| DELETE /api/templates/{id} | delete own template | session |

Built-in templates live in `src/lib/agentflow/templates/*.json`, written fresh for the PRD's reference patterns (section 6).

No webhooks. No background jobs.

## The parts that bite

- **Untrusted import files.** Parse with zod, cap the size, strip `credentialId`, never trust node types: unknown types fail validation, not the server.
- **Multi-tenancy.** Duplicate and export must look the flow up by `workspaceId` and `id`, never by `id` alone (`getFlowById` exists for API-key callers only).
- **Names.** Flow names are capped at 80 characters, so "Name (copy)" must truncate before appending.
- **Delete cascade.** Executions, chat messages and feedback for a deleted flow stay in the database. That's acceptable for M1, but View Messages (M3) must not crash on them, and a cleanup should follow.
- **Markdown safety.** Model output is untrusted. Never `dangerouslySetInnerHTML` raw text; build React elements, allow `http(s)` and `mailto` links only, `rel="noopener noreferrer"`.
- **Race.** Two tabs renaming at once: last write wins, same as the canvas save today.

Time zones, payments, email deliverability, offline and realtime do not apply to these milestones.

## Build order

1. **M1, vertical slice: flow management.** S01 Flows list at `/workspace/flows`: search, card/table toggle, open, rename, duplicate, export, delete with confirm, import. Routes above. The left nav's Flows button opens it. Closes 5 must-haves.
2. **M2: Markdown in the test chat and Assistant chat.** Closes the last code must-have. Widget Markdown (should) follows in the same milestone.
3. **M3: View Messages (S06).** Should-have, uses existing data.
4. **M4: Templates (S09)** with 4 built-in patterns, plus Save as template.
5. **Then the should-haves** in `parity.py` order: Start form input, summary memory, follow-up prompts, image and file uploads, the chat messages API, the Python SDK.
6. **Fixes from replica-entrepreneur**, once it has run.

The TypeScript SDK must-have is "partial" only because it is not on npm. Publishing needs your npm account and a package name (PRD open question), so it's yours to do.
