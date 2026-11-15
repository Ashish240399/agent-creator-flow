# agent-creator-sdk

TypeScript client for flows built in Agent Creator. It needs only `fetch`, so it runs in Node 18+, Deno, Bun and browsers.

```ts
import { AgentCreatorClient } from "agent-creator-sdk";

const client = new AgentCreatorClient({
  baseUrl: "https://agents.example.com",
  apiKey: process.env.AGENT_CREATOR_API_KEY, // only for key-protected flows; keep it on a server
});

// One answer
const result = await client.createPrediction({ flowId: "FLOW_ID", question: "Where is my order?" });
console.log(result.text, result.sourceDocuments);

// Streaming: an async iterator of server-sent events
const stream = await client.createPrediction({ flowId: "FLOW_ID", question: "Hello", streaming: true });
for await (const event of stream) {
  if (event.event === "token") process.stdout.write(event.data.token);
}
```

## Human in the loop

When a flow pauses at a Human Input step, or before an Agent tool marked **Ask first**, the response has `action`. Answer it with the same `chatId`. The run continues from its checkpoint, even after a server restart.

```ts
const first = await client.createPrediction({ flowId, question: "Refund order 42" });
if (first.action) {
  const done = await client.createPrediction({
    flowId,
    chatId: first.chatId,
    humanInput: { type: "proceed", feedback: "Approved by support", actionId: first.action.id },
  });
  console.log(done.text);
}
```

## Images and files

Turn on **Accept image uploads** on an Agent or LLM node to send images, and **File upload** in the flow's Configuration to send documents, whose text is added to the message. Up to 4 images and 5 files, 4 MB each.

```ts
import { readFile } from "node:fs/promises";
import { fileUpload, imageUrl } from "agent-creator-sdk";

const result = await client.createPrediction({
  flowId,
  question: "Does the photo match the invoice?",
  uploads: [
    fileUpload("invoice.pdf", await readFile("invoice.pdf"), "application/pdf"),
    fileUpload("photo.jpg", await readFile("photo.jpg"), "image/jpeg"),
    imageUrl("https://example.com/label.png", "label"),
  ],
});
```

## Other calls

- `client.abort(flowId, chatId)` stops a running flow and ends a run waiting for input.
- `client.sendFeedback({ flowId, chatId, messageId, rating: "THUMBS_UP" })` rates an answer (`messageId` is `chatMessageId` from the response).
- `collectText(stream)` turns a stream into `{ text, action }`.

Errors are thrown as `AgentCreatorError` with the HTTP `status` (401 wrong key, 403 domain not allowed, 409 nothing waiting, 429 rate limited).

## Build

```sh
cd packages/sdk && npx tsc -p tsconfig.json
```
