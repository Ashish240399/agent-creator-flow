# Agent Builder

A clean-room visual agent builder based on the attached Flowise-equivalent PRD. The first milestone focuses on a single-user workspace, an Agentflow canvas, a streamed test chat, and the prediction API.

## Local setup

1. Use Node.js 20 or newer.
2. Run `npm ci`.
3. Copy `.env.example` to `.env.local`, add the MongoDB URI and OpenAI key when available, and set `APP_SESSION_SECRET` to a random value with at least 32 characters.
4. Run `npm run dev`.

The interface uses Tailwind CSS v4 with shadcn/ui components in `src/components/ui`. The theme follows your device setting by default; use the toolbar switch to choose light or dark mode, and the app remembers that choice.

Environment values are server-only. Never commit `.env.local` or provider secrets.

## Branch flow

Feature branches are developed in separate worktrees and merged into `dev`. `main` is reserved for a later promotion from `dev`.
