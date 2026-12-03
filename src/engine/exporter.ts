import { downloadBlob, downloadTextFile } from 'brutalbench/io';
import type { CoverDocument } from '../types';
import { buildCoverSvg } from './renderer';

export async function renderSvgStringToPngBlob(
  svgString: string,
  width: number,
  height: number,
  scale: number
): Promise<Blob> {
  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, outW, outH);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!pngBlob) throw new Error('PNG encoding failed');
    return pngBlob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportCoverSvg(
  doc: CoverDocument,
  opts?: { embedCustomFonts?: boolean; usePhysicalUnits?: boolean }
): Promise<void> {
  const { svg } = await buildCoverSvg(doc, {
    embedCustomFonts: opts?.embedCustomFonts ?? true,
    usePhysicalUnits: opts?.usePhysicalUnits ?? true,
    rasterMaxDim: 1600,
  });
  const slug = slugifyTitle(doc);
  downloadTextFile(`bricoleur-${slug}.svg`, svg, 'image/svg+xml;charset=utf-8');
}

export async function exportCoverPng(doc: CoverDocument, scale: number): Promise<void> {
  const { svg, width, height } = await buildCoverSvg(doc, {
    embedCustomFonts: true,
    usePhysicalUnits: false,
    rasterMaxDim: Math.min(2400, Math.round(Math.max(widthForScale(doc), 1200) * Math.min(2, scale))),
  });
  const blob = await renderSvgStringToPngBlob(svg, width, height, scale);
  const slug = slugifyTitle(doc);
  downloadBlob(`bricoleur-${slug}-${scale}x.png`, blob);
}

export async function renderCoverPreviewBlobForBench(doc: CoverDocument): Promise<Blob> {
  const { svg, width, height } = await buildCoverSvg(doc, {
    omitFinish: true,
    embedCustomFonts: true,
    usePhysicalUnits: false,
    rasterMaxDim: 1200,
  });
  return renderSvgStringToPngBlob(svg, width, height, 1.25);
}

function widthForScale(doc: CoverDocument): number {
  return doc.formatId === 'custom' ? doc.customWidth : 1000;
}

function slugifyTitle(doc: CoverDocument): string {
  const raw = doc.texts.find((t) => t.role === 'title')?.text || doc.layoutId;
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'cover'
  );
}
