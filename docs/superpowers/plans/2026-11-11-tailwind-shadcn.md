# Tailwind and shadcn UI Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Track steps with checkbox syntax.

**Goal:** Add Tailwind CSS and shadcn/ui, migrate the Agent Studio builder to them, and support persistent light and dark themes.

**Architecture:** Configure Tailwind CSS v4 through PostCSS and initialize shadcn/ui for the existing `src/` App Router and `@/*` alias. Use shadcn components and Tailwind utilities for application UI, CSS-variable theme tokens for light and dark palettes, and a focused stylesheet for React Flow geometry and node details. Preserve the current builder state and event handlers.

**Tech Stack:** Next.js 15, React 19, Tailwind CSS v4, shadcn/ui, `next-themes`, `lucide-react`, TypeScript.

**Spec:** `docs/superpowers/specs/2026-11-11-tailwind-shadcn-design.md`

## Global Constraints

- The `@/*` alias already maps to `src/*`.
- Keep the current three-pane information architecture and adapt it for smaller viewports.
- Follow the operating-system preference by default, let the user switch themes, and remember a manual selection.
- Preserve existing flow editing, saving, authentication, chat, and React Flow behavior.
- This work changes the frontend styling foundation and presentation only. It does not change API contracts, persistence, agent execution, or canvas interactions.
- No automated tests are added as part of this styling migration.
- Do not add or run tests or implementation verification commands as part of this task.

## File Map

- `package.json`, `package-lock.json`: Tailwind, PostCSS, theme, icon, Base UI, and shadcn component dependencies.
- `postcss.config.mjs`, `components.json`: Tailwind processing and shadcn paths/styles.
- `src/app/layout.tsx`: theme provider and global stylesheet imports.
- `src/app/globals.css`: Tailwind import, theme tokens, reset, and app-wide base styles.
- `src/app/legacy-builder.css`: temporary home for current class-based styles while component sections are migrated; remove after all consumers move.
- `src/app/flow-canvas.css`: React Flow nodes, edges, controls, minimap, and animation styles that need CSS selectors or exact geometry.
- `src/lib/utils.ts`: shared `cn` class-name helper.
- `src/components/ui/*`: shadcn components used by the app.
- `src/components/theme-provider.tsx`, `src/components/theme-toggle.tsx`: system-aware theme setup and user control.
- `src/components/agent-builder.tsx`: builder shell, library, canvas toolbar, inspector, and chat presentation.
- `src/components/flow-nodes.tsx`: Tailwind styling for custom node content while retaining node semantics and React Flow handles.
- `src/components/auth-dialog.tsx`: shadcn dialog, tabs, labels, fields, and buttons.
- `README.md`: concise setup note for the styling system and theme behavior.

---

### Task 1: Configure Tailwind and shadcn/ui

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `postcss.config.mjs`
- Create or modify: `components.json`
- Modify: `src/app/globals.css`
- Create: `src/lib/utils.ts`
- Create: `src/components/ui/button.tsx`, `badge.tsx`, `dialog.tsx`, `input.tsx`, `label.tsx`, `select.tsx`, `tabs.tsx`, `textarea.tsx`, and `tooltip.tsx`

**Interfaces:**
- Consumes: existing Next.js App Router and `@/*` alias.
- Produces: Tailwind utility generation, shadcn component paths under `src/components/ui`, and `cn(...inputs: ClassValue[]): string` from `@/lib/utils`.

- [x] Add Tailwind's PostCSS packages as development dependencies and `next-themes`, `shadcn`, `@base-ui/react`, `class-variance-authority`, `cn`, `tw-animate-css`, and `lucide-react` as runtime dependencies.
- [x] Preserve the current global CSS in `src/app/legacy-builder.css` before shadcn setup so existing visual styling remains available during the incremental migration.
- [x] Prefix the temporary stylesheet's old root variables with `--legacy-` so they cannot override shadcn semantic tokens such as `--muted`, `--border`, and `--canvas`.
- [x] Create `postcss.config.mjs` with Tailwind's PostCSS plugin:

  ```js
  const config = {
    plugins: {
      "@tailwindcss/postcss": {},
    },
  };

  export default config;
  ```

