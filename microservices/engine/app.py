#!/usr/bin/env python3
"""
UniTik Pass Engine Microservice (Milestone 11 & 16)
Renders high-DPI printable Editorial Ticket Stub PNGs with embedded HMAC-SHA256 QR codes,
Master Fest Pass checkpoint pills, team badges, and roll number verification.
"""

from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import sys
import os
import time
from typing import Any

from PIL import Image, ImageDraw, ImageFont
import qrcode

PAPER_BG = "#F6F4EF"
SURFACE_BG = "#FFFFFF"
INK_FG = "#111111"
MUTED_FG = "#5A5751"
LINE_FG = "#D6D1C7"
ACCENT_RED = "#E63B19"
STAMP_GREEN = "#15803D"
PILL_BG = "#F3EFE7"


def load_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in candidates:
        if os.path.isfile(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


SANS_BOLD = [
    r"C:\Windows\Fonts\arialbd.ttf",
    r"C:\Windows\Fonts\segoeuib.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
SANS_REG = [
    r"C:\Windows\Fonts\arial.ttf",
    r"C:\Windows\Fonts\segoeui.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
MONO_BOLD = [
    r"C:\Windows\Fonts\consolab.ttf",
    r"C:\Windows\Fonts\lucon.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
]
MONO_REG = [
    r"C:\Windows\Fonts\consola.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
]


def parse_when(raw_date: str) -> tuple[str, str, str, str]:
    if not raw_date:
        return ("TBA", "--", "TBA", "Date to be announced")
    try:
        cleaned = raw_date.replace("Z", "+00:00")
        dt = datetime.fromisoformat(cleaned)
        return (
            dt.strftime("%b").upper(),
            dt.strftime("%d"),
            dt.strftime("%I:%M %p").lstrip("0"),
            dt.strftime("%a, %d %b %Y · ") + dt.strftime("%I:%M %p").lstrip("0"),
        )
    except ValueError:
        return ("PASS", "01", "GATE", raw_date[:32])


def format_price(raw_price: Any) -> str:
    try:
        val = float(raw_price)
        if val <= 0:
            return "FREE"
        return f"INR {val:.0f}" if val.is_integer() else f"INR {val:.2f}"
    except (TypeError, ValueError):
        return "FREE"


def truncate_text(draw: ImageDraw.ImageDraw, text: str, font: Any, max_width: int) -> str:
    if draw.textlength(text, font=font) <= max_width:
        return text
    ellipsis = "..."
    trimmed = text
    while len(trimmed) > 1 and draw.textlength(trimmed + ellipsis, font=font) > max_width:
        trimmed = trimmed[:-1]
    return trimmed.rstrip() + ellipsis


def render_ticket_png(payload: dict[str, Any]) -> bytes:
    width, height = 1240, 480
    img = Image.new("RGB", (width, height), PAPER_BG)
    draw = ImageDraw.Draw(img)

    # Outer editorial card border + hard offset drop shadow
    draw.rectangle([20, 20, width - 10, height - 10], fill=INK_FG)
    draw.rectangle([12, 12, width - 18, height - 18], fill=SURFACE_BG, outline=INK_FG, width=3)

    # Left ink date spine
    spine_x1, spine_y1, spine_x2, spine_y2 = 12, 12, 174, height - 18
    draw.rectangle([spine_x1, spine_y1, spine_x2, spine_y2], fill=INK_FG)

    # Vermilion top accent stripe on spine
    draw.rectangle([spine_x1, spine_y1, spine_x2, spine_y1 + 10], fill=ACCENT_RED)

    month_str, day_str, time_str, full_when = parse_when(str(payload.get("event_date", "")))

    f_spine_brand = load_font(MONO_BOLD, 13)
    f_spine_sm = load_font(MONO_BOLD, 18)
    f_spine_day = load_font(SANS_BOLD, 70)
    f_mono_xxs = load_font(MONO_BOLD, 12)
    f_mono_xs = load_font(MONO_BOLD, 14)
    f_mono_sm = load_font(MONO_REG, 15)
    f_mono_code = load_font(MONO_BOLD, 20)
    f_title = load_font(SANS_BOLD, 38)
    f_meta = load_font(SANS_REG, 19)
    f_meta_bold = load_font(SANS_BOLD, 19)

    spine_w = spine_x2 - spine_x1

    # Top & bottom editorial marks on spine
    brand_str = "UNITIK PASS"
    bw = draw.textlength(brand_str, font=f_spine_brand)
    draw.text((spine_x1 + (spine_w - bw) / 2, 42), brand_str, fill=MUTED_FG, font=f_spine_brand)

    m_w = draw.textlength(month_str, font=f_spine_sm)
    draw.text((spine_x1 + (spine_w - m_w) / 2, 124), month_str, fill=PAPER_BG, font=f_spine_sm)

    d_w = draw.textlength(day_str, font=f_spine_day)
    draw.text((spine_x1 + (spine_w - d_w) / 2, 164), day_str, fill=SURFACE_BG, font=f_spine_day)

    t_w = draw.textlength(time_str, font=f_spine_sm)
    draw.text((spine_x1 + (spine_w - t_w) / 2, 268), time_str, fill=ACCENT_RED, font=f_spine_sm)

    # Decorative ticket barcode bars at bottom of ink spine
    bar_y1, bar_y2 = 382, 424
    bar_pattern = [3, 2, 5, 2, 2, 4, 2, 3, 5, 2, 3, 2, 4, 2, 3, 5, 2, 2, 4]
    bx = spine_x1 + 30
    for idx, bar_w in enumerate(bar_pattern):
        if idx % 2 == 0 and bx + bar_w < spine_x2 - 26:
            draw.rectangle([bx, bar_y1, bx + bar_w, bar_y2], fill="#353330")
        bx += bar_w + 3

    # Perforated vertical divider before right QR stub
    stub_x = 862
    for y in range(28, height - 28, 16):
        draw.line([(stub_x, y), (stub_x, min(y + 8, height - 28))], fill=LINE_FG, width=3)

    # Semicircular ticket notches at top & bottom of perforation
    draw.pieslice([stub_x - 16, -4, stub_x + 16, 28], start=0, end=180, fill=PAPER_BG, outline=INK_FG, width=3)
    draw.pieslice([stub_x - 16, height - 34, stub_x + 16, height - 2], start=180, end=360, fill=PAPER_BG, outline=INK_FG, width=3)

    # Main middle ticket body
    body_x = 208
    max_body_w = stub_x - body_x - 28

    raw_entitlements = payload.get("entitlements")
    entitlements: list[dict[str, Any]] = raw_entitlements if isinstance(raw_entitlements, list) else []
    is_master = bool(payload.get("is_master_pass")) or len(entitlements) > 0

    tier_name = str(payload.get("tier_name") or "General Admission").upper()
    price_label = format_price(payload.get("tier_price", 0))
    if is_master:
        header_tag = f"MASTER FEST PASS  ·  {len(entitlements)} CHECKPOINTS UNLOCKED"
    else:
        header_tag = f"UNITIK PASS  ·  {tier_name}  ·  {price_label}"

    draw.text(
        (body_x, 42),
        truncate_text(draw, header_tag, f_mono_xs, max_body_w - 155),
        fill=ACCENT_RED if is_master else MUTED_FG,
        font=f_mono_xs,
    )

    is_scanned = bool(payload.get("is_scanned", False))
    badge_text = "ALL USED" if (is_master and is_scanned) else ("CHECKED IN" if is_scanned else "CONFIRMED")
    badge_color = ACCENT_RED if is_scanned else STAMP_GREEN
    badge_w = int(draw.textlength(badge_text, font=f_mono_xs)) + 22
    badge_x1 = stub_x - 26 - badge_w
    draw.rectangle([badge_x1, 35, badge_x1 + badge_w, 65], outline=badge_color, width=2)
    draw.text((badge_x1 + 11, 42), badge_text, fill=badge_color, font=f_mono_xs)

    title = str(payload.get("title") or "Campus Event")
    draw.text((body_x, 86), truncate_text(draw, title, f_title, max_body_w), fill=INK_FG, font=f_title)

    holder_name = str(payload.get("holder_name") or "Verified Student")
    roll_num = str(payload.get("holder_roll_number") or "").strip()
    holder_line = f"{holder_name}  ({roll_num})" if roll_num else holder_name
    venue = str(payload.get("venue") or "To be announced")

    draw.text((body_x, 152), "HOLDER:", fill=MUTED_FG, font=f_mono_xs)
    draw.text((body_x + 92, 148), truncate_text(draw, holder_line, f_meta_bold, max_body_w - 92), fill=INK_FG, font=f_meta_bold)

    draw.text((body_x, 190), "VENUE:", fill=MUTED_FG, font=f_mono_xs)
    draw.text((body_x + 92, 186), truncate_text(draw, venue, f_meta, max_body_w - 92), fill=INK_FG, font=f_meta)

    draw.text((body_x, 228), "WHEN:", fill=MUTED_FG, font=f_mono_xs)
    draw.text((body_x + 92, 224), truncate_text(draw, full_when, f_meta, max_body_w - 92), fill=INK_FG, font=f_meta)

    # Team badge or Master Fest unlocked checkpoint pills
    team_name = str(payload.get("team_name") or "").strip()
    if not team_name and entitlements:
        for ent in entitlements:
            t_cand = str(ent.get("team_name") or "").strip()
            if t_cand:
                team_name = t_cand
                break

    if is_master and entitlements:
        draw.text((body_x, 274), "UNLOCKED CHECKPOINTS:", fill=MUTED_FG, font=f_mono_xxs)
        pill_x = body_x
        pill_y = 298
        max_pill_x = stub_x - 28
        shown = 0
        for ent in entitlements:
            label = "MAIN GATE" if str(ent.get("event_kind")) == "fest" else str(ent.get("title") or "EVENT").upper()
            ent_team = str(ent.get("team_name") or "").strip()
            if ent_team:
                label = f"{label} [{ent_team.upper()}]"
            label = truncate_text(draw, label, f_mono_xxs, 230)
            pw = int(draw.textlength(label, font=f_mono_xxs)) + 18
            if pill_x + pw > max_pill_x:
                remaining = len(entitlements) - shown
                if remaining > 0:
                    more_txt = f"+{remaining} MORE"
                    mw = int(draw.textlength(more_txt, font=f_mono_xxs)) + 14
                    if pill_x + mw <= max_pill_x:
                        draw.rectangle([pill_x, pill_y, pill_x + mw, pill_y + 26], fill=INK_FG)
                        draw.text((pill_x + 7, pill_y + 6), more_txt, fill=SURFACE_BG, font=f_mono_xxs)
                break
            ent_used = bool(ent.get("is_scanned", False))
            border_c = ACCENT_RED if ent_used else STAMP_GREEN
            draw.rectangle([pill_x, pill_y, pill_x + pw, pill_y + 26], fill=PILL_BG, outline=border_c, width=2)
            draw.text((pill_x + 9, pill_y + 6), label, fill=INK_FG, font=f_mono_xxs)
            pill_x += pw + 8
            shown += 1
    elif team_name:
        draw.text((body_x, 272), "TEAM:", fill=MUTED_FG, font=f_mono_xs)
        team_label = truncate_text(draw, team_name.upper(), f_mono_xs, max_body_w - 110)
        tw = int(draw.textlength(team_label, font=f_mono_xs)) + 20
        draw.rectangle([body_x + 92, 266, body_x + 92 + tw, 294], fill=PILL_BG, outline=INK_FG, width=2)
        draw.text((body_x + 102, 272), team_label, fill=INK_FG, font=f_mono_xs)

    # Bottom footer strip inside main body
    draw.line([(body_x, 348), (stub_x - 26, 348)], fill=LINE_FG, width=2)
    draw.text((body_x, 368), "CRYPTOGRAPHICALLY SIGNED  ·  HMAC-SHA256", fill=STAMP_GREEN, font=f_mono_xs)
    footer_note = (
        "Present this single Master QR at Main Gate and all registered sub-events."
        if is_master
        else "Single-entry anti-passback enforced at campus gate."
    )
    draw.text((body_x, 396), footer_note, fill=MUTED_FG, font=f_mono_sm)

    # Right QR stub
    ticket_code = str(payload.get("ticket_code") or "").upper()
    qr_payload = str(payload.get("qr_token") or ticket_code)

    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=8,
        border=2,
    )
    qr.add_data(qr_payload)
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color=INK_FG, back_color=SURFACE_BG).convert("RGB")
    qr_size = 252
    qr_img = qr_img.resize((qr_size, qr_size), Image.Resampling.NEAREST)

    stub_center_x = stub_x + (width - 18 - stub_x) // 2
    qr_x = stub_center_x - qr_size // 2
    qr_y = 46

    draw.rectangle([qr_x - 8, qr_y - 8, qr_x + qr_size + 8, qr_y + qr_size + 8], fill=SURFACE_BG, outline=INK_FG, width=2)
    img.paste(qr_img, (qr_x, qr_y))

    label_str = "MANUAL PASS CODE"
    lw = draw.textlength(label_str, font=f_mono_xs)
    draw.text((stub_center_x - lw / 2, 330), label_str, fill=MUTED_FG, font=f_mono_xs)

    cw = draw.textlength(ticket_code, font=f_mono_code)
    draw.text((stub_center_x - cw / 2, 356), ticket_code, fill=INK_FG, font=f_mono_code)

    admit_str = "MASTER FEST QR" if is_master else "ADMIT ONE"
    aw = draw.textlength(admit_str, font=f_mono_xs)
    draw.text((stub_center_x - aw / 2, 396), admit_str, fill=ACCENT_RED, font=f_mono_xs)

    buf = BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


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
        return  # Suppress raw stdlib access logs; handled cleanly by _log_req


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