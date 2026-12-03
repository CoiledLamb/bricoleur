import { getBenchFormat } from 'brutalbench/formats';
import { getBenchPalette } from 'brutalbench/palettes';
import {
  buildSvgString,
  fmt,
  generateCompositeDoc,
  GENERATOR_MAP,
  PALETTES,
} from 'mimeographist/core';
import { loadCorsSafeImage } from '../archive/clients';
import { buildLayoutGeometry } from '../layouts';
import { buildProceduralPlateSvg } from '../procedural';
import type { CoverDocument, InkToneChoice, TextBlock } from '../types';
import { buildEmbeddedFontCss } from './fonts';
import { buildMimeoVectorClippingSvg, processRasterClipping } from './inkLift';

export interface ResolvedCoverColors {
  paper: string;
  ink: string;
  mutedInk: string;
  spot: string;
  isLightInk: boolean;
}

export function getDocDimensions(doc: CoverDocument): {
  width: number;
  height: number;
  physicalWidth?: string;
  physicalHeight?: string;
} {
  if (doc.formatId === 'custom') {
    return {
      width: Math.max(320, Math.min(2400, Math.round(doc.customWidth))),
      height: Math.max(320, Math.min(2400, Math.round(doc.customHeight))),
    };
  }
  const spec = getBenchFormat(doc.formatId);
  return {
    width: spec.width,
    height: spec.height,
    physicalWidth: spec.physicalWidth,
    physicalHeight: spec.physicalHeight,
  };
}

