import { resolveSiblingUrl } from 'brutalbench/apps';
import {
  BenchAsset,
  createBenchId,
  getBenchAsset,
  listBenchAssets,
  parseBenchHashParams,
  putBenchAsset,
  subscribeBenchEvents,
} from 'brutalbench/bus';
import { BENCH_FORMATS, BenchFormatId } from 'brutalbench/formats';
import { copyTextToClipboard, downloadTextFile } from 'brutalbench/io';
import { BENCH_PALETTES, BenchPaletteId } from 'brutalbench/palettes';
import { bindStudioShortcuts } from 'brutalbench/shortcuts';
import { mountBrandSwitcher } from 'brutalbench/switcher';
import { getBenchTheme, initBenchTheme, setBenchTheme } from 'brutalbench/theme';
import { attachDropzoneScrim, showBenchToast } from 'brutalbench/toast';
import { createViewportController, ViewportController } from 'brutalbench/viewport';
import {
  decodeStateFromHash,
  DEFAULT_COMPOSITOR,
  DEFAULT_DENSITY_FIELD,
  DEFAULT_DISTORTION,
  encodeStateToHash,
  GENERATOR_MAP,
  getDefaultParams,
  PRESETS,
  randomSeedString,
  ShareableStatePayload,
} from 'mimeographist/core';
import {
  getCorsRelayUrl,
  loadCorsSafeImage,
  searchAicPublicDomain,
  searchWikimediaCommons,
  setCorsRelayUrl,
} from '../archive/clients';
import { CURATED_PACKS, CURATED_PLATES } from '../archive/curatedPacks';
import {
  exportCoverPng,
  exportCoverSvg,
  renderCoverPreviewBlobForBench,
} from '../engine/exporter';
import {
  CURATED_FONTS,
  getAllFontEntries,
  hydrateStudioFonts,
  importFontFiles,
} from '../engine/fonts';
import { imageElementToPngBlob } from '../engine/inkLift';
import {
  buildCoverSvg,
  getDocDimensions,
  getTextBlockBoundsPx,
  resolveCoverColors,
} from '../engine/renderer';
import { applyLayoutArchetype, buildLayoutGeometry, LAYOUT_ARCHETYPES } from '../layouts';
import { buildProceduralPlateSvg, PROCEDURAL_PLATES } from '../procedural';
import {
  ArchivePlateResult,
  ClippingItem,
  ClippingTreatmentMode,
  CoverDocument,
  createDefaultTreatment,
  LayoutArchetypeId,
  ProceduralPlateId,
  TextBlock,
} from '../types';
import { BRICOLEUR_MARK_SVG, BRICOLEUR_WORDMARK_SVG } from './wordmark';

type DrawerTab = 'archive' | 'procedural' | 'bench';
type ArchiveSourceMode = 'curated' | 'aic' | 'wikimedia';
type SectionId = 'format' | 'clipping' | 'typography' | 'finish';

interface SelectionRef {
  kind: 'clipping' | 'text';
  id: string;
}

function makePresetPayload(presetId: string): ShareableStatePayload {
  const preset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0];
  const gen = GENERATOR_MAP[preset.generator];
  return {
    v: 3,
    g: preset.generator,
    s: preset.seed,
    a: '4:5',
    p: preset.palette,
    i: Boolean(preset.invert),
    density: { ...DEFAULT_DENSITY_FIELD, ...(preset.density ?? {}) },
    params: { ...getDefaultParams(gen), ...preset.params },
    dist: { ...DEFAULT_DISTORTION, ...(preset.distortion ?? {}) },
    comp: { ...DEFAULT_COMPOSITOR, ...(preset.compositor ?? {}) },
  };
}

function createInitialDocument(): CoverDocument {
  const doc: CoverDocument = {
    v: 1,
    formatId: '4:5',
    customWidth: 880,
    customHeight: 1100,
    paletteId: 'paper-ink',
    invertPalette: false,
    layoutId: 'monograph',
    marginPct: 5.5,
    showGridRules: true,
    showCropMarks: false,
    clippings: [
      {
        id: 'clip-initial-1',
        label: 'ORBITAL DIAGRAM',
        source: {
          kind: 'procedural',
          generatorId: 'orbital-diagram',
          seed: 'ORBT-31',
          complexity: 58,
          density: 54,
          strokeWeight: 1.4,
        },
        x: 0.055,
        y: 0.26,
        w: 0.89,
        h: 0.62,
        rotation: 0,
        flipX: false,
        flipY: false,
        cropShape: 'rect',
        cropPanX: 0,
        cropPanY: 0,
        cropZoom: 1,
        opacity: 1,
        blendMode: 'normal',
        frameBorder: false,
        lockedToLayout: true,
        treatment: createDefaultTreatment('ink-lift'),
      },
    ],
    texts: [
      {
        id: 'txt-title',
        role: 'title',
        text: 'ARCHIVE OF\nFOUND FORMS',
        x: 0.055,
        y: 0.055,
        w: 0.89,
        fontFamily: CURATED_FONTS[0].family,
        sizePct: 9.8,
        weight: 800,
        italic: false,
        uppercase: true,
        trackingEm: -0.04,
        lineHeight: 0.92,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'none',
        knockoutPad: 10,
        lockedToLayout: true,
      },
      {
        id: 'txt-subtitle',
        role: 'subtitle',
        text: 'A SPECIMEN MONOGRAPH ON REPROGRAPHIC COLLAGE',
        x: 0.055,
        y: 0.205,
        w: 0.89,
        fontFamily: CURATED_FONTS[1].family,
        sizePct: 2.3,
        weight: 500,
        italic: false,
        uppercase: true,
        trackingEm: 0.08,
        lineHeight: 1.25,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'none',
        knockoutPad: 6,
        lockedToLayout: true,
      },
      {
        id: 'txt-meta',
        role: 'meta',
        text: 'COILED LAMB PRESS',
        x: 0.055,
        y: 0.915,
        w: 0.65,
        fontFamily: CURATED_FONTS[0].family,
        sizePct: 2.1,
        weight: 700,
        italic: false,
        uppercase: true,
        trackingEm: 0.04,
        lineHeight: 1.2,
        align: 'left',
        ink: 'primary',
        knockoutBg: 'none',
        knockoutPad: 6,
        lockedToLayout: true,
      },
      {
        id: 'txt-badge',
        role: 'badge',
        text: 'NO. 01',
        x: 0.72,
        y: 0.915,
        w: 0.225,
        fontFamily: CURATED_FONTS[1].family,
        sizePct: 2.0,
        weight: 600,
        italic: false,
        uppercase: true,
        trackingEm: 0.1,
        lineHeight: 1.2,
        align: 'right',
        ink: 'spot',
        knockoutBg: 'none',
        knockoutPad: 6,
        lockedToLayout: true,
      },
    ],
    finish: {
      enabled: true,
      presetId: 'copier-margin-82',
      opacity: 0.42,
      blendMode: 'multiply',
      payload: makePresetPayload('copier-margin-82'),
    },
  };
  applyLayoutArchetype(doc, 'monograph', true);
  return doc;
}

export class BricoleurStudio {
  private root: HTMLElement;
  private doc: CoverDocument;
  private sessionId = createBenchId('bric');
  private selection: SelectionRef | null = { kind: 'clipping', id: 'clip-initial-1' };
  private stripMode: 'collapsed' | 'strip' | 'expanded' = 'strip';
  private dropTarget: 'cover' | 'bench' = 'cover';
  private drawerTab: DrawerTab = 'archive';
  private archiveSource: ArchiveSourceMode = 'curated';
  private activePackId = 'all';
  private archiveQuery = '';
  private archiveResults: ArchivePlateResult[] = [...CURATED_PLATES];
  private archiveLoading = false;
  private archiveError = '';
  private benchAssets: BenchAsset[] = [];
  private pngScale = 2;
  private embedFontsInSvg = true;
  private theme: 'dark' | 'light' = 'dark';
  private openSections: Record<SectionId, boolean> = {
    format: true,
    clipping: true,
    typography: true,
    finish: true,
  };
  private renderToken = 0;
  private renderScheduled = false;
  private lastSvg = '';
  private viewport!: ViewportController;

  // Cached DOM refs
  private proofStripEl!: HTMLElement;
  private stageEl!: HTMLElement;
  private artboardSurfaceEl!: HTMLElement;
  private artboardSvgHostEl!: HTMLElement;
  private artboardOverlayEl!: HTMLElement;
  private zoomReadoutEl!: HTMLElement;
  private hudDimEl!: HTMLElement;
  private hudCountEl!: HTMLElement;
  private hudFinishEl!: HTMLElement;
  private themeBtnEl!: HTMLButtonElement;
  private pngScaleBtnEl!: HTMLButtonElement;
  private formatBodyEl!: HTMLElement;
  private clippingBodyEl!: HTMLElement;
  private typographyBodyEl!: HTMLElement;
  private finishBodyEl!: HTMLElement;
  private fileInputEl!: HTMLInputElement;
  private fontInputEl!: HTMLInputElement;
  private jsonInputEl!: HTMLInputElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.doc = createInitialDocument();
    this.theme = getBenchTheme();

    this.mountShell();
    this.bindGlobalEvents();
    this.renderDrawer();
    this.renderInspector();
    this.scheduleRender(true);

    initBenchTheme((next) => {
      this.theme = next;
      this.syncThemeButton();
    });

    void hydrateStudioFonts().then(() => {
      this.renderTypographyInspector();
      this.scheduleRender();
    });

