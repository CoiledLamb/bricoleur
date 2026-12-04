/**
 * Provenance that travels with every exported plate.
 *
 * Public domain art is only usable if you can show where it came from, so every
 * file bricoleur writes carries its credits inside the file itself: SVG gets a
 * Dublin Core <metadata> block plus a plain <desc>, PNG gets iTXt chunks. Both
 * survive being dragged out of the browser, emailed or dropped into another tool.
 */
import type { SpecimenCard } from '../types';

export interface PlateCredit {
  title: string;
  /** Creator and date as one human string, e.g. "Albrecht Dürer (1514)" */
  creator: string;
  license: string;
  sourceUrl?: string;
  provider?: string;
}

const PROVIDER_NAMES: Record<string, string> = {
  curated: 'BRICOLEUR curated pack',
  'ia-books': 'Internet Archive book images',
  wellcome: 'Wellcome Collection',
  wikimedia: 'Wikimedia Commons',
  aic: 'Art Institute of Chicago',
  url: 'direct URL',
};

export function creditFromSpecimen(spec: SpecimenCard): PlateCredit {
  const src = spec.source;
  if (src.kind === 'archive') {
    return {
      title: spec.label,
      creator: src.attribution || 'unknown creator',
      license: src.license || 'license not recorded, check the source',
      sourceUrl: src.archiveUrl || src.url,
      provider: PROVIDER_NAMES[src.provider] ?? src.provider,
    };
  }
  if (src.kind === 'bench') {
    return {
      title: spec.label,
      creator: `made in ${src.fromApp.toUpperCase()}`,
      license: 'not recorded (made in another BRUTALBENCH studio)',
      provider: 'BRUTALBENCH transfer bus',
    };
  }
  return {
    title: spec.label,
    creator: 'unknown (uploaded file)',
    license: 'unknown, uploaded by you; check your rights before publishing',
    provider: `upload: ${src.name}`,
  };
}

/** One line per credit, suitable for a credits file, a <desc> or a toast. */
export function formatCreditLine(c: PlateCredit): string {
  const parts = [`${c.title}, ${c.creator}`, c.license];
  if (c.provider) parts.push(`via ${c.provider}`);
  if (c.sourceUrl) parts.push(c.sourceUrl);
  return parts.join('. ');
}

export function formatCreditsText(credits: PlateCredit[]): string {
  return credits.map((c, i) => `${credits.length > 1 ? `${i + 1}. ` : ''}${formatCreditLine(c)}`).join('\n');
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Inserts Dublin Core metadata and a plain-text <desc> right after the root <svg> tag. */
export function embedSvgCredits(svg: string, credits: PlateCredit[]): string {
  if (credits.length === 0) return svg;
  const open = svg.match(/<svg\b[^>]*>/);
  if (!open || open.index === undefined) return svg;

  const works = credits
    .map(
      (c) =>
        `<rdf:Description>` +
        `<dc:title>${xmlEscape(c.title)}</dc:title>` +
        `<dc:creator>${xmlEscape(c.creator)}</dc:creator>` +
        `<dc:rights>${xmlEscape(c.license)}</dc:rights>` +
        (c.sourceUrl ? `<dc:source>${xmlEscape(c.sourceUrl)}</dc:source>` : '') +
        (c.provider ? `<dc:publisher>${xmlEscape(c.provider)}</dc:publisher>` : '') +
        `</rdf:Description>`
    )
    .join('');
  const block =
    `<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    works +
    `</rdf:RDF></metadata>` +
    `<desc>${xmlEscape(`Credits: ${formatCreditsText(credits)}. Prepared in BRICOLEUR.`)}</desc>`;

  const at = open.index + open[0].length;
  return svg.slice(0, at) + block + svg.slice(at);
}

// ── PNG iTXt ──────────────────────────────────────────────────────────────

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Uncompressed international text chunk: keyword\0 0 0 lang\0 translated\0 utf8-text */
function buildItxtChunk(keyword: string, text: string): Uint8Array {
  const enc = new TextEncoder();
  const kw = enc.encode(keyword);
  const body = enc.encode(text);
  const data = new Uint8Array(kw.length + 5 + body.length);
  data.set(kw, 0);
  // [kw.length] = 0 null separator, then compression flag 0, method 0, empty lang \0, empty translated \0
  data.set(body, kw.length + 5);

  const typeAndData = new Uint8Array(4 + data.length);
  typeAndData.set(enc.encode('iTXt'), 0);
  typeAndData.set(data, 4);

  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(typeAndData, 4);
  view.setUint32(8 + data.length, crc32(typeAndData));
  return chunk;
}

/** Adds Title / Author / Copyright / Source / Description iTXt chunks right after IHDR. */
export function embedPngCreditsBytes(png: Uint8Array<ArrayBuffer>, credits: PlateCredit[]): Uint8Array<ArrayBuffer> {
  if (credits.length === 0 || png.length < 33) return png;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (png[i] !== sig[i]) return png;
  const ihdrLen = new DataView(png.buffer, png.byteOffset).getUint32(8);
  const afterIhdr = 8 + 12 + ihdrLen;

  const one = credits.length === 1 ? credits[0] : null;
  const fields: [string, string][] = [
    ['Title', one ? one.title : `${credits.length} public domain sources`],
    ['Author', one ? one.creator : credits.map((c) => c.creator).join('; ')],
    ['Copyright', one ? one.license : credits.map((c) => c.license).join('; ')],
    ['Description', `Credits: ${formatCreditsText(credits)}. Prepared in BRICOLEUR.`],
    ['Software', 'BRICOLEUR // BRUTALBENCH'],
  ];
  if (one?.sourceUrl) fields.splice(3, 0, ['Source', one.sourceUrl]);

  const chunks = fields.map(([k, v]) => buildItxtChunk(k, v));
  const extra = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(png.length + extra);
  out.set(png.subarray(0, afterIhdr), 0);
  let at = afterIhdr;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  out.set(png.subarray(afterIhdr), at);
  return out;
}

/** Returns a copy of an exported payload with credits embedded in its file bytes. */
export async function withCredits<
  P extends { blob: Blob; mimeType: string; ext: 'png' | 'svg'; svgText?: string },
>(payload: P, credits: PlateCredit[]): Promise<P> {
  if (credits.length === 0) return payload;
  if (payload.ext === 'svg') {
    const text = payload.svgText ?? (await payload.blob.text());
    const svgText = embedSvgCredits(text, credits);
    return { ...payload, svgText, blob: new Blob([svgText], { type: payload.mimeType }) };
  }
  const bytes = new Uint8Array(await payload.blob.arrayBuffer());
  const tagged = embedPngCreditsBytes(bytes, credits);
  return { ...payload, blob: new Blob([tagged], { type: 'image/png' }) };
}
