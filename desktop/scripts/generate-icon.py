#!/usr/bin/env python3
"""PPT Master - Windows Icon Generator

Create the checked-in multi-resolution Windows application icon.

Usage:
    python3 desktop/scripts/generate-icon.py

Examples:
    python3 desktop/scripts/generate-icon.py --help

Dependencies:
    Pillow
"""

import argparse
import sys
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "skills" / "ppt-master" / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))

from console_encoding import configure_utf8_stdio  # noqa: E402

configure_utf8_stdio()

from PIL import Image, ImageDraw  # noqa: E402


ICON_SIZES = (16, 24, 32, 48, 64, 128, 256)
OUTPUT = Path(__file__).resolve().parents[1] / "src-tauri" / "icons" / "icon.ico"


def create_icon(size: int = 256) -> Image.Image:
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    scale = size / 256
    px = lambda value: round(value * scale)

    draw.rounded_rectangle(
        (px(12), px(12), px(244), px(244)),
        radius=px(56),
        fill="#142C4E",
    )
    draw.rounded_rectangle(
        (px(66), px(48), px(190), px(208)),
        radius=px(12),
        fill="#FFFFFF",
    )
    draw.rectangle((px(86), px(78), px(170), px(90)), fill="#315EFB")
    draw.rectangle((px(86), px(110), px(170), px(120)), fill="#AAB6C8")
    draw.rectangle((px(86), px(140), px(154), px(150)), fill="#AAB6C8")
    draw.rounded_rectangle(
        (px(148), px(164), px(202), px(218)),
        radius=px(15),
        fill="#F28A51",
    )
    draw.line(
        (px(175), px(176), px(175), px(206)),
        fill="#FFFFFF",
        width=max(2, px(7)),
    )
    draw.line(
        (px(160), px(191), px(190), px(191)),
        fill="#FFFFFF",
        width=max(2, px(7)),
    )
    return image


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate the Windows application icon.")
    parser.parse_args(argv)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    create_icon().save(OUTPUT, format="ICO", sizes=[(size, size) for size in ICON_SIZES])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