    void this.initBenchHandoff();
  }

  private mountShell(): void {
    this.root.innerHTML = `
      <div class="studio">
        <header class="topbar">
          <div class="brand" id="brand-launcher">
            ${BRICOLEUR_MARK_SVG}
            ${BRICOLEUR_WORDMARK_SVG}
          </div>
          <nav class="mode-tabs" id="layout-tabs">
            ${LAYOUT_ARCHETYPES.map(
              (l) => `
              <button class="mode-tab${l.id === this.doc.layoutId ? ' active' : ''}" data-layout="${l.id}" title="${l.tagline}">
                <span class="code">${l.code}</span>
                <span>${l.shortName}</span>
              </button>`
            ).join('')}
          </nav>
          <div class="export-actions">
            <button class="btn" id="btn-save-json" title="Save .bricoleur.json project">JSON</button>
            <button class="btn" id="btn-copy-svg" title="Copy editable SVG markup (C)">COPY</button>
            <button class="btn btn-primary" id="btn-dl-svg" title="Download editable vector SVG">EXPORT .SVG</button>
            <div class="png-split">
              <button class="btn" id="btn-dl-png" title="Download high-res raster PNG">.PNG</button>
              <button class="btn btn-dpi" id="btn-png-scale" title="Cycle PNG scale (1× / 2× / 4×)">2×</button>
            </div>
          </div>
        </header>

        <main class="workspace" id="workspace">
          <section class="stage-column">
            <div class="stage-toolbar">
              <div class="stage-toolbar-left">
                <button class="tool-btn" id="btn-resnap" title="Re-snap typography & primary plate to active layout">RE-SNAP</button>
                <button class="tool-btn" id="btn-add-text" title="Add extra text block">+ TEXT</button>
                <button class="tool-btn" id="btn-load-json" title="Open saved .bricoleur.json project">LOAD ↑</button>
              </div>
              <div class="stage-toolbar-right">
                <button class="tool-btn active" id="btn-grid-rules" title="Toggle layout grid & frame rules (G)">RULES [G]</button>
                <button class="tool-btn" id="btn-crop-marks" title="Toggle print corner crop marks">CROPS</button>
                <button class="tool-btn signal" id="btn-tune-mimeo-top" title="Open cover preview in MIMEOGRAPHIST to tune finishing texture">TUNE IN MIMEO ↗</button>
                <button class="tool-btn" id="btn-theme" title="Toggle Darkroom / Paper Light UI">◐ LIGHT</button>
              </div>
            </div>

            <div class="viewport" id="viewport">
              <div class="artboard-surface" id="artboard-surface">
                <div class="artboard-svg-host" id="artboard-svg-host"></div>
                <div class="artboard-overlay" id="artboard-overlay"></div>
              </div>
              <div class="viewport-zoom-controls">
                <button class="zoom-btn" id="zoom-out" title="Zoom out">−</button>
                <button class="zoom-btn" id="zoom-fit" title="Fit to viewport (0)">FIT</button>
                <button class="zoom-btn" id="zoom-in" title="Zoom in">+</button>
                <button class="zoom-btn" id="zoom-readout" title="Reset 100%">70%</button>
              </div>
            </div>

            <section class="proof-strip" id="proof-strip" aria-label="Pull-up Proof Drawer"></section>

            <footer class="hud-bar">
              <div>FORMAT <strong id="hud-dim">880×1100</strong> · PLATES <strong id="hud-count">1</strong></div>
              <div>FINISH <strong id="hud-finish">COPIER 82</strong> · PARK CUTOUTS ON DOTTED BENCH OR PASTE (CTRL+V)</div>
            </footer>
          </section>

          <aside class="inspector" id="inspector">
            <div class="section" data-sec="format">
              <div class="section-head" data-toggle-sec="format">
                <div class="section-head-left">
                  <span class="section-title">01 FORMAT & PAPER</span>
                </div>
                <div class="head-actions">
                  <button class="micro-btn" id="btn-invert-pal" title="Invert ink & paper">INV</button>
                </div>
              </div>
              <div class="section-body" id="sec-format"></div>
            </div>

            <div class="section" data-sec="clipping">
              <div class="section-head" data-toggle-sec="clipping">
                <div class="section-head-left">
                  <span class="section-title">02 PLATES & INK LIFT</span>
                  <span class="section-badge" id="badge-clips"></span>
                </div>
              </div>
              <div class="section-body" id="sec-clipping"></div>
            </div>

            <div class="section" data-sec="typography">
              <div class="section-head" data-toggle-sec="typography">
                <div class="section-head-left">
                  <span class="section-title">03 TYPOGRAPHY & FONTS</span>
                </div>
                <div class="head-actions">
                  <button class="micro-btn" id="btn-upload-font" title="Upload local .ttf / .otf / .woff2 font pack">+ FONT ↑</button>
                </div>
              </div>
              <div class="section-body" id="sec-typography"></div>
            </div>

            <div class="section" data-sec="finish">
              <div class="section-head" data-toggle-sec="finish">
                <div class="section-head-left">
                  <span class="section-title">04 MIMEOGRAPHIST FINISH</span>
                </div>
              </div>
              <div class="section-body" id="sec-finish"></div>
            </div>
          </aside>
        </main>

        <input type="file" id="file-upload-img" accept="image/*,.svg" multiple style="display:none" />
        <input type="file" id="file-upload-font" accept=".ttf,.otf,.woff,.woff2" multiple style="display:none" />
        <input type="file" id="file-load-json" accept=".json,application/json" style="display:none" />
      </div>
    `;

    const brandEl = this.root.querySelector<HTMLElement>('#brand-launcher');
    if (brandEl) {
      mountBrandSwitcher(brandEl, { currentApp: 'bricoleur' });
    }

    this.proofStripEl = this.q('#proof-strip');
    this.stageEl = this.q('#viewport');
    this.artboardSurfaceEl = this.q('#artboard-surface');
    this.artboardSvgHostEl = this.q('#artboard-svg-host');
    this.artboardOverlayEl = this.q('#artboard-overlay');
    this.zoomReadoutEl = this.q('#zoom-readout');
    this.hudDimEl = this.q('#hud-dim');
    this.hudCountEl = this.q('#hud-count');
    this.hudFinishEl = this.q('#hud-finish');
    this.themeBtnEl = this.q('#btn-theme') as HTMLButtonElement;
    this.pngScaleBtnEl = this.q('#btn-png-scale') as HTMLButtonElement;
    this.formatBodyEl = this.q('#sec-format');
    this.clippingBodyEl = this.q('#sec-clipping');
    this.typographyBodyEl = this.q('#sec-typography');
    this.finishBodyEl = this.q('#sec-finish');
    this.fileInputEl = this.q('#file-upload-img') as HTMLInputElement;
    this.fontInputEl = this.q('#file-upload-font') as HTMLInputElement;
    this.jsonInputEl = this.q('#file-load-json') as HTMLInputElement;

    this.viewport = createViewportController({
      stageEl: this.stageEl,
      surfaceEl: this.artboardSurfaceEl,
      getDocSize: () => getDocDimensions(this.doc),
      onChange: (st) => {
        this.zoomReadoutEl.textContent = `${Math.round(st.zoom * 100)}%`;
      },
      canStartPan: (ev) => {
        const target = ev.target as HTMLElement | null;
        return !target?.closest('.canvas-box');
      },
    });

    this.syncThemeButton();
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`Missing node ${sel}`);
    return el;
  }

  private syncThemeButton(): void {
    this.themeBtnEl.textContent = this.theme === 'light' ? '◐ DARK' : '◐ LIGHT';
  }

  private bindGlobalEvents(): void {
    // Layout archetype tabs
    this.root.querySelectorAll<HTMLButtonElement>('#layout-tabs .mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.layout as LayoutArchetypeId;
        this.switchLayout(id, false);
      });
    });

    // Stage toolbar actions
    this.q('#btn-resnap').addEventListener('click', () => {
      applyLayoutArchetype(this.doc, this.doc.layoutId, true);
      this.renderInspector();
      this.scheduleRender();
      showBenchToast(`RE-SNAPPED TO ${this.doc.layoutId.toUpperCase()}`);
    });
    this.q('#btn-add-text').addEventListener('click', () => this.addExtraTextBlock());
    this.q('#btn-grid-rules').addEventListener('click', () => {
      this.doc.showGridRules = !this.doc.showGridRules;
      this.q('#btn-grid-rules').classList.toggle('active', this.doc.showGridRules);
      this.scheduleRender();
    });
    this.q('#btn-crop-marks').addEventListener('click', () => {
      this.doc.showCropMarks = !this.doc.showCropMarks;
      this.q('#btn-crop-marks').classList.toggle('active', this.doc.showCropMarks);
      this.scheduleRender();
    });
    this.q('#btn-tune-mimeo-top').addEventListener('click', () => {
      void this.openCoverInMimeographist();
    });
    this.themeBtnEl.addEventListener('click', () => {
      this.theme = setBenchTheme(this.theme === 'dark' ? 'light' : 'dark', true);
      this.syncThemeButton();
    });

    // Zoom controls
    this.q('#zoom-out').addEventListener('click', () => this.viewport.zoomBy(0.84));
    this.q('#zoom-in').addEventListener('click', () => this.viewport.zoomBy(1.18));
    this.q('#zoom-fit').addEventListener('click', () => this.viewport.fit());
    this.zoomReadoutEl.addEventListener('click', () => this.viewport.setZoom(1));

    // Inspector section accordions
    this.root.querySelectorAll<HTMLElement>('[data-toggle-sec]').forEach((head) => {
      head.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('.head-actions')) return;
        const sec = head.dataset.toggleSec as SectionId;
        this.openSections[sec] = !this.openSections[sec];
        head.closest('.section')?.classList.toggle('collapsed', !this.openSections[sec]);
      });
    });

    this.q('#btn-invert-pal').addEventListener('click', () => {
      this.doc.invertPalette = !this.doc.invertPalette;
      this.q('#btn-invert-pal').classList.toggle('active', this.doc.invertPalette);
      this.renderDrawer();
      this.scheduleRender();
    });

    // Exports & JSON project IO
    this.q('#btn-copy-svg').addEventListener('click', async () => {
      const { svg } = await buildCoverSvg(this.doc, { embedCustomFonts: this.embedFontsInSvg });
      const ok = await copyTextToClipboard(svg);
      showBenchToast(ok ? 'COPIED EDITABLE SVG TO CLIPBOARD' : 'CLIPBOARD COPY FAILED');
    });
    this.q('#btn-dl-svg').addEventListener('click', async () => {
      await exportCoverSvg(this.doc, { embedCustomFonts: this.embedFontsInSvg });
      showBenchToast('EXPORTED .SVG COVER', { tone: 'signal' });
    });
    this.q('#btn-dl-png').addEventListener('click', async () => {
      try {
        await exportCoverPng(this.doc, this.pngScale);
        showBenchToast(`EXPORTED ${this.pngScale}× .PNG COVER`, { tone: 'signal' });
      } catch {
        showBenchToast('PNG EXPORT FAILED (CHECK PLATE CORS)', { tone: 'warn' });
      }
    });
    this.pngScaleBtnEl.addEventListener('click', () => {
      this.pngScale = this.pngScale === 1 ? 2 : this.pngScale === 2 ? 4 : 1;
      this.pngScaleBtnEl.textContent = `${this.pngScale}×`;
    });

    this.q('#btn-save-json').addEventListener('click', () => {
      downloadTextFile(
        `bricoleur-${this.doc.layoutId}.bricoleur.json`,
        JSON.stringify(this.doc, null, 2),
        'application/json'
      );
      showBenchToast('SAVED .BRICOLEUR.JSON PROJECT');
    });
    this.q('#btn-load-json').addEventListener('click', () => this.jsonInputEl.click());
    this.jsonInputEl.addEventListener('change', async () => {
      const file = this.jsonInputEl.files?.[0];
      this.jsonInputEl.value = '';
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text()) as CoverDocument;
        if (parsed && parsed.v === 1 && Array.isArray(parsed.texts)) {
          this.doc = parsed;
          this.selection = parsed.clippings[0]
            ? { kind: 'clipping', id: parsed.clippings[0].id }
            : parsed.texts[0]
              ? { kind: 'text', id: parsed.texts[0].id }
              : null;
          this.syncTopbarTabs();
          this.renderInspector();
          this.scheduleRender(true);
          showBenchToast(`LOADED PROJECT: ${file.name.toUpperCase()}`);
        }
      } catch {
        showBenchToast('INVALID .BRICOLEUR.JSON FILE', { tone: 'warn' });
      }
    });

    // File & font inputs
    this.fileInputEl.addEventListener('change', () => {
      if (this.fileInputEl.files) this.handleDroppedFiles(this.fileInputEl.files);
      this.fileInputEl.value = '';
    });
    this.q('#btn-upload-font').addEventListener('click', () => this.fontInputEl.click());
    this.fontInputEl.addEventListener('change', () => {
      if (this.fontInputEl.files) void this.handleFontFiles(this.fontInputEl.files);
      this.fontInputEl.value = '';
    });

    // Full-viewport drag & drop for images AND font packs
    attachDropzoneScrim(document.body, {
      title: 'DROP ARCHIVAL IMAGES OR FONT PACKS',
      subtitle: 'PNG / JPG / WEBP / SVG  ·  TTF / OTF / WOFF2',
      onFiles: (files) => this.handleDroppedFiles(files),
    });

    // Clipboard paste (Ctrl+V) for instant image pasting from Inside Out Library or anywhere
    window.addEventListener('paste', (ev) => {
      const items = ev.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            this.addLocalImageFile(file);
            ev.preventDefault();
          }
        }
      }
    });

    // Deselect when clicking bare artboard surface
    this.artboardOverlayEl.addEventListener('pointerdown', (ev) => {
      if (ev.target === this.artboardOverlayEl) {
        this.selection = null;
        this.renderSelectionOverlay();
        this.renderClippingInspector();
        this.renderTypographyInspector();
      }
    });

    // Typing-safe studio shortcuts via brutalbench/shortcuts
    bindStudioShortcuts((ev) => {
      if (ev.key === 'Escape' && this.stripMode === 'expanded') {
        this.setStripMode('strip');
        return;
      }
      if (ev.key >= '1' && ev.key <= '5') {
        const idx = Number(ev.key) - 1;
        const layout = LAYOUT_ARCHETYPES[idx];
        if (layout) this.switchLayout(layout.id, false);
      } else if (ev.key === 'a' || ev.key === 'A') {
        this.setStripMode(this.stripMode === 'expanded' ? 'strip' : 'expanded');
      } else if (ev.key === 'g' || ev.key === 'G') {
        this.doc.showGridRules = !this.doc.showGridRules;
        this.q('#btn-grid-rules').classList.toggle('active', this.doc.showGridRules);
        this.scheduleRender();
      } else if (ev.key === '0') {
        this.viewport.fit();
      } else if (ev.key === 'c' || ev.key === 'C') {
        void buildCoverSvg(this.doc, { embedCustomFonts: this.embedFontsInSvg }).then(({ svg }) =>
          copyTextToClipboard(svg).then((ok) =>
            showBenchToast(ok ? 'COPIED SVG TO CLIPBOARD' : 'COPY FAILED')
          )
        );
      } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
        if (this.selection?.kind === 'clipping') {
          this.removeClipping(this.selection.id);
        }
      }
    });

    window.addEventListener('resize', () => this.viewport.fit());
  }

  private setStripMode(mode: 'collapsed' | 'strip' | 'expanded'): void {
    const prev = this.stripMode;
    this.stripMode = mode;
    this.proofStripEl.classList.toggle('collapsed', mode === 'collapsed');
    this.proofStripEl.classList.toggle('expanded', mode === 'expanded');
    if (mode !== 'collapsed' && this.drawerTab === 'bench') {
      void this.refreshBenchAssets();
    }
    this.renderDrawer();
    if (prev === 'collapsed' || mode === 'collapsed') {
      requestAnimationFrame(() => this.viewport.fit());
    }
  }

  private switchLayout(layoutId: LayoutArchetypeId, forceSnapAll: boolean): void {
    applyLayoutArchetype(this.doc, layoutId, forceSnapAll);
    this.syncTopbarTabs();
    this.renderInspector();
    this.scheduleRender();
  }

  private syncTopbarTabs(): void {
    this.root.querySelectorAll<HTMLButtonElement>('#layout-tabs .mode-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.layout === this.doc.layoutId);
    });
  }

  private handleDroppedFiles(files: FileList): void {
    const fontFiles: File[] = [];
    const imgFiles: File[] = [];
    for (const f of Array.from(files)) {
      if (/\.(ttf|otf|woff2?)$/i.test(f.name)) fontFiles.push(f);
      else if (f.type.startsWith('image/') || /\.svg$/i.test(f.name)) imgFiles.push(f);
    }
    if (fontFiles.length > 0) void this.handleFontFiles(fontFiles);
    for (const img of imgFiles) this.addLocalImageFile(img);
  }

  private async handleFontFiles(files: FileList | File[]): Promise<void> {
    try {
      const added = await importFontFiles(files);
      if (added.length > 0) {
        const activeText = this.getSelectedText() ?? this.doc.texts[0];
        if (activeText) activeText.fontFamily = added[0].family;
        this.renderTypographyInspector();
        this.scheduleRender();
        showBenchToast(`LOADED ${added.length} CUSTOM FONT(S)`, { tone: 'signal' });
      }
    } catch {
      showBenchToast('COULD NOT LOAD FONT FILE', { tone: 'warn' });
    }
  }

  private addLocalImageFile(file: File): void {
    const objectUrl = URL.createObjectURL(file);
    const slot = this.getNextClippingSlot();
    const clip: ClippingItem = {
      id: createBenchId('clip'),
      label: file.name.replace(/\.[^.]+$/, '').toUpperCase().slice(0, 28) || 'LOCAL PLATE',
      source: { kind: 'upload', name: file.name, objectUrl },
      ...slot,
      rotation: 0,
      flipX: false,
      flipY: false,
      cropShape: 'rect',
      cropPanX: 0,
      cropPanY: 0,
      cropZoom: 1,
      opacity: 1,
      blendMode: 'normal',
      frameBorder: false,
      lockedToLayout: this.doc.clippings.length === 0,
      treatment: createDefaultTreatment('ink-lift'),
    };
    this.doc.clippings.push(clip);
    this.selection = { kind: 'clipping', id: clip.id };
    this.renderClippingInspector();
    this.scheduleRender();
    showBenchToast(`ADDED PLATE: ${clip.label}`);
  }

  private getNextClippingSlot(): { x: number; y: number; w: number; h: number } {
    if (this.dropTarget === 'bench') {
      const benchCount = this.doc.clippings.filter(
        (c) => c.x + c.w <= 0.02 || c.x >= 0.98
      ).length;
      const side = benchCount % 2 === 0 ? -0.46 : 1.08;
      const row = Math.floor(benchCount / 2) % 3;
      return {
        x: side,
        y: 0.06 + row * 0.31,
        w: 0.38,
        h: 0.28,
      };
    }
    if (this.doc.clippings.length === 0) {
      const { width, height } = getDocDimensions(this.doc);
      const geom = buildLayoutGeometry(this.doc, width, height, resolveCoverColors(this.doc));
      return { ...geom.primarySlot };
    }
    const n = this.doc.clippings.length;
    const offset = ((n - 1) % 4) * 0.04;
    return {
      x: Math.min(0.45, 0.22 + offset),
      y: Math.min(0.45, 0.28 + offset),
      w: 0.48,
      h: 0.42,
    };
  }

  private addArchivePlate(item: ArchivePlateResult): void {
    // Replace initial procedural placeholder if user hasn't added others yet & selects first archive plate?
    // Keep multi-clipping natural: if only the default initial orbital plate exists, offer clean layering or replace via shift-click.
    const slot = this.getNextClippingSlot();
    const clip: ClippingItem = {
      id: createBenchId('clip'),
      label: item.title.slice(0, 32),
      source: {
        kind: 'archive',
        url: item.url,
        thumbUrl: item.thumbUrl,
        attribution: `${item.creator}${item.date ? ` (${item.date})` : ''} · ${item.license}`,
        archiveUrl: item.archiveUrl,
        provider: item.provider,
      },
      ...slot,
      rotation: 0,
      flipX: false,
      flipY: false,
      cropShape: 'rect',
      cropPanX: 0,
      cropPanY: 0,
      cropZoom: 1,
      opacity: 1,
      blendMode: 'normal',
      frameBorder: false,
      lockedToLayout: this.doc.clippings.length === 0,
      treatment: createDefaultTreatment('ink-lift'),
    };
    this.doc.clippings.push(clip);
    this.selection = { kind: 'clipping', id: clip.id };
    this.renderClippingInspector();
    this.scheduleRender();
    showBenchToast(`PLACED: ${clip.label.toUpperCase()}`);
  }

  private addProceduralPlate(genId: ProceduralPlateId): void {
    const meta = PROCEDURAL_PLATES.find((p) => p.id === genId) ?? PROCEDURAL_PLATES[0];
    const slot = this.getNextClippingSlot();
    const clip: ClippingItem = {
      id: createBenchId('clip'),
      label: meta.name,
      source: {
        kind: 'procedural',
        generatorId: meta.id,
        seed: randomSeedString(),
        complexity: meta.defaultComplexity,
        density: meta.defaultDensity,
        strokeWeight: meta.defaultStrokeWeight,
      },
      ...slot,
      rotation: 0,
      flipX: false,
      flipY: false,
      cropShape: 'rect',
      cropPanX: 0,
      cropPanY: 0,
      cropZoom: 1,
      opacity: 1,
      blendMode: 'normal',
      frameBorder: false,
      lockedToLayout: this.doc.clippings.length === 0,
      treatment: createDefaultTreatment('ink-lift'),
    };
    this.doc.clippings.push(clip);
    this.selection = { kind: 'clipping', id: clip.id };
    this.renderClippingInspector();
    this.scheduleRender();
    showBenchToast(`ADDED PROCEDURAL PLATE: ${meta.name}`);
  }

  private removeClipping(id: string): void {
    const idx = this.doc.clippings.findIndex((c) => c.id === id);
    if (idx < 0) return;
    this.doc.clippings.splice(idx, 1);
    this.selection = this.doc.clippings[0]
      ? { kind: 'clipping', id: this.doc.clippings[0].id }
      : null;
    this.renderClippingInspector();
    this.scheduleRender();
  }

  private addExtraTextBlock(): void {
    const tb: TextBlock = {
      id: createBenchId('txt'),
      role: 'custom',
      text: 'EDITION // 2026',
      x: 0.12,
      y: 0.46,
      w: 0.5,
      fontFamily: CURATED_FONTS[1].family,
      sizePct: 2.8,
      weight: 700,
      italic: false,
      uppercase: true,
      trackingEm: 0.1,
      lineHeight: 1.15,
      align: 'left',
      ink: 'paper',
      knockoutBg: 'primary',
      knockoutPad: 8,
      lockedToLayout: false,
    };
    this.doc.texts.push(tb);
    this.selection = { kind: 'text', id: tb.id };
    this.renderTypographyInspector();
    this.scheduleRender();
  }

  /* ==================== BOTTOM PROOF STRIP & CONTACT SHEET ==================== */

  private getVisibleArchivePlates(): ArchivePlateResult[] {
    return this.archiveSource === 'curated'
      ? CURATED_PLATES.filter((p) => this.activePackId === 'all' || p.pack === this.activePackId)
      : this.archiveResults;
  }

  private renderDrawer(): void {
    const colors = resolveCoverColors(this.doc);
    const visiblePlates = this.getVisibleArchivePlates();
    const isExpanded = this.stripMode === 'expanded';
    const isCollapsed = this.stripMode === 'collapsed';

    let railHtml = '';
    if (this.drawerTab === 'archive') {
      railHtml = visiblePlates
        .map(
          (p, idx) => `
          <button type="button" class="proof-thumb-card" data-strip-plate="${idx}" title="${escapeAttr(`${p.title} — ${p.creator} (${p.license})`)}">
            <div class="proof-thumb-media"><img src="${escapeAttr(p.thumbUrl)}" alt="${escapeAttr(p.title)}" loading="lazy" crossorigin="anonymous"/></div>
            <div class="proof-thumb-meta">
              <div class="proof-thumb-title">${escapeHtml(p.title)}</div>
              <div class="proof-thumb-sub">${escapeHtml(p.creator)}</div>
            </div>
          </button>`
        )
        .join('');
    } else if (this.drawerTab === 'procedural') {
      railHtml = PROCEDURAL_PLATES.map((p) => {
        const thumbSvg = buildProceduralPlateSvg({
          generatorId: p.id,
          seed: p.defaultSeed,
          width: isExpanded ? 240 : 140,
          height: isExpanded ? 300 : 160,
          complexity: p.defaultComplexity,
          density: p.defaultDensity,
          strokeWeight: p.defaultStrokeWeight,
          primaryInk: colors.ink,
          spotInk: colors.spot,
          paper: colors.paper,
        });
        return `
          <button type="button" class="proof-thumb-card" data-strip-proc="${p.id}" title="${escapeAttr(p.tagline)}">
            <div class="proof-thumb-media">${thumbSvg}</div>
            <div class="proof-thumb-meta">
              <div class="proof-thumb-title">${p.name}</div>
              <div class="proof-thumb-sub">VECTOR · SEEDABLE</div>
            </div>
          </button>`;
      }).join('');
    } else {
      railHtml = `
        <button type="button" class="proof-thumb-card" id="strip-upload-img" style="min-width:118px;padding:10px;gap:4px">
          <strong style="font-size:10px;color:var(--accent-signal)">IMAGE / SVG ↑</strong>
          <span style="font-size:9px;color:var(--ink-muted)">UPLOAD OR CTRL+V</span>
        </button>
        <button type="button" class="proof-thumb-card" id="strip-upload-font" style="min-width:118px;padding:10px;gap:4px">
          <strong style="font-size:10px;color:var(--accent-signal)">FONT PACK ↑</strong>
          <span style="font-size:9px;color:var(--ink-muted)">.TTF / .OTF / .WOFF2</span>
        </button>
        ${this.benchAssets
          .map(
            (a, i) => `
          <button type="button" class="proof-thumb-card" data-strip-tray="${i}" style="min-width:136px;padding:10px;gap:4px">
            <strong style="font-size:9px;color:var(--ink-primary)">${escapeHtml(a.label.slice(0, 22))}</strong>
            <span style="font-size:8px;color:var(--accent-signal)">${a.kind === 'texture-recipe' ? 'APPLY TEXTURE' : 'ADD PLATE'}</span>
          </button>`
          )
          .join('')}
      `;
    }

    const pullLabel = isExpanded
      ? '▾ TUCK BACK TO STRIP [ESC]'
      : isCollapsed
        ? '▲ OPEN PROOF STRIP [A]'
        : '▲ PULL UP CONTACT SHEET [A]';

    this.proofStripEl.innerHTML = `
      <div class="proof-pull-bar" id="proof-pull-bar" title="Click to pull up / tuck back the proof drawer">
        <span class="proof-pull-grip"></span>
        <span>${pullLabel}</span>
        <span class="proof-pull-grip"></span>
      </div>
      <div class="proof-strip-head">
        <div class="proof-strip-left">
          <button type="button" class="strip-tab${this.drawerTab === 'archive' ? ' active' : ''}" data-st-tab="archive">ARCHIVE</button>
          <button type="button" class="strip-tab${this.drawerTab === 'procedural' ? ' active' : ''}" data-st-tab="procedural">PROCEDURAL</button>
          <button type="button" class="strip-tab${this.drawerTab === 'bench' ? ' active' : ''}" data-st-tab="bench">BENCH</button>
          ${
            this.drawerTab === 'archive'
              ? `<span class="strip-sep"></span>
                 <button type="button" class="strip-tab${this.archiveSource === 'curated' ? ' active' : ''}" data-src="curated">CURATED</button>
                 <button type="button" class="strip-tab${this.archiveSource === 'wikimedia' ? ' active' : ''}" data-src="wikimedia">WIKIMEDIA</button>
                 <button type="button" class="strip-tab${this.archiveSource === 'aic' ? ' active' : ''}" data-src="aic">AIC</button>
                 ${
                   this.archiveSource === 'curated'
                     ? `<span class="strip-sep"></span>
                        <button type="button" class="strip-tab${this.activePackId === 'all' ? ' active' : ''}" data-pack="all">ALL</button>
                        ${CURATED_PACKS.map(
                          (p) =>
                            `<button type="button" class="strip-tab${this.activePackId === p.id ? ' active' : ''}" data-pack="${p.id}">${p.label.split(' ')[0]}</button>`
                        ).join('')}`
                     : `<form id="strip-search-form" style="display:flex;gap:4px">
                          <input class="strip-search" id="strip-search-q" type="text" placeholder="woodcut, diagram, skull..." value="${escapeAttr(this.archiveQuery)}" />
                          <button type="submit" class="strip-tab active">GO</button>
                        </form>`
                 }`
              : ''
          }
        </div>
        <div class="proof-strip-right">
          <button type="button" class="strip-tab${this.dropTarget === 'cover' ? ' active' : ''}" data-drop-target="cover" title="Clicks place directly onto the cover">→ COVER</button>
          <button type="button" class="strip-tab${this.dropTarget === 'bench' ? ' active' : ''}" data-drop-target="bench" title="Clicks park cutouts on the dotted pasteboard beside your cover">→ BENCH</button>
          <button type="button" class="strip-tab" id="btn-strip-collapse" title="${isCollapsed ? 'Show proof strip' : 'Collapse proof strip'}">${isCollapsed ? '▲' : '▾'}</button>
        </div>
      </div>
      <div class="proof-body">
        ${this.archiveLoading ? `<div class="drawer-note">SEARCHING PUBLIC DOMAIN ARCHIVE...</div>` : ''}
        ${this.archiveError ? `<div class="drawer-note">${escapeHtml(this.archiveError)}</div>` : ''}
        <div class="proof-rail" id="proof-rail">${railHtml}</div>
        <div class="proof-expanded-extras">
          <div class="ctrl-row">
            <div class="ctrl-label"><span>PASTE DIRECT IMAGE URL</span></div>
            <div class="search-row">
              <input class="field-input" id="paste-url-input" type="url" placeholder="https://... (CORS or via relay)" />
              <button class="tool-btn" id="btn-add-url" type="button">ADD</button>
            </div>
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>OPTIONAL CLOUDFLARE RELAY URL</span></div>
            <div class="search-row">
              <input class="field-input" id="relay-url-input" type="url" placeholder="https://your-relay.workers.dev" value="${escapeAttr(getCorsRelayUrl())}" />
              <button class="tool-btn" id="btn-save-relay" type="button">SET</button>
            </div>
          </div>
        </div>
      </div>
    `;

    // Clicking the top pull bar toggles Strip <-> Expanded Contact Sheet (or opens from collapsed)
    this.proofStripEl.querySelector('#proof-pull-bar')?.addEventListener('click', () => {
      if (this.stripMode === 'collapsed') this.setStripMode('strip');
      else if (this.stripMode === 'strip') this.setStripMode('expanded');
      else this.setStripMode('strip');
    });

    this.proofStripEl.querySelector('#btn-strip-collapse')?.addEventListener('click', () => {
      this.setStripMode(this.stripMode === 'collapsed' ? 'strip' : 'collapsed');
    });

    // Horizontal mouse-wheel scrolling when in 1-row filmstrip mode
    const rail = this.proofStripEl.querySelector<HTMLElement>('#proof-rail');
    rail?.addEventListener(
      'wheel',
      (ev) => {
        if (this.stripMode === 'strip' && Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
          ev.preventDefault();
          rail.scrollLeft += ev.deltaY;
        }
      },
      { passive: false }
    );

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-st-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.drawerTab = btn.dataset.stTab as DrawerTab;
        if (this.stripMode === 'collapsed') this.stripMode = 'strip';
        this.proofStripEl.classList.remove('collapsed');
        if (this.drawerTab === 'bench') void this.refreshBenchAssets();
        this.renderDrawer();
      });
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-src]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.archiveSource = btn.dataset.src as ArchiveSourceMode;
        this.archiveError = '';
        if (this.archiveSource !== 'curated' && this.archiveResults === CURATED_PLATES) {
          void this.runLiveArchiveSearch(this.archiveQuery || 'engraving diagram');
        } else {
          this.renderDrawer();
        }
      });
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-pack]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activePackId = btn.dataset.pack || 'all';
        this.renderDrawer();
      });
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-drop-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.dropTarget = btn.dataset.dropTarget as 'cover' | 'bench';
        this.renderDrawer();
      });
    });

    this.proofStripEl
      .querySelector<HTMLFormElement>('#strip-search-form')
      ?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const q = (this.proofStripEl.querySelector('#strip-search-q') as HTMLInputElement)?.value || '';
        this.archiveQuery = q;
        void this.runLiveArchiveSearch(q);
      });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-strip-plate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = visiblePlates[Number(btn.dataset.stripPlate)];
        if (item) this.addArchivePlate(item);
      });
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-strip-proc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.addProceduralPlate(btn.dataset.stripProc as ProceduralPlateId);
      });
    });

    this.proofStripEl
      .querySelector('#strip-upload-img')
      ?.addEventListener('click', () => this.fileInputEl.click());
    this.proofStripEl
      .querySelector('#strip-upload-font')
      ?.addEventListener('click', () => this.fontInputEl.click());

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-strip-tray]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const asset = this.benchAssets[Number(btn.dataset.stripTray)];
        if (asset) this.applyIncomingBenchAsset(asset);
      });
    });

    this.proofStripEl.querySelector('#btn-add-url')?.addEventListener('click', () => {
      const input = this.proofStripEl.querySelector('#paste-url-input') as HTMLInputElement;
      const url = input.value.trim();
      if (!url) return;
      this.addArchivePlate({
        id: createBenchId('url'),
        title: 'EXTERNAL PLATE',
        creator: 'External URL',
        url,
        thumbUrl: url,
        provider: 'curated',
        license: 'User Supplied URL',
      });
      input.value = '';
    });

    this.proofStripEl.querySelector('#btn-save-relay')?.addEventListener('click', () => {
      const input = this.proofStripEl.querySelector('#relay-url-input') as HTMLInputElement;
      setCorsRelayUrl(input.value);
      showBenchToast(input.value.trim() ? 'SAVED CLOUDFLARE RELAY URL' : 'CLEARED RELAY URL');
    });
  }

  private async runLiveArchiveSearch(query: string): Promise<void> {
    this.archiveLoading = true;
    this.archiveError = '';
    this.renderDrawer();
    try {
      this.archiveResults =
        this.archiveSource === 'aic'
          ? await searchAicPublicDomain(query, { printsOnly: true, limit: 24 })
          : await searchWikimediaCommons(query, { illustrationBias: true, limit: 24 });
      if (this.archiveResults.length === 0) {
        this.archiveError = 'No plates found for that query. Try "woodcut", "botanical", or "astronomy".';
      }
    } catch {
      this.archiveError = 'Live search request failed. Check network or switch to Curated packs.';
      this.archiveResults = [];
    } finally {
      this.archiveLoading = false;
      this.renderDrawer();
    }
  }

  private async refreshBenchAssets(): Promise<void> {
    this.benchAssets = await listBenchAssets();
    if (this.drawerTab === 'bench') this.renderDrawer();
  }

  /* ==================== RIGHT INSPECTOR ==================== */

  private renderInspector(): void {
    this.renderFormatInspector();
    this.renderClippingInspector();
    this.renderTypographyInspector();
    this.renderFinishInspector();
  }

  private renderFormatInspector(): void {
    this.formatBodyEl.innerHTML = `
      <div class="seg-row">
        ${BENCH_FORMATS.map(
          (f) =>
            `<button type="button" class="seg-btn${this.doc.formatId === f.id ? ' active' : ''}" data-fmt="${f.id}" title="${f.printNote ?? f.label}">${f.label}</button>`
        ).join('')}
      </div>
      <div class="palette-grid">
        ${BENCH_PALETTES.filter((p) => p.bg !== null)
          .map(
            (pal) => `
          <button type="button" class="swatch-btn${this.doc.paletteId === pal.id ? ' active' : ''}" data-pal="${pal.id}">
            <span class="swatch-chip" style="background:${pal.bg};--chip-fg:${pal.previewFg}"></span>
            <span>${pal.name.split(' / ')[0]}</span>
          </button>`
          )
          .join('')}
      </div>
      <div class="ctrl-row">
        <div class="ctrl-label"><span>MARGIN</span><strong>${this.doc.marginPct.toFixed(1)}%</strong></div>
        <input type="range" id="rng-margin" min="2" max="12" step="0.5" value="${this.doc.marginPct}" />
      </div>
      <label class="toggle-line">
        <span>EMBED UPLOADED FONTS IN .SVG</span>
        <input type="checkbox" id="chk-embed-fonts"${this.embedFontsInSvg ? ' checked' : ''} />
      </label>
    `;

    this.formatBodyEl.querySelectorAll<HTMLButtonElement>('[data-fmt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.doc.formatId = btn.dataset.fmt as BenchFormatId;
        this.renderFormatInspector();
        this.scheduleRender(true);
      });
    });

    this.formatBodyEl.querySelectorAll<HTMLButtonElement>('[data-pal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.doc.paletteId = btn.dataset.pal as BenchPaletteId;
        this.renderFormatInspector();
        this.renderDrawer();
        this.scheduleRender();
      });
    });

    this.formatBodyEl.querySelector('#rng-margin')?.addEventListener('input', (ev) => {
      this.doc.marginPct = Number((ev.target as HTMLInputElement).value);
      applyLayoutArchetype(this.doc, this.doc.layoutId, false);
      const strong = this.formatBodyEl.querySelector('.ctrl-label strong');
      if (strong) strong.textContent = `${this.doc.marginPct.toFixed(1)}%`;
      this.scheduleRender();
    });

    this.formatBodyEl.querySelector('#chk-embed-fonts')?.addEventListener('change', (ev) => {
      this.embedFontsInSvg = (ev.target as HTMLInputElement).checked;
    });
  }

  private getSelectedClipping(): ClippingItem | null {
    if (this.selection?.kind === 'clipping') {
      return this.doc.clippings.find((c) => c.id === this.selection?.id) ?? null;
    }
    return this.doc.clippings[0] ?? null;
  }

  private renderClippingInspector(): void {
    const badge = this.root.querySelector('#badge-clips');
    if (badge) badge.textContent = `${this.doc.clippings.length}`;
    const clip = this.getSelectedClipping();

    const listHtml = `
      <div class="layer-list">
        ${
          this.doc.clippings.length === 0
            ? `<div class="drawer-note">No plates on canvas. Pick one from the left <strong>ARCHIVE</strong> or <strong>PROCEDURAL</strong> drawer.</div>`
            : this.doc.clippings
                .map(
                  (c, idx) => `
              <div class="layer-row${clip?.id === c.id ? ' active' : ''}" data-sel-clip="${c.id}">
                <span class="layer-row-name">${idx + 1}. ${escapeHtml(c.label)}</span>
                <div class="layer-row-actions">
                  <button type="button" class="micro-btn" data-move-clip="${c.id}" data-dir="-1" title="Move backward">↓</button>
                  <button type="button" class="micro-btn" data-move-clip="${c.id}" data-dir="1" title="Move forward">↑</button>
                  <button type="button" class="micro-btn" data-del-clip="${c.id}" title="Remove plate">×</button>
                </div>
              </div>`
                )
                .join('')
        }
      </div>
    `;

    if (!clip) {
      this.clippingBodyEl.innerHTML = listHtml;
      return;
    }

    const t = clip.treatment;
    const isProc = clip.source.kind === 'procedural';

    this.clippingBodyEl.innerHTML = `
      ${listHtml}
      ${
        isProc
          ? `
        <div class="ctrl-row">
          <div class="ctrl-label"><span>PROCEDURAL SEED</span><strong>${clip.source.kind === 'procedural' ? clip.source.seed : ''}</strong></div>
          <div class="search-row">
            <input class="field-input" id="inp-proc-seed" value="${clip.source.kind === 'procedural' ? escapeAttr(clip.source.seed) : ''}" />
            <button type="button" class="tool-btn" id="btn-proc-roll">ROLL</button>
          </div>
        </div>
        <div class="inline-pair">
          <div class="ctrl-row">
            <div class="ctrl-label"><span>COMPLEXITY</span><strong>${clip.source.kind === 'procedural' ? clip.source.complexity : 50}</strong></div>
            <input type="range" id="rng-proc-comp" min="10" max="100" value="${clip.source.kind === 'procedural' ? clip.source.complexity : 50}" />
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>DENSITY</span><strong>${clip.source.kind === 'procedural' ? clip.source.density : 50}</strong></div>
            <input type="range" id="rng-proc-dens" min="10" max="100" value="${clip.source.kind === 'procedural' ? clip.source.density : 50}" />
          </div>
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>LINE WEIGHT</span><strong>${clip.source.kind === 'procedural' ? clip.source.strokeWeight.toFixed(1) : '1.4'}px</strong></div>
          <input type="range" id="rng-proc-sw" min="0.5" max="4" step="0.1" value="${clip.source.kind === 'procedural' ? clip.source.strokeWeight : 1.4}" />
        </div>`
          : `
        <div class="ctrl-row">
          <div class="ctrl-label"><span>PLATE TREATMENT</span><strong>${t.mode.toUpperCase()}</strong></div>
          <div class="seg-row cols-4">
            ${(['original', 'ink-lift', 'duotone', 'mimeo-vector'] as ClippingTreatmentMode[])
              .map(
                (m) =>
                  `<button type="button" class="seg-btn${t.mode === m ? ' active' : ''}" data-treat="${m}">${
                    m === 'ink-lift' ? 'INK LIFT' : m === 'mimeo-vector' ? 'MIMEO VEC' : m.toUpperCase()
                  }</button>`
              )
              .join('')}
          </div>
        </div>
        ${
          t.mode === 'ink-lift'
            ? `<div class="inline-pair">
                <div class="ctrl-row">
                  <div class="ctrl-label"><span>PAPER CUT</span><strong>${Math.round(t.inkLiftThreshold * 100)}%</strong></div>
                  <input type="range" id="rng-lift-th" min="0.1" max="0.95" step="0.02" value="${t.inkLiftThreshold}" />
                </div>
                <div class="ctrl-row">
                  <div class="ctrl-label"><span>EDGE SOFT</span><strong>${Math.round(t.inkLiftSoftness * 100)}%</strong></div>
                  <input type="range" id="rng-lift-soft" min="0.01" max="0.35" step="0.01" value="${t.inkLiftSoftness}" />
                </div>
              </div>`
            : ''
        }
        ${
          t.mode === 'mimeo-vector'
            ? `<div class="inline-pair">
                <select class="field-select" id="sel-mimeo-vec">
                  <option value="bitmap-dither"${t.mimeoGenerator === 'bitmap-dither' ? ' selected' : ''}>1-BIT DITHER</option>
                  <option value="halftone-transfer"${t.mimeoGenerator === 'halftone-transfer' ? ' selected' : ''}>HALFTONE DOTS</option>
                  <option value="photocopy"${t.mimeoGenerator === 'photocopy' ? ' selected' : ''}>PHOTOCOPY</option>
                </select>
                <div class="ctrl-row">
                  <div class="ctrl-label"><span>DETAIL</span><strong>${t.mimeoScale.toFixed(1)}×</strong></div>
                  <input type="range" id="rng-mvec-scale" min="0.5" max="2.0" step="0.1" value="${t.mimeoScale}" />
                </div>
              </div>`
            : ''
        }`
      }

      <div class="inline-pair">
        <div class="seg-row" style="grid-template-columns:1fr 1fr">
          <button type="button" class="seg-btn${t.inkTone === 'primary' ? ' active' : ''}" data-clip-ink="primary">PRI INK</button>
          <button type="button" class="seg-btn${t.inkTone === 'spot' ? ' active' : ''}" data-clip-ink="spot">SPOT INK</button>
        </div>
        <div class="seg-row" style="grid-template-columns:1fr 1fr 1fr">
          <button type="button" class="seg-btn${clip.cropShape === 'rect' ? ' active' : ''}" data-crop="rect">RECT</button>
          <button type="button" class="seg-btn${clip.cropShape === 'circle' ? ' active' : ''}" data-crop="circle">CIRC</button>
          <button type="button" class="seg-btn${clip.cropShape === 'raw' ? ' active' : ''}" data-crop="raw">RAW</button>
        </div>
      </div>

      <div class="inline-pair">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>ZOOM</span><strong>${clip.cropZoom.toFixed(2)}×</strong></div>
          <input type="range" id="rng-clip-zoom" min="0.6" max="2.6" step="0.05" value="${clip.cropZoom}" />
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>ROTATE</span><strong>${Math.round(clip.rotation)}°</strong></div>
          <input type="range" id="rng-clip-rot" min="-180" max="180" step="1" value="${clip.rotation}" />
        </div>
      </div>

      <div class="inline-pair">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>OPACITY</span><strong>${Math.round(clip.opacity * 100)}%</strong></div>
          <input type="range" id="rng-clip-op" min="0.1" max="1" step="0.05" value="${clip.opacity}" />
        </div>
        <div class="seg-row" style="grid-template-columns:1fr 1fr 1fr;align-self:end">
          <button type="button" class="seg-btn${clip.flipX ? ' active' : ''}" id="btn-flip-x">FLIP H</button>
          <button type="button" class="seg-btn${clip.frameBorder ? ' active' : ''}" id="btn-clip-border">FRAME</button>
          <button type="button" class="seg-btn${t.invertPlate ? ' active' : ''}" id="btn-clip-inv">INV</button>
        </div>
      </div>

      <button type="button" class="full-btn" id="btn-send-plate-mimeo">SEND PLATE TO MIMEOGRAPHIST ↗</button>
    `;

    // Bind layer selection, reorder, delete
    this.clippingBodyEl.querySelectorAll<HTMLElement>('[data-sel-clip]').forEach((row) => {
      row.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('button')) return;
        this.selection = { kind: 'clipping', id: row.dataset.selClip! };
        this.renderClippingInspector();
        this.renderSelectionOverlay();
      });
    });

    this.clippingBodyEl.querySelectorAll<HTMLButtonElement>('[data-del-clip]').forEach((btn) => {
      btn.addEventListener('click', () => this.removeClipping(btn.dataset.delClip!));
    });

    this.clippingBodyEl.querySelectorAll<HTMLButtonElement>('[data-move-clip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.moveClip!;
        const dir = Number(btn.dataset.dir);
        const idx = this.doc.clippings.findIndex((c) => c.id === id);
        const next = idx + dir;
        if (idx >= 0 && next >= 0 && next < this.doc.clippings.length) {
          const [moved] = this.doc.clippings.splice(idx, 1);
          this.doc.clippings.splice(next, 0, moved);
          this.renderClippingInspector();
          this.scheduleRender();
        }
      });
    });

    // Procedural controls
    if (clip.source.kind === 'procedural') {
      const src = clip.source;
      this.clippingBodyEl.querySelector('#inp-proc-seed')?.addEventListener('change', (ev) => {
        src.seed = (ev.target as HTMLInputElement).value.trim().toUpperCase() || randomSeedString();
        this.scheduleRender();
      });
      this.clippingBodyEl.querySelector('#btn-proc-roll')?.addEventListener('click', () => {
        src.seed = randomSeedString();
        this.renderClippingInspector();
        this.scheduleRender();
      });
      this.clippingBodyEl.querySelector('#rng-proc-comp')?.addEventListener('input', (ev) => {
        src.complexity = Number((ev.target as HTMLInputElement).value);
        this.scheduleRender();
      });
      this.clippingBodyEl.querySelector('#rng-proc-dens')?.addEventListener('input', (ev) => {
        src.density = Number((ev.target as HTMLInputElement).value);
        this.scheduleRender();
      });
      this.clippingBodyEl.querySelector('#rng-proc-sw')?.addEventListener('input', (ev) => {
        src.strokeWeight = Number((ev.target as HTMLInputElement).value);
        this.scheduleRender();
      });
    } else {
      this.clippingBodyEl.querySelectorAll<HTMLButtonElement>('[data-treat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          t.mode = btn.dataset.treat as ClippingTreatmentMode;
          this.renderClippingInspector();
          this.scheduleRender();
        });
      });
      this.clippingBodyEl.querySelector('#rng-lift-th')?.addEventListener('input', (ev) => {
        t.inkLiftThreshold = Number((ev.target as HTMLInputElement).value);
        this.scheduleRender();
      });
      this.clippingBodyEl.querySelector('#rng-lift-soft')?.addEventListener('input', (ev) => {
        t.inkLiftSoftness = Number((ev.target as HTMLInputElement).value);
        this.scheduleRender();
      });
      this.clippingBodyEl.querySelector('#sel-mimeo-vec')?.addEventListener('change', (ev) => {
        t.mimeoGenerator = (ev.target as HTMLSelectElement)
          .value as typeof t.mimeoGenerator;
        this.scheduleRender();
      });
      this.clippingBodyEl.querySelector('#rng-mvec-scale')?.addEventListener('input', (ev) => {
        t.mimeoScale = Number((ev.target as HTMLInputElement).value);
        this.scheduleRender();
      });
    }

    // Shared clipping transforms
    this.clippingBodyEl.querySelectorAll<HTMLButtonElement>('[data-clip-ink]').forEach((btn) => {
      btn.addEventListener('click', () => {
        t.inkTone = btn.dataset.clipInk as 'primary' | 'spot';
        this.renderClippingInspector();
        this.scheduleRender();
      });
    });
    this.clippingBodyEl.querySelectorAll<HTMLButtonElement>('[data-crop]').forEach((btn) => {
      btn.addEventListener('click', () => {
        clip.cropShape = btn.dataset.crop as ClippingItem['cropShape'];
        this.renderClippingInspector();
        this.scheduleRender();
      });
    });
    this.clippingBodyEl.querySelector('#rng-clip-zoom')?.addEventListener('input', (ev) => {
      clip.cropZoom = Number((ev.target as HTMLInputElement).value);
      this.scheduleRender();
    });
    this.clippingBodyEl.querySelector('#rng-clip-rot')?.addEventListener('input', (ev) => {
      clip.rotation = Number((ev.target as HTMLInputElement).value);
      this.scheduleRender();
    });
    this.clippingBodyEl.querySelector('#rng-clip-op')?.addEventListener('input', (ev) => {
      clip.opacity = Number((ev.target as HTMLInputElement).value);
      this.scheduleRender();
    });
    this.clippingBodyEl.querySelector('#btn-flip-x')?.addEventListener('click', () => {
      clip.flipX = !clip.flipX;
      this.renderClippingInspector();
      this.scheduleRender();
    });
    this.clippingBodyEl.querySelector('#btn-clip-border')?.addEventListener('click', () => {
      clip.frameBorder = !clip.frameBorder;
      this.renderClippingInspector();
      this.scheduleRender();
    });
    this.clippingBodyEl.querySelector('#btn-clip-inv')?.addEventListener('click', () => {
      t.invertPlate = !t.invertPlate;
      this.renderClippingInspector();
      this.scheduleRender();
    });
    this.clippingBodyEl.querySelector('#btn-send-plate-mimeo')?.addEventListener('click', () => {
      void this.sendClippingToMimeographist(clip);
    });
  }

  private getSelectedText(): TextBlock | null {
    if (this.selection?.kind === 'text') {
      return this.doc.texts.find((t) => t.id === this.selection?.id) ?? null;
    }
    return this.doc.texts[0] ?? null;
  }

  private renderTypographyInspector(): void {
    const tb = this.getSelectedText();
    const fonts = getAllFontEntries();

    this.typographyBodyEl.innerHTML = `
      <div class="chip-row">
        ${this.doc.texts
          .map(
            (t) =>
              `<button type="button" class="chip-btn${tb?.id === t.id ? ' active' : ''}" data-sel-txt="${t.id}">${t.role.toUpperCase()}</button>`
          )
          .join('')}
      </div>
      ${
        tb
          ? `
        <textarea class="field-textarea" id="txt-content" placeholder="Enter text...">${escapeHtml(tb.text)}</textarea>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>TYPEFACE</span></div>
          <select class="field-select" id="sel-font">
            ${fonts
              .map(
                (f) =>
                  `<option value="${escapeAttr(f.family)}"${tb.fontFamily === f.family ? ' selected' : ''}>${escapeHtml(f.label)}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="inline-pair">
          <div class="ctrl-row">
            <div class="ctrl-label"><span>SIZE</span><strong>${tb.sizePct.toFixed(1)}%</strong></div>
            <input type="range" id="rng-txt-size" min="1.4" max="18" step="0.2" value="${tb.sizePct}" />
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>TRACKING</span><strong>${tb.trackingEm.toFixed(2)}em</strong></div>
            <input type="range" id="rng-txt-track" min="-0.08" max="0.28" step="0.01" value="${tb.trackingEm}" />
          </div>
        </div>
        <div class="inline-pair">
          <div class="seg-row" style="grid-template-columns:1fr 1fr 1fr">
            <button type="button" class="seg-btn${tb.align === 'left' ? ' active' : ''}" data-align="left">L</button>
            <button type="button" class="seg-btn${tb.align === 'center' ? ' active' : ''}" data-align="center">C</button>
            <button type="button" class="seg-btn${tb.align === 'right' ? ' active' : ''}" data-align="right">R</button>
          </div>
          <div class="seg-row" style="grid-template-columns:1fr 1fr 1fr">
            <button type="button" class="seg-btn${tb.ink === 'primary' ? ' active' : ''}" data-tink="primary">PRI</button>
            <button type="button" class="seg-btn${tb.ink === 'spot' ? ' active' : ''}" data-tink="spot">SPOT</button>
            <button type="button" class="seg-btn${tb.ink === 'paper' ? ' active' : ''}" data-tink="paper">PAP</button>
          </div>
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>KNOCKOUT STRIP</span></div>
          <div class="seg-row cols-4">
            ${(['none', 'primary', 'spot', 'paper'] as const)
              .map(
                (bg) =>
                  `<button type="button" class="seg-btn${tb.knockoutBg === bg ? ' active' : ''}" data-kbg="${bg}">${bg.toUpperCase()}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="seg-row" style="grid-template-columns:1fr 1fr 1fr">
          <button type="button" class="seg-btn${tb.uppercase ? ' active' : ''}" id="btn-txt-caps">CAPS</button>
          <button type="button" class="seg-btn${tb.italic ? ' active' : ''}" id="btn-txt-ital">ITALIC</button>
          <button type="button" class="seg-btn${tb.weight >= 700 ? ' active' : ''}" id="btn-txt-bold">BOLD</button>
        </div>`
          : ''
      }
    `;

    this.typographyBodyEl.querySelectorAll<HTMLButtonElement>('[data-sel-txt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selection = { kind: 'text', id: btn.dataset.selTxt! };
        this.renderTypographyInspector();
        this.renderSelectionOverlay();
      });
    });

    if (!tb) return;

    this.typographyBodyEl.querySelector('#txt-content')?.addEventListener('input', (ev) => {
      tb.text = (ev.target as HTMLTextAreaElement).value;
      this.scheduleRender();
    });
    this.typographyBodyEl.querySelector('#sel-font')?.addEventListener('change', (ev) => {
      tb.fontFamily = (ev.target as HTMLSelectElement).value;
      this.scheduleRender();
    });
    this.typographyBodyEl.querySelector('#rng-txt-size')?.addEventListener('input', (ev) => {
      tb.sizePct = Number((ev.target as HTMLInputElement).value);
      this.scheduleRender();
    });
    this.typographyBodyEl.querySelector('#rng-txt-track')?.addEventListener('input', (ev) => {
      tb.trackingEm = Number((ev.target as HTMLInputElement).value);
      this.scheduleRender();
    });
    this.typographyBodyEl.querySelectorAll<HTMLButtonElement>('[data-align]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tb.align = btn.dataset.align as TextBlock['align'];
        this.renderTypographyInspector();
        this.scheduleRender();
      });
    });
    this.typographyBodyEl.querySelectorAll<HTMLButtonElement>('[data-tink]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tb.ink = btn.dataset.tink as TextBlock['ink'];
        this.renderTypographyInspector();
        this.scheduleRender();
      });
    });
    this.typographyBodyEl.querySelectorAll<HTMLButtonElement>('[data-kbg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tb.knockoutBg = btn.dataset.kbg as TextBlock['knockoutBg'];
        this.renderTypographyInspector();
        this.scheduleRender();
      });
    });
    this.typographyBodyEl.querySelector('#btn-txt-caps')?.addEventListener('click', () => {
      tb.uppercase = !tb.uppercase;
      this.renderTypographyInspector();
      this.scheduleRender();
    });
    this.typographyBodyEl.querySelector('#btn-txt-ital')?.addEventListener('click', () => {
      tb.italic = !tb.italic;
      this.renderTypographyInspector();
      this.scheduleRender();
    });
    this.typographyBodyEl.querySelector('#btn-txt-bold')?.addEventListener('click', () => {
      tb.weight = tb.weight >= 700 ? 400 : 800;
      this.renderTypographyInspector();
      this.scheduleRender();
    });
  }

  private renderFinishInspector(): void {
    const fin = this.doc.finish;
    const genName = GENERATOR_MAP[fin.payload.g]?.shortName || fin.payload.g;

    this.finishBodyEl.innerHTML = `
      <label class="toggle-line">
        <span>ENABLE LIVE PRINT DECAY</span>
        <input type="checkbox" id="chk-fin-en"${fin.enabled ? ' checked' : ''} />
      </label>
      <div class="ctrl-row">
        <div class="ctrl-label"><span>QUICK MIMEOGRAPHIST PRESET</span><strong>${genName}</strong></div>
        <select class="field-select" id="sel-fin-preset">
          <option value="">CUSTOM / IMPORTED (${fin.payload.s})</option>
          ${PRESETS.map(
            (p) =>
              `<option value="${p.id}"${fin.presetId === p.id ? ' selected' : ''}>${escapeHtml(p.name)}</option>`
          ).join('')}
        </select>
      </div>
      <div class="inline-pair">
        <div class="ctrl-row">
          <div class="ctrl-label"><span>OPACITY</span><strong>${Math.round(fin.opacity * 100)}%</strong></div>
          <input type="range" id="rng-fin-op" min="0.05" max="1" step="0.05" value="${fin.opacity}" />
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>SEED</span><strong>${fin.payload.s}</strong></div>
          <button type="button" class="tool-btn" id="btn-fin-roll" style="justify-content:center">ROLL SEED</button>
        </div>
      </div>
      <div class="seg-row" style="grid-template-columns:1fr 1fr 1fr">
        ${(['multiply', 'screen', 'normal'] as const)
          .map(
            (b) =>
              `<button type="button" class="seg-btn${fin.blendMode === b ? ' active' : ''}" data-fblend="${b}">${b.toUpperCase()}</button>`
          )
          .join('')}
      </div>
      <button type="button" class="full-btn" id="btn-tune-mimeo">TUNE IN MIMEOGRAPHIST ↗</button>
    `;

    this.finishBodyEl.querySelector('#chk-fin-en')?.addEventListener('change', (ev) => {
      fin.enabled = (ev.target as HTMLInputElement).checked;
      this.scheduleRender();
    });
    this.finishBodyEl.querySelector('#sel-fin-preset')?.addEventListener('change', (ev) => {
      const pid = (ev.target as HTMLSelectElement).value;
      if (!pid) return;
      fin.presetId = pid;
      fin.payload = makePresetPayload(pid);
      fin.enabled = true;
      this.renderFinishInspector();
      this.scheduleRender();
    });
    this.finishBodyEl.querySelector('#rng-fin-op')?.addEventListener('input', (ev) => {
      fin.opacity = Number((ev.target as HTMLInputElement).value);
      this.scheduleRender();
    });
    this.finishBodyEl.querySelector('#btn-fin-roll')?.addEventListener('click', () => {
      fin.payload = { ...fin.payload, s: randomSeedString() };
      this.renderFinishInspector();
      this.scheduleRender();
    });
    this.finishBodyEl.querySelectorAll<HTMLButtonElement>('[data-fblend]').forEach((btn) => {
      btn.addEventListener('click', () => {
        fin.blendMode = btn.dataset.fblend as typeof fin.blendMode;
        this.renderFinishInspector();
        this.scheduleRender();
      });
    });
    this.finishBodyEl.querySelector('#btn-tune-mimeo')?.addEventListener('click', () => {
      void this.openCoverInMimeographist();
    });
  }

  /* ==================== LIVE RENDER & DIRECT CANVAS HANDLES ==================== */

  private scheduleRender(fitAfter = false): void {
    if (this.renderScheduled) return;
    this.renderScheduled = true;
    requestAnimationFrame(() => {
      this.renderScheduled = false;
      void this.renderCover(fitAfter);
    });
  }

  private async renderCover(fitAfter = false): Promise<void> {
    const token = ++this.renderToken;
    const { width, height } = getDocDimensions(this.doc);
    this.artboardSurfaceEl.style.width = `${width}px`;
    this.artboardSurfaceEl.style.height = `${height}px`;

    const result = await buildCoverSvg(this.doc, {
      embedCustomFonts: false,
      usePhysicalUnits: false,
      rasterMaxDim: 900,
    });
    if (token !== this.renderToken) return;

    this.lastSvg = result.svg;
    this.artboardSvgHostEl.innerHTML = this.lastSvg;
    this.hudDimEl.textContent = `${width}×${height}`;
    this.hudCountEl.textContent = String(this.doc.clippings.length);
    this.hudFinishEl.textContent = this.doc.finish.enabled
      ? `${GENERATOR_MAP[this.doc.finish.payload.g]?.shortName ?? 'CUSTOM'} · ${this.doc.finish.payload.s}`
      : 'OFF';

    this.renderSelectionOverlay();
    if (fitAfter) {
      requestAnimationFrame(() => this.viewport.fit());
    }
  }

  private renderSelectionOverlay(): void {
    const { width, height } = getDocDimensions(this.doc);
    this.artboardOverlayEl.innerHTML = '';

    // Clipping drag & resize boxes (supports live Pasteboard parking outside the artboard!)
    const colors = resolveCoverColors(this.doc);
    for (const clip of this.doc.clippings) {
      const box = document.createElement('div');
      const isSel = this.selection?.kind === 'clipping' && this.selection.id === clip.id;
      const isOutsideArtboard =
        clip.x + clip.w <= 0.01 || clip.x >= 0.99 || clip.y + clip.h <= 0.01 || clip.y >= 0.99;
      box.className = `canvas-box${isSel ? ' selected' : ''}${isOutsideArtboard ? ' on-bench' : ''}`;
      box.style.left = `${clip.x * width}px`;
      box.style.top = `${clip.y * height}px`;
      box.style.width = `${clip.w * width}px`;
      box.style.height = `${clip.h * height}px`;

      let benchPreviewHtml = '';
      if (isOutsideArtboard) {
        if (clip.source.kind === 'procedural') {
          const previewSvg = buildProceduralPlateSvg({
            generatorId: clip.source.generatorId,
            seed: clip.source.seed,
            width: 200,
            height: 220,
            complexity: clip.source.complexity,
            density: clip.source.density,
            strokeWeight: clip.source.strokeWeight,
            primaryInk: colors.ink,
            spotInk: colors.spot,
            paper: colors.paper,
          });
          benchPreviewHtml = `<div class="canvas-box-bench-preview">${previewSvg}</div>`;
        } else {
          const srcUrl =
            clip.source.kind === 'archive'
              ? clip.source.thumbUrl || clip.source.url
              : clip.source.objectUrl;
          benchPreviewHtml = `<div class="canvas-box-bench-preview"><img src="${escapeAttr(srcUrl)}" crossorigin="anonymous" alt=""/></div>`;
        }
      }

      const tagPrefix = isOutsideArtboard ? 'BENCH' : 'PLATE';
      box.innerHTML = `${benchPreviewHtml}<span class="canvas-box-tag">${tagPrefix} · ${escapeHtml(clip.label.slice(0, 18))}</span><span class="resize-handle"></span>`;

      this.bindBoxDrag(box, {
        onSelect: () => {
          this.selection = { kind: 'clipping', id: clip.id };
          this.renderClippingInspector();
          this.renderSelectionOverlay();
        },
        onMove: (dxPx, dyPx) => {
          clip.lockedToLayout = false;
          clip.x = clampRange(clip.x + dxPx / width, -0.95, 1.45);
          clip.y = clampRange(clip.y + dyPx / height, -0.45, 1.15);
          this.scheduleRender();
        },
        onResize: (dxPx, dyPx) => {
          clip.lockedToLayout = false;
          clip.w = clampRange(clip.w + dxPx / width, 0.08, 1.4);
          clip.h = clampRange(clip.h + dyPx / height, 0.08, 1.4);
          this.scheduleRender();
        },
      });
      this.artboardOverlayEl.appendChild(box);
    }

    // Typography drag & width-resize boxes
    for (const tb of this.doc.texts) {
      if (!tb.text.trim()) continue;
      const b = getTextBlockBoundsPx(tb, width, height);
      const box = document.createElement('div');
      const isSel = this.selection?.kind === 'text' && this.selection.id === tb.id;
      box.className = `canvas-box${isSel ? ' selected' : ''}`;
      box.style.left = `${b.x}px`;
      box.style.top = `${b.y}px`;
      box.style.width = `${b.w}px`;
      box.style.height = `${b.h}px`;
      box.innerHTML = `<span class="canvas-box-tag">TYPE · ${tb.role.toUpperCase()}</span><span class="resize-handle"></span>`;

      this.bindBoxDrag(box, {
        onSelect: () => {
          this.selection = { kind: 'text', id: tb.id };
          this.renderTypographyInspector();
          this.renderSelectionOverlay();
        },
        onMove: (dxPx, dyPx) => {
          tb.lockedToLayout = false;
          tb.x = clampRange(tb.x + dxPx / width, 0, 0.92);
          tb.y = clampRange(tb.y + dyPx / height, 0, 0.95);
          this.scheduleRender();
        },
        onResize: (dxPx) => {
          tb.lockedToLayout = false;
          tb.w = clampRange(tb.w + dxPx / width, 0.14, 1);
          this.scheduleRender();
        },
      });
      this.artboardOverlayEl.appendChild(box);
    }
  }

  private bindBoxDrag(
    box: HTMLElement,
    handlers: {
      onSelect: () => void;
      onMove: (dxPx: number, dyPx: number) => void;
      onResize: (dxPx: number, dyPx: number) => void;
    }
  ): void {
    box.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      const isResize = (ev.target as HTMLElement).classList.contains('resize-handle');
      handlers.onSelect();

      let lastX = ev.clientX;
      let lastY = ev.clientY;

      const onMove = (me: PointerEvent) => {
        const zoom = this.viewport.getState().zoom || 1;
        const dx = (me.clientX - lastX) / zoom;
        const dy = (me.clientY - lastY) / zoom;
        lastX = me.clientX;
        lastY = me.clientY;
        if (isResize) handlers.onResize(dx, dy);
        else handlers.onMove(dx, dy);
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  /* ==================== BRUTALBENCH TWO-WAY HANDOFF ==================== */

  private async initBenchHandoff(): Promise<void> {
    const hashParams = parseBenchHashParams(window.location.hash);

    if (hashParams.tex) {
      const decoded = decodeStateFromHash(`#s=${hashParams.tex}`);
      if (decoded) {
        this.applyTexturePayload(decoded, 'MIMEOGRAPHIST LINK');
      }
    }

    if (hashParams.bench) {
      const asset = await getBenchAsset(hashParams.bench);
      if (asset) this.applyIncomingBenchAsset(asset);
    }

    subscribeBenchEvents((ev) => {
      if (ev.type !== 'asset-pushed' || !ev.id) return;
      if (ev.fromApp === 'bricoleur') return;
      if (ev.toApp && ev.toApp !== 'bricoleur') return;
      if (ev.sessionId && ev.sessionId !== this.sessionId) return;

      void getBenchAsset(ev.id).then((asset) => {
        if (!asset) return;
        this.applyIncomingBenchAsset(asset);
      });
    });

    void this.refreshBenchAssets();
  }

  private applyIncomingBenchAsset(asset: BenchAsset): void {
    if (asset.kind === 'texture-recipe' && asset.recipeHash) {
      const decoded = decodeStateFromHash(
        asset.recipeHash.startsWith('#s=') ? asset.recipeHash : `#s=${asset.recipeHash}`
      );
      if (decoded) {
        this.applyTexturePayload(decoded, asset.label);
        return;
      }
    }

    if (asset.blob) {
      const url = URL.createObjectURL(asset.blob);
      const slot = this.getNextClippingSlot();
      const clip: ClippingItem = {
        id: createBenchId('clip'),
        label: asset.label.slice(0, 28) || 'BENCH PLATE',
        source: { kind: 'bench', name: asset.label, objectUrl: url },
        ...slot,
        rotation: 0,
        flipX: false,
        flipY: false,
        cropShape: 'rect',
        cropPanX: 0,
        cropPanY: 0,
        cropZoom: 1,
        opacity: 1,
        blendMode: 'normal',
        frameBorder: false,
        lockedToLayout: this.doc.clippings.length === 0,
        treatment: createDefaultTreatment('ink-lift'),
      };
      this.doc.clippings.push(clip);
      this.selection = { kind: 'clipping', id: clip.id };
      this.renderClippingInspector();
      this.scheduleRender();
      showBenchToast(`IMPORTED BENCH PLATE: ${clip.label}`, { tone: 'signal' });
    }
  }

  private applyTexturePayload(payload: ShareableStatePayload, label: string): void {
    this.doc.finish.enabled = true;
    this.doc.finish.presetId = null;
    this.doc.finish.payload = payload;
    this.renderFinishInspector();
    this.scheduleRender();
    showBenchToast(`APPLIED LIVE MIMEOGRAPHIST TEXTURE: ${label.toUpperCase()}`, {
      tone: 'signal',
    });
  }

  private async openCoverInMimeographist(): Promise<void> {
    try {
      const previewBlob = await renderCoverPreviewBlobForBench(this.doc);
      const recipeHash = encodeStateToHash(this.doc.finish.payload);
      const rawS = recipeHash.startsWith('#s=') ? recipeHash.slice(3) : recipeHash;
      const title =
        this.doc.texts.find((t) => t.role === 'title')?.text.replace(/\s+/g, ' ').slice(0, 28) ||
        'BRICOLEUR COVER';

      const asset = await putBenchAsset({
        kind: 'cover-preview',
        fromApp: 'bricoleur',
        toApp: 'mimeographist',
        sessionId: this.sessionId,
        label: title,
        recipeHash,
        blob: previewBlob,
        mimeType: 'image/png',
      });

      const targetUrl = resolveSiblingUrl('mimeographist', {
        s: rawS,
        bench: asset.id,
        session: this.sessionId,
        from: 'bricoleur',
      });
      window.open(targetUrl, '_blank');
      showBenchToast('OPENED COVER IN MIMEOGRAPHIST ↗', { tone: 'signal' });
    } catch {
      showBenchToast('COULD NOT PREPARE COVER PREVIEW FOR MIMEOGRAPHIST', { tone: 'warn' });
    }
  }

  private async sendClippingToMimeographist(clip: ClippingItem): Promise<void> {
    try {
      let blob: Blob;
      if (clip.source.kind === 'procedural') {
        const colors = resolveCoverColors(this.doc);
        const svg = buildProceduralPlateSvg({
          generatorId: clip.source.generatorId,
          seed: clip.source.seed,
          width: 800,
          height: 1000,
          complexity: clip.source.complexity,
          density: clip.source.density,
          strokeWeight: clip.source.strokeWeight,
          primaryInk: '#000000',
          spotInk: '#333333',
          paper: colors.paper,
        });
        blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      } else {
        const url = clip.source.kind === 'archive' ? clip.source.url : clip.source.objectUrl;
        const img = await loadCorsSafeImage(url);
        blob = await imageElementToPngBlob(img, 1000);
      }

      const asset = await putBenchAsset({
        kind: 'plate-image',
        fromApp: 'bricoleur',
        toApp: 'mimeographist',
        sessionId: this.sessionId,
        label: clip.label,
        blob,
        mimeType: blob.type,
      });

      const targetUrl = resolveSiblingUrl('mimeographist', {
        bench: asset.id,
        session: this.sessionId,
        from: 'bricoleur',
      });
      window.open(targetUrl, '_blank');
      showBenchToast(`SENT "${clip.label}" TO MIMEOGRAPHIST DENSITY ENGINE ↗`, { tone: 'signal' });
    } catch {
      showBenchToast('COULD NOT SEND PLATE TO MIMEOGRAPHIST (CORS ERROR)', { tone: 'warn' });
    }
  }
}

function clampRange(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
