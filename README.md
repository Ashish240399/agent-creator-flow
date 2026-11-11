# Agent Builder

A clean-room visual agent builder based on the attached Flowise-equivalent PRD. The first milestone focuses on a single-user workspace, an Agentflow canvas, a streamed test chat, and the prediction API.

## Local setup

1. Use Node.js 20 or newer.
2. Run `npm ci`.
3. Copy `.env.example` to `.env.local` and fill in the values when the MongoDB URI and OpenAI key are available.
4. Run `npm run dev`.

Environment values are server-only. Never commit `.env.local` or provider secrets.

## Branch flow

Feature branches are developed in separate worktrees and merged into `dev`. `main` is reserved for a later promotion from `dev`.
