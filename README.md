# BRICOLEUR

A zero-dependency brutalist cover, zine, sleeve, and poster studio built on **BRUTALBENCH** as the sister app to **[MIMEOGRAPHIST](https://github.com/CoiledLamb/mimeographist)**.

## What's in it

- **5 Preset-Seeded Layout Archetypes:** Monograph Plate, Swiss Brutalist Grid, Banded Indie Press, Full-Bleed Flyer, and Open Collage Bench — snap into a layout scaffold, then freely drag, resize, crop, or layer additional clippings and text blocks.
- **In-App Archival Plate Browser (`ARCHIVE`):** Hand-curated CC0 engraving, celestial, architectural, and botanical plate packs + live client-side search against **Art Institute of Chicago (IIIF)** and **Wikimedia Commons** (CORS-verified for untainted `<canvas>` exports).
- **6 Print-Native Procedural Plates (`PROCEDURAL`):** Deterministic vector topographic contours, moiré rulings, warp strata, Swiss constructs, orbital diagrams, and concrete monoliths — mixable right alongside archival woodcuts.
- **Ink Lift (Paper Knockout) & MIMEOGRAPHIST Vectorization:** Lift dark ink cleanly off yellowed book scans onto any paper stock, apply Risograph duotone tinting, or convert any plate directly into pure vector 1-bit dithering / halftone paths via `mimeographist/core`.
- **Custom Fonts:** 6 curated OFL fonts + drag-and-drop local `.ttf`/`.otf`/`.woff2` font packs persisted across studios in `brutalbench`.
- **Two-Way MIMEOGRAPHIST Finishing:** Apply live procedural print decay inline, click **TUNE IN MIMEOGRAPHIST ↗** to preview your cover inside MIMEOGRAPHIST and send the tuned texture straight back, or push any archival plate to MIMEOGRAPHIST as a custom density mask.

## Running Locally

```bash
npm install
npm run dev
```

To test live same-origin `IndexedDB` + `BroadcastChannel` handoff with `MIMEOGRAPHIST`, build both apps and run:

```bash
node ../brutalbench/scripts/preview-suite.mjs
```
