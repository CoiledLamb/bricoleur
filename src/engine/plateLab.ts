import { type BenchPaletteSpec, getBenchPalette, toBenchPaletteSpec } from 'brutalbench/palettes';
import {
  buildSvgString,
  clamp01,
  CustomDensityMap,
  DEFAULT_COMPOSITOR,
  DEFAULT_DISTORTION,
  extractFilledContours,
  generateCompositeDoc,
  GENERATOR_MAP,
  getDefaultParams,
  PALETTES,
} from 'mimeographist/core';
import type { CropAspectId, CropRect, PlatePrepState } from '../types';

export interface ResolvedPrepColors {
  paper: string;
  primary: string;
  spot: string;
  ink: string;
}

export interface PreparedPlateResult {
  kind: 'raster' | 'svg';
  dataUrl: string;
  svgText?: string;
  width: number;
  height: number;
}

export interface ExportedPlatePayload {
  blob: Blob;
  mimeType: string;
  ext: 'png' | 'svg';
  svgText?: string;
  width: number;
  height: number;
}

const previewCache = new Map<string, PreparedPlateResult>();
const orientedCanvasCache = new Map<string, HTMLCanvasElement>();

function cachePut<T>(map: Map<string, T>, key: string, value: T, limit: number): void {
  map.set(key, value);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export function clearPlateLabCaches(): void {
  previewCache.clear();
  orientedCanvasCache.clear();
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [14, 14, 13];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (Math.abs(edge1 - edge0) < 1e-5) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** The prep's palette: its inline copy when it has one, else the library / bus palette by id. */
export function resolvePrepPalette(prep: PlatePrepState): BenchPaletteSpec {
  return prep.palette ? toBenchPaletteSpec({ ...prep.palette, id: prep.paletteId }) : getBenchPalette(prep.paletteId);
}

export function resolvePrepColors(prep: PlatePrepState): ResolvedPrepColors {
  const pal = resolvePrepPalette(prep);
  const rawPaper = pal.bg ?? '#EBE7DF';
  const rawPrimary = pal.tones[0];
  const rawSpot = pal.spotInk ?? pal.tones[1];

  const paper = prep.invertPalette ? rawPrimary : rawPaper;
  const primary = prep.invertPalette ? rawPaper : rawPrimary;
  const spot = rawSpot;

  let ink = primary;
  if (prep.inkTone === 'black') ink = '#0D0D0C';
  else if (prep.inkTone === 'white') ink = '#F5F2EA';
  else if (prep.inkTone === 'spot') ink = spot;

  return { paper, primary, spot, ink };
}

export function getAspectRatioNumber(aspect: CropAspectId): number | null {
  switch (aspect) {
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '3:4':
      return 3 / 4;
    case '16:9':
      return 16 / 9;
    default:
      return null;
  }
}

export function getOrientedDimensions(
  naturalW: number,
  naturalH: number,
  rotateDeg: 0 | 90 | 180 | 270
): { width: number; height: number } {
  const w = Math.max(1, naturalW || 600);
  const h = Math.max(1, naturalH || 600);
  if (rotateDeg === 90 || rotateDeg === 270) {
    return { width: h, height: w };
  }
  return { width: w, height: h };
}

export function fitCropRectToAspect(
  current: CropRect,
  aspect: CropAspectId,
  orientedW: number,
  orientedH: number
): CropRect {
  const ratio = getAspectRatioNumber(aspect);
  if (!ratio) return { ...current };

  const cx = current.x + current.w / 2;
  const cy = current.y + current.h / 2;
  const imgAspect = orientedW / Math.max(1, orientedH);
  // In normalized coords: (w * orientedW) / (h * orientedH) = ratio => w / h = ratio / imgAspect
  const normRatio = ratio / imgAspect;

  let w = current.w;
  let h = w / normRatio;
  if (h > 1) {
    h = 1;
    w = h * normRatio;
  }
  if (w > 1) {
    w = 1;
    h = w / normRatio;
  }

  const x = Math.max(0, Math.min(1 - w, cx - w / 2));
  const y = Math.max(0, Math.min(1 - h, cy - h / 2));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    w: Number(Math.max(0.05, Math.min(1, w)).toFixed(4)),
    h: Number(Math.max(0.05, Math.min(1, h)).toFixed(4)),
  };
}

/**
 * Renders the source image with rotation and flips applied onto an offscreen canvas.
 */
export function renderOrientedSourceCanvas(
  img: HTMLImageElement,
  prep: Pick<PlatePrepState, 'rotateDeg' | 'flipX' | 'flipY'>,
  maxDim = 1400
): HTMLCanvasElement {
  const key = `${img.src}|${prep.rotateDeg}|${prep.flipX ? 1 : 0}|${prep.flipY ? 1 : 0}|${maxDim}`;
  const cached = orientedCanvasCache.get(key);
  if (cached) return cached;

  const iw = img.naturalWidth || img.width || 600;
  const ih = img.naturalHeight || img.height || 600;
  const oriented = getOrientedDimensions(iw, ih, prep.rotateDeg);
  const scale = Math.min(1, maxDim / Math.max(oriented.width, oriented.height));
  const ow = Math.max(32, Math.round(oriented.width * scale));
  const oh = Math.max(32, Math.round(oriented.height * scale));
  const dw = Math.max(32, Math.round(iw * scale));
  const dh = Math.max(32, Math.round(ih * scale));

  const c = document.createElement('canvas');
  c.width = ow;
  c.height = oh;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  ctx.save();
  ctx.translate(ow / 2, oh / 2);
  ctx.rotate((prep.rotateDeg * Math.PI) / 180);
  ctx.scale(prep.flipX ? -1 : 1, prep.flipY ? -1 : 1);
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();

  cachePut(orientedCanvasCache, key, c, 24);
  return c;
}

/**
 * Computes a tight non-empty bounding box on an already cropped/oriented canvas
 * to automatically strip wide scanned margins.
 */
function findTightContentBounds(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  invert: boolean
): { x: number; y: number; w: number; h: number } | null {
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const a = data[idx + 3];
      if (a < 18) continue;
      let lum = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
      if (invert) lum = 1 - lum;
      if (lum < 0.88) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) return null;
  const padX = Math.round((maxX - minX) * 0.025);
  const padY = Math.round((maxY - minY) * 0.025);
  const rx = Math.max(0, minX - padX);
  const ry = Math.max(0, minY - padY);
  const rw = Math.min(w - rx, maxX - minX + 1 + padX * 2);
  const rh = Math.min(h - ry, maxY - minY + 1 + padY * 2);
  if (rw < 12 || rh < 12) return null;
  return { x: rx, y: ry, w: rw, h: rh };
}

