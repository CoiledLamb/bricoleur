import type { BenchPaletteId } from 'brutalbench/palettes';

export type WorkspaceMode = 'pinboard' | 'lab';

export type PlateTreatmentMode = 'original' | 'ink-lift' | 'duotone' | 'mimeo-vec' | 'trace';

/** 0 = sharp straight segments, 1 = smooth curves, 2 = fluid curves */
export type TraceSmoothing = 0 | 1 | 2;

export type CropAspectId = 'free' | '1:1' | '4:5' | '3:4' | '16:9';

export type InkToneChoice = 'black' | 'white' | 'primary' | 'spot';

export type LabBackdropMode = 'checker' | 'dark' | 'paper';

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlatePrepState {
  crop: CropRect;
  aspect: CropAspectId;
  rotateDeg: 0 | 90 | 180 | 270;
  flipX: boolean;
  flipY: boolean;
  autoTrim: boolean;
  /** 0..0.60 shadow crush */
  blackPoint: number;
  /** 0.40..1.0 highlight clip */
  whitePoint: number;
  /** 0.40..2.40 midtone curve */
  gamma: number;
  invert: boolean;
  /** 3x3 dust/foxing cleanup pass before knockout */
  despeckle: boolean;
  mode: PlateTreatmentMode;
  /** 0.05..0.95 luminance cutoff for Ink Lift paper knockout */
  threshold: number;
  /** 0.01..0.40 alpha edge feathering */
  softness: number;
  paletteId: BenchPaletteId;
  invertPalette: boolean;
  inkTone: InkToneChoice;
  mimeoGenerator: 'bitmap-dither' | 'halftone-transfer' | 'photocopy';
  mimeoSeed: string;
  /** 0.5..3.0 dot/dither density scale */
  mimeoScale: number;
  /** TRACE curve fitting (optional: boards saved before TRACE existed lack it) */
  traceSmooth?: TraceSmoothing;
  /** TRACE speck cleanup: drop ink islands smaller than this many px² at export scale */
  traceSpeck?: number;
}

export type ForageCorpus = 'ia-books' | 'wellcome' | 'wikimedia';

export type OrientationFilter = 'all' | 'portrait' | 'landscape' | 'square';

export type SpecimenSource =
  | {
      kind: 'archive';
      url: string;
      thumbUrl?: string;
      attribution: string;
      archiveUrl?: string;
      provider: 'curated' | 'ia-books' | 'wellcome' | 'wikimedia' | 'aic' | 'url';
      license?: string;
    }
  | {
      kind: 'blob';
      blobId: string;
      name: string;
      mimeType: string;
    }
  | {
      kind: 'bench';
      blobId: string;
      name: string;
      mimeType: string;
      fromApp: string;
    };

export interface SpecimenCard {
  kind: 'specimen';
  id: string;
  label: string;
  tags: string[];
  /** Board coordinates in virtual px (on 2400x1600 cutting mat) */
  x: number;
  y: number;
  w: number;
  h: number;
  zIndex: number;
  naturalW: number;
  naturalH: number;
  source: SpecimenSource;
  prep: PlatePrepState;
  /** Whether the pinboard card previews the prepped plate vs raw scan */
  showPrepped: boolean;
  createdAt: number;
}

export interface NoteCard {
  kind: 'note';
  id: string;
  label: string;
  body: string;
  x: number;
  y: number;
  w: number;
  h: number;
  zIndex: number;
  accent: 'neutral' | 'signal' | 'warn';
  createdAt: number;
}

export interface SwatchCard {
  kind: 'swatch';
  id: string;
  label: string;
  colors: string[];
  sourceLabel?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  zIndex: number;
  createdAt: number;
}

export type BoardItem = SpecimenCard | NoteCard | SwatchCard;

export interface BoardDocument {
  v: 2;
  name: string;
  items: BoardItem[];
  activeSpecimenId: string | null;
}

export interface ArchivePlateResult {
  id: string;
  title: string;
  creator: string;
  date?: string;
  url: string;
  thumbUrl: string;
  archiveUrl?: string;
  provider: 'curated' | 'ia-books' | 'wellcome' | 'wikimedia' | 'aic';
  pack?: string;
  license: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
  bookTitle?: string;
  /** Corpus-specific token used by "SAME BOOK" to pull sibling plates from the same volume */
  bookQuery?: string;
  averageColor?: string;
}

export interface ArchiveSearchPage {
  items: ArchivePlateResult[];
  hasMore: boolean;
  nextOffset?: number;
  nextPage?: number;
  totalHits?: number;
}

export function createDefaultPrep(mode: PlateTreatmentMode = 'ink-lift'): PlatePrepState {
  return {
    crop: { x: 0, y: 0, w: 1, h: 1 },
    aspect: 'free',
    rotateDeg: 0,
    flipX: false,
    flipY: false,
    autoTrim: false,
    blackPoint: 0.04,
    whitePoint: 0.94,
    gamma: 1.0,
    invert: false,
    despeckle: false,
    mode,
    threshold: 0.72,
    softness: 0.14,
    paletteId: 'paper-ink',
    invertPalette: false,
    inkTone: 'black',
    mimeoGenerator: 'bitmap-dither',
    mimeoSeed: 'BRIC-01',
    mimeoScale: 1.0,
    traceSmooth: 0,
    traceSpeck: 6,
  };
}

export function clonePrep(prep: PlatePrepState): PlatePrepState {
  return {
    ...prep,
    crop: { ...prep.crop },
  };
}
