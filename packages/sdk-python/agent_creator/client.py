"""Client for the Agent Creator prediction, abort and feedback APIs."""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Iterable, Iterator, List, Optional, Union

Event = Dict[str, Any]

def _query(filters: Dict[str, Any]) -> str:
    pairs = {key: str(value) for key, value in filters.items() if value is not None and value != ""}
    return f"?{urllib.parse.urlencode(pairs)}" if pairs else ""


IMAGE_TYPES = ("image/png", "image/jpeg", "image/gif", "image/webp")


def file_upload(path: str, name: Optional[str] = None, mime: Optional[str] = None) -> Dict[str, str]:
    """Reads a file into an upload for create_prediction(uploads=[...]). Images (PNG, JPEG, GIF, WebP) go to
    vision models; other files (PDF, DOCX, TXT, ...) are read into the message. At most 4 images and 5 files,
    4 MB each."""
    with open(path, "rb") as handle:
        data = handle.read()
    file_name = name or os.path.basename(path)
    file_mime = mime or mimetypes.guess_type(file_name)[0] or ""
    encoded = base64.b64encode(data).decode("ascii")
    return {
        "type": "file" if file_mime in IMAGE_TYPES else "file:full",
        "name": file_name,
        "mime": file_mime,
        "data": f"data:{file_mime or 'application/octet-stream'};base64,{encoded}",
    }


def image_url(url: str, name: str = "image") -> Dict[str, str]:
    """An image the model provider fetches from an https address. Google models need file_upload instead."""
    return {"type": "url", "name": name, "mime": "", "data": url}