function applyLevels(v: number, blackPoint: number, whitePoint: number, gamma: number): number {
  const bp = Math.max(0, Math.min(0.85, blackPoint));
  const wp = Math.max(bp + 0.05, Math.min(1, whitePoint));
  const stretched = clamp01((v - bp) / (wp - bp));
  return clamp01(Math.pow(stretched, 1 / Math.max(0.2, gamma)));
}

/**
 * Fast 3x3 outlier despeckle on a luminance array to remove isolated archival dust
 * and paper foxing without blurring fine engraving hatches.
 */
function despeckleLuma(src: Float32Array, w: number, h: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(src.length);
  out.set(src);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const c = src[idx];
      const n0 = src[idx - w - 1];
      const n1 = src[idx - w];
      const n2 = src[idx - w + 1];
      const n3 = src[idx - 1];
      const n4 = src[idx + 1];
      const n5 = src[idx + w - 1];
      const n6 = src[idx + w];
      const n7 = src[idx + w + 1];
      const avg = (n0 + n1 + n2 + n3 + n4 + n5 + n6 + n7) * 0.125;
      // Only suppress isolated pinpricks whose 8-neighborhood disagrees strongly
      let brighterNeighbors = 0;
      let darkerNeighbors = 0;
      const neighbors = [n0, n1, n2, n3, n4, n5, n6, n7];
      for (let k = 0; k < 8; k++) {
        if (neighbors[k] - c > 0.24) brighterNeighbors++;
        if (c - neighbors[k] > 0.24) darkerNeighbors++;
      }
      if (brighterNeighbors >= 7 || darkerNeighbors >= 7) {
        out[idx] = avg;
      }
    }
  }
  return out;
}

