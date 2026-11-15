"""Tests for the Python client, against a local HTTP server that stands in for Agent Creator."""

import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import base64
import os
import tempfile

from agent_creator import AgentCreatorClient, AgentCreatorError, collect_text, file_upload, image_url, parse_event_stream

SEEN = []


class FakeAgentCreator(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(length) or b"null")

    def _json(self, status, value):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        body = self._body()
        SEEN.append({"method": "POST", "path": self.path, "auth": self.headers.get("Authorization"), "body": body})
        if self.path == "/api/v1/prediction/locked":
            return self._json(401, {"message": "Invalid API key", "statusCode": 401})
        if self.path.startswith("/api/v1/prediction/"):
            if not body.get("streaming"):
                return self._json(200, {"text": "Hello Ana", "chatId": body.get("chatId") or "chat-1", "action": None})
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            frames = [
                ("start", {"chatId": "chat-1"}),
                ("token", {"token": "Hel"}),
                ("token", {"token": "lo"}),
                ("action", {"id": "act-1", "message": "Approve?", "buttons": []}),
                ("end", {"text": ""}),
            ]
            for event, data in frames:
                # Split across writes, with Windows line endings in one frame, as proxies may do.
                frame = f"event: {event}\ndata: {json.dumps(data)}\n\n"
                if event == "token":
                    frame = frame.replace("\n", "\r\n")
                self.wfile.write(frame[:7].encode())
                self.wfile.flush()
                self.wfile.write(frame[7:].encode())
                self.wfile.flush()
            return None
        if self.path.startswith("/api/v1/feedback"):
            return self._json(200, {"feedback": {"id": "fb-1", "rating": body["rating"]}})
        return self._json(404, {"message": "Not found"})

    def do_PUT(self):
        SEEN.append({"method": "PUT", "path": self.path, "auth": self.headers.get("Authorization"), "body": None})
        return self._json(200, {"status": "aborted", "running": 1, "waiting": 0})


    def do_GET(self):
        SEEN.append({"method": "GET", "path": self.path, "auth": self.headers.get("Authorization"), "body": None})
        return self._json(200, [{"id": "m1", "role": "userMessage", "content": "Hi"}])

    def do_DELETE(self):
        SEEN.append({"method": "DELETE", "path": self.path, "auth": self.headers.get("Authorization"), "body": None})
        return self._json(200, {"deleted": 2})


class ClientTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeAgentCreator)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}/"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        SEEN.clear()
        self.client = AgentCreatorClient(base_url=self.base, api_key="ak_123")

    def test_prediction_returns_the_answer_and_sends_the_key(self):
        result = self.client.create_prediction(flow_id="flow 1", question="Hi", chat_id="c-9", override_config={"sessionId": "s"})
        self.assertEqual(result["text"], "Hello Ana")
        self.assertEqual(SEEN[0]["path"], "/api/v1/prediction/flow%201")
        self.assertEqual(SEEN[0]["auth"], "Bearer ak_123")
        self.assertEqual(SEEN[0]["body"], {"question": "Hi", "chatId": "c-9", "overrideConfig": {"sessionId": "s"}, "streaming": False})

    def test_streaming_yields_events_across_split_frames(self):
        events = list(self.client.create_prediction(flow_id="f", question="Hi", streaming=True))
        self.assertEqual([event["event"] for event in events], ["start", "token", "token", "action", "end"])
        self.assertEqual(events[1]["data"], {"token": "Hel"})

    def test_collect_text_joins_tokens_and_keeps_the_action(self):
        result = collect_text(self.client.create_prediction(flow_id="f", question="Hi", streaming=True))
        self.assertEqual(result["text"], "Hello")
        self.assertEqual(result["action"]["id"], "act-1")

    def test_human_input_continues_a_paused_run(self):
        self.client.create_prediction(flow_id="f", chat_id="chat-1", human_input={"type": "proceed", "feedback": "ok", "actionId": "act-1"})
        self.assertEqual(SEEN[0]["body"]["humanInput"], {"type": "proceed", "feedback": "ok", "actionId": "act-1"})
        self.assertNotIn("question", SEEN[0]["body"])

    def test_uploads_send_images_and_documents(self):
        folder = tempfile.mkdtemp()
        image_path = os.path.join(folder, "dot.png")
        doc_path = os.path.join(folder, "notes.txt")
        with open(image_path, "wb") as handle:
            handle.write(b"\x89PNG\r\n\x1a\nrest")
        with open(doc_path, "w", encoding="utf-8") as handle:
            handle.write("hello")
        uploads = [file_upload(image_path), file_upload(doc_path), image_url("https://example.com/cat.jpg", "cat")]
        self.client.create_prediction(flow_id="f", question="What is this?", uploads=uploads)
        sent = SEEN[0]["body"]["uploads"]
        self.assertEqual([item["type"] for item in sent], ["file", "file:full", "url"])
        self.assertEqual(sent[0]["mime"], "image/png")
        self.assertTrue(sent[1]["data"].startswith("data:text/plain;base64,"))
        self.assertEqual(base64.b64decode(sent[1]["data"].split(",", 1)[1]), b"hello")
        self.assertEqual(sent[2]["data"], "https://example.com/cat.jpg")

    def test_list_and_delete_chat_messages(self):
        messages = self.client.list_chat_messages("flow 1", chatId="c1", order="ASC", limit=10, sessionId=None)
        self.assertEqual(messages[0]["id"], "m1")
        self.assertEqual(SEEN[0]["path"], "/api/v1/chatmessage/flow%201?chatId=c1&order=ASC&limit=10")
        self.assertEqual(self.client.delete_chat_messages("f", feedbackType="THUMBS_DOWN"), {"deleted": 2})
        self.assertEqual(SEEN[1]["method"], "DELETE")
        self.assertEqual(SEEN[1]["path"], "/api/v1/chatmessage/f?feedbackType=THUMBS_DOWN")
        self.assertTrue(SEEN[0]["auth"].startswith("Bearer "))

    def test_bad_requests_are_refused_before_sending(self):
        with self.assertRaises(ValueError):
            self.client.create_prediction(flow_id="f")
        with self.assertRaises(ValueError):
            self.client.create_prediction(flow_id="f", human_input={"type": "proceed"})
        with self.assertRaises(ValueError):
            AgentCreatorClient(base_url="")
        self.assertEqual(SEEN, [])

    def test_http_errors_raise_with_status_and_message(self):
        with self.assertRaises(AgentCreatorError) as caught:
            self.client.create_prediction(flow_id="locked", question="Hi")
        self.assertEqual(caught.exception.status, 401)
        self.assertEqual(str(caught.exception), "Invalid API key")
        self.assertEqual(caught.exception.body["statusCode"], 401)

    def test_abort_and_feedback(self):
        self.assertEqual(self.client.abort("f", "chat 1")["running"], 1)
        self.assertEqual(SEEN[0], {"method": "PUT", "path": "/api/v1/chatmessage/abort/f/chat%201", "auth": "Bearer ak_123", "body": None})
        feedback = self.client.send_feedback(flow_id="f", chat_id="c", message_id="m", rating="THUMBS_UP")
        self.assertEqual(feedback, {"id": "fb-1", "rating": "THUMBS_UP"})
        self.assertEqual(SEEN[1]["body"], {"chatflowid": "f", "chatId": "c", "messageId": "m", "rating": "THUMBS_UP"})

    def test_parse_event_stream_reads_bytes_lines(self):
        lines = [b"event: token\n", b'data: {"token": "a"}\n', b"\n", b": comment\n", b"data: not json\n", b"\n"]
        self.assertEqual(list(parse_event_stream(lines)), [{"event": "token", "data": {"token": "a"}}, {"event": "message", "data": "not json"}])


if __name__ == "__main__":
    unittest.main()
