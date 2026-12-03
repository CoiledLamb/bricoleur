import type { CoverDocument, LayoutArchetypeId, TextBlock } from '../types';

export interface LayoutArchetypeMeta {
  id: LayoutArchetypeId;
  code: string;
  name: string;
  shortName: string;
  tagline: string;
}

export const LAYOUT_ARCHETYPES: LayoutArchetypeMeta[] = [
  {
    id: 'monograph',
    code: '01',
    name: 'Monograph Plate',
    shortName: 'MONOGRAPH',
    tagline: 'Editorial display title, framed plate window, and imprint colophon',
  },
  {
    id: 'swiss-grid',
    code: '02',
    name: 'Swiss Brutalist Grid',
    shortName: 'SWISS GRID',
    tagline: 'Hard 1px modular divisions, inverted ink bars, and catalog index',
  },
  {
    id: 'banded-press',
    code: '03',
    name: 'Banded Indie Press',
    shortName: 'BANDED',
    tagline: 'Solid horizontal ink bands framing a central artwork plate',
  },
  {
    id: 'full-bleed',
    code: '04',
    name: 'Full-Bleed Flyer',
    shortName: 'FULL BLEED',
    tagline: 'Edge-to-edge hero plate with knockout title strips and corner stamps',
  },
  {
    id: 'open-collage',
    code: '05',
    name: 'Open Collage Bench',
    shortName: 'COLLAGE',
    tagline: 'Unstructured paper stock + optional snap grid for freehand assembly',
  },
];

export interface LayoutGeometry {
  /** Primary plate bounding box in normalized 0..1 coordinates */
  primarySlot: { x: number; y: number; w: number; h: number };
  /** SVG markup for structural rules, bands, frames, and crop marks */
  structuralSvg: string;
}

