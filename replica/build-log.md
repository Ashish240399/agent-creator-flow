# Build log

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S01 Flows list | 2026-11-14 | done | Importing Flowise's own JSON (needs a node-type mapping; phase 5). Flow categories (could-have). | An `sr-only` table header escaped the scrolling wrapper (absolute position with no positioned ancestor) and made the page 641px wide on phones. Fixed with `relative` on the wrapper. Base UI's `Button render={<Link/>}` emits `<a role="button">`, so real links are used for navigation on this screen. |
| M2 Markdown in chat (S04, S13) | 2026-11-14 | done | Syntax highlighting in code blocks (copy only for now). | The first parser was cubic on input like `*a *a *a…` and hung: a denial-of-service hole a single answer could trigger. Rewritten as one bounded linear scan per marker, with a test of pathological inputs. Also found and fixed a pre-existing hydration mismatch in the builder: the chat session ID was made with `crypto.randomUUID()` during render, so server and browser differed and React re-rendered the whole builder on every load (React error #418). |
| S06 View Messages | 2026-11-14 | done | Sources, used tools and uploads per message are not stored with messages today, so the transcript shows text, ratings and the execution link (the execution has the rest). Listing reads the newest 5,000 messages per query (says so when cut). | Opening a conversation on a phone left the transcript below the filters. The first fix scrolled before React showed it, the second before its messages made the page tall enough; it now scrolls when it appears and again when the messages arrive. |
| S09 Templates | 2026-11-14 | done | The other five PRD section 6 patterns (supervisor and workers, SQL agent with retry, deep research with parallel sub-agents, agent as tool, agent handoff) need parallel branches or nodes the engine does not have yet. Save as template from the canvas (only from the Flows list for now). Sharing templates across workspaces. | Lint read the "use template" handler as a React hook because of its `use` prefix. The built-ins are TypeScript modules, not the JSON files the architecture named, because the test loader only transpiles `.ts`. |

## How S01 was verified

- `test/flow-transfer.test.mjs` (13): credential stripping, export shape, round trip, untrusted import files, size and node limits, copy names, safe file names.
- `test/flows-data.test.mjs` (6): rename, duplicate and workspace isolation against an in-memory stand-in for MongoDB.
- Browser, 17 checks (Chromium, real Next.js app, `/api/flows*` mocked in the browser): every state (loading, empty, filled, no match, error, signed out), rename by keyboard only, Escape, duplicate, export download, delete with Keep it, import good and bad files, the 2 MB limit, 390px with no sideways scroll, dark mode, no console errors. Screenshots in `replica/clone-screens/`.
- **Not run:** the routes against a real database. This cloud session can't reach MongoDB Atlas (its network blocks the MongoDB protocol). Run `npm run dev` locally and try the five actions once.

## How M2 was verified

- `test/markdown.test.mjs` (21): every element, things that only look like Markdown (snake_case, `2 * 3`), unsafe links (`javascript:`, `data:`, relative, `//host`), raw HTML stays text, input caps, pathological inputs under time limits, depth limit.
- `test/widget-markdown.test.mjs` (3): the widget's copy is current; the widget's ES5 parser returns the same tree as the TypeScript one; the widget only writes its own icons with `innerHTML`.
- Browser, 4 checks against a **production build** (`next start`), 3 runs in a row with no console errors: a streamed answer in the test chat (light and dark), and the widget embedded on another origin (desktop, and 390px dark with no sideways scroll). No script ran: no alert dialog opened. Copy puts the code on the clipboard. The 17 S01 checks still pass on the same build.

## How S06 was verified

- `test/conversations.test.mjs` (7): grouping, the earliest question as preview, stats and rounding, the feedback filter, query-string filters with bad values ignored, paging.
- `test/conversations-data.test.mjs` (6): list, filters, transcript with ratings, delete one, delete all, export, all against an in-memory stand-in for MongoDB, and none of them can see or delete another workspace's data.
- Browser, 10 checks against a production build, two runs: stats, keyboard opening, Markdown in answers and literal HTML in questions, filters sent to the API with readable labels, paging, delete one and all (all is off while filtered), export, every empty and error state, 390px with the transcript brought into view, dark mode, the Flows list entry point. The S01 (17) and M2 (4) checks still pass on the same build.

## How S09 was verified

- `test/templates.test.mjs` (5): every built-in parses with the flow schema, has one Start and unique node IDs; the validator finds no errors or warnings (the RAG template only asks for a document store); no credential references; use-case tags trimmed, de-duplicated and capped; the saved graph drops credentials and run status without changing the source.
- `test/templates-run.test.mjs` (5): each built-in run through the engine with a stand-in model: the router takes all three branches; the approval flow pauses, and its final step sees the draft and the reviewer's notes without relying on chat history (a review finding, fixed); reject ends with the discard message; extraction returns the four fields; the RAG flow answers on a hit, and on misses rewrites the question, searches twice more, then says nothing was found.
- `test/templates-data.test.mjs` (6): save and list, newest first, another workspace cannot see, save from or delete a template, saving a deleted flow is a 404, delete one and built-ins cannot be deleted, bad input refused. All against the in-memory MongoDB stand-in, now shared as `test/fake-mongo.mjs`.
- Browser, 15 checks against a production build (`next start`, `/api/*` mocked in the browser): 4 built-in cards; search, use-case chips (second click clears), no match and Clear filters; preview draws all 7 nodes and closes on Escape; Use template posts the template's graph and opens `/?flowId=`; a failed Use shows the error and re-enables the button; keyboard only, with visible focus; Yours empty; a 61-character name truncates with a tooltip; delete with Keep it and with confirm; 390px with no sideways scroll, and the preview dialog fits; dark mode; load error and Try again; signed out; Save as template on the Flows list (not offered for assistants) posts the form; the Flows list links to Templates. Screenshots: `S09*.png`, `S01-save-template.png`.
- **Not run:** the routes against a real database (same network limit as S01). Run `npm run dev` locally, save a flow as a template and use it once.