/**
 * Builds the cropped (and optionally auto-trimmed) base canvas before tonal treatment.
 */
export function buildCroppedBaseCanvas(
  img: HTMLImageElement,
  prep: PlatePrepState,
  maxDim = 1200
): HTMLCanvasElement {
  const oriented = renderOrientedSourceCanvas(img, prep, Math.max(maxDim, 1400));
  const sx = Math.round(clamp01(prep.crop.x) * oriented.width);
  const sy = Math.round(clamp01(prep.crop.y) * oriented.height);
  const sw = Math.max(16, Math.round(clamp01(prep.crop.w) * oriented.width));
  const sh = Math.max(16, Math.round(clamp01(prep.crop.h) * oriented.height));

  const clampedW = Math.min(sw, oriented.width - sx);
  const clampedH = Math.min(sh, oriented.height - sy);

  const scale = Math.min(1, maxDim / Math.max(clampedW, clampedH));
  const outW = Math.max(24, Math.round(clampedW * scale));
  const outH = Math.max(24, Math.round(clampedH * scale));

  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  ctx.drawImage(oriented, sx, sy, clampedW, clampedH, 0, 0, outW, outH);

  if (prep.autoTrim) {
    const tight = findTightContentBounds(ctx, outW, outH, prep.invert);
    if (tight && (tight.w < outW - 4 || tight.h < outH - 4)) {
      const trimmed = document.createElement('canvas');
      trimmed.width = tight.w;
      trimmed.height = tight.h;
      const tctx = trimmed.getContext('2d');
      if (tctx) {
        tctx.drawImage(c, tight.x, tight.y, tight.w, tight.h, 0, 0, tight.w, tight.h);
        return trimmed;
      }
    }
  }

  return c;
}

/**
 * Runs the full raster plate prep pipeline (Crop + Geometry + Levels + Despeckle + Treatment).
 */
export function processPlateToCanvas(
  img: HTMLImageElement,
  prep: PlatePrepState,
  maxDim = 1200
): HTMLCanvasElement {
  const base = buildCroppedBaseCanvas(img, prep, maxDim);
  const w = base.width;
  const h = base.height;
  const ctx = base.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const isUntouchedOriginal =
    prep.mode === 'original' &&
    !prep.invert &&
    !prep.despeckle &&
    prep.blackPoint <= 0.005 &&
    prep.whitePoint >= 0.995 &&
    Math.abs(prep.gamma - 1) <= 0.01;

  if (isUntouchedOriginal) return base;

  const imageData = ctx.getImageData(0, 0, w, h);
  const px = imageData.data;
  const count = w * h;

  let luma = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    let l = (0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2]) / 255;
    l = applyLevels(l, prep.blackPoint, prep.whitePoint, prep.gamma);
    if (prep.invert) l = 1 - l;
    luma[i] = l;
  }

  if (prep.despeckle) {
    luma = despeckleLuma(luma, w, h);
  }

  const colors = resolvePrepColors(prep);
  const [inkR, inkG, inkB] = hexToRgb(colors.ink);
  const [papR, papG, papB] = hexToRgb(colors.paper);
  const thresh = clamp01(prep.threshold);
  const soft = Math.max(0.01, Math.min(0.45, prep.softness));

  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const a = px[o + 3] / 255;
    const lum = luma[i];

    if (prep.mode === 'original') {
      let r = applyLevels(px[o] / 255, prep.blackPoint, prep.whitePoint, prep.gamma);
      let g = applyLevels(px[o + 1] / 255, prep.blackPoint, prep.whitePoint, prep.gamma);
      let b = applyLevels(px[o + 2] / 255, prep.blackPoint, prep.whitePoint, prep.gamma);
      if (prep.invert) {
        r = 1 - r;
        g = 1 - g;
        b = 1 - b;
      }
      px[o] = Math.round(r * 255);
      px[o + 1] = Math.round(g * 255);
      px[o + 2] = Math.round(b * 255);
    } else if (prep.mode === 'ink-lift') {
      // Paper knockout: bright paper becomes alpha 0, dark engraving strokes stay crisp solid ink
      const inkAlpha = (1 - smoothstep(thresh - soft, thresh + soft * 0.35, lum)) * a;
      px[o] = inkR;
      px[o + 1] = inkG;
      px[o + 2] = inkB;
      px[o + 3] = Math.round(clamp01(inkAlpha) * 255);
    } else if (prep.mode === 'duotone') {
      const k = smoothstep(0.06, 0.94, lum);
      px[o] = Math.round(inkR + (papR - inkR) * k);
      px[o + 1] = Math.round(inkG + (papG - inkG) * k);
      px[o + 2] = Math.round(inkB + (papB - inkB) * k);
      px[o + 3] = Math.round(a * 255);
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return base;
}

