# Phase One Roadmap

## Goal

Reach the PRD's first user-verifiable gate: a user can create a Start-to-Agent Agentflow, save it, and receive a streamed answer in the test chat.

## Feature worktrees

1. **Persistence and sign-in** — MongoDB connection, one workspace per user, flow CRUD, and a basic email/password session. Keep this behind `MONGODB_URI` and `APP_SESSION_SECRET`.
2. **Agentflow runtime and prediction API** — graph validation and execution for Start, LLM, Agent, Condition, and Direct Reply, server-only OpenAI access, and `POST /api/v1/prediction/{flowId}` with SSE streaming. Phase-one calls require a signed-in workspace session while the server key is shared; bearer API keys are added in the ship-surfaces phase. Custom Function is visible as a supported node type but cannot execute until isolated code execution is added.
3. **Canvas and test chat** — React Flow builder, editable Start and Agent nodes, save/load through flow APIs, and chat against the prediction route.

Each feature branch starts from the latest `dev`, is reviewed locally, then merges back into `dev`. `main` stays unchanged until a later promotion is requested. Work remains clean-room; the PRD describes Flowise behavior and compatibility targets, not permission to copy Flowise source, branding, or assets.

## Deferred until the first gate works

Knowledge stores, custom tools and MCP, embeddable widget and SDKs, teams and billing, evaluations, queue workers, and broad Flowise import compatibility.
