#!/usr/bin/env python3
"""Regenerate every brand asset from Boss-provided logo originals.

Rule (Boss, 2026-12-26): use the logos he provided, not redraws.
Only minor improvements are allowed here: trim whitespace, clean
near-transparent edge noise, resize/compress, and place the untouched
mark on a brand background tile. No reshaping, recolouring, or
proportion changes — every output pixel of the mark itself comes from
the provided files.

Usage:
    python3 scripts/generate-brand-assets.py \
        --customer "/path/to/etarkari logo.png" \
        --rider "/path/to/E-Rider Logo transparent.png"
"""

import argparse
import base64
import io
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
CREAM = (250, 247, 240, 255)
WHITE = (255, 255, 255, 255)
FOREST = (12, 51, 32, 255)  # #0C3320 rider tile
DEEP = (11, 93, 46)
ORANGE = (217, 122, 22)


def clean_crop(image: Image.Image) -> Image.Image:
    """Trim whitespace and drop near-transparent noise (alpha < 12)."""
    rgba = image.convert("RGBA")
    alpha = rgba.getchannel("A").point(lambda a: 0 if a < 12 else a)
    rgba.putalpha(alpha)
    bbox = alpha.getbbox()
    return rgba.crop(bbox) if bbox else rgba


def fit(mark: Image.Image, width: int, height: int) -> Image.Image:
    scale = min(width / mark.width, height / mark.height)
    size = (max(1, round(mark.width * scale)), max(1, round(mark.height * scale)))
    return mark.resize(size, Image.LANCZOS)


def tile(mark: Image.Image, size: int, background, pad_fraction: float) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), background)
    inner = round(size * (1 - 2 * pad_fraction))
    placed = fit(mark, inner, inner)
    canvas.alpha_composite(
        placed, ((size - placed.width) // 2, (size - placed.height) // 2)
    )
    return canvas


def save(image: Image.Image, relative: str) -> None:
    path = ROOT / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, optimize=True)
    print(f"{relative}: {image.width}x{image.height}")


def save_svg_wrapper(mark: Image.Image, relative: str, width: int) -> None:
    """SVG that embeds the provided mark pixels (no vector redraw)."""
    resized = fit(mark, width, round(width * mark.height / mark.width))
    buffer = io.BytesIO()
    resized.save(buffer, format="PNG", optimize=True)
    encoded = base64.b64encode(buffer.getvalue()).decode()
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" '
        f'viewBox="0 0 {resized.width} {resized.height}" '
        f'width="{resized.width}" height="{resized.height}">'
        f'<image width="{resized.width}" height="{resized.height}" '
        f'href="data:image/png;base64,{encoded}"/></svg>\n'
    )
    path = ROOT / relative
    path.write_text(svg)
    print(f"{relative}: {resized.width}x{resized.height} (embedded provided pixels)")


def font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont:
    name = "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"
    for candidate in (f"/usr/share/fonts/truetype/dejavu/{name}", name):
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    return ImageFont.load_default()


