# System default images

Store owners often have no photo of an item. E-Tarkari ships a
ready-made library of good-looking default images so a store can look
complete from day one — and owners can replace any of them with their
own real photo whenever they like.

## The library

38 WebP images in `apps/api/assets/default-images/`:

- **products/** (27): tomato, potato, onion, cauliflower, cabbage,
  spinach, cucumber, carrot, eggplant, okra, green beans, green peas,
  chili, garlic, ginger, pumpkin, bottle gourd, bitter gourd, radish,
  coriander, lemon, banana, apple, mango, orange, eggs, milk.
- **categories/** (8): leafy greens, root vegetables, gourds & squash,
  beans & peas, tomato & chili, fruits, herbs & spices, eggs & dairy.
- **store/** (3): store banner (wide vegetable stall), vegetable
  stall, E-Tarkari logo mark.

Each entry has English + Nepali names and search keywords including
romanized Nepali (`golbheda`, `aalu`, `pyaj`, …). The manifest is
`apps/api/src/modules/default-images/default-images.manifest.ts` —
adding an image means adding the file plus one manifest row (a unit
test asserts every row's file exists).

## API

- `GET /api/v1/default-images` — the manifest (public; `?kind=products|categories|store` narrows it).
- `GET /api/v1/default-images/:kind/:slug.webp` — one image file
  (public, immutable cache headers, manifest allowlist only).

Choosing an image on a write, instead of uploading:

- Product create/PATCH: `"defaultImage": "tomato"`
- Category create/PATCH (admin): `"defaultImage": "leafy-greens"`
- Store create/PATCH: `"logoDefaultImage": "store-logo"`,
  `"bannerDefaultImage": "store-banner"`

Rules: the slug must exist in the matching kind
(422 `unknown_default_image`); sending both a fileKey (own photo) and
a default image is 422 `conflicting_image`; `null` clears the image.
Responses report the selected slug (`defaultImage` /
`logoDefaultImage` / `bannerDefaultImage`) alongside the image URL.
The stored value is the relative path
`/api/v1/default-images/<kind>/<slug>.webp`; clients resolve it
against the API origin like any uploaded image URL.

## For store owners (console)

In the product form, store logo/banner, and (admin) category form:

1. **System images** — open the grid, search by item name in English,
   Nepali or romanized spelling (e.g. `golbheda`), click to select.
2. **Upload image** — pick a photo from the device (JPEG/PNG/WebP).
3. **Take photo** — on a phone, opens the camera to capture the real
   item; the photo uploads through the normal grant flow.

Whichever was chosen last is what saves; Remove clears it. A real
photo of the actual item is always better for trust — defaults are
the starting point, not the destination.

## Seeded showcase

The demo seed's **Fresh Tarkari Dhangadhi** is the complete showcase
store: logo + banner defaults and 24 products, every one with its
system image. The eight platform categories carry their category
defaults in fresh databases (reference seed), existing databases
(migration `0023`), and the demo seed alike.
