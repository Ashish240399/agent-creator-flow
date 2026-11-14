# Build log

| screen | date | status | missing | harder than expected |
| --- | --- | --- | --- | --- |
| S01 Flows list | 2026-11-14 | done | Importing Flowise's own JSON (needs a node-type mapping; phase 5). Flow categories (could-have). | An `sr-only` table header escaped the scrolling wrapper (absolute position with no positioned ancestor) and made the page 641px wide on phones. Fixed with `relative` on the wrapper. Base UI's `Button render={<Link/>}` emits `<a role="button">`, so real links are used for navigation on this screen. |

## How S01 was verified

- `test/flow-transfer.test.mjs` (13): credential stripping, export shape, round trip, untrusted import files, size and node limits, copy names, safe file names.
- `test/flows-data.test.mjs` (6): rename, duplicate and workspace isolation against an in-memory stand-in for MongoDB.
- Browser, 17 checks (Chromium, real Next.js app, `/api/flows*` mocked in the browser): every state (loading, empty, filled, no match, error, signed out), rename by keyboard only, Escape, duplicate, export download, delete with Keep it, import good and bad files, the 2 MB limit, 390px with no sideways scroll, dark mode, no console errors. Screenshots in `replica/clone-screens/`.
- **Not run:** the routes against a real database. This cloud session can't reach MongoDB Atlas (its network blocks the MongoDB protocol). Run `npm run dev` locally and try the five actions once.