def primary_lockup(mark: Image.Image) -> Image.Image:
    """Provided mark + existing wordmark/tagline text (mark untouched)."""
    canvas = Image.new("RGBA", (1440, 460), (0, 0, 0, 0))  # transparent master lockup
    placed = fit(mark, 340, 420)
    canvas.alpha_composite(placed, (40, (460 - placed.height) // 2))
    draw = ImageDraw.Draw(canvas)
    draw.text((430, 105), "E-TARKARI", font=font(150), fill=DEEP)
    draw.text((438, 300), "— From Farm to Your Door —", font=font(58), fill=ORANGE)
    return canvas


def og_image(mark: Image.Image) -> Image.Image:
    canvas = Image.new("RGBA", (1200, 630), CREAM)
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle((70, 95, 1130, 535), radius=36, fill=WHITE)
    placed = fit(mark, 300, 380)
    canvas.alpha_composite(placed, (150, (630 - placed.height) // 2))
    draw.text((500, 205), "E-TARKARI", font=font(118), fill=DEEP)
    draw.text((508, 360), "— From Farm to Your Door —", font=font(46), fill=ORANGE)
    return canvas


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--customer", required=True, help="Boss-provided E-Tarkari logo")
    parser.add_argument("--rider", required=True, help="Boss-provided E-Rider logo")
    args = parser.parse_args()

    customer = clean_crop(Image.open(args.customer))
    rider_full = clean_crop(Image.open(args.rider))
    # Rider R mark = top block of the provided lockup, above the wordmark.
    # The provided file has a clean empty band between mark and text.
    alpha = rider_full.getchannel("A")
    rows = [y for y in range(rider_full.height) if alpha.crop((0, y, rider_full.width, y + 1)).getbbox()]
    gap_start = next(
        y for y in range(rows[0], rows[-1])
        if not alpha.crop((0, y, rider_full.width, y + 1)).getbbox()
    )
    rider_mark = clean_crop(rider_full.crop((0, 0, rider_full.width, gap_start)))

    # --- Customer Expo app ---
    save(fit(customer, 512, 512), "apps/mobile/assets/logo-mark.png")
    save(tile(customer, 1024, CREAM, 0.14), "apps/mobile/assets/icon.png")
    save(tile(customer, 1024, (0, 0, 0, 0), 0.20), "apps/mobile/assets/adaptive-icon.png")
    # Splash: transparent logo floating on cream splash bg, no rectangle tile.
    save(tile(customer, 1024, (0, 0, 0, 0), 0.22), "apps/mobile/assets/splash-icon.png")
    save(tile(customer, 196, CREAM, 0.10), "apps/mobile/assets/favicon.png")

    # --- Rider Expo app ---
    save(fit(rider_mark, 768, 768), "apps/rider/assets/rider-mark.png")
    save(fit(rider_full, 1024, 1024), "apps/rider/assets/rider-logo.png")
    save(tile(rider_mark, 1024, FOREST, 0.16), "apps/rider/assets/icon.png")
    save(tile(rider_mark, 1024, (0, 0, 0, 0), 0.22), "apps/rider/assets/adaptive-icon.png")
    # Splash: transparent R floating on Forest Night splash bg, no square tile.
    save(tile(rider_mark, 1024, (0, 0, 0, 0), 0.22), "apps/rider/assets/splash-icon.png")
    save(tile(rider_mark, 196, FOREST, 0.12), "apps/rider/assets/favicon.png")

    # --- Web + admin ---
    for app in ("web", "admin"):
        base = f"apps/{app}/public/brand"
        save(fit(customer, 512, 512), f"{base}/logo-mark.png")
        # SVG wrappers embed the exact provided pixels and can travel
        # through text-only pushes, so live surfaces never fall back to
        # an older binary logo.
        save_svg_wrapper(customer, f"{base}/logo-mark.svg", 392)
        save(primary_lockup(customer), f"{base}/logo-primary.png")
        save_svg_wrapper(primary_lockup(customer), f"{base}/logo-primary.svg", 1440)
        save(tile(customer, 32, CREAM, 0.04), f"{base}/favicon-32.png")
        save(tile(customer, 48, CREAM, 0.04), f"{base}/favicon-48.png")
        save(tile(customer, 180, CREAM, 0.10), f"{base}/apple-touch-icon.png")
        save(tile(customer, 192, CREAM, 0.12), f"{base}/icon-192.png")
    save(tile(customer, 512, CREAM, 0.12), "apps/web/public/brand/icon-512.png")
    save(fit(customer, 366, 466), "apps/web/public/brand/logo-pin.png")
    save_svg_wrapper(customer, "apps/web/public/brand/logo-pin.svg", 366)
    save(og_image(customer), "apps/web/public/brand/og-image.png")

    # --- Admin Rider Admin tile ---
    save(fit(rider_mark, 512, 512), "apps/admin/public/brand/rider-mark.png")
    save(fit(rider_full, 768, 768), "apps/admin/public/brand/rider-logo.png")
    save_svg_wrapper(rider_mark, "apps/admin/public/brand/rider-mark.svg", 512)
    save_svg_wrapper(rider_full, "apps/admin/public/brand/rider-logo.svg", 768)


if __name__ == "__main__":
    main()
