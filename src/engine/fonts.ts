import { deleteBenchFont, listBenchFonts, putBenchFont, StoredBenchFont } from 'brutalbench/bus';
import type { FontEntry } from '../types';

export const CURATED_FONTS: FontEntry[] = [
  { id: 'inter', label: 'INTER (GROTESQUE)', family: "'Inter', 'Helvetica Neue', Arial, sans-serif", category: 'sans' },
  { id: 'ibm-plex-mono', label: 'IBM PLEX MONO', family: "'IBM Plex Mono', ui-monospace, monospace", category: 'mono' },
  { id: 'space-grotesk', label: 'SPACE GROTESK', family: "'Space Grotesk', sans-serif", category: 'sans' },
  { id: 'syne', label: 'SYNE (DISPLAY)', family: "'Syne', sans-serif", category: 'display' },
  { id: 'instrument-serif', label: 'INSTRUMENT SERIF', family: "'Instrument Serif', Georgia, serif", category: 'serif' },
  { id: 'newsreader', label: 'NEWSREADER (BOOK)', family: "'Newsreader', Georgia, serif", category: 'serif' },
];

const loadedCustomFonts = new Map<string, StoredBenchFont>();

function inferFontMime(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.otf')) return 'font/otf';
  return 'font/ttf';
}

function cleanFontFamilyName(fileName: string): string {
  return (
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/[^a-zA-Z0-9 ]/g, '')
      .trim()
      .slice(0, 36) || 'Custom Font'
  );
}

async function registerFontFace(stored: StoredBenchFont): Promise<void> {
  if (typeof FontFace === 'undefined') return;
  const face = new FontFace(stored.family, stored.data.slice(0));
  const loaded = await face.load();
  document.fonts.add(loaded);
  loadedCustomFonts.set(stored.id, stored);
}

/** Hydrates all persisted user-uploaded fonts from brutalbench's shared IndexedDB font store. */
export async function hydrateStudioFonts(): Promise<FontEntry[]> {
  const stored = await listBenchFonts();
  for (const f of stored) {
    try {
      await registerFontFace(f);
    } catch {
      // Skip corrupt/unsupported font entries
    }
  }
  return getAllFontEntries();
}

/** Loads one or more dropped/selected .ttf / .otf / .woff2 font files via native FontFace API. */
export async function importFontFiles(files: FileList | File[]): Promise<FontEntry[]> {
  const added: FontEntry[] = [];
  for (const file of Array.from(files)) {
    if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) continue;
    const data = await file.arrayBuffer();
    const family = cleanFontFamilyName(file.name);
    const id = `custom-${family.toLowerCase().replace(/\s+/g, '-')}-${Date.now().toString(36)}`;
    const stored: StoredBenchFont = {
      id,
      family,
      fileName: file.name,
      mimeType: file.type || inferFontMime(file.name),
      data,
      addedAt: Date.now(),
    };
    await registerFontFace(stored);
    await putBenchFont(stored);
    added.push({
      id: stored.id,
      label: `${stored.family.toUpperCase()} (CUSTOM)`,
      family: `'${stored.family}', sans-serif`,
      category: 'custom',
      isCustom: true,
      fileName: stored.fileName,
    });
  }
  return added;
}

export async function removeCustomFont(id: string): Promise<void> {
  loadedCustomFonts.delete(id);
  await deleteBenchFont(id);
}

export function getAllFontEntries(): FontEntry[] {
  const custom: FontEntry[] = Array.from(loadedCustomFonts.values()).map((f) => ({
    id: f.id,
    label: `${f.family.toUpperCase()} (CUSTOM)`,
    family: `'${f.family}', sans-serif`,
    category: 'custom',
    isCustom: true,
    fileName: f.fileName,
  }));
  return [...CURATED_FONTS, ...custom];
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * Generates `<style>` `@font-face` rules embedding any custom uploaded fonts referenced
 * in the cover document so exported SVGs remain visually faithful outside this browser.
 */
export function buildEmbeddedFontCss(usedFamilies: string[]): string {
  const rules: string[] = [];
  for (const stored of loadedCustomFonts.values()) {
    const referenced = usedFamilies.some((fam) => fam.includes(stored.family));
    if (!referenced) continue;
    const b64 = arrayBufferToBase64(stored.data);
    rules.push(
      `@font-face { font-family: '${stored.family}'; src: url('data:${stored.mimeType};base64,${b64}'); font-weight: 100 900; font-style: normal; }`
    );
  }
  return rules.join('\n');
}
