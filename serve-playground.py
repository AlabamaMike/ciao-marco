#!/usr/bin/env python3
"""API server: /token and /suggest endpoints. Serves web/dist/ for production."""

import http.server
import json
import os
import time
import hmac
import hashlib
import base64
import urllib.request
import urllib.error

API_KEY = "devkey"
API_SECRET = "devsecretdevsecretdevsecretdevsecretdevsecret"
ROOM = "italian-tutor"
IDENTITY = "student"
LLM_URL = "http://localhost:8080/v1/chat/completions"

TRANSLATE_SYSTEM_PROMPT = """\
You are a translation assistant. Translate the following Italian text into \
natural English. Return ONLY the English translation, nothing else. \
No quotes, no explanation, no markdown.\
"""

SUGGEST_SYSTEM_PROMPT = """\
You are a helper for an Italian language tutor app. Given recent conversation \
between a student and their Italian tutor Marco, suggest exactly 4 phrases the \
student could say next to continue the conversation naturally.

Return ONLY a JSON array of objects with "italian" and "english" keys. \
No markdown, no explanation. Example:
[{"italian":"Come si dice ...?","english":"How do you say ...?"}]\
"""

WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web", "dist")


def make_jwt(api_key, api_secret, identity, room, ttl=86400):
    """Generate a minimal LiveKit-compatible JWT."""
    header = base64.urlsafe_b64encode(json.dumps(
        {"alg": "HS256", "typ": "JWT"}).encode()).rstrip(b"=")
    now = int(time.time())
    payload = base64.urlsafe_b64encode(json.dumps({
        "iss": api_key,
        "sub": identity,
        "name": identity,
        "nbf": now,
        "exp": now + ttl,
        "video": {"roomJoin": True, "room": room},
    }).encode()).rstrip(b"=")
    sig_input = header + b"." + payload
    sig = base64.urlsafe_b64encode(
        hmac.new(api_secret.encode(), sig_input, hashlib.sha256).digest()
    ).rstrip(b"=")
    return (sig_input + b"." + sig).decode()


def get_suggestions(messages):
    """Call the LLM to generate suggested phrases based on conversation context."""
    llm_messages = [{"role": "system", "content": SUGGEST_SYSTEM_PROMPT}]
    for m in messages[-6:]:
        llm_messages.append({"role": m.get("role", "user"), "content": m.get("content", "")})
    llm_messages.append({"role": "user", "content": "Suggest 4 phrases the student could say next."})

    body = json.dumps({
        "model": "qwen3.5-35b-a3b",
        "messages": llm_messages,
        "temperature": 0.8,
        "max_tokens": 2000,
        "chat_template_kwargs": {"enable_thinking": False},
    }).encode()

    req = urllib.request.Request(
        LLM_URL,
        data=body,
        headers={"Content-Type": "application/json"},
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read())
            content = data["choices"][0]["message"]["content"]
            # Parse JSON from the response, handling potential markdown wrapping
            content = content.strip()
            if content.startswith("```"):
                content = content.split("\n", 1)[1].rsplit("```", 1)[0].strip()
            return json.loads(content)
    except Exception as e:
        print(f"LLM suggestion error: {e}")
        return []


def get_translation(text):
    """Call the LLM to translate Italian text to English."""
    body = json.dumps({
        "model": "qwen3.5-35b-a3b",
        "messages": [
            {"role": "system", "content": TRANSLATE_SYSTEM_PROMPT},
            {"role": "user", "content": text},
        ],
        "temperature": 0.3,
        "max_tokens": 1000,
        "chat_template_kwargs": {"enable_thinking": False},
    }).encode()

    req = urllib.request.Request(
        LLM_URL,
        data=body,
        headers={"Content-Type": "application/json"},
    )

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read())
            return data["choices"][0]["message"]["content"].strip()
    except Exception as e:
        print(f"LLM translation error: {e}")
        return None


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WEB_DIR, **kwargs)

    def do_GET(self):
        if self.path == "/token":
            token = make_jwt(API_KEY, API_SECRET, IDENTITY, ROOM)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(token.encode())
        else:
            # Serve static files from web/dist/, fallback to index.html for SPA routing
            path = self.path.split("?")[0]
            file_path = os.path.join(WEB_DIR, path.lstrip("/"))
            if not os.path.isfile(file_path) and not os.path.splitext(path)[1]:
                self.path = "/index.html"
            super().do_GET()

    def do_POST(self):
        content_len = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(content_len)) if content_len else {}

        if self.path == "/suggest":
            messages = body.get("messages", [])
            suggestions = get_suggestions(messages)

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(json.dumps(suggestions).encode())

        elif self.path == "/translate":
            text = body.get("text", "")
            translation = get_translation(text) if text else None

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(json.dumps({"translation": translation}).encode())

        else:
            self.send_response(404)
            self.end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def log_message(self, format, *args):
        if any(p in str(args) for p in ("/suggest", "/token", "/translate")):
            super().log_message(format, *args)


if __name__ == "__main__":
    PORT = 3001
    server = http.server.HTTPServer(("127.0.0.1", PORT), Handler)
    print(f"API server on http://127.0.0.1:{PORT}")
    print(f"Serving static files from {WEB_DIR}")
    server.serve_forever()
