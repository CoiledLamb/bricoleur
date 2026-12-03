import {
  buildSvgString,
  clamp01,
  CustomDensityMap,
  DEFAULT_COMPOSITOR,
  DEFAULT_DISTORTION,
  generateCompositeDoc,
  GENERATOR_MAP,
  getDefaultParams,
  PALETTES,
} from 'mimeographist/core';
import type { ClippingItem } from '../types';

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
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (Math.abs(edge1 - edge0) < 1e-5) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

const processedDataUrlCache = new Map<string, string>();
const mimeoVectorSvgCache = new Map<string, string>();

/**
 * Processes an archival/uploaded HTMLImageElement with Ink Lift (paper knockout) or
 * Duotone tinting into a clean data URL suitable for both canvas preview and SVG embedding.
 */
export function processRasterClipping(
  img: HTMLImageElement,
  clip: ClippingItem,
  colors: { paper: string; ink: string; spot: string },
  maxDim = 1000
): string {
  const t = clip.treatment;
  const targetInk = t.inkTone === 'spot' ? colors.spot : colors.ink;
  const cacheKey = [
    img.src,
    t.mode,
    t.inkLiftThreshold.toFixed(2),
    t.inkLiftSoftness.toFixed(2),
    t.invertPlate ? '1' : '0',
    targetInk,
    colors.paper,
    maxDim,
  ].join('|');

  const cached = processedDataUrlCache.get(cacheKey);
  if (cached) return cached;

  const iw = img.naturalWidth || img.width || 600;
  const ih = img.naturalHeight || img.height || 600;
  const scale = Math.min(1, maxDim / Math.max(iw, ih));
  const w = Math.max(32, Math.round(iw * scale));
  const h = Math.max(32, Math.round(ih * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  ctx.drawImage(img, 0, 0, w, h);

  if (t.mode === 'original' && !t.invertPlate) {
    const url = canvas.toDataURL('image/png');
    cachePut(processedDataUrlCache, cacheKey, url, 28);
    return url;
  }

  const imageData = ctx.getImageData(0, 0, w, h);
  const px = imageData.data;
  const [inkR, inkG, inkB] = hexToRgb(targetInk);
  const [papR, papG, papB] = hexToRgb(colors.paper);

  const thresh = clamp01(t.inkLiftThreshold);
  const soft = Math.max(0.01, Math.min(0.45, t.inkLiftSoftness));

  for (let i = 0; i < px.length; i += 4) {
    const r = px[i];
    const g = px[i + 1];
    const b = px[i + 2];
    const a = px[i + 3] / 255;
    let lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (t.invertPlate) lum = 1 - lum;

    if (t.mode === 'original') {
      px[i] = 255 - r;
      px[i + 1] = 255 - g;
      px[i + 2] = 255 - b;
    } else if (t.mode === 'ink-lift') {
      // Paper knockout: bright scanned paper becomes alpha 0, dark engraving strokes stay crisp ink
      const inkAlpha = (1 - smoothstep(thresh - soft, thresh + soft * 0.35, lum)) * a;
      px[i] = inkR;
      px[i + 1] = inkG;
      px[i + 2] = inkB;
      px[i + 3] = Math.round(clamp01(inkAlpha) * 255);
    } else if (t.mode === 'duotone') {
      // High-contrast 2-tone map between primary/spot ink and paper stock
      const k = smoothstep(0.08, 0.92, lum);
      px[i] = Math.round(inkR + (papR - inkR) * k);
      px[i + 1] = Math.round(inkG + (papG - inkG) * k);
      px[i + 2] = Math.round(inkB + (papB - inkB) * k);
      px[i + 3] = Math.round(a * 255);
    }
  }

  ctx.putImageData(imageData, 0, 0);
  const outUrl = canvas.toDataURL('image/png');
  cachePut(processedDataUrlCache, cacheKey, outUrl, 28);
  return outUrl;
}

/**
 * Feeds any CORS-safe raster image straight into MIMEOGRAPHIST's headless core engine
 * to produce a 100% pure-vector SVG halftone or 1-bit dithered reprographic plate!
 */
export function buildMimeoVectorClippingSvg(
  img: HTMLImageElement,
  clip: ClippingItem,
  outW: number,
  outH: number,
  inkColor: string
): string {
  const t = clip.treatment;
  const cacheKey = [
    img.src,
    t.mimeoGenerator,
    t.mimeoSeed,
    t.mimeoScale.toFixed(2),
    t.invertPlate ? '1' : '0',
    inkColor,
    Math.round(outW),
    Math.round(outH),
  ].join('|');

  const cached = mimeoVectorSvgCache.get(cacheKey);
  if (cached) return cached;

  const iw = img.naturalWidth || img.width || 400;
  const ih = img.naturalHeight || img.height || 400;
  const maxDim = 220;
  const aspect = iw / ih;
  const mw = aspect >= 1 ? maxDim : Math.max(24, Math.round(maxDim * aspect));
  const mh = aspect >= 1 ? Math.max(24, Math.round(maxDim / aspect)) : maxDim;

  const c = document.createElement('canvas');
  c.width = mw;
  c.height = mh;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, mw, mh);
  ctx.drawImage(img, 0, 0, mw, mh);

  const raw = ctx.getImageData(0, 0, mw, mh).data;
  const data = new Float32Array(mw * mh);
  for (let i = 0; i < mw * mh; i++) {
    const lum = (0.299 * raw[i * 4] + 0.587 * raw[i * 4 + 1] + 0.114 * raw[i * 4 + 2]) / 255;
    data[i] = clamp01(t.invertPlate ? lum : 1 - lum);
  }

  const densityMap: CustomDensityMap = {
    width: mw,
    height: mh,
    data,
    name: clip.label,
  };

  const genId = t.mimeoGenerator;
  const genDef = GENERATOR_MAP[genId];
  const params = getDefaultParams(genDef);
  if (genId === 'bitmap-dither') {
    params.surface = 'exposure-only';
    params.algorithm = 'atkinson';
    params.pixelSize = Math.max(3, Math.min(12, Math.round(5 / Math.max(0.5, t.mimeoScale))));
    params.contrast = 1.35;
  } else if (genId === 'halftone-transfer') {
    params.subStyle = 'newsprint';
    params.cellSize = Math.max(6, Math.min(20, Math.round(10 / Math.max(0.5, t.mimeoScale))));
    params.wear = 18;
  }

  const doc = generateCompositeDoc(
    genId,
    Math.max(160, Math.round(outW)),
    Math.max(160, Math.round(outH)),
    t.mimeoSeed || 'BRIC-01',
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

  const alphaPal = {
    ...PALETTES.find((p) => p.id === 'transparent')!,
    tones: [inkColor, inkColor, inkColor, inkColor] as [string, string, string, string],
    spotInk: inkColor,
  };

  const svg = buildSvgString(doc, {
    palette: alphaPal,
    invert: false,
    distortion: { ...DEFAULT_DISTORTION, svgPrecision: 1 },
    seed: t.mimeoSeed || 'BRIC-01',
    generatorName: genDef.name,
    pretty: false,
  });

  cachePut(mimeoVectorSvgCache, cacheKey, svg, 16);
  return svg;
}

/** Converts an HTMLImageElement into a clean PNG Blob for brutalbench transfer. */
export async function imageElementToPngBlob(img: HTMLImageElement, maxDim = 1200): Promise<Blob> {
  const iw = img.naturalWidth || img.width || 600;
  const ih = img.naturalHeight || img.height || 600;
  const scale = Math.min(1, maxDim / Math.max(iw, ih));
  const c = document.createElement('canvas');
  c.width = Math.max(32, Math.round(iw * scale));
  c.height = Math.max(32, Math.round(ih * scale));
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((res) => c.toBlob((b) => res(b), 'image/png'));
  if (!blob) throw new Error('Failed to encode plate PNG');
  return blob;
}

function cachePut(map: Map<string, string>, key: string, value: string, limit: number): void {
  map.set(key, value);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
}