class AgentCreatorError(Exception):
    """Raised for any non-2xx response. `status` is the HTTP status; `body` is the parsed error body."""

    def __init__(self, message: str, status: int, body: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.body = body


def parse_event_stream(lines: Iterable[bytes]) -> Iterator[Event]:
    """Turns server-sent event lines into {"event", "data"} dicts. Data is parsed as JSON when it can be."""
    event = "message"
    data: List[str] = []

    def emit() -> Optional[Event]:
        if not data:
            return None
        text = "\n".join(data)
        try:
            value: Any = json.loads(text)
        except ValueError:
            value = text
        return {"event": event, "data": value}

    for raw in lines:
        line = raw.decode("utf-8").rstrip("\r\n")
        if line == "":
            item = emit()
            if item:
                yield item
            event, data = "message", []
        elif line.startswith("event:"):
            event = line[6:].strip()
        elif line.startswith("data:"):
            data.append(line[5:].lstrip())
    item = emit()
    if item:
        yield item


def collect_text(events: Iterable[Event]) -> Dict[str, Any]:
    """Collects a streamed prediction into {"text", "action"?}. Raises on an error event."""
    text = ""
    action = None
    for item in events:
        kind, data = item["event"], item["data"]
        if kind == "token":
            text += data.get("token", "")
        elif kind == "action":
            action = data
        elif kind == "error":
            raise AgentCreatorError(data.get("message", "The run failed"), 500, data)
        elif kind == "end" and not text and isinstance(data, dict) and data.get("text"):
            text = data["text"]
    return {"text": text, **({"action": action} if action else {})}


class AgentCreatorClient:
    """Calls one Agent Creator deployment. Keep a flow's API key on a server, never in a browser or app."""

    def __init__(self, base_url: str, api_key: Optional[str] = None, headers: Optional[Dict[str, str]] = None, timeout: float = 300.0) -> None:
        if not base_url:
            raise ValueError("AgentCreatorClient needs a base_url")
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.extra_headers = dict(headers or {})
        self.timeout = timeout

    def _headers(self, json_body: bool) -> Dict[str, str]:
        headers: Dict[str, str] = {"Accept": "application/json, text/event-stream"}
        if json_body:
            headers["Content-Type"] = "application/json"
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        headers.update(self.extra_headers)
        return headers

    def _open(self, method: str, path: str, body: Any = None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(self.base_url + path, data=data, method=method, headers=self._headers(body is not None))
        try:
            return urllib.request.urlopen(request, timeout=self.timeout)
        except urllib.error.HTTPError as error:
            raw = error.read()
            try:
                parsed: Any = json.loads(raw)
            except ValueError:
                parsed = None
            message = parsed.get("message") if isinstance(parsed, dict) and isinstance(parsed.get("message"), str) else f"Request failed with HTTP {error.code}"
            raise AgentCreatorError(message, error.code, parsed) from None

    def _json(self, method: str, path: str, body: Any = None) -> Any:
        with self._open(method, path, body) as response:
            return json.loads(response.read())

    def create_prediction(
        self,
        flow_id: str,
        question: Optional[str] = None,
        chat_id: Optional[str] = None,
        override_config: Optional[Dict[str, Any]] = None,
        history: Optional[List[Dict[str, str]]] = None,
        human_input: Optional[Dict[str, Any]] = None,
        streaming: bool = False,
        uploads: Optional[List[Dict[str, str]]] = None,
        form: Optional[Dict[str, Any]] = None,
    ) -> Union[Dict[str, Any], Iterator[Event]]:
        """Runs a flow. Returns the full answer, or with streaming=True an iterator of events
        (token, agentFlowEvent, sourceDocuments, action, end, ...). Send human_input with the paused
        run's chat_id to answer a run that stopped for approval."""
        if not flow_id:
            raise ValueError("create_prediction needs a flow_id")
        if not question and not human_input and not form:
            raise ValueError("create_prediction needs a question (or form answers), or human_input to continue a paused run")
        if human_input and not chat_id:
            raise ValueError("human_input needs the chat_id of the paused run")
        body: Dict[str, Any] = {}
        if question:
            body["question"] = question
        if chat_id:
            body["chatId"] = chat_id
        if override_config:
            body["overrideConfig"] = override_config
        if history is not None:
            body["history"] = history
        if human_input:
            body["humanInput"] = human_input
        if uploads:
            body["uploads"] = uploads
        if form:
            body["form"] = form
        body["streaming"] = streaming
        path = f"/api/v1/prediction/{urllib.parse.quote(flow_id, safe='')}"
        if not streaming:
            return self._json("POST", path, body)
        response = self._open("POST", path, body)

        def events() -> Iterator[Event]:
            with response:
                yield from parse_event_stream(response)

        return events()

    def list_chat_messages(self, flow_id: str, **filters: Any) -> List[Dict[str, Any]]:
        """Lists a flow's stored chat messages (needs the flow's API key). Filters: chatId, sessionId, chatType,
        feedbackType, startDate, endDate (YYYY-MM-DD or ISO), order ("ASC" or "DESC") and limit (up to 1000)."""
        return self._json("GET", f"/api/v1/chatmessage/{urllib.parse.quote(flow_id, safe='')}{_query(filters)}")

    def delete_chat_messages(self, flow_id: str, **filters: Any) -> Dict[str, Any]:
        """Deletes a flow's stored chat messages that match the filters; every message when there are none."""
        return self._json("DELETE", f"/api/v1/chatmessage/{urllib.parse.quote(flow_id, safe='')}{_query(filters)}")

    def abort(self, flow_id: str, chat_id: str) -> Dict[str, Any]:
        """Stops a chat's running flow and ends any run waiting for human input."""
        return self._json("PUT", f"/api/v1/chatmessage/abort/{urllib.parse.quote(flow_id, safe='')}/{urllib.parse.quote(chat_id, safe='')}")

    def send_feedback(self, flow_id: str, chat_id: str, message_id: str, rating: str, content: Optional[str] = None) -> Any:
        """Rates an answer (THUMBS_UP or THUMBS_DOWN). The flow must have chat feedback turned on."""
        body = {"chatflowid": flow_id, "chatId": chat_id, "messageId": message_id, "rating": rating}
        if content is not None:
            body["content"] = content
        return self._json("POST", f"/api/v1/feedback?flowId={urllib.parse.quote(flow_id, safe='')}", body)["feedback"]
