#!/usr/bin/env python3
"""
Renders the app icon from Anthropic's Clawd mascot.

The source is the `clawd.svg` shipped with the Claude Code VS Code extension:
one <path> whose `d` is a list of axis-aligned rectangles — pixel art on a
grid. Rather than rasterise the SVG (no renderer is available, and none is
needed), the rectangles are parsed and drawn directly, which reproduces the
artwork exactly at any size.

Outputs, into build/:
  icon.png   1024x1024, transparent background, orange crab — used by
             electron-builder to derive platform icons, and by the dev window.
  icon.ico   Windows icon, every size Explorer and the taskbar ask for.

Run:  python scripts/make-icon.py
"""
import re
import struct
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SVG = ROOT / "build" / "clawd.svg"
OUT = ROOT / "build"
# The copy the UI draws, kept next to the components that use it so Vite
# bundles it like any other asset.
ASSET = ROOT / "src" / "renderer" / "src" / "assets" / "clawd.png"

# Anthropic's orange, as it appears in the source artwork.
CRAB_ORANGE = (0xD9, 0x77, 0x57)
# The artwork's eyes are gaps in the path rather than filled shapes, so on a
# transparent background they would be holes. Filled here instead.
EYE_BLACK = (0x00, 0x00, 0x00, 0xFF)
# Transparent, so the crab sits on whatever the taskbar, dock or Explorer
# background happens to be rather than on a black tile.
BACKGROUND = (0x00, 0x00, 0x00, 0x00)

CANVAS = 1024
SUPERSAMPLE = 4
# Share of the canvas the artwork spans. Large, per the brief, but with enough
# margin that the icon does not look cramped against other taskbar icons.
FILL = 0.86

ICO_SIZES = [256, 128, 64, 48, 32, 24, 16]


def parse_rects(svg_text: str) -> list[tuple[float, float, float, float]]:
    """Every subpath in the artwork is `M x y V y2 H x2 V y3 Z` — a rectangle."""
    d = re.search(r'<path[^>]*\sd="([^"]+)"', svg_text).group(1)
    rects = []
    for m in re.finditer(r"M([\d.]+) ([\d.]+)V([\d.]+)H([\d.]+)", d):
        x1, y1, y2, x2 = (float(v) for v in m.groups())
        rects.append((min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)))
    if not rects:
        raise SystemExit("no rectangles found in the SVG — has the artwork changed shape?")
    return rects


def find_enclosed_gaps(
    rects: list[tuple[float, float, float, float]],
) -> list[tuple[float, float, float, float]]:
    """
    The regions the artwork leaves empty *inside* the crab — its eyes.

    Every edge in the art is axis-aligned, so the rectangle boundaries form a
    grid on which each cell is either painted or empty. Flood-filling that grid
    inwards from the border marks the empty cells open to the outside; whatever
    is empty and unreached is enclosed. Working on the grid rather than on a
    rendered bitmap makes this exact, and cheap enough to stay in Python.
    """
    xs = sorted({r[0] for r in rects} | {r[2] for r in rects})
    ys = sorted({r[1] for r in rects} | {r[3] for r in rects})
    nx, ny = len(xs) - 1, len(ys) - 1

    painted = [[False] * ny for _ in range(nx)]
    for i in range(nx):
        cx = (xs[i] + xs[i + 1]) / 2
        for j in range(ny):
            cy = (ys[j] + ys[j + 1]) / 2
            painted[i][j] = any(
                r[0] <= cx <= r[2] and r[1] <= cy <= r[3] for r in rects
            )

    reached = [[False] * ny for _ in range(nx)]
    stack = [
        (i, j)
        for i in range(nx)
        for j in range(ny)
        if (i in (0, nx - 1) or j in (0, ny - 1)) and not painted[i][j]
    ]
    for cell in stack:
        reached[cell[0]][cell[1]] = True
    while stack:
        i, j = stack.pop()
        for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            a, b = i + di, j + dj
            if 0 <= a < nx and 0 <= b < ny and not painted[a][b] and not reached[a][b]:
                reached[a][b] = True
                stack.append((a, b))

    return [
        (xs[i], ys[j], xs[i + 1], ys[j + 1])
        for i in range(nx)
        for j in range(ny)
        if not painted[i][j] and not reached[i][j]
    ]


def main() -> None:
    rects = parse_rects(SVG.read_text(encoding="utf-8"))

    left = min(r[0] for r in rects)
    top = min(r[1] for r in rects)
    right = max(r[2] for r in rects)
    bottom = max(r[3] for r in rects)

    art_w, art_h = right - left, bottom - top
    size = CANVAS * SUPERSAMPLE
    scale = (CANVAS * FILL * SUPERSAMPLE) / art_w
    # Centre on the artwork's own bounding box, so unequal top/bottom margins in
    # the source do not push it off centre.
    offset_x = (size - art_w * scale) / 2 - left * scale
    offset_y = (size - art_h * scale) / 2 - top * scale

    big = Image.new("RGBA", (size, size), BACKGROUND)
    draw = ImageDraw.Draw(big)

    gaps = find_enclosed_gaps(rects)
    for x1, y1, x2, y2 in gaps:
        draw.rectangle(
            [
                offset_x + x1 * scale,
                offset_y + y1 * scale,
                offset_x + x2 * scale,
                offset_y + y2 * scale,
            ],
            fill=EYE_BLACK,
        )

    for x1, y1, x2, y2 in rects:
        draw.rectangle(
            [
                offset_x + x1 * scale,
                offset_y + y1 * scale,
                offset_x + x2 * scale,
                offset_y + y2 * scale,
            ],
            fill=CRAB_ORANGE,
        )

    icon = big.resize((CANVAS, CANVAS), Image.LANCZOS)
    icon.save(OUT / "icon.png")

    icon.resize((256, 256), Image.LANCZOS).save(
        OUT / "icon.ico", sizes=[(s, s) for s in ICO_SIZES]
    )

    # A copy for the renderer, drawn without the black eyes: the app's
    # background is black, so leaving them transparent reads as dark eyes and
    # matches the mascot as the CLI itself draws it in the banner.
    mark = Image.new("RGBA", (size, size), BACKGROUND)
    mark_draw = ImageDraw.Draw(mark)
    for x1, y1, x2, y2 in rects:
        mark_draw.rectangle(
            [
                offset_x + x1 * scale,
                offset_y + y1 * scale,
                offset_x + x2 * scale,
                offset_y + y2 * scale,
            ],
            fill=CRAB_ORANGE,
        )
    mark.resize((192, 192), Image.LANCZOS).save(ASSET)

    print(f"artwork  : {art_w:.1f} x {art_h:.1f} units, {len(rects)} rectangles")
    print(f"eyes     : {len(gaps)} enclosed regions filled black")
    print(f"wrote    : {ASSET} (192x192, transparent eyes)")
    print(f"wrote    : {OUT / 'icon.png'} ({CANVAS}x{CANVAS})")
    print(f"wrote    : {OUT / 'icon.ico'} ({', '.join(str(s) for s in ICO_SIZES)})")


if __name__ == "__main__":
    main()