export function buildLayoutGeometry(
  doc: CoverDocument,
  width: number,
  height: number,
  colors: { paper: string; ink: string; mutedInk: string; spot: string }
): LayoutGeometry {
  const m = Math.max(0.02, Math.min(0.14, doc.marginPct / 100));
  const padX = Math.round(width * m);
  const padY = Math.round(height * m);
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const wide = width > height * 1.15;

  const shapes: string[] = [];

  let primarySlot = { x: m, y: 0.25, w: 1 - m * 2, h: 0.62 };

  if (doc.layoutId === 'monograph') {
    if (wide) {
      primarySlot = { x: 0.48, y: m, w: 0.52 - m, h: 1 - m * 2 };
    } else {
      primarySlot = { x: m, y: 0.26, w: 1 - m * 2, h: 0.62 };
    }
    if (doc.showGridRules) {
      const fx = Math.round(primarySlot.x * width);
      const fy = Math.round(primarySlot.y * height);
      const fw = Math.round(primarySlot.w * width);
      const fh = Math.round(primarySlot.h * height);
      shapes.push(
        `<rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" fill="none" stroke="${colors.ink}" stroke-width="1.25" stroke-opacity="0.72"/>`
      );
      shapes.push(
        `<line x1="${padX}" y1="${height - Math.round(padY * 1.25)}" x2="${width - padX}" y2="${height - Math.round(padY * 1.25)}" stroke="${colors.ink}" stroke-width="1" stroke-opacity="0.45"/>`
      );
    }
  } else if (doc.layoutId === 'swiss-grid') {
    const headerH = Math.round(height * 0.2);
    const footerY = Math.round(height * 0.89);
    primarySlot = {
      x: m + 0.015,
      y: 0.225,
      w: 1 - m * 2 - 0.03,
      h: 0.635,
    };
    if (doc.showGridRules) {
      shapes.push(
        `<rect x="${padX}" y="${padY}" width="${innerW}" height="${innerH}" fill="none" stroke="${colors.ink}" stroke-width="1.5"/>`
      );
      shapes.push(
        `<line x1="${padX}" y1="${padY + headerH}" x2="${width - padX}" y2="${padY + headerH}" stroke="${colors.ink}" stroke-width="1.25"/>`
      );
      shapes.push(
        `<line x1="${padX}" y1="${footerY}" x2="${width - padX}" y2="${footerY}" stroke="${colors.ink}" stroke-width="1.25"/>`
      );
      const colSplit = Math.round(padX + innerW * 0.66);
      shapes.push(
        `<line x1="${colSplit}" y1="${padY}" x2="${colSplit}" y2="${padY + headerH}" stroke="${colors.ink}" stroke-width="1"/>`
      );
      shapes.push(
        `<line x1="${colSplit}" y1="${footerY}" x2="${colSplit}" y2="${height - padY}" stroke="${colors.ink}" stroke-width="1"/>`
      );
      // Spot ink index bar
      shapes.push(
        `<rect x="${padX}" y="${padY}" width="${Math.max(8, Math.round(innerW * 0.014))}" height="${headerH}" fill="${colors.spot}"/>`
      );
    }
  } else if (doc.layoutId === 'banded-press') {
    const topBandH = Math.round(height * 0.24);
    const botBandY = Math.round(height * 0.84);
    primarySlot = { x: m, y: 0.275, w: 1 - m * 2, h: 0.53 };
    shapes.push(
      `<rect x="0" y="0" width="${width}" height="${topBandH}" fill="${colors.spot}"/>`
    );
    shapes.push(
      `<rect x="0" y="${botBandY}" width="${width}" height="${height - botBandY}" fill="${colors.ink}"/>`
    );
    if (doc.showGridRules) {
      shapes.push(
        `<line x1="0" y1="${topBandH}" x2="${width}" y2="${topBandH}" stroke="${colors.ink}" stroke-width="2"/>`
      );
      shapes.push(
        `<line x1="0" y1="${botBandY}" x2="${width}" y2="${botBandY}" stroke="${colors.spot}" stroke-width="2"/>`
      );
    }
  } else if (doc.layoutId === 'full-bleed') {
    primarySlot = { x: 0, y: 0, w: 1, h: 1 };
    if (doc.showGridRules) {
      shapes.push(
        `<rect x="${padX}" y="${padY}" width="${innerW}" height="${innerH}" fill="none" stroke="${colors.ink}" stroke-width="1" stroke-opacity="0.35"/>`
      );
    }
  } else {
    // open-collage
    primarySlot = { x: 0.14, y: 0.2, w: 0.72, h: 0.56 };
    if (doc.showGridRules) {
      const cols = 6;
      const rows = 8;
      for (let c = 1; c < cols; c++) {
        const gx = Math.round(padX + (innerW * c) / cols);
        shapes.push(
          `<line x1="${gx}" y1="${padY}" x2="${gx}" y2="${height - padY}" stroke="${colors.mutedInk}" stroke-width="0.75" stroke-dasharray="3 4" stroke-opacity="0.35"/>`
        );
      }
      for (let r = 1; r < rows; r++) {
        const gy = Math.round(padY + (innerH * r) / rows);
        shapes.push(
          `<line x1="${padX}" y1="${gy}" x2="${width - padX}" y2="${gy}" stroke="${colors.mutedInk}" stroke-width="0.75" stroke-dasharray="3 4" stroke-opacity="0.35"/>`
        );
      }
      shapes.push(
        `<rect x="${padX}" y="${padY}" width="${innerW}" height="${innerH}" fill="none" stroke="${colors.mutedInk}" stroke-width="0.85" stroke-opacity="0.45"/>`
      );
    }
  }

  if (doc.showCropMarks) {
    const mk = Math.round(Math.min(width, height) * 0.028);
    const off = Math.round(Math.min(width, height) * 0.012);
    const stroke = `stroke="${colors.ink}" stroke-width="1" stroke-opacity="0.8"`;
    // 4 corner print crop marks
    shapes.push(
      `<g id="crop-marks">
        <line x1="${off}" y1="${off + mk}" x2="${off + mk}" y2="${off + mk}" ${stroke}/>
        <line x1="${off + mk}" y1="${off}" x2="${off + mk}" y2="${off + mk}" ${stroke}/>
        <line x1="${width - off}" y1="${off + mk}" x2="${width - off - mk}" y2="${off + mk}" ${stroke}/>
        <line x1="${width - off - mk}" y1="${off}" x2="${width - off - mk}" y2="${off + mk}" ${stroke}/>
        <line x1="${off}" y1="${height - off - mk}" x2="${off + mk}" y2="${height - off - mk}" ${stroke}/>
        <line x1="${off + mk}" y1="${height - off}" x2="${off + mk}" y2="${height - off - mk}" ${stroke}/>
        <line x1="${width - off}" y1="${height - off - mk}" x2="${width - off - mk}" y2="${height - off - mk}" ${stroke}/>
        <line x1="${width - off - mk}" y1="${height - off}" x2="${width - off - mk}" y2="${height - off - mk}" ${stroke}/>
      </g>`
    );
  }

  return {
    primarySlot,
    structuralSvg: shapes.join('\n'),
  };
}

