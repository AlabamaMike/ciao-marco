#!/usr/bin/env python3
"""Minimal HTTP server: serves playground.html and a /token endpoint."""

import http.server
import json
import os
import ssl
import time
import hmac
import hashlib
import base64

API_KEY = "devkey"
API_SECRET = "devsecretdevsecretdevsecretdevsecretdevsecret"
ROOM = "italian-tutor"
IDENTITY = "student"
PORT = 8880  # We'll use a different port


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


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/token":
            token = make_jwt(API_KEY, API_SECRET, IDENTITY, ROOM)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(token.encode())
        elif self.path == "/" or self.path == "/index.html":
            self.path = "/playground.html"
            super().do_GET()
        else:
            super().do_GET()


if __name__ == "__main__":
    PORT = 3001  # Internal port; Caddy proxies :3000 (TLS) -> :3001
    server = http.server.HTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Playground backend on http://127.0.0.1:{PORT}")
    print("Access via Caddy at https://100.96.163.55:3000")
    server.serve_forever()
