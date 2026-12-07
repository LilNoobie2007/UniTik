#!/usr/bin/env python3
"""
UniTik Pass Engine Microservice HTTP Entrypoint (:8001)
Exposes GET /health and POST /render-pass backed by renderer.render_ticket_png().
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import sys
import time
from typing import Any

from renderer import render_ticket_png

ANSI_RESET = "\033[0m"
ANSI_DIM = "\033[2m"
ANSI_GREEN = "\033[32m"
ANSI_RED = "\033[31m"
ANSI_CYAN = "\033[36m"


class EngineHandler(BaseHTTPRequestHandler):
    def _log_req(self, method: str, path: str, status: int, ms: float, extra: str = "") -> None:
        ok = 200 <= status < 400
        icon = f"{ANSI_GREEN}✓{ANSI_RESET}" if ok else f"{ANSI_RED}✗{ANSI_RESET}"
        code_color = ANSI_GREEN if ok else ANSI_RED
        suffix = f"  {ANSI_DIM}{extra}{ANSI_RESET}" if extra else ""
        print(f"{icon} {method:<4} {path:<14} {code_color}{status}{ANSI_RESET}  {ANSI_CYAN}{ms:5.1f}ms{ANSI_RESET}{suffix}")

    def _send_json(self, status: int, data: dict[str, Any]) -> None:
        raw = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        t0 = time.perf_counter()
        if self.path == "/health":
            self._send_json(200, {"ok": True, "service": "unitik-engine", "renderer": "pillow"})
            self._log_req("GET", self.path, 200, (time.perf_counter() - t0) * 1000, "healthy")
            return
        self._send_json(404, {"ok": False, "error": "Not found"})
        self._log_req("GET", self.path, 404, (time.perf_counter() - t0) * 1000)

    def do_POST(self) -> None:
        t0 = time.perf_counter()
        if self.path != "/render-pass":
            self._send_json(404, {"ok": False, "error": "Not found"})
            self._log_req("POST", self.path, 404, (time.perf_counter() - t0) * 1000)
            return

        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 65536:
            self._send_json(400, {"ok": False, "error": "Invalid JSON body size"})
            self._log_req("POST", self.path, 400, (time.perf_counter() - t0) * 1000, "bad-size")
            return

        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(body, dict) or not body.get("ticket_code"):
                self._send_json(400, {"ok": False, "error": "ticket_code is required"})
                self._log_req("POST", self.path, 400, (time.perf_counter() - t0) * 1000, "missing-code")
                return
            png_bytes = render_ticket_png(body)
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": f"Render failed: {exc}"})
            self._log_req("POST", self.path, 500, (time.perf_counter() - t0) * 1000, str(exc)[:40])
            return

        self.send_response(200)
        self.send_header("Content-Type", "image/png")
        self.send_header("Content-Length", str(len(png_bytes)))
        self.end_headers()
        self.wfile.write(png_bytes)

        elapsed_ms = (time.perf_counter() - t0) * 1000
        kb = len(png_bytes) / 1024
        code = str(body.get("ticket_code", "")).upper()
        self._log_req("POST", self.path, 200, elapsed_ms, f"pass={code}  {kb:.1f} KB")

    def log_message(self, fmt: str, *args: Any) -> None:
        return


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    host = os.environ.get("ENGINE_HOST", "127.0.0.1")
    port = int(os.environ.get("ENGINE_PORT", "8001"))
    server = ThreadingHTTPServer((host, port), EngineHandler)
    print(f"{ANSI_GREEN}✓{ANSI_RESET} Ready on http://{host}:{port} {ANSI_DIM}(Pillow PNG compositor){ANSI_RESET}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()