/**
 * Re-snaps locked typography slots (and optionally the first locked clipping)
 * to a chosen Layout Archetype while keeping user text content and any unlocked
 * freehand elements untouched.
 */
export function applyLayoutArchetype(
  doc: CoverDocument,
  layoutId: LayoutArchetypeId,
  forceSnapAll = false
): void {
  doc.layoutId = layoutId;
  const m = Math.max(0.03, Math.min(0.12, doc.marginPct / 100));

  const title = doc.texts.find((t) => t.role === 'title');
  const subtitle = doc.texts.find((t) => t.role === 'subtitle');
  const meta = doc.texts.find((t) => t.role === 'meta');
  const badge = doc.texts.find((t) => t.role === 'badge');

  const canMove = (t: TextBlock | undefined): t is TextBlock =>
    Boolean(t && (forceSnapAll || t.lockedToLayout));

  if (layoutId === 'monograph') {
    if (canMove(title)) {
      Object.assign(title, {
        x: m,
        y: m,
        w: 1 - m * 2,
        sizePct: 9.8,
        weight: 800,
        trackingEm: -0.04,
        lineHeight: 0.92,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
    if (canMove(subtitle)) {
      Object.assign(subtitle, {
        x: m,
        y: 0.205,
        w: 1 - m * 2,
        sizePct: 2.3,
        weight: 500,
        trackingEm: 0.08,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
    if (canMove(meta)) {
      Object.assign(meta, {
        x: m,
        y: 0.915,
        w: 0.65,
        sizePct: 2.1,
        weight: 700,
        trackingEm: 0.04,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
    if (canMove(badge)) {
      Object.assign(badge, {
        x: 0.72,
        y: 0.915,
        w: 1 - m - 0.72,
        sizePct: 2.0,
        weight: 600,
        trackingEm: 0.1,
        align: 'right',
        ink: 'spot',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
  } else if (layoutId === 'swiss-grid') {
    if (canMove(title)) {
      Object.assign(title, {
        x: m + 0.032,
        y: m + 0.018,
        w: (1 - m * 2) * 0.61,
        sizePct: 8.2,
        weight: 800,
        trackingEm: -0.035,
        lineHeight: 0.92,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
    if (canMove(badge)) {
      Object.assign(badge, {
        x: m + (1 - m * 2) * 0.68,
        y: m + 0.022,
        w: (1 - m * 2) * 0.3,
        sizePct: 2.0,
        weight: 700,
        trackingEm: 0.1,
        align: 'right',
        ink: 'paper',
        knockoutBg: 'primary',
        knockoutPad: 8,
        lockedToLayout: true,
      });
    }
    if (canMove(subtitle)) {
      Object.assign(subtitle, {
        x: m + (1 - m * 2) * 0.68,
        y: m + 0.105,
        w: (1 - m * 2) * 0.3,
        sizePct: 1.9,
        weight: 500,
        trackingEm: 0.05,
        align: 'right',
        ink: 'primary',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
    if (canMove(meta)) {
      Object.assign(meta, {
        x: m + 0.018,
        y: 0.905,
        w: (1 - m * 2) * 0.62,
        sizePct: 2.0,
        weight: 600,
        trackingEm: 0.09,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
  } else if (layoutId === 'banded-press') {
    if (canMove(title)) {
      Object.assign(title, {
        x: m,
        y: 0.045,
        w: 1 - m * 2,
        sizePct: 8.4,
        weight: 800,
        trackingEm: -0.03,
        lineHeight: 0.94,
        align: 'center',
        ink: 'paper',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
    if (canMove(subtitle)) {
      Object.assign(subtitle, {
        x: m,
        y: 0.19,
        w: 1 - m * 2,
        sizePct: 2.1,
        weight: 600,
        trackingEm: 0.12,
        align: 'center',
        ink: 'paper',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
    if (canMove(meta)) {
      Object.assign(meta, {
        x: m,
        y: 0.875,
        w: 1 - m * 2,
        sizePct: 2.1,
        weight: 600,
        trackingEm: 0.1,
        align: 'center',
        ink: 'paper',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
    if (canMove(badge)) {
      Object.assign(badge, {
        x: m,
        y: 0.922,
        w: 1 - m * 2,
        sizePct: 1.8,
        weight: 500,
        trackingEm: 0.14,
        align: 'center',
        ink: 'spot',
        knockoutBg: 'none',
        lockedToLayout: true,
      });
    }
  } else if (layoutId === 'full-bleed') {
    if (canMove(title)) {
      Object.assign(title, {
        x: m,
        y: 0.06,
        w: 1 - m * 2,
        sizePct: 10.6,
        weight: 800,
        trackingEm: -0.04,
        lineHeight: 0.9,
        align: 'left',
        ink: 'paper',
        knockoutBg: 'primary',
        knockoutPad: 14,
        lockedToLayout: true,
      });
    }
    if (canMove(subtitle)) {
      Object.assign(subtitle, {
        x: m,
        y: 0.77,
        w: 0.62,
        sizePct: 2.4,
        weight: 700,
        trackingEm: 0.08,
        align: 'left',
        ink: 'paper',
        knockoutBg: 'spot',
        knockoutPad: 10,
        lockedToLayout: true,
      });
    }
    if (canMove(meta)) {
      Object.assign(meta, {
        x: m,
        y: 0.885,
        w: 0.56,
        sizePct: 2.0,
        weight: 700,
        trackingEm: 0.08,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'paper',
        knockoutPad: 8,
        lockedToLayout: true,
      });
    }
    if (canMove(badge)) {
      Object.assign(badge, {
        x: 0.68,
        y: 0.885,
        w: 1 - m - 0.68,
        sizePct: 2.0,
        weight: 700,
        trackingEm: 0.12,
        align: 'right',
        ink: 'paper',
        knockoutBg: 'primary',
        knockoutPad: 8,
        lockedToLayout: true,
      });
    }
  } else {
    // open-collage: keep positions relaxed, unlock for freehand placement
    for (const t of doc.texts) {
      if (forceSnapAll) {
        t.lockedToLayout = false;
      }
    }
  }

  // Snap primary clipping if it's still locked to the layout scaffold
  const hero = doc.clippings[0];
  if (hero && (forceSnapAll || hero.lockedToLayout)) {
    const geom = buildLayoutGeometry(doc, 1000, 1250, {
      paper: '#fff',
      ink: '#000',
      mutedInk: '#666',
      spot: '#d33',
    });
    hero.x = geom.primarySlot.x;
    hero.y = geom.primarySlot.y;
    hero.w = geom.primarySlot.w;
    hero.h = geom.primarySlot.h;
    hero.rotation = 0;
  }
}