/**
 * Vectorizes a cropped & leveled plate into a 100% pure-SVG transparent reprographic
 * plate using MIMEOGRAPHIST's headless core engine.
 */
export function buildMimeoVectorPlateSvg(
  img: HTMLImageElement,
  prep: PlatePrepState,
  label: string,
  maxOutDim = 900
): { svg: string; width: number; height: number } {
  const base = buildCroppedBaseCanvas(img, prep, 240);
  const mw = base.width;
  const mh = base.height;
  const ctx = base.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const raw = ctx.getImageData(0, 0, mw, mh).data;
  const count = mw * mh;
  let luma = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const a = raw[o + 3] / 255;
    let l = (0.299 * raw[o] + 0.587 * raw[o + 1] + 0.114 * raw[o + 2]) / 255;
    // Composite transparent pixels over white paper before density extraction
    l = l * a + (1 - a);
    l = applyLevels(l, prep.blackPoint, prep.whitePoint, prep.gamma);
    if (prep.invert) l = 1 - l;
    luma[i] = l;
  }
  if (prep.despeckle) {
    luma = despeckleLuma(luma, mw, mh);
  }

  const densityData = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    densityData[i] = clamp01(1 - luma[i]);
  }

  const densityMap: CustomDensityMap = {
    width: mw,
    height: mh,
    data: densityData,
    name: label,
  };

  const aspect = mw / Math.max(1, mh);
  const outW = aspect >= 1 ? maxOutDim : Math.max(240, Math.round(maxOutDim * aspect));
  const outH = aspect >= 1 ? Math.max(240, Math.round(maxOutDim / aspect)) : maxOutDim;

  const genId = prep.mimeoGenerator;
  const genDef = GENERATOR_MAP[genId];
  const params = getDefaultParams(genDef);

  if (genId === 'bitmap-dither') {
    params.surface = 'exposure-only';
    params.algorithm = 'atkinson';
    params.pixelSize = Math.max(2, Math.min(12, Math.round(5 / Math.max(0.5, prep.mimeoScale))));
    params.contrast = 1.35;
  } else if (genId === 'halftone-transfer') {
    params.subStyle = 'newsprint';
    params.cellSize = Math.max(4, Math.min(20, Math.round(10 / Math.max(0.5, prep.mimeoScale))));
    params.wear = 16;
  }

  const doc = generateCompositeDoc(
    genId,
    outW,
    outH,
    prep.mimeoSeed || 'BRIC-01',
    params,
    {
      mode: 'custom-image',
      angle: 0,
      strength: 96,
      scale: 1,
      invertField: false,
    },
    densityMap,
    { ...DEFAULT_DISTORTION },
    { ...DEFAULT_COMPOSITOR }
  );

  const colors = resolvePrepColors(prep);
  const alphaPal = {
    ...PALETTES.find((p) => p.id === 'transparent')!,
    tones: [colors.ink, colors.ink, colors.ink, colors.ink] as [string, string, string, string],
    spotInk: colors.ink,
  };

  const svg = buildSvgString(doc, {
    palette: alphaPal,
    invert: false,
    distortion: { ...DEFAULT_DISTORTION, svgPrecision: 1 },
    seed: prep.mimeoSeed || 'BRIC-01',
    generatorName: genDef.name,
    pretty: false,
  });

  return { svg, width: outW, height: outH };
}