- [x] Create `components.json` manually with `style: "base-nova"`, `rsc: true`, `tsx: true`, `tailwind.css: "src/app/globals.css"`, `baseColor: "neutral"`, `cssVariables: true`, `iconLibrary: "lucide"`, and the existing `@/components`, `@/components/ui`, `@/lib`, `@/lib/utils`, and `@/hooks` aliases.
- [x] Add the required shadcn components with `npx shadcn@latest add button badge dialog input label select tabs textarea tooltip`.
- [x] Ensure `src/lib/utils.ts` re-exports the helper used by generated shadcn components:

  ```ts
  export { cn } from "cn";
  ```

- [x] Update root stylesheet imports so Tailwind globals load first, then `@xyflow/react/dist/style.css`, then `legacy-builder.css` during migration.

### Task 2: Add theme tokens, provider, and toolbar toggle

**Files:**
- Modify: `src/app/globals.css`
- Modify: `src/app/layout.tsx`
- Create: `src/components/theme-provider.tsx`
- Create: `src/components/theme-toggle.tsx`
- Modify: `src/components/agent-builder.tsx`

**Interfaces:**
- Consumes: `ThemeProvider` from `next-themes` and shadcn `Button`.
- Produces: light/dark semantic CSS tokens and a toolbar control that toggles the root `.dark` class through `next-themes`.

- [x] Define matching `:root` and `.dark` tokens for `background`, `foreground`, `card`, `card-foreground`, `popover`, `popover-foreground`, `primary`, `primary-foreground`, `secondary`, `secondary-foreground`, `muted`, `muted-foreground`, `accent`, `accent-foreground`, `destructive`, `border`, `input`, and `ring`; map the tokens to Tailwind colors with `@theme inline`.
- [x] Add separate light/dark tokens for the canvas background, graph dots, graph edges, and node-type accents so React Flow remains legible in both modes.
- [x] Create `src/components/theme-provider.tsx` as a client wrapper around `next-themes`:

  ```tsx
  "use client";

  import { ThemeProvider as NextThemesProvider } from "next-themes";

  export function ThemeProvider({ children, ...props }: React.ComponentProps<typeof NextThemesProvider>) {
    return <NextThemesProvider {...props}>{children}</NextThemesProvider>;
  }
  ```

- [x] Wrap the root layout body with `<ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>` and add `suppressHydrationWarning` to `<html>`.
- [x] Build `ThemeToggle` with `useTheme`, a mounted-state guard, a shadcn ghost button, `Sun`/`Moon` Lucide icons, and an accessible label that describes the action.
- [x] Place the toggle in the top toolbar without changing existing save, sign-in, or preview actions.

### Task 3: Migrate authentication and custom node cards

**Files:**
- Modify: `src/components/auth-dialog.tsx`
- Modify: `src/components/flow-nodes.tsx`
- Create: `src/app/flow-canvas.css`
- Modify: `src/app/layout.tsx`
- Modify: `src/app/globals.css`

**Interfaces:**
- Consumes: generated `Dialog`, `Tabs`, `Button`, `Input`, `Label`, and `Textarea` components; existing auth callbacks and React Flow node data.
- Produces: theme-aware authentication UI and custom nodes whose visual content uses Tailwind while geometry-dependent React Flow selectors live in `flow-canvas.css`.

- [x] Replace the manually managed authentication backdrop and dialog markup with a controlled shadcn `Dialog`; preserve `open`, `onClose`, and `onAuthenticated` behavior.
- [x] Use shadcn tabs for register/sign-in mode and shadcn labels and inputs for name, email, and password while keeping validation attributes, request payloads, busy state, and error copy intact.
- [x] Convert custom node content spacing, typography, and surfaces in `flow-nodes.tsx` to Tailwind classes; keep dynamic node-type accent classes in a complete static mapping keyed by `start`, `agent`, `llm`, `condition`, `directReply`, and `customFunction`.
- [x] Move node dimensions, handles, branch labels, progress bars, React Flow controls, minimap, edge styling, and canvas animations out of `legacy-builder.css` into `src/app/flow-canvas.css`, using the new theme variables instead of fixed light-only colors.
- [x] Load `flow-canvas.css` after `@xyflow/react/dist/style.css` while legacy component rules are still in use; the final import order removes the temporary stylesheet.

