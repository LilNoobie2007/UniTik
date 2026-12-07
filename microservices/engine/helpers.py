"""
Date/price formatting, text measurement, and QR matrix helpers for UniTik Engine.
"""

from datetime import datetime
from typing import Any

from PIL import Image, ImageDraw
import qrcode

from theme import INK_FG, SURFACE_BG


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


def build_qr_image(qr_payload: str, size: int) -> Image.Image:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=8,
        border=2,
    )
    qr.add_data(qr_payload)
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color=INK_FG, back_color=SURFACE_BG).convert("RGB")
    return qr_img.resize((size, size), Image.Resampling.NEAREST)