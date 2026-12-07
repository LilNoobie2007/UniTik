"""
High-DPI Editorial Ticket Stub PNG compositor using Pillow.
Supports standalone passes, team badges, and unified Master Fest QR checkpoints.
"""

from io import BytesIO
from typing import Any

from PIL import Image, ImageDraw

from helpers import build_qr_image, format_price, parse_when, truncate_text
from theme import (
    ACCENT_RED,
    INK_FG,
    LINE_FG,
    MONO_BOLD,
    MONO_REG,
    MUTED_FG,
    PAPER_BG,
    PILL_BG,
    SANS_BOLD,
    SANS_REG,
    STAMP_GREEN,
    SURFACE_BG,
    load_font,
)


def render_ticket_png(payload: dict[str, Any]) -> bytes:
    width, height = 1240, 480
    img = Image.new("RGB", (width, height), PAPER_BG)
    draw = ImageDraw.Draw(img)

    # Outer editorial card border + hard offset drop shadow
    draw.rectangle([20, 20, width - 10, height - 10], fill=INK_FG)
    draw.rectangle([12, 12, width - 18, height - 18], fill=SURFACE_BG, outline=INK_FG, width=3)

    # Left ink date spine + vermilion top accent stripe
    spine_x1, spine_y1, spine_x2, spine_y2 = 12, 12, 174, height - 18
    draw.rectangle([spine_x1, spine_y1, spine_x2, spine_y2], fill=INK_FG)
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

    # Top brand mark & centered date stack inside spine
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
    qr_size = 252
    qr_img = build_qr_image(qr_payload, qr_size)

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