### Task 4: Migrate builder shell, header, node library, and canvas toolbar

**Files:**
- Modify: `src/components/agent-builder.tsx`
- Modify: `src/app/globals.css`
- Modify: `src/app/flow-canvas.css`

**Interfaces:**
- Consumes: shadcn `Button`, `Badge`, `Tooltip`, and `Select`; Lucide icons; existing builder state and handlers.
- Produces: Tailwind-styled top bar, navigation rail, node library, and canvas toolbar with existing actions and data flow unchanged.

- [x] Convert the app shell and top bar to Tailwind layout utilities and semantic theme colors; keep the flow name input bound to `flowName`, save state indicators, sign-in/sign-out controls, save action, and preview action wired to their current handlers.
- [x] Replace hand-drawn interface icons in the shell with Lucide icons and add labels/tooltips to icon-only buttons.
- [x] Convert the icon rail, flow selector, node palette, and library callout to responsive Tailwind layouts; keep node palette item types and `addNode`/`createNewFlow` callbacks unchanged.
- [x] Convert the canvas toolbar and canvas wrapper to semantic Tailwind surfaces; retain every `ReactFlow` prop, `Background`, `Controls`, `MiniMap`, and keyboard/canvas interaction.
- [x] Set React Flow's background, edge, and minimap styling from the theme tokens while keeping node status colors semantically distinct.

### Task 5: Migrate inspector, test chat, and form controls

**Files:**
- Modify: `src/components/agent-builder.tsx`
- Modify: `src/app/globals.css`

**Interfaces:**
- Consumes: shadcn `Tabs`, `Input`, `Label`, `Select`, `Textarea`, `Button`, `Badge`, and existing chat/inspector state.
- Produces: theme-aware settings and chat panels with existing state transitions and API calls intact.

- [x] Replace the right-panel tab markup with shadcn tabs while preserving `rightTab` state and the Chat/Settings views.
- [x] Convert node settings labels, selects, textareas, deletion controls, empty state, and sandbox notice to shadcn controls and Tailwind utilities; preserve every existing `updateNodeLabel`, `updateNodeConfig`, and node-delete handler.
- [x] Convert chat welcome content, message bubbles, suggestion buttons, composer, busy indicator, and footnote to theme-aware Tailwind styles; preserve `sendChat`, `setDraft`, message rendering, and clear-chat behavior.
- [x] Use tokenized borders, backgrounds, and text colors throughout the inspector and chat so both themes meet the spec's readability requirement.

### Task 6: Finish responsive styling and remove migrated legacy rules

**Files:**
- Modify: `src/app/globals.css`
- Modify: `src/app/flow-canvas.css`
- Modify: `src/components/agent-builder.tsx`
- Modify: `README.md`

**Interfaces:**
- Consumes: all migrated components and theme tokens from prior tasks.
- Produces: a compact global stylesheet, focused React Flow overrides, responsive layout rules, and project setup documentation.

- [x] Preserve the current breakpoints at 1260px, 1000px, and 720px while translating application layout rules to responsive Tailwind classes or focused media rules; keep the library, canvas, and inspector usable at narrow widths.
- [x] Remove legacy selectors for components already migrated to Tailwind; retain only global resets, tokens, deliberate animation keyframes, and React Flow/node geometry in the appropriate stylesheet.
- [x] Delete `src/app/legacy-builder.css` after all of its selectors have been migrated; retain only global resets/tokens in `globals.css` and React Flow/node geometry in `flow-canvas.css`.
- [x] Confirm style imports occur once and in this order: Tailwind globals, React Flow base CSS, then `flow-canvas.css`.
- [x] Add a short README note covering the new styling stack, where shadcn components are stored, and the system-aware light/dark theme with manual override.

## Execution Notes

- Keep edits confined to the frontend files in the file map; do not change server routes, MongoDB logic, agent runtime code, or request/response formats.
- The workspace instructions prohibit adding or running tests or implementation verification commands for this task.
- The workspace `.git` directory is read-only, so do not create commits or worktrees here.
