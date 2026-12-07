"""
Editorial Ticket Stub palette and cross-platform font loaders for UniTik Engine.
"""

import os
from PIL import ImageFont

PAPER_BG = "#F6F4EF"
SURFACE_BG = "#FFFFFF"
INK_FG = "#111111"
MUTED_FG = "#5A5751"
LINE_FG = "#D6D1C7"
ACCENT_RED = "#E63B19"
STAMP_GREEN = "#15803D"
PILL_BG = "#F3EFE7"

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


def load_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in candidates:
        if os.path.isfile(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()