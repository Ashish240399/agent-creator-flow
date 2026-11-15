# Agent Creator product demo

Walkthrough videos and a usage guide for Agent Creator, the visual builder for AI agent flows, recorded on the
live app in a new workspace.

Try it yourself at **https://agent-creator-flow.vercel.app** → **Sign in** → **Create account**. No model key is
needed to build and test your first flow; add your own OpenAI, Anthropic, Google or Azure key in Credentials to
use Agent and LLM steps.

[![Agent Creator demo video](demo-preview.jpg)](AgentCreator-Demo-Full-Tour.mp4)

## Videos

Open a video on GitHub to play it, or use the download button on the file page. Each step has a caption.

| Video | Shows | Length |
|---|---|---|
| [Full tour](AgentCreator-Demo-Full-Tour.mp4) | All six chapters, one after another | 11:31 |
| [1 · Build a flow](AgentCreator-Demo-1-Build-a-flow.mp4) | Creating an account, the builder, adding a Condition and replies, connecting steps, validating, saving, testing both branches in the chat | 2:50 |
| [2 · Organise and templates](AgentCreator-Demo-2-Organise-and-templates.mp4) | Categories, duplicating and renaming, filtering and search, table view, JSON export, saving a template, previewing and using templates | 1:32 |
| [3 · Deploy and share](AgentCreator-Demo-3-Deploy-and-share.mp4) | Public access, rate limit, allowed domains, starter prompts, feedback, widget branding, API and embed code, the public chatbot page | 1:42 |
| [4 · Knowledge and tools](AgentCreator-Demo-4-Knowledge-and-tools.mp4) | Model key, variables, API keys, a document store from pasted text, searching it, an HTTP tool and its test call, an assistant | 2:13 |
| [5 · Monitor and evaluate](AgentCreator-Demo-5-Monitor-and-evaluate.mp4) | Executions and step details, conversations with feedback, Langfuse and LangSmith tracing, an evaluation dataset from CSV, a scored run, comparing two runs | 2:03 |
| [6 · Team and admin](AgentCreator-Demo-6-Team-and-admin.mp4) | Team page, invite links and roles, a second workspace, the workspace switcher, single sign-on, activity log, account security, plan and usage | 1:03 |

## Usage guide

[**AgentCreator-Usage-Guide.pdf**](AgentCreator-Usage-Guide.pdf) covers:

- Getting started, where everything is, what each role can do, and the plans
- Click-by-click **How to** tasks with numbered markers on every screenshot:
  - **Build a flow:** create an account, start and name a flow, add a Condition and replies, connect the steps, validate, save and test
  - **Organise:** categories, duplicate and rename, filter and search, export, save a template, start from a template
  - **Deploy and share:** public access and rate limits, allowed domains, starter prompts and feedback, widget branding, API and embed code, the public chatbot page
  - **Knowledge and tools:** model keys, variables, API keys, document stores, searching a store, HTTP tools, assistants
  - **Monitor and evaluate:** executions, conversations, Langfuse and LangSmith tracing, evaluation datasets, runs and comparisons
  - **Team and admin:** invites and roles, several workspaces, single sign-on, the activity log, account security, plan and usage
- A list of the videos, and questions and answers

## How these were made

The videos and screenshots were recorded on 15 November 2026 with a scripted browser (Playwright) driving the
live app at https://agent-creator-flow.vercel.app, in a workspace created for the recording. The flows shown use
Condition and Direct Reply steps, so they run without a model key.