/**
 * TRACE: true vector engraving. Runs marching squares over the leveled ink density of the
 * crop at full resolution and fits closed, filled bezier paths (even-odd, so counters and
 * hatching gaps stay open). Unlike INK LIFT's raster alpha, the result scales, recolors and
 * cuts like a hand-traced plate.
 */
export function buildTracedPlateSvg(
  img: HTMLImageElement,
  prep: PlatePrepState,
  label: string,
  maxDim = 1600
): { svg: string; width: number; height: number; pathCount: number } {
  const base = buildCroppedBaseCanvas(img, prep, maxDim);

  // Supersample so curve fitting tolerances stay well under the width of a 1px engraved line
  const up = Math.max(1, Math.min(3, Math.floor(2400 / Math.max(base.width, base.height)) || 1));
  const w = base.width * up;
  const h = base.height * up;
  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(base, 0, 0, w, h);

  const raw = ctx.getImageData(0, 0, w, h).data;
  const count = w * h;
  let luma = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const a = raw[o + 3] / 255;
    let l = (0.299 * raw[o] + 0.587 * raw[o + 1] + 0.114 * raw[o + 2]) / 255;
    l = l * a + (1 - a);
    l = applyLevels(l, prep.blackPoint, prep.whitePoint, prep.gamma);
    if (prep.invert) l = 1 - l;
    luma[i] = l;
  }
  if (prep.despeckle) luma = despeckleLuma(luma, w, h);

  // Ink density: anything darker than the knockout threshold is filled
  const field = new Float32Array(count);
  for (let i = 0; i < count; i++) field[i] = 1 - luma[i];
  // Match INK LIFT's 50% alpha point so TRACE outlines exactly what the ink-lift preview shows
  const soft = Math.max(0.01, Math.min(0.45, prep.softness));
  const iso = 1 - clamp01(prep.threshold - soft * 0.325);

  // Speck cleanup happens on the raster, on ink islands only, so the paper showing
  // between hatching lines (small holes) is never filled in. Area is specified at a
  // 1600px reference so previews and exports drop the same specks.
  const ref = 1600 / Math.max(w, h);
  const minPx = Math.round((prep.traceSpeck ?? 6) / (ref * ref));
  if (minPx > 0) removeSmallInkIslands(field, w, h, iso, minPx);

  const smooth = prep.traceSmooth ?? 0;
  const { paths } = extractFilledContours(field, w, h, w, h, iso, {
    simplifyTolerance: smooth === 0 ? 0.5 : 0.8,
    smoothPasses: smooth,
    minArea: 0,
  });

  const ink = resolvePrepColors(prep).ink;
  const d = paths.join(' ');
  const title = label.replace(/[<>&"]/g, '');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${base.width}" height="${base.height}">` +
    `<title>${title} // BRICOLEUR TRACE</title>` +
    (d ? `<path fill="${ink}" fill-rule="evenodd" d="${d}"/>` : '') +
    `</svg>`;
  return { svg, width: base.width, height: base.height, pathCount: paths.length };
}

/** 4-connected flood fill that clears ink islands smaller than `minPx` pixels. */
function removeSmallInkIslands(
  field: Float32Array,
  w: number,
  h: number,
  iso: number,
  minPx: number
): void {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const members: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || field[start] <= iso) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    members.length = 0;
    while (top > 0) {
      const i = stack[--top];
      if (members.length <= minPx) members.push(i);
      const x = i % w;
      const nbrs = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const n of nbrs) {
        if (n < 0 || n >= w * h || seen[n] || field[n] <= iso) continue;
        seen[n] = 1;
        stack[top++] = n;
      }
    }
    if (members.length < minPx) {
      for (const i of members) field[i] = 0;
    }
  }
}

