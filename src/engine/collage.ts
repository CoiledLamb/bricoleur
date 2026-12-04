/**
 * COLLAGE: compose prepared plates on a sized artboard and export the result.
 *
 * Vector plates (TRACE, MIMEO) are nested as real <svg> elements so the exported
 * collage stays editable in Illustrator / Inkscape / Figma; raster plates (ORIG,
 * INK LIFT, DUO) are embedded as PNG <image>s.
 */
import { COLLAGE_SIZES, type CollageDocument, type CollageLayer, type SpecimenCard } from '../types';
import { creditFromSpecimen, embedSvgCredits, embedPngCreditsBytes, type PlateCredit } from './credits';
import type { ExportedPlatePayload } from './plateLab';

export interface CollagePlateSource {
  spec: SpecimenCard;
  payload: ExportedPlatePayload;
}

export function getCollageSize(doc: CollageDocument): { w: number; h: number } {
  const s = COLLAGE_SIZES[doc.size] ?? COLLAGE_SIZES.a5;
  return { w: s.w, h: s.h };
}

/** Height of a layer given its plate's aspect ratio. */
export function layerHeight(layer: CollageLayer, plateW: number, plateH: number): number {
  return layer.w * (plateH / Math.max(1, plateW));
}

function round(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('read failed'));
    r.readAsDataURL(blob);
  });
}

/**
 * Re-roots a standalone plate SVG as a nested <svg> placed at (x, y, w, h), prefixing
 * every id so two layers made from the same plate never collide.
 */
export function nestPlateSvg(svgText: string, prefix: string, x: number, y: number, w: number, h: number): string {
  const open = svgText.match(/<svg\b[^>]*>/);
  const close = svgText.lastIndexOf('</svg>');
  if (!open || open.index === undefined || close < 0) return '';
  const tag = open[0];
  let viewBox = tag.match(/viewBox="([^"]+)"/)?.[1];
  if (!viewBox) {
    const vw = tag.match(/\swidth="([\d.]+)/)?.[1] ?? '100';
    const vh = tag.match(/\sheight="([\d.]+)/)?.[1] ?? '100';
    viewBox = `0 0 ${vw} ${vh}`;
  }
  let inner = svgText.slice(open.index + tag.length, close);
  // Plate metadata / title belong to the plate file, not the collage
  inner = inner.replace(/<metadata>[\s\S]*?<\/metadata>/g, '').replace(/<title>[\s\S]*?<\/title>/g, '').replace(/<desc>[\s\S]*?<\/desc>/g, '');
  inner = inner
    .replace(/\bid="([^"]+)"/g, (_m, id) => `id="${prefix}${id}"`)
    .replace(/url\(#([^)]+)\)/g, (_m, id) => `url(#${prefix}${id})`)
    .replace(/(xlink:href|href)="#([^"]+)"/g, (_m, attr, id) => `${attr}="#${prefix}${id}"`);
  return `<svg x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" viewBox="${viewBox}" preserveAspectRatio="none" overflow="visible">${inner}</svg>`;
}

export function collectCollageCredits(specs: SpecimenCard[]): PlateCredit[] {
  const seen = new Set<string>();
  const out: PlateCredit[] = [];
  for (const spec of specs) {
    const c = creditFromSpecimen(spec);
    const key = `${c.sourceUrl ?? ''}|${c.title}|${c.creator}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

/** Builds the full collage SVG. `plates` maps specimen id → its exported plate. */
export async function buildCollageSvg(
  doc: CollageDocument,
  plates: Map<string, CollagePlateSource>
): Promise<{ svg: string; width: number; height: number; credits: PlateCredit[] }> {
  const { w, h } = getCollageSize(doc);
  const parts: string[] = [];
  if (doc.paper !== 'none') {
    parts.push(`<rect id="Paper" width="${w}" height="${h}" fill="${doc.paper}"/>`);
  }

  const used: SpecimenCard[] = [];
  for (let i = 0; i < doc.layers.length; i++) {
    const layer = doc.layers[i];
    const src = plates.get(layer.specId);
    if (!src) continue;
    used.push(src.spec);
    const p = src.payload;
    const lh = layerHeight(layer, p.width, p.height);
    const x = -layer.w / 2;
    const y = -lh / 2;

    let body: string;
    if (p.ext === 'svg' && p.svgText) {
      body = nestPlateSvg(p.svgText, `L${i + 1}-`, x, y, layer.w, lh);
    } else {
      const href = await blobToDataUrl(p.blob);
      body = `<image x="${round(x)}" y="${round(y)}" width="${round(layer.w)}" height="${round(lh)}" preserveAspectRatio="none" href="${href}"/>`;
    }

    const transform = `translate(${round(layer.cx)} ${round(layer.cy)}) rotate(${round(layer.rotation)})${layer.flipX ? ' scale(-1 1)' : ''}`;
    const style = layer.blend !== 'normal' ? ` style="mix-blend-mode:${layer.blend}"` : '';
    const opacity = layer.opacity < 0.999 ? ` opacity="${round(layer.opacity)}"` : '';
    const label = src.spec.label.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) || 'plate';
    parts.push(`<g id="L${i + 1}_${label}" transform="${transform}"${opacity}${style}>${body}</g>`);
  }

  const credits = collectCollageCredits(used);
  const raw =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="isolation:isolate">` +
    `<title>BRICOLEUR COLLAGE</title>` +
    parts.join('') +
    `</svg>`;
  return { svg: embedSvgCredits(raw, credits), width: w, height: h, credits };
}

/** Rasterizes the collage SVG to a PNG at `scale`, with credits in iTXt chunks. */
export async function rasterizeCollage(
  svg: string,
  width: number,
  height: number,
  scale: number,
  credits: PlateCredit[]
): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Collage SVG failed to render'));
      el.src = url;
    });
    const c = document.createElement('canvas');
    c.width = Math.round(width * scale);
    c.height = Math.round(height * scale);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png')
    );
    const tagged = embedPngCreditsBytes(new Uint8Array(await blob.arrayBuffer()), credits);
    return new Blob([tagged], { type: 'image/png' });
  } finally {
    URL.revokeObjectURL(url);
  }
}