export function resolveCoverColors(doc: CoverDocument): ResolvedCoverColors {
  const pal = getBenchPalette(doc.paletteId);
  const rawPaper = pal.bg ?? (pal.isLightInk ? '#0D0D0C' : '#EBE7DF');
  const rawInk = pal.tones[0];
  const rawMuted = pal.tones[2];
  const rawSpot = pal.spotInk ?? pal.tones[1];

  if (doc.invertPalette) {
    return {
      paper: rawInk,
      ink: rawPaper,
      mutedInk: pal.tones[1],
      spot: rawSpot,
      isLightInk: !pal.isLightInk,
    };
  }
  return {
    paper: rawPaper,
    ink: rawInk,
    mutedInk: rawMuted,
    spot: rawSpot,
    isLightInk: Boolean(pal.isLightInk),
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveTextColor(choice: InkToneChoice, c: ResolvedCoverColors): string {
  if (choice === 'spot') return c.spot;
  if (choice === 'paper') return c.paper;
  return c.ink;
}

function wrapLines(text: string, maxCharsPerLine: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  const cap = Math.max(6, maxCharsPerLine);

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (candidate.length <= cap) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function stripOuterSvg(svg: string): string {
  const openEnd = svg.indexOf('>');
  const closeStart = svg.lastIndexOf('</svg>');
  if (openEnd < 0 || closeStart < 0) return svg;
  return svg.slice(openEnd + 1, closeStart);
}

const finishCache = new Map<string, string>();

/** Generates the live MIMEOGRAPHIST vector finishing overlay via headless mimeographist/core. */
function buildFinishingOverlaySvg(
  doc: CoverDocument,
  width: number,
  height: number,
  colors: ResolvedCoverColors
): string {
  if (!doc.finish.enabled) return '';
  const p = doc.finish.payload;
  const key = JSON.stringify({
    w: width,
    h: height,
    g: p.g,
    s: p.s,
    params: p.params,
    density: p.density,
    dist: p.dist,
    comp: p.comp,
    ink: colors.ink,
    spot: colors.spot,
    light: colors.isLightInk,
  });

  const cached = finishCache.get(key);
  if (cached) return cached;

  const generated = generateCompositeDoc(
    p.g,
    width,
    height,
    p.s,
    p.params,
    p.density,
    null,
    p.dist,
    p.comp
  );

  const baseAlpha = PALETTES.find((x) => x.id === (colors.isLightInk ? 'alpha-white' : 'transparent'))!;
  const overlayPal = {
    ...baseAlpha,
    tones: [colors.ink, colors.ink, colors.mutedInk, colors.mutedInk] as [string, string, string, string],
    spotInk: colors.spot,
  };

  const svg = buildSvgString(generated, {
    palette: overlayPal,
    invert: false,
    distortion: { ...p.dist, svgPrecision: 1 },
    seed: p.s,
    generatorName: GENERATOR_MAP[p.g].name,
    pretty: false,
  });

  finishCache.set(key, svg);
  if (finishCache.size > 16) {
    const first = finishCache.keys().next().value;
    if (first) finishCache.delete(first);
  }
  return svg;
}

export interface BuildCoverSvgOptions {
  /** Exclude finishing pass (used when generating cover preview for MIMEOGRAPHIST round-trip) */
  omitFinish?: boolean;
  /** Embed uploaded custom fonts as base64 @font-face rules */
  embedCustomFonts?: boolean;
  /** Use physical mm/in SVG width/height attributes for print export */
  usePhysicalUnits?: boolean;
  /** Max raster dimension for clipping processing */
  rasterMaxDim?: number;
}

/**
 * Composes the entire BRICOLEUR cover into a clean, layered, editable SVG document.
 */
export async function buildCoverSvg(
  doc: CoverDocument,
  opts?: BuildCoverSvgOptions
): Promise<{ svg: string; width: number; height: number; warnings: string[] }> {
  const { width, height, physicalWidth, physicalHeight } = getDocDimensions(doc);
  const colors = resolveCoverColors(doc);
  const layout = buildLayoutGeometry(doc, width, height, colors);
  const warnings: string[] = [];

  const defs: string[] = [];
  const clippingLayers: string[] = [];

  for (let idx = 0; idx < doc.clippings.length; idx++) {
    const clip = doc.clippings[idx];
    const cx = clip.x * width;
    const cy = clip.y * height;
    const cw = Math.max(24, clip.w * width);
    const ch = Math.max(24, clip.h * height);
    const clipId = `clip-${clip.id.replace(/[^a-zA-Z0-9_-]/g, '')}-${idx}`;

    if (clip.cropShape === 'circle') {
      const r = Math.min(cw, ch) * 0.5;
      defs.push(`<clipPath id="${clipId}"><circle cx="${fmt(cw * 0.5)}" cy="${fmt(ch * 0.5)}" r="${fmt(r)}"/></clipPath>`);
    } else if (clip.cropShape === 'rect') {
      defs.push(`<clipPath id="${clipId}"><rect x="0" y="0" width="${fmt(cw)}" height="${fmt(ch)}"/></clipPath>`);
    }

    const transforms: string[] = [
      `translate(${fmt(cx + cw * 0.5)} ${fmt(cy + ch * 0.5)})`,
    ];
    if (Math.abs(clip.rotation) > 0.05) transforms.push(`rotate(${fmt(clip.rotation)})`);
    if (clip.flipX || clip.flipY) {
      transforms.push(`scale(${clip.flipX ? -1 : 1} ${clip.flipY ? -1 : 1})`);
    }
    transforms.push(`translate(${fmt(-cw * 0.5)} ${fmt(-ch * 0.5)})`);

    const blendStyle =
      clip.blendMode !== 'normal' ? ` style="mix-blend-mode:${clip.blendMode}"` : '';
    const clipAttr = clip.cropShape !== 'raw' ? ` clip-path="url(#${clipId})"` : '';

    let innerContent = '';

    if (clip.source.kind === 'procedural') {
      const targetInk = clip.treatment.inkTone === 'spot' ? colors.spot : colors.ink;
      const altInk = clip.treatment.inkTone === 'spot' ? colors.ink : colors.spot;
      const procSvg = buildProceduralPlateSvg({
        generatorId: clip.source.generatorId,
        seed: clip.source.seed,
        width: cw,
        height: ch,
        complexity: clip.source.complexity,
        density: clip.source.density,
        strokeWeight: clip.source.strokeWeight,
        primaryInk: targetInk,
        spotInk: altInk,
        paper: colors.paper,
        transparentBg: clip.treatment.mode === 'ink-lift',
      });
      innerContent = `<g transform="translate(${fmt(clip.cropPanX * cw)} ${fmt(clip.cropPanY * ch)}) scale(${fmt(clip.cropZoom)})">${stripOuterSvg(procSvg)}</g>`;
    } else {
      const srcUrl = clip.source.kind === 'archive' ? clip.source.url : clip.source.objectUrl;
      try {
        const img = await loadCorsSafeImage(srcUrl);
        if (clip.treatment.mode === 'mimeo-vector') {
          const targetInk = clip.treatment.inkTone === 'spot' ? colors.spot : colors.ink;
          const vecSvg = buildMimeoVectorClippingSvg(img, clip, cw, ch, targetInk);
          innerContent = `<g>${stripOuterSvg(vecSvg)}</g>`;
        } else {
          const dataUrl = processRasterClipping(img, clip, colors, opts?.rasterMaxDim ?? 1000);
          const zoom = Math.max(0.5, Math.min(3, clip.cropZoom));
          const drawW = cw * zoom;
          const drawH = ch * zoom;
          const dx = (cw - drawW) * 0.5 + clip.cropPanX * cw;
          const dy = (ch - drawH) * 0.5 + clip.cropPanY * ch;
          const preserve = clip.cropShape === 'raw' ? 'xMidYMid meet' : 'xMidYMid slice';
          innerContent = `<image href="${dataUrl}" x="${fmt(dx)}" y="${fmt(dy)}" width="${fmt(drawW)}" height="${fmt(drawH)}" preserveAspectRatio="${preserve}"/>`;
        }
      } catch {
        warnings.push(`Could not load plate "${clip.label}" (CORS or network error)`);
        innerContent = `<rect width="${fmt(cw)}" height="${fmt(ch)}" fill="none" stroke="${colors.spot}" stroke-width="1.5" stroke-dasharray="6 4"/>
          <text x="${fmt(cw * 0.5)}" y="${fmt(ch * 0.5)}" text-anchor="middle" fill="${colors.spot}" font-family="'IBM Plex Mono', monospace" font-size="13">PLATE UNAVAILABLE</text>`;
      }
    }

    const borderMarkup = clip.frameBorder
      ? clip.cropShape === 'circle'
        ? `<circle cx="${fmt(cw * 0.5)}" cy="${fmt(ch * 0.5)}" r="${fmt(Math.min(cw, ch) * 0.5)}" fill="none" stroke="${colors.ink}" stroke-width="1.5"/>`
        : `<rect x="0" y="0" width="${fmt(cw)}" height="${fmt(ch)}" fill="none" stroke="${colors.ink}" stroke-width="1.5"/>`
      : '';

    clippingLayers.push(
      `<g id="clipping-${idx + 1}" data-clip-id="${escapeXml(clip.id)}" transform="${transforms.join(' ')}" opacity="${fmt(clip.opacity)}"${blendStyle}>
        <g${clipAttr}>${innerContent}</g>
        ${borderMarkup}
      </g>`
    );
  }

  // Typography layers
  const shortEdge = Math.min(width, height);
  const textLayers: string[] = [];
  for (const tb of doc.texts) {
    if (!tb.text.trim()) continue;
    const fontSize = Math.max(10, (tb.sizePct / 100) * shortEdge);
    const boxX = tb.x * width;
    const boxY = tb.y * height;
    const boxW = Math.max(80, tb.w * width);
    const rawText = tb.uppercase ? tb.text.toUpperCase() : tb.text;
    const approxCharW = fontSize * (tb.fontFamily.includes('Mono') ? 0.62 : 0.56);
    const lines = wrapLines(rawText, Math.floor(boxW / Math.max(6, approxCharW)));
    const stepY = fontSize * tb.lineHeight;
    const totalH = lines.length * stepY;

    const anchor = tb.align === 'center' ? 'middle' : tb.align === 'right' ? 'end' : 'start';
    const textX =
      tb.align === 'center' ? boxX + boxW * 0.5 : tb.align === 'right' ? boxX + boxW : boxX;
    const fill = resolveTextColor(tb.ink, colors);
    const trackingPx = fontSize * tb.trackingEm;

    let bgRect = '';
    if (tb.knockoutBg !== 'none') {
      const pad = Math.max(4, tb.knockoutPad);
      const bgFill = resolveTextColor(tb.knockoutBg, colors);
      bgRect = `<rect x="${fmt(boxX - pad)}" y="${fmt(boxY - pad * 0.7)}" width="${fmt(boxW + pad * 2)}" height="${fmt(totalH + pad * 1.4)}" fill="${bgFill}"/>`;
    }

    const tspans = lines
      .map(
        (line, li) =>
          `<tspan x="${fmt(textX)}" y="${fmt(boxY + fontSize * 0.85 + li * stepY)}">${escapeXml(line)}</tspan>`
      )
      .join('');

    textLayers.push(
      `<g data-text-id="${escapeXml(tb.id)}">
        ${bgRect}
        <text fill="${fill}" font-family="${escapeXml(tb.fontFamily)}" font-size="${fmt(fontSize)}" font-weight="${tb.weight}" font-style="${tb.italic ? 'italic' : 'normal'}" letter-spacing="${fmt(trackingPx)}" text-anchor="${anchor}">${tspans}</text>
      </g>`
    );
  }

  // Optional embedded @font-face for custom uploaded fonts
  if (opts?.embedCustomFonts) {
    const css = buildEmbeddedFontCss(doc.texts.map((t) => t.fontFamily));
    if (css) defs.push(`<style>${css}</style>`);
  }

  // Optional live MIMEOGRAPHIST finishing pass
  let finishLayer = '';
  if (!opts?.omitFinish && doc.finish.enabled && doc.finish.opacity > 0.01) {
    const finSvg = buildFinishingOverlaySvg(doc, width, height, colors);
    if (finSvg) {
      const blend =
        doc.finish.blendMode !== 'normal'
          ? ` style="mix-blend-mode:${doc.finish.blendMode}"`
          : '';
      finishLayer = `<g id="mimeographist-finish" opacity="${fmt(doc.finish.opacity)}"${blend}>${stripOuterSvg(finSvg)}</g>`;
    }
  }

  const wAttr = opts?.usePhysicalUnits && physicalWidth ? physicalWidth : String(width);
  const hAttr = opts?.usePhysicalUnits && physicalHeight ? physicalHeight : String(height);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${wAttr}" height="${hAttr}">
  ${defs.length > 0 ? `<defs>${defs.join('\n')}</defs>` : ''}
  <g id="paper-base">
    <rect width="${width}" height="${height}" fill="${colors.paper}"/>
    ${layout.structuralSvg}
  </g>
  <g id="clippings-layer">
    ${clippingLayers.join('\n')}
  </g>
  <g id="typography-layer">
    ${textLayers.join('\n')}
  </g>
  ${finishLayer}
</svg>`;

  return { svg, width, height, warnings };
}

/** Computes approximate pixel bounds for a TextBlock to render interactive selection handles. */
export function getTextBlockBoundsPx(
  tb: TextBlock,
  width: number,
  height: number
): { x: number; y: number; w: number; h: number } {
  const shortEdge = Math.min(width, height);
  const fontSize = Math.max(10, (tb.sizePct / 100) * shortEdge);
  const boxW = Math.max(80, tb.w * width);
  const approxCharW = fontSize * (tb.fontFamily.includes('Mono') ? 0.62 : 0.56);
  const lines = wrapLines(
    tb.uppercase ? tb.text.toUpperCase() : tb.text,
    Math.floor(boxW / Math.max(6, approxCharW))
  );
  return {
    x: tb.x * width,
    y: tb.y * height,
    w: boxW,
    h: Math.max(fontSize * 1.1, lines.length * fontSize * tb.lineHeight),
  };
}