function makePrepCacheKey(src: string, prep: PlatePrepState, maxDim: number): string {
  return [
    src,
    prep.crop.x.toFixed(3),
    prep.crop.y.toFixed(3),
    prep.crop.w.toFixed(3),
    prep.crop.h.toFixed(3),
    prep.rotateDeg,
    prep.flipX ? 1 : 0,
    prep.flipY ? 1 : 0,
    prep.autoTrim ? 1 : 0,
    prep.blackPoint.toFixed(2),
    prep.whitePoint.toFixed(2),
    prep.gamma.toFixed(2),
    prep.invert ? 1 : 0,
    prep.despeckle ? 1 : 0,
    prep.mode,
    prep.threshold.toFixed(2),
    prep.softness.toFixed(2),
    prep.paletteId,
    prep.palette ? JSON.stringify(prep.palette) : '',
    prep.invertPalette ? 1 : 0,
    prep.inkTone,
    prep.mimeoGenerator,
    prep.mimeoSeed,
    prep.mimeoScale.toFixed(2),
    prep.traceSmooth ?? 0,
    prep.traceSpeck ?? 6,
    maxDim,
  ].join('|');
}

/**
 * Produces a cached preview representation (data URL + dimensions) for Pinboard cards or Plate Lab.
 */
export function renderPreparedPlatePreview(
  img: HTMLImageElement,
  prep: PlatePrepState,
  label: string,
  maxDim = 960
): PreparedPlateResult {
  const key = makePrepCacheKey(img.src, prep, maxDim);
  const cached = previewCache.get(key);
  if (cached) return cached;

  let res: PreparedPlateResult;
  if (prep.mode === 'trace') {
    const vec = buildTracedPlateSvg(img, prep, label, maxDim);
    res = {
      kind: 'svg',
      dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(vec.svg)}`,
      svgText: vec.svg,
      width: vec.width,
      height: vec.height,
    };
  } else if (prep.mode === 'mimeo-vec') {
    const vec = buildMimeoVectorPlateSvg(img, prep, label, Math.min(maxDim, 880));
    const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(vec.svg)}`;
    res = {
      kind: 'svg',
      dataUrl: encoded,
      svgText: vec.svg,
      width: vec.width,
      height: vec.height,
    };
  } else {
    const canvas = processPlateToCanvas(img, prep, maxDim);
    res = {
      kind: 'raster',
      dataUrl: canvas.toDataURL('image/png'),
      width: canvas.width,
      height: canvas.height,
    };
  }

  cachePut(previewCache, key, res, 40);
  return res;
}

/**
 * Builds a high-resolution export / Transfer Bus payload (transparent PNG or pure SVG).
 */
