# Brand assets — Boss-provided logos only

Boss rule (2026-12-26): use the logos he provided previously, not
other/redrawn versions. Minor improvements only: trim whitespace,
transparent background, clean edges, resize/compress, place on a brand
background tile. Never redraw, reshape, recolour, or change the
proportions/gradient character of either mark.

## Sources of truth

- E-Tarkari: Boss-provided `etarkari logo.png` (green location pin +
  leaf + white "e" swirl, tall proportions), from his 2026-12-23
  design archive. Earlier originals: his Drive Logo folder
  (`logo1`–`logo4`).
- E-Rider: Boss-provided `E-Rider Logo transparent.png` (orange R
  road-arrow + "E-Rider" + "Deliver fresh. Earn daily."), same archive.

## Regeneration

```sh
python3 scripts/generate-brand-assets.py \
  --customer "/path/to/etarkari logo.png" \
  --rider "/path/to/E-Rider Logo transparent.png"
```

The script derives every shipped asset from those two files only:
Expo `logo-mark.png` / `rider-mark.png` / `rider-logo.png`, app icons,
adaptive icons, splash icons, favicons, web/admin `public/brand/`
marks, primary lockup (provided mark + existing wordmark/tagline
text), OG image, and the Rider Admin tile. The `.svg` files embed the
provided mark pixels; they are not vector redraws.

Google Stitch cannot embed local files, so Stitch screens are design
references only — the Expo/web/admin implementation always renders
these provided-logo asset files.

## Background decision: transparent master (2026-12-26)

Boss asked to vote white vs transparent and proceed with whichever
best suits. **Transparent wins.**

- Master marks/lockups (`logo-mark.png`, `logo-pin.png/.svg`,
  `logo-primary.png`, `rider-mark.png`, `rider-logo.png`) are
  transparent RGBA. They sit seamlessly on cream/white/light
  surfaces with no white rectangle.
- Splash (Boss vote 2026-12-26): transparent logo floating directly
  on the splash background, NO cream rectangle/square behind it.
  Customer splash bg is cream so the white "e" swirl reads; rider
  splash bg is Forest Night and the orange R floats transparent.
- E-Rider mark never sits in an outline rectangle/square tile in
  app/admin UI; it always floats transparent.
- On dark green customer headers/sidebar/auth/footer, the mark sits
  on a WHITE ROUNDED-RECTANGLE tile only there (Boss decision
  2026-12-26, after testing): transparent directly on dark green
  loses the white "e" swirl and the pin blends into the background,
  so the white rectangle is clearest. Mark untouched. Splash and
  light surfaces remain transparent with no backing.
- App icon, favicon, apple-touch, PWA icons and OG image keep a
  filled brand background (cream for E-Tarkari, Forest Night for
  E-Rider) because stores/OS/social previews need a filled tile.
  Adaptive-icon foreground and splash icons are transparent.
- A white-background master file is rejected: it would show an ugly
  white box on cream and dark surfaces.
