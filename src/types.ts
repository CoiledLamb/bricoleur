import type { BenchFormatId } from 'brutalbench/formats';
import type { BenchPaletteId } from 'brutalbench/palettes';
import type { ShareableStatePayload } from 'mimeographist/core';

export type LayoutArchetypeId =
  | 'monograph'
  | 'swiss-grid'
  | 'banded-press'
  | 'full-bleed'
  | 'open-collage';

export type ProceduralPlateId =
  | 'topographic'
  | 'moire'
  | 'warp-field'
  | 'swiss-construct'
  | 'orbital-diagram'
  | 'monoliths';

export type ClippingTreatmentMode = 'original' | 'ink-lift' | 'duotone' | 'mimeo-vector';

export type InkToneChoice = 'primary' | 'spot' | 'paper';

export interface ClippingTreatment {
  mode: ClippingTreatmentMode;
  /** 0.05..0.95 luminance cutoff for paper knockout */
  inkLiftThreshold: number;
  /** 0.01..0.35 edge feathering */
  inkLiftSoftness: number;
  invertPlate: boolean;
  inkTone: 'primary' | 'spot';
  mimeoGenerator: 'bitmap-dither' | 'halftone-transfer' | 'photocopy';
  mimeoSeed: string;
  /** 0.5..2.0 dot/dither density scale */
  mimeoScale: number;
}

export type ClippingSource =
  | {
      kind: 'archive';
      url: string;
      thumbUrl?: string;
      attribution: string;
      archiveUrl?: string;
      provider: 'curated' | 'aic' | 'wikimedia' | 'url';
    }
  | {
      kind: 'procedural';
      generatorId: ProceduralPlateId;
      seed: string;
      complexity: number;
      density: number;
      strokeWeight: number;
    }
  | {
      kind: 'upload' | 'bench';
      name: string;
      /** Runtime object/data URL for local or transferred binary images */
      objectUrl: string;
    };

export interface ClippingItem {
  id: string;
  label: string;
  source: ClippingSource;
  /** Normalized document coordinates (0..1) */
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  cropShape: 'rect' | 'circle' | 'raw';
  cropPanX: number;
  cropPanY: number;
  cropZoom: number;
  opacity: number;
  blendMode: 'normal' | 'multiply' | 'screen';
  frameBorder: boolean;
  lockedToLayout: boolean;
  treatment: ClippingTreatment;
}

export type TextRole = 'title' | 'subtitle' | 'meta' | 'badge' | 'custom';

export interface TextBlock {
  id: string;
  role: TextRole;
  text: string;
  /** Normalized document coordinates (0..1) */
  x: number;
  y: number;
  w: number;
  fontFamily: string;
  /** Relative size (% of min(docW, docH), e.g. 9.5 = 9.5% of short edge) */
  sizePct: number;
  weight: number;
  italic: boolean;
  uppercase: boolean;
  trackingEm: number;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  ink: InkToneChoice;
  knockoutBg: 'none' | 'primary' | 'spot' | 'paper';
  knockoutPad: number;
  lockedToLayout: boolean;
}

export interface MimeoFinishState {
  enabled: boolean;
  presetId: string | null;
  opacity: number;
  blendMode: 'multiply' | 'screen' | 'normal';
  payload: ShareableStatePayload;
}

export interface CoverDocument {
  v: 1;
  formatId: BenchFormatId;
  customWidth: number;
  customHeight: number;
  paletteId: BenchPaletteId;
  invertPalette: boolean;
  layoutId: LayoutArchetypeId;
  marginPct: number;
  showGridRules: boolean;
  showCropMarks: boolean;
  clippings: ClippingItem[];
  texts: TextBlock[];
  finish: MimeoFinishState;
}

export interface ArchivePlateResult {
  id: string;
  title: string;
  creator: string;
  date?: string;
  url: string;
  thumbUrl: string;
  archiveUrl?: string;
  provider: 'curated' | 'aic' | 'wikimedia';
  pack?: string;
  license: string;
}

export interface FontEntry {
  id: string;
  label: string;
  family: string;
  category: 'mono' | 'sans' | 'serif' | 'display' | 'custom';
  isCustom?: boolean;
  fileName?: string;
}

export function createDefaultTreatment(mode: ClippingTreatmentMode = 'ink-lift'): ClippingTreatment {
  return {
    mode,
    inkLiftThreshold: 0.72,
    inkLiftSoftness: 0.14,
    invertPlate: false,
    inkTone: 'primary',
    mimeoGenerator: 'bitmap-dither',
    mimeoSeed: 'BRIC-01',
    mimeoScale: 1.0,
  };
}
