# agent-creator (Python)

A client for Agent Creator flows. Standard library only, Python 3.9 or later. It has the same calls as the TypeScript SDK in `packages/sdk`.

```python
from agent_creator import AgentCreatorClient, collect_text

client = AgentCreatorClient(base_url="https://agents.example.com", api_key="YOUR_FLOW_KEY")

# One answer
result = client.create_prediction(flow_id="FLOW_ID", question="Where is my order?")
print(result["text"])

# Streaming
for event in client.create_prediction(flow_id="FLOW_ID", question="Hi", streaming=True):
    if event["event"] == "token":
        print(event["data"]["token"], end="", flush=True)

# A run that paused for approval has result["action"]; answer it in the same chat
if result.get("action"):
    client.create_prediction(
        flow_id="FLOW_ID",
        chat_id=result["chatId"],
        human_input={"type": "proceed", "feedback": "Looks good", "actionId": result["action"]["id"]},
    )

# Attach an image (the Agent or LLM node needs "Accept image uploads") or a document (the flow needs File upload)
from agent_creator import file_upload, image_url
client.create_prediction(flow_id="FLOW_ID", question="What does this invoice say?", uploads=[file_upload("invoice.pdf"), file_upload("photo.jpg")])

client.abort("FLOW_ID", "CHAT_ID")
client.send_feedback(flow_id="FLOW_ID", chat_id="CHAT_ID", message_id="MESSAGE_ID", rating="THUMBS_UP")
```

Errors from the server raise `AgentCreatorError` with `.status` and `.body`. Keep the API key on a server.

Run the tests with `python3 -m unittest discover -s tests` from this folder, or `npm run test:python` from the repository root.

Not published to PyPI yet: the package name and licence are yours to choose.
