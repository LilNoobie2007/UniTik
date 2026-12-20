#!/usr/bin/env python3
"""
UniTik Pass & ML Engine Microservice HTTP Entrypoint (:8001)
Exposes:
  - GET  /health
  - POST /render-pass         (Pillow PNG pass compositor)
  - POST /ml/fraud-score      (Booking fraud & anomaly risk scoring)
  - POST /ml/turnout-predict  (Event turnout & gate staffing forecast)
  - POST /ml/surge-pricing    (Dynamic tier surge pricing guidance)
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import sys
import time
from typing import Any

from ml_service import (
    _SKLEARN_AVAILABLE,
    predict_event_turnout,
    recommend_surge_pricing,
    score_booking_fraud,
)
from renderer import render_ticket_png

ANSI_RESET = "\033[0m"
ANSI_DIM = "\033[2m"
ANSI_GREEN = "\033[32m"
ANSI_RED = "\033[31m"
ANSI_CYAN = "\033[36m"

MAX_BODY_BYTES = 131072


class EngineHandler(BaseHTTPRequestHandler):
    def _log_req(self, method: str, path: str, status: int, ms: float, extra: str = "") -> None:
        ok = 200 <= status < 400
        icon = f"{ANSI_GREEN}✓{ANSI_RESET}" if ok else f"{ANSI_RED}✗{ANSI_RESET}"
        code_color = ANSI_GREEN if ok else ANSI_RED
        suffix = f"  {ANSI_DIM}{extra}{ANSI_RESET}" if extra else ""
        print(
            f"{icon} {method:<4} {path:<20} {code_color}{status}{ANSI_RESET}  "
            f"{ANSI_CYAN}{ms:5.1f}ms{ANSI_RESET}{suffix}"
        )

    def _send_json(self, status: int, data: dict[str, Any]) -> None:
        raw = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json_dict(self, path: str, t0: float) -> dict[str, Any] | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0

        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(400, {"ok": False, "error": "Invalid JSON body size"})
            self._log_req("POST", path, 400, (time.perf_counter() - t0) * 1000, "bad-size")
            return None

        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "Invalid JSON payload"})
            self._log_req("POST", path, 400, (time.perf_counter() - t0) * 1000, "bad-json")
            return None

        if not isinstance(body, dict):
            self._send_json(400, {"ok": False, "error": "JSON body must be an object"})
            self._log_req("POST", path, 400, (time.perf_counter() - t0) * 1000, "not-object")
            return None

        return body

    def do_GET(self) -> None:
        t0 = time.perf_counter()
        route = self.path.split("?", 1)[0]
        if route == "/health":
            ml_backend = "scikit-learn" if _SKLEARN_AVAILABLE else "stdlib-zscore"
            self._send_json(
                200,
                {
                    "ok": True,
                    "service": "unitik-engine",
                    "renderer": "pillow",
                    "ml": True,
                    "ml_backend": ml_backend,
                },
            )
            self._log_req("GET", route, 200, (time.perf_counter() - t0) * 1000, f"healthy ({ml_backend})")
            return

        self._send_json(404, {"ok": False, "error": "Not found"})
        self._log_req("GET", route, 404, (time.perf_counter() - t0) * 1000)

    def do_POST(self) -> None:
        t0 = time.perf_counter()
        route = self.path.split("?", 1)[0]

        if route == "/render-pass":
            body = self._read_json_dict(route, t0)
            if body is None:
                return
            if not body.get("ticket_code"):
                self._send_json(400, {"ok": False, "error": "ticket_code is required"})
                self._log_req("POST", route, 400, (time.perf_counter() - t0) * 1000, "missing-code")
                return
            try:
                png_bytes = render_ticket_png(body)
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Render failed: {exc}"})
                self._log_req("POST", route, 500, (time.perf_counter() - t0) * 1000, str(exc)[:40])
                return

            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(png_bytes)))
            self.end_headers()
            self.wfile.write(png_bytes)

            elapsed_ms = (time.perf_counter() - t0) * 1000
            kb = len(png_bytes) / 1024
            code = str(body.get("ticket_code", "")).upper()
            self._log_req("POST", route, 200, elapsed_ms, f"pass={code}  {kb:.1f} KB")
            return

        if route == "/ml/fraud-score":
            body = self._read_json_dict(route, t0)
            if body is None:
                return
            try:
                result = score_booking_fraud(body)
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Fraud scoring failed: {exc}"})
                self._log_req("POST", route, 500, (time.perf_counter() - t0) * 1000, str(exc)[:40])
                return
            self._send_json(200, result)
            self._log_req(
                "POST",
                route,
                200,
                (time.perf_counter() - t0) * 1000,
                f"score={result['fraud_risk_score']:.2f} ({result['risk_level']})",
            )
            return

        if route == "/ml/turnout-predict":
            body = self._read_json_dict(route, t0)
            if body is None:
                return
            try:
                result = predict_event_turnout(body)
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Turnout prediction failed: {exc}"})
                self._log_req("POST", route, 500, (time.perf_counter() - t0) * 1000, str(exc)[:40])
                return
            self._send_json(200, result)
            self._log_req(
                "POST",
                route,
                200,
                (time.perf_counter() - t0) * 1000,
                f"turnout={result['projected_turnout']} ({result['confidence']})",
            )
            return

        if route == "/ml/surge-pricing":
            body = self._read_json_dict(route, t0)
            if body is None:
                return
            try:
                result = recommend_surge_pricing(body)
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Surge pricing failed: {exc}"})
                self._log_req("POST", route, 500, (time.perf_counter() - t0) * 1000, str(exc)[:40])
                return
            self._send_json(200, result)
            self._log_req(
                "POST",
                route,
                200,
                (time.perf_counter() - t0) * 1000,
                f"mult={result['multiplier']:.2f}x ({result['demand_tier']})",
            )
            return

        self._send_json(404, {"ok": False, "error": "Not found"})
        self._log_req("POST", route, 404, (time.perf_counter() - t0) * 1000)

    def log_message(self, fmt: str, *args: Any) -> None:
        return


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    host = os.environ.get("ENGINE_HOST", "127.0.0.1")
    port = int(os.environ.get("ENGINE_PORT", "8001"))
    ml_tag = "scikit-learn" if _SKLEARN_AVAILABLE else "stdlib-ml"
    server = ThreadingHTTPServer((host, port), EngineHandler)
    print(
        f"{ANSI_GREEN}✓{ANSI_RESET} Ready on http://{host}:{port} "
        f"{ANSI_DIM}(Pillow PNG + {ml_tag}){ANSI_RESET}"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()