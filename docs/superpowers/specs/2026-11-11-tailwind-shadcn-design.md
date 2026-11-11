# Tailwind and shadcn UI Foundation

## Goal

Add Tailwind CSS and shadcn/ui to the existing Next.js app, then migrate the Agent Studio builder and sign-in dialog to that UI foundation. Keep the familiar three-pane builder layout while making its controls, spacing, visual hierarchy, focus states, and responsive behavior more consistent.

Support light and dark themes. Follow the operating-system preference by default, let the user switch themes, and remember a manual selection.

## Existing app context

- Next.js 15 App Router with React 19 and a `src/` directory.
- The `@/*` alias already maps to `src/*`.
- `src/components/agent-builder.tsx` contains the builder UI and its flow/chat state.
- `src/components/auth-dialog.tsx` contains the sign-in and registration dialog.
- `src/components/flow-nodes.tsx` defines custom React Flow nodes.
- `src/app/globals.css` currently styles the whole UI; React Flow's stylesheet is imported from the root layout.

## Design and implementation direction

- Use Tailwind's current Next.js integration with PostCSS.
- Initialize shadcn/ui for the existing source layout and alias. Use shadcn components for shared controls such as buttons, inputs, selects, tabs, and the authentication dialog where they fit the current interaction model.
- Use semantic CSS theme tokens for surfaces, text, borders, focus rings, and the purple brand accent. Define matching light and dark token values so both themes cover the full builder, including React Flow nodes and controls.
- Add a theme provider and a visible, accessible light/dark switch in the application toolbar. Default to the system preference and persist explicit user choices.
- Use Lucide icons for consistent interface icons. Keep the flow canvas and node-card styling purpose-built where React Flow needs precise geometry or interaction styling.
- Migrate `agent-builder.tsx`, `auth-dialog.tsx`, `flow-nodes.tsx`, `layout.tsx`, and `globals.css`; add shadcn configuration and UI components under `src/components/ui`, plus shared class-name utilities and theme-provider/toggle components under `src/`.
- Preserve existing flow editing, saving, authentication, chat, and React Flow behavior. Keep the current three-pane information architecture and adapt it for smaller viewports.

## Acceptance criteria

1. Tailwind utilities compile through the Next.js build pipeline and shadcn components can be added and imported using the existing `@/*` alias.
2. The builder and authentication dialog use the new component and token system while retaining their current workflows.
3. Light and dark themes both provide readable contrast across the app, including the graph canvas and node cards.
4. The toolbar theme control switches modes; initial system preference works and manual selection persists after reload.
5. The three-pane layout remains recognizable and is usable at narrower viewport widths.

## Scope boundaries

This work changes the frontend styling foundation and presentation only. It does not change API contracts, persistence, agent execution, or canvas interactions. No automated tests are added as part of this styling migration.
