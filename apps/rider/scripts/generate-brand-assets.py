#!/usr/bin/env python3
"""Regenerate E-Rider brand assets from Boss's transparent logo PNG.

Usage:
  python3 generate-brand-assets.py "<path to E-Rider Logo transparent.png>"

Source layout (2048x2048 RGBA): orange road-arrow "R" mark above the
"E-Rider" wordmark and "Deliver fresh. Earn daily." tagline. Identity
guide: app icon = orange R on Forest Night #0C3320, Signal Marigold
#FF8A1F, Online Lime #22C55E, cream #FAF9F6. The mark is extracted by
alpha bbox above the wordmark band; the full lockup is the alpha bbox
of the whole image. Stray near-transparent pixels are cleared first.
"""

import os
import sys

from PIL import Image

DEEP = (12, 51, 32, 255)  # #0C3320 Forest Night
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
RIDER_ASSETS = os.path.join(REPO, "apps", "rider", "assets")
ADMIN_BRAND = os.path.join(REPO, "apps", "admin", "public", "brand")


def clean(img: Image.Image) -> Image.Image:
    img = img.convert("RGBA")
    alpha = img.getchannel("A").point(lambda a: 0 if a < 10 else a)
    img.putalpha(alpha)
    return img


def trim(img: Image.Image, box=None, pad=8) -> Image.Image:
    region = img.crop(box) if box else img
    bbox = region.getchannel("A").getbbox()
    if bbox is None:
        raise SystemExit("empty region while trimming logo")
    x0, y0, x1, y1 = bbox
    x0 = max(0, x0 - pad)
    y0 = max(0, y0 - pad)
    x1 = min(region.width, x1 + pad)
    y1 = min(region.height, y1 + pad)
    return region.crop((x0, y0, x1, y1))


def resized(img: Image.Image, width: int) -> Image.Image:
    if img.width == width:
        return img
    height = round(img.height * width / img.width)
    return img.resize((width, height), Image.LANCZOS)


def canvas(size: int, bg=None) -> Image.Image:
    return Image.new("RGBA", (size, size), bg if bg else (0, 0, 0, 0))


def paste_center(base: Image.Image, img: Image.Image) -> Image.Image:
    base.alpha_composite(
        img, ((base.width - img.width) // 2, (base.height - img.height) // 2)
    )
    return base


def save(img: Image.Image, path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # Flat-colour artwork: palette-quantize (alpha preserved) so every
    # asset stays well under 300 KB without visible banding.
    img = img.quantize(colors=256, method=Image.FASTOCTREE)
    img.save(path, optimize=True)
    print(path, img.size, os.path.getsize(path))


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    src = clean(Image.open(sys.argv[1]))
    # Mark sits above the wordmark; split in the empty band between them.
    mark = trim(src, (0, 0, src.width, int(src.height * 0.56)))
    lockup = trim(src)

    save(resized(mark, 768), os.path.join(RIDER_ASSETS, "rider-mark.png"))
    save(resized(lockup, 1024), os.path.join(RIDER_ASSETS, "rider-logo.png"))

    # App icon: R on Forest Night (identity guide), full-bleed square;
    # the OS applies its own corner mask.
    icon = paste_center(canvas(1024, DEEP), resized(mark, 620))
    save(icon, os.path.join(RIDER_ASSETS, "icon.png"))

    # Adaptive foreground: transparent, inside the ~66% safe zone.
    adaptive = paste_center(canvas(1024), resized(mark, 560))
    save(adaptive, os.path.join(RIDER_ASSETS, "adaptive-icon.png"))

    # Splash: full lockup on transparent; app.json paints cream behind.
    splash = paste_center(canvas(1024), resized(lockup, 840))
    save(splash, os.path.join(RIDER_ASSETS, "splash-icon.png"))

    favicon = paste_center(canvas(64, DEEP), resized(mark, 46))
    save(favicon, os.path.join(RIDER_ASSETS, "favicon.png"))

    # Admin Rider Admin brand spot.
    save(resized(mark, 512), os.path.join(ADMIN_BRAND, "rider-mark.png"))
    save(resized(lockup, 768), os.path.join(ADMIN_BRAND, "rider-logo.png"))


if __name__ == "__main__":
    main()