export async function exportPreparedPlatePayload(
  img: HTMLImageElement,
  prep: PlatePrepState,
  label: string,
  opts?: { forceFormat?: 'png' | 'svg'; scale?: number }
): Promise<ExportedPlatePayload> {
  const scale = opts?.scale ?? 2;
  const maxDim = Math.round(900 * scale);

  if (prep.mode === 'trace') {
    const vec = buildTracedPlateSvg(img, prep, label, Math.max(1600, maxDim));
    if (opts?.forceFormat !== 'png') {
      const blob = new Blob([vec.svg], { type: 'image/svg+xml;charset=utf-8' });
      return {
        blob,
        mimeType: 'image/svg+xml;charset=utf-8',
        ext: 'svg',
        svgText: vec.svg,
        width: vec.width,
        height: vec.height,
      };
    }
    const svgImg = await loadSvgTextToImage(vec.svg);
    const k = maxDim / Math.max(vec.width, vec.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(vec.width * k));
    c.height = Math.max(1, Math.round(vec.height * k));
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(svgImg, 0, 0, c.width, c.height);
    const blob = await canvasToPngBlob(c);
    return { blob, mimeType: 'image/png', ext: 'png', width: c.width, height: c.height };
  }

  if (prep.mode === 'mimeo-vec' && opts?.forceFormat !== 'png') {
    const vec = buildMimeoVectorPlateSvg(img, prep, label, 1000);
    const blob = new Blob([vec.svg], { type: 'image/svg+xml;charset=utf-8' });
    return {
      blob,
      mimeType: 'image/svg+xml;charset=utf-8',
      ext: 'svg',
      svgText: vec.svg,
      width: vec.width,
      height: vec.height,
    };
  }

  if (prep.mode === 'mimeo-vec' && opts?.forceFormat === 'png') {
    const vec = buildMimeoVectorPlateSvg(img, prep, label, Math.min(1800, maxDim));
    const svgImg = await loadSvgTextToImage(vec.svg);
    const c = document.createElement('canvas');
    c.width = vec.width;
    c.height = vec.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(svgImg, 0, 0, c.width, c.height);
    const blob = await canvasToPngBlob(c);
    return {
      blob,
      mimeType: 'image/png',
      ext: 'png',
      width: c.width,
      height: c.height,
    };
  }

  const canvas = processPlateToCanvas(img, prep, maxDim);
  if (opts?.forceFormat === 'svg') {
    const dataUrl = canvas.toDataURL('image/png');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas.width} ${canvas.height}" width="${canvas.width}" height="${canvas.height}"><image href="${dataUrl}" width="${canvas.width}" height="${canvas.height}"/></svg>`;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    return {
      blob,
      mimeType: 'image/svg+xml;charset=utf-8',
      ext: 'svg',
      svgText: svg,
      width: canvas.width,
      height: canvas.height,
    };
  }

  const blob = await canvasToPngBlob(canvas);
  return {
    blob,
    mimeType: 'image/png',
    ext: 'png',
    width: canvas.width,
    height: canvas.height,
  };
}

function canvasToPngBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    c.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to encode PNG'));
    }, 'image/png');
  });
}

function loadSvgTextToImage(svgText: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * Extracts a crisp 5-color brutalist reference palette from any specimen image using
 * deterministic bucket quantization + perceptual separation (zero external dependencies).
 */
export function extractSpecimenPalette(img: HTMLImageElement, count = 5): string[] {
  const sampleDim = 56;
  const c = document.createElement('canvas');
  c.width = sampleDim;
  c.height = sampleDim;
  const ctx = c.getContext('2d');
  if (!ctx) return ['#0D0D0C', '#4A4843', '#848077', '#C8C6BF', '#EBE7DF'];
  ctx.drawImage(img, 0, 0, sampleDim, sampleDim);
  const data = ctx.getImageData(0, 0, sampleDim, sampleDim).data;

  // Quantize into 5-bit per channel buckets
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 120) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bkt = buckets.get(key);
    if (bkt) {
      bkt.r += r;
      bkt.g += g;
      bkt.b += b;
      bkt.n++;
    } else {
      buckets.set(key, { r, g, b, n: 1 });
    }
  }

  const ranked = Array.from(buckets.values())
    .map((b) => ({
      r: b.r / b.n,
      g: b.g / b.n,
      b: b.b / b.n,
      n: b.n,
    }))
    .sort((a, b) => b.n - a.n);

  const chosen: Array<{ r: number; g: number; b: number }> = [];
  const minDist = 42;
  for (const cand of ranked) {
    const tooClose = chosen.some(
      (c0) => Math.hypot(cand.r - c0.r, cand.g - c0.g, cand.b - c0.b) < minDist
    );
    if (!tooClose) {
      chosen.push(cand);
      if (chosen.length >= count) break;
    }
  }

  // Fallback fill if monochrome/low-color plate
  if (chosen.length < count) {
    for (const cand of ranked) {
      if (chosen.length >= count) break;
      const dup = chosen.some((c0) => Math.hypot(cand.r - c0.r, cand.g - c0.g, cand.b - c0.b) < 16);
      if (!dup) chosen.push(cand);
    }
  }

  // Sort from darkest ink to lightest paper
  chosen.sort(
    (a, b) =>
      0.299 * a.r + 0.587 * a.g + 0.114 * a.b - (0.299 * b.r + 0.587 * b.g + 0.114 * b.b)
  );

  return chosen.map((c0) => rgbToHex(c0.r, c0.g, c0.b));
}
