import {
  type BenchAsset,
  type BenchAssetMeta,
  type StudioBusController,
  clearBenchAssets,
  createBenchId,
  createStudioBusController,
  deleteBenchAsset,
  getBenchAsset,
  listBenchAssetMeta,
  openOrFocusStudioWindow,
} from 'brutalbench/bus';
import { copyTextToClipboard, downloadBlob, downloadTextFile } from 'brutalbench/io';
import { getBenchBrandLockup } from 'brutalbench/mascots';
import {
  type BenchPaletteSpec,
  getBenchPalette,
  publishSwatchesAsBenchPalette,
  subscribeBenchPalettes,
} from 'brutalbench/palettes';
import { type BenchPaletteEditorHandle, mountBenchPaletteEditor } from 'brutalbench/palette-editor';
import { bindStudioShortcuts } from 'brutalbench/shortcuts';
import { mountBrandSwitcher } from 'brutalbench/switcher';
import { getBenchTheme, initBenchTheme, setBenchTheme } from 'brutalbench/theme';
import { attachDropzoneScrim, showBenchToast } from 'brutalbench/toast';
import { createViewportController, ViewportController } from 'brutalbench/viewport';
import { randomSeedString } from 'mimeographist/core';
import {
  getCorsRelayUrl,
  hasCorsRelay,
  loadCorsSafeImage,
  resolveFetchableImageUrl,
  searchAicPublicDomain,
  searchForageCorpus,
  setCorsRelayUrl,
  SHUFFLE_SEEDS,
} from '../archive/clients';
import { CURATED_PACKS, CURATED_PLATES } from '../archive/curatedPacks';
import { creditFromSpecimen, formatCreditLine, formatCreditsText, withCredits } from '../engine/credits';
import {
  buildCollageSvg,
  collectCollageCredits,
  type CollagePlateSource,
  getCollageSize,
  rasterizeCollage,
} from '../engine/collage';
import {
  exportPreparedPlatePayload,
  extractSpecimenPalette,
  fitCropRectToAspect,
  getAspectRatioNumber,
  getOrientedDimensions,
  renderOrientedSourceCanvas,
  renderPreparedPlatePreview,
  resolvePrepColors,
} from '../engine/plateLab';
import {
  getCachedBlobUrl,
  hydrateBoardBlobs,
  loadBoardDoc,
  parseAndHydratePortableBoard,
  pruneUnusedBlobs,
  putLocalBlob,
  resolveLocalBlobUrl,
  saveBoardDoc,
  serializeBoardToPortableJson,
} from '../store/boardDb';
import {
  ArchivePlateResult,
  BoardDocument,
  BoardItem,
  clonePrep,
  COLLAGE_SIZES,
  type CollageBlend,
  type CollageDocument,
  type CollageLayer,
  type CollageSizeId,
  createDefaultCollage,
  createDefaultPrep,
  CropAspectId,
  ForageCorpus,
  InkToneChoice,
  LabBackdropMode,
  NoteCard,
  OrientationFilter,
  PlateTreatmentMode,
  SpecimenCard,
  SwatchCard,
  TraceSmoothing,
  WorkspaceMode,
} from '../types';

type DrawerTab = 'forage' | 'curated' | 'relay' | 'bus';
type SectionId = 'sec1' | 'sec2' | 'sec3' | 'sec4';

const COLLAGE_PAPERS: [string, string][] = [
  ['none', 'NONE'],
  ['#ebe7df', 'CREAM'],
  ['#ffffff', 'WHITE'],
  ['#e6d3a8', 'MANILA'],
  ['#d6d2c8', 'NEWSPRINT'],
  ['#0b0b0a', 'BLACK'],
];

const BOARD_W = 1920;
const BOARD_H = 1280;

const FORAGE_SUBJECT_CHIPS = [
  'engraving',
  'woodcut',
  'diagram',
  'anatomy',
  'botanical',
  'architecture',
  'celestial',
  'map',
  'alchemy',
  'entomology',
  'machine',
  'serpent',
];

function createStarterBoard(): BoardDocument {
  const picks = [CURATED_PLATES[0], CURATED_PLATES[3], CURATED_PLATES[10]].filter(Boolean);
  const items: BoardItem[] = picks.map((p, i) => ({
    kind: 'specimen',
    id: `spec-seed-${i + 1}`,
    label: p.title.toUpperCase().slice(0, 32),
    tags: p.pack ? [p.pack] : [],
    x: 90 + i * 420,
    y: 110 + (i % 2) * 48,
    w: 360,
    h: 450,
    zIndex: i + 1,
    naturalW: 800,
    naturalH: 1000,
    source: {
      kind: 'archive',
      url: p.url,
      thumbUrl: p.thumbUrl,
      attribution: `${p.creator}${p.date ? ` (${p.date})` : ''}`,
      archiveUrl: p.archiveUrl,
      provider: 'curated',
      license: p.license,
    },
    prep: createDefaultPrep(i === 1 ? 'ink-lift' : 'original'),
    showPrepped: i === 1,
    createdAt: Date.now() - (3 - i) * 1000,
  }));

  items.push({
    kind: 'note',
    id: 'note-seed-1',
    label: 'BENCH NOTES // 01',
    body:
      'MAGPIE WORKFLOW:\n• FORAGE BELOW OR PASTE (CTRL+V)\n• DBL-CLICK ANY PLATE → PLATE LAB\n• KNOCK OUT PAPER WITH INK LIFT\n• PUSH → TESSELATOR OR MIMEO ↗',
    x: 1370,
    y: 120,
    w: 360,
    h: 210,
    zIndex: 10,
    accent: 'signal',
    createdAt: Date.now(),
  });

  return {
    v: 2,
    name: 'ARCHIVE BOARD 01',
    items,
    activeSpecimenId: items[0]?.id ?? null,
  };
}

export class BricoleurStudio {
  private root: HTMLElement;
  private doc: BoardDocument = createStarterBoard();
  private mode: WorkspaceMode = 'pinboard';
  private selectedId: string | null = this.doc.activeSpecimenId;
  private busController!: StudioBusController;

  // Plate Lab state
  private cropMode = false;
  private splitCompare = false;
  private splitPct = 50;
  private labBackdrop: LabBackdropMode = 'checker';
  private labDocSize = { width: 720, height: 900 };

  // Collage state
  private collageSel: string | null = null;

  // Pull-up foraging drawer state
  private stripMode: 'collapsed' | 'strip' | 'expanded' = 'strip';
  private drawerTab: DrawerTab = 'curated';
  private activePackId = 'all';
  private forageCorpus: ForageCorpus = 'ia-books';
  private forageQuery = 'serpent';
  private forageOrientation: OrientationFilter = 'all';
  private forageSmartExpand = true;
  private activeBookFilter: { title: string; query: string } | null = null;
  private forageResults: ArchivePlateResult[] = [];
  private forageLoading = false;
  private forageLoadingMore = false;
  private forageError = '';
  private forageHasMore = false;
  private forageNextOffset = 0;
  private forageNextPage = 1;
  private forageTotalHits: number | undefined = undefined;
  private aicQuery = 'engraving';
  private aicResults: ArchivePlateResult[] = [];
  private aicLoading = false;
  private aicError = '';
  private benchAssets: BenchAssetMeta[] = [];

  // UI & persistence state
  private theme: 'dark' | 'light' = 'dark';
  private pngScale = 2;
  private saveState: 'saved' | 'saving' = 'saved';
  private saveTimer: number | null = null;
  private paletteHost: HTMLElement | null = null;
  private paletteEditor: BenchPaletteEditorHandle | null = null;
  private paletteTarget: { spec: SpecimenCard; commit: (fit?: boolean) => void } | null = null;
  private openSections: Record<SectionId, boolean> = {
    sec1: true,
    sec2: true,
    sec3: true,
    sec4: true,
  };
  private stageRenderToken = 0;
  private viewport!: ViewportController;

  // Cached DOM refs
  private toolbarEl!: HTMLElement;
  private stageEl!: HTMLElement;
  private surfaceEl!: HTMLElement;
  private proofStripEl!: HTMLElement;
  private inspectorEl!: HTMLElement;
  private zoomReadoutEl!: HTMLElement;
  private hudLeftEl!: HTMLElement;
  private hudRightEl!: HTMLElement;
  private pngScaleBtnEl!: HTMLButtonElement;
  private fileInputEl!: HTMLInputElement;
  private jsonInputEl!: HTMLInputElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.theme = getBenchTheme();

    this.mountShell();
    this.bindGlobalEvents();

    initBenchTheme((next) => {
      this.theme = next;
      this.renderToolbar();
    });

    subscribeBenchPalettes(() => {
      if (this.mode === 'lab') {
        this.renderInspector();
        void this.renderStage(false);
      }
    });

    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    const saved = await loadBoardDoc();
    if (saved && saved.items.length > 0) {
      this.doc = saved;
      await hydrateBoardBlobs(this.doc);
      this.selectedId =
        this.doc.activeSpecimenId ?? this.doc.items[0]?.id ?? null;
    }

    this.renderAll(true);
    void this.initBenchHandoff();
  }

  private mountShell(): void {
    const brandLockup = getBenchBrandLockup('bricoleur');
    this.root.innerHTML = `
      <div class="studio">
        <header class="topbar">
          <div class="brand" id="brand-launcher">
            ${brandLockup?.mascot ?? ''}
            ${brandLockup?.wordmark ?? ''}
          </div>
          <nav class="mode-tabs" id="mode-tabs">
            <button class="mode-tab active" data-mode="pinboard" title="Spatial foraging &amp; reference board (1)">
              <span class="code">01</span>
              <span>PINBOARD</span>
            </button>
            <button class="mode-tab" data-mode="lab" title="Crop, levels, Ink Lift &amp; MIMEO vector plate prep (2)">
              <span class="code">02</span>
              <span>PLATE LAB</span>
            </button>
            <button class="mode-tab" data-mode="collage" title="Compose prepared plates on a sized artboard (3)">
              <span class="code">03</span>
              <span>COLLAGE</span>
            </button>
          </nav>
          <div class="export-actions">
            <button class="btn" id="btn-save-json" title="Save portable .bricoleur.json board">JSON</button>
            <button class="btn btn-primary" id="btn-push-tessel" title="Push active prepared plate live to TESSELATOR">PUSH → TESSEL</button>
            <div class="png-split">
              <button class="btn" id="btn-dl-png" title="Download prepared plate .PNG">.PNG</button>
              <button class="btn btn-dpi" id="btn-png-scale" title="Cycle PNG export scale (1× / 2× / 4×)">2×</button>
            </div>
            <button class="btn" id="btn-dl-svg" title="Download prepared plate .SVG">.SVG</button>
          </div>
        </header>

        <main class="workspace">
          <section class="stage-column">
            <div class="stage-toolbar" id="stage-toolbar"></div>

            <div class="viewport" id="viewport">
              <div class="stage-surface mode-pinboard" id="stage-surface"></div>
              <div class="viewport-zoom-controls">
                <button class="zoom-btn" id="zoom-out" title="Zoom out">−</button>
                <button class="zoom-btn" id="zoom-fit" title="Fit to viewport (0)">FIT</button>
                <button class="zoom-btn" id="zoom-in" title="Zoom in">+</button>
                <button class="zoom-btn" id="zoom-readout" title="Reset 100%">70%</button>
              </div>
            </div>

            <section class="proof-strip" id="proof-strip" aria-label="Pull-up Foraging Drawer"></section>

            <footer class="hud-bar">
              <div id="hud-left">PINBOARD</div>
              <div id="hud-right">SAVED LOCAL · DROP FILES OR PASTE (CTRL+V)</div>
            </footer>
          </section>

          <aside class="inspector" id="inspector"></aside>
        </main>

        <input type="file" id="file-upload-img" accept="image/*,.svg" multiple style="display:none" />
        <input type="file" id="file-load-json" accept=".json,application/json" style="display:none" />
      </div>
    `;

    const brandEl = this.root.querySelector<HTMLElement>('#brand-launcher');
    if (brandEl) {
      mountBrandSwitcher(brandEl, { currentApp: 'bricoleur' });
    }

    this.toolbarEl = this.q('#stage-toolbar');
    this.stageEl = this.q('#viewport');
    this.surfaceEl = this.q('#stage-surface');
    this.proofStripEl = this.q('#proof-strip');
    this.inspectorEl = this.q('#inspector');
    this.zoomReadoutEl = this.q('#zoom-readout');
    this.hudLeftEl = this.q('#hud-left');
    this.hudRightEl = this.q('#hud-right');
    this.pngScaleBtnEl = this.q('#btn-png-scale') as HTMLButtonElement;
    this.fileInputEl = this.q('#file-upload-img') as HTMLInputElement;
    this.jsonInputEl = this.q('#file-load-json') as HTMLInputElement;

    this.viewport = createViewportController({
      stageEl: this.stageEl,
      surfaceEl: this.surfaceEl,
      getDocSize: () => {
        if (this.mode === 'pinboard') return { width: BOARD_W, height: BOARD_H };
        if (this.mode === 'collage') {
          const sz = getCollageSize(this.collage);
          return { width: sz.w, height: sz.h };
        }
        return { width: this.labDocSize.width, height: this.labDocSize.height };
      },
      onChange: (st) => {
        this.zoomReadoutEl.textContent = `${Math.round(st.zoom * 100)}%`;
        // Lets on-canvas handles stay a constant screen size at any zoom
        this.surfaceEl.style.setProperty('--inv-zoom', String(1 / Math.max(0.05, st.zoom)));
      },
      canStartPan: (ev) => {
        const target = ev.target as HTMLElement | null;
        return (
          !target?.closest('.board-card') &&
          !target?.closest('.collage-layer') &&
          !target?.closest('.crop-box') &&
          !target?.closest('.lab-split-line') &&
          !target?.closest('.viewport-zoom-controls')
        );
      },
    });
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`Missing DOM element ${sel}`);
    return el;
  }

  private bindGlobalEvents(): void {
    // Topbar mode switching
    this.root.querySelectorAll<HTMLButtonElement>('#mode-tabs .mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.mode as WorkspaceMode;
        this.setMode(next);
      });
    });

    // Topbar export & push
    this.q('#btn-save-json').addEventListener('click', () => void this.exportBoardJson());
    this.q('#btn-push-tessel').addEventListener('click', () => void this.pushActiveToTesselator(false));
    this.q('#btn-dl-png').addEventListener('click', () => void this.downloadActivePlate('png'));
    this.q('#btn-dl-svg').addEventListener('click', () => void this.downloadActivePlate('svg'));
    this.pngScaleBtnEl.addEventListener('click', () => {
      this.pngScale = this.pngScale === 1 ? 2 : this.pngScale === 2 ? 4 : 1;
      this.pngScaleBtnEl.textContent = `${this.pngScale}×`;
    });

    // Zoom controls
    this.q('#zoom-out').addEventListener('click', () => this.viewport.zoomBy(0.84));
    this.q('#zoom-in').addEventListener('click', () => this.viewport.zoomBy(1.18));
    this.q('#zoom-fit').addEventListener('click', () => this.viewport.fit());
    this.zoomReadoutEl.addEventListener('click', () => this.viewport.setZoom(1));

    // Click bare viewport to deselect in pinboard mode
    this.stageEl.addEventListener('pointerdown', (ev) => {
      if (
        this.mode === 'collage' &&
        ev.button === 0 &&
        this.collageSel !== null &&
        (ev.target === this.stageEl || (ev.target as HTMLElement).classList.contains('collage-board'))
      ) {
        this.selectCollageLayer(null);
        return;
      }
      if (this.mode === 'pinboard' && ev.target === this.stageEl && ev.button === 0) {
        if (this.selectedId !== null) {
          this.selectedId = null;
          this.renderStageSelectionState();
          this.renderInspector();
          this.renderToolbar();
        }
      }
    });

    // File inputs
    this.fileInputEl.addEventListener('change', () => {
      if (this.fileInputEl.files) void this.handleImageFiles(this.fileInputEl.files);
      this.fileInputEl.value = '';
    });

    this.jsonInputEl.addEventListener('change', async () => {
      const file = this.jsonInputEl.files?.[0];
      this.jsonInputEl.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const loaded = await parseAndHydratePortableBoard(text);
        this.doc = loaded;
        this.selectedId = this.doc.activeSpecimenId ?? this.doc.items[0]?.id ?? null;
        this.schedulePersist();
        this.renderAll(true);
        showBenchToast(`LOADED BOARD: ${file.name.toUpperCase()}`, { tone: 'signal' });
      } catch {
        showBenchToast('INVALID .BRICOLEUR.JSON BOARD FILE', { tone: 'warn' });
      }
    });

    // Full-viewport drag & drop
    attachDropzoneScrim(document.body, {
      title: 'DROP IMAGES OR .BRICOLEUR.JSON BOARD',
      subtitle: 'PNG / JPG / WEBP / SVG  ·  INSTANT PIN OR PLATE LAB',
      onFiles: (files) => void this.handleDroppedFiles(files),
    });

    // Clipboard paste (Ctrl+V)
    window.addEventListener('paste', (ev) => {
      const active = document.activeElement;
      const inTextInput =
        active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;

      const items = ev.clipboardData?.items;
      if (!items) return;
      let pastedImg = false;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            void this.addBlobSpecimen(file, `CLIPBOARD ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
            pastedImg = true;
          }
        }
      }
      if (pastedImg) {
        ev.preventDefault();
        return;
      }

      if (!inTextInput) {
        const txt = ev.clipboardData?.getData('text/plain')?.trim();
        if (txt && /^https?:\/\/.+\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(txt)) {
          ev.preventDefault();
          void this.addUrlSpecimen(txt);
        }
      }
    });

    // Keyboard shortcuts
    bindStudioShortcuts((ev) => {
      if (ev.key === 'Escape') {
        if (this.stripMode === 'expanded') {
          this.setStripMode('strip');
          return;
        }
        if (this.mode === 'lab' && this.cropMode) {
          this.cropMode = false;
          this.renderToolbar();
          void this.renderStage();
          this.renderInspector();
          return;
        }
      }

      if (this.mode === 'collage' && this.handleCollageKey(ev)) return;

      if (ev.key === '1') {
        this.setMode('pinboard');
      } else if (ev.key === '2') {
        this.setMode('lab');
      } else if (ev.key === '3') {
        this.setMode('collage');
      } else if (ev.key === 'a' || ev.key === 'A') {
        this.setStripMode(this.stripMode === 'expanded' ? 'strip' : 'expanded');
      } else if (ev.key === '0') {
        this.viewport.fit();
      } else if ((ev.key === 'k' || ev.key === 'K') && this.mode === 'lab') {
        this.cropMode = !this.cropMode;
        if (this.cropMode) this.splitCompare = false;
        this.renderToolbar();
        void this.renderStage();
        this.renderInspector();
      } else if ((ev.key === 'b' || ev.key === 'B') && this.mode === 'lab') {
        this.splitCompare = !this.splitCompare;
        if (this.splitCompare) this.cropMode = false;
        this.renderToolbar();
        void this.renderStage();
      } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && this.mode === 'pinboard') {
        if (this.selectedId) {
          this.removeBoardItem(this.selectedId);
        }
      }
    });

    window.addEventListener('resize', () => this.viewport.fit());
  }

  /* ==================== MODE & SELECTION HELPERS ==================== */

  private setMode(next: WorkspaceMode): void {
    if (next === 'lab') {
      const spec = this.getActiveSpecimen();
      if (spec) {
        this.doc.activeSpecimenId = spec.id;
        this.selectedId = spec.id;
      }
    }
    this.mode = next;
    this.cropMode = false;
    this.root.querySelectorAll<HTMLButtonElement>('#mode-tabs .mode-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === next);
    });
    this.renderAll(true);
  }

  private getSelectedItem(): BoardItem | null {
    if (!this.selectedId) return null;
    return this.doc.items.find((it) => it.id === this.selectedId) ?? null;
  }

  private getActiveSpecimen(): SpecimenCard | null {
    const sel = this.getSelectedItem();
    if (sel?.kind === 'specimen') return sel;
    if (this.doc.activeSpecimenId) {
      const active = this.doc.items.find(
        (it): it is SpecimenCard => it.kind === 'specimen' && it.id === this.doc.activeSpecimenId
      );
      if (active) return active;
    }
    return this.doc.items.find((it): it is SpecimenCard => it.kind === 'specimen') ?? null;
  }

  private getNextZIndex(): number {
    return this.doc.items.reduce((m, it) => Math.max(m, it.zIndex), 0) + 1;
  }

  private selectItem(id: string | null): void {
    this.selectedId = id;
    const item = this.getSelectedItem();
    if (item?.kind === 'specimen') {
      this.doc.activeSpecimenId = item.id;
    }
    this.renderStageSelectionState();
    this.renderToolbar();
    this.renderInspector();
    this.updateHud();
  }

  private schedulePersist(): void {
    this.saveState = 'saving';
    this.updateHud();
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void saveBoardDoc(this.doc).then(() => {
        this.saveState = 'saved';
        this.updateHud();
      });
    }, 280);
  }

  private renderAll(fitViewport = false): void {
    this.renderToolbar();
    this.renderDrawer();
    this.renderInspector();
    void this.renderStage(fitViewport);
    this.updateHud();
  }

  /* ==================== STAGE TOOLBAR ==================== */

  private renderToolbar(): void {
    const activeSpec = this.getActiveSpecimen();
    const hasSpec = Boolean(activeSpec);
    const themeLabel = this.theme === 'light' ? '◐ DARK' : '◐ LIGHT';

    if (this.mode === 'pinboard') {
      this.toolbarEl.innerHTML = `
        <div class="stage-toolbar-left">
          <button class="tool-btn" id="tb-upload" title="Upload local images (PNG/JPG/WEBP/SVG)">+ UPLOAD ↑</button>
          <button class="tool-btn" id="tb-note" title="Add darkroom index note card">+ NOTE</button>
          <button class="tool-btn" id="tb-tidy" title="Arrange board items into clean contact-sheet rows">AUTO-TIDY</button>
          <button class="tool-btn" id="tb-load-json" title="Load .bricoleur.json board">LOAD ↑</button>
          <button class="tool-btn" id="tb-reset-board" title="Reset board to starter archival specimens">RESET</button>
        </div>
        <div class="stage-toolbar-right">
          <button class="tool-btn signal" id="tb-open-lab" ${hasSpec ? '' : 'disabled'} title="Open selected specimen in Plate Lab (2)">PREP IN LAB →</button>
          <button class="tool-btn" id="tb-add-collage" ${hasSpec ? '' : 'disabled'} title="Place the selected plate on the collage artboard (3)">+ COLLAGE</button>
          <button class="tool-btn" id="tb-open-tessel" ${hasSpec ? '' : 'disabled'} title="Push active plate &amp; open TESSELATOR">TESSEL ↗</button>
          <button class="tool-btn" id="tb-open-mimeo" ${hasSpec ? '' : 'disabled'} title="Send active plate to MIMEOGRAPHIST density engine">MIMEO ↗</button>
          <button class="tool-btn" id="tb-theme" title="Toggle Darkroom / Paper Light UI">${themeLabel}</button>
        </div>
      `;

      this.q('#tb-upload').addEventListener('click', () => this.fileInputEl.click());
      this.q('#tb-note').addEventListener('click', () => this.addNoteCard());
      this.q('#tb-tidy').addEventListener('click', () => this.autoTidyBoard());
      this.q('#tb-load-json').addEventListener('click', () => this.jsonInputEl.click());
      this.q('#tb-reset-board').addEventListener('click', () => {
        if (!window.confirm('Reset pinboard to the 3 starter archival specimens?')) return;
        this.doc = createStarterBoard();
        this.selectedId = this.doc.activeSpecimenId;
        void pruneUnusedBlobs(this.doc);
        this.schedulePersist();
        this.renderAll(true);
        showBenchToast('PINBOARD RESET');
      });
      this.q('#tb-open-lab').addEventListener('click', () => this.setMode('lab'));
      this.q('#tb-add-collage').addEventListener('click', () => {
        const spec = this.getActiveSpecimen();
        if (spec) this.addSpecimenToCollage(spec, true);
      });
    } else if (this.mode === 'collage') {
      const sel = this.getCollageLayer();
      this.toolbarEl.innerHTML = `
        <div class="stage-toolbar-left">
          <button class="tool-btn" id="tb-back-board" title="Return to spatial pinboard (1)">← PINBOARD</button>
          <button class="tool-btn" id="tb-col-lab" ${sel ? '' : 'disabled'} title="Edit the selected layer's plate in Plate Lab">EDIT PLATE →</button>
          <button class="tool-btn" id="tb-col-clear" ${this.collage.layers.length ? '' : 'disabled'} title="Remove every layer from the artboard">CLEAR</button>
        </div>
        <div class="stage-toolbar-right">
          <button class="tool-btn signal" id="tb-open-tessel" title="Send the collage to TESSELATOR as one plate">TESSEL ↗</button>
          <button class="tool-btn" id="tb-open-mimeo" title="Send the collage to MIMEOGRAPHIST for print decay">MIMEO ↗</button>
          <button class="tool-btn" id="tb-theme" title="Toggle Darkroom / Paper Light UI">${themeLabel}</button>
        </div>
      `;
      this.q('#tb-back-board').addEventListener('click', () => this.setMode('pinboard'));
      this.q('#tb-col-lab').addEventListener('click', () => this.editCollageLayerPlate());
      this.q('#tb-col-clear').addEventListener('click', () => {
        if (!window.confirm('Remove every layer from the collage? Board plates stay.')) return;
        this.collage.layers = [];
        this.collageSel = null;
        this.schedulePersist();
        this.renderAll();
      });
    } else {
      const bgLabels: Record<LabBackdropMode, string> = {
        checker: 'BG: ALPHA',
        dark: 'BG: DARK',
        paper: 'BG: PAPER',
      };
      this.toolbarEl.innerHTML = `
        <div class="stage-toolbar-left">
          <button class="tool-btn" id="tb-back-board" title="Return to spatial pinboard (1)">← PINBOARD</button>
          <button class="tool-btn${this.cropMode ? ' active' : ''}" id="tb-crop" ${hasSpec ? '' : 'disabled'} title="Toggle interactive crop frame (K)">CROP [K]</button>
          <button class="tool-btn${this.splitCompare ? ' active' : ''}" id="tb-split" ${hasSpec ? '' : 'disabled'} title="Compare Raw vs Prepared plate (B)">COMPARE [B]</button>
          <button class="tool-btn" id="tb-backdrop" title="Cycle preview backdrop (Alpha Checker / Dark / Paper)">${bgLabels[this.labBackdrop]}</button>
          <button class="tool-btn" id="tb-reset-prep" ${hasSpec ? '' : 'disabled'} title="Reset crop, levels, and treatment">RESET PREP</button>
        </div>
        <div class="stage-toolbar-right">
          <button class="tool-btn signal" id="tb-open-tessel" ${hasSpec ? '' : 'disabled'} title="Push prepared plate &amp; open TESSELATOR">TESSEL ↗</button>
          <button class="tool-btn" id="tb-open-mimeo" ${hasSpec ? '' : 'disabled'} title="Send prepared plate to MIMEOGRAPHIST (round-trip)">MIMEO ↗</button>
          <button class="tool-btn" id="tb-theme" title="Toggle Darkroom / Paper Light UI">${themeLabel}</button>
        </div>
      `;

      this.q('#tb-back-board').addEventListener('click', () => this.setMode('pinboard'));
      this.q('#tb-crop').addEventListener('click', () => {
        this.cropMode = !this.cropMode;
        if (this.cropMode) this.splitCompare = false;
        this.renderToolbar();
        void this.renderStage(true);
        this.renderInspector();
      });
      this.q('#tb-split').addEventListener('click', () => {
        this.splitCompare = !this.splitCompare;
        if (this.splitCompare) this.cropMode = false;
        this.renderToolbar();
        void this.renderStage();
      });
      this.q('#tb-backdrop').addEventListener('click', () => {
        this.labBackdrop =
          this.labBackdrop === 'checker' ? 'dark' : this.labBackdrop === 'dark' ? 'paper' : 'checker';
        this.renderToolbar();
        void this.renderStage();
      });
      this.q('#tb-reset-prep').addEventListener('click', () => {
        if (!activeSpec) return;
        activeSpec.prep = createDefaultPrep('ink-lift');
        this.cropMode = false;
        this.schedulePersist();
        this.renderInspector();
        void this.renderStage(true);
        showBenchToast('RESET PLATE PREP');
      });
    }

    this.q('#tb-open-tessel').addEventListener('click', () => void this.pushActiveToTesselator(true));
    this.q('#tb-open-mimeo').addEventListener('click', () => void this.sendActiveToMimeographist());
    this.q('#tb-theme').addEventListener('click', () => {
      this.theme = setBenchTheme(this.theme === 'dark' ? 'light' : 'dark', true);
      this.renderToolbar();
    });
  }

  /* ==================== STAGE RENDERING ==================== */

  private async resolveSpecimenImageUrl(spec: SpecimenCard): Promise<string | null> {
    if (spec.source.kind === 'archive') {
      return resolveFetchableImageUrl(spec.source.url);
    }
    return (await resolveLocalBlobUrl(spec.source.blobId)) ?? getCachedBlobUrl(spec.source.blobId);
  }

  private async loadSpecimenImage(spec: SpecimenCard): Promise<HTMLImageElement> {
    const url = await this.resolveSpecimenImageUrl(spec);
    if (!url) throw new Error('Missing specimen source URL');
    const img = await loadCorsSafeImage(url);
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      spec.naturalW = img.naturalWidth;
      spec.naturalH = img.naturalHeight;
    }
    return img;
  }

  private async renderStage(fitAfter = false): Promise<void> {
    const token = ++this.stageRenderToken;
    this.surfaceEl.className = `stage-surface mode-${this.mode}`;

    if (this.mode === 'pinboard') {
      this.renderPinboardStage(token);
      if (fitAfter) requestAnimationFrame(() => this.viewport.fit());
      return;
    }

    if (this.mode === 'collage') {
      this.renderCollageStage(token);
      if (fitAfter) requestAnimationFrame(() => this.viewport.fit());
      return;
    }

    await this.renderPlateLabStage(token, fitAfter);
  }

  private renderPinboardStage(token: number): void {
    this.surfaceEl.style.width = `${BOARD_W}px`;
    this.surfaceEl.style.height = `${BOARD_H}px`;
    this.surfaceEl.innerHTML = `
      <div class="mat-corner tl">BRICOLEUR // CUTTING MAT · ${BOARD_W}×${BOARD_H}</div>
      <div class="mat-corner br">DBL-CLICK PLATE → LAB · SPACE/BG DRAG TO PAN</div>
    `;

    const sorted = [...this.doc.items].sort((a, b) => a.zIndex - b.zIndex);

    for (const item of sorted) {
      const card = document.createElement('div');
      card.className = `board-card${item.id === this.selectedId ? ' selected' : ''}`;
      card.dataset.itemId = item.id;
      card.style.left = `${item.x}px`;
      card.style.top = `${item.y}px`;
      card.style.width = `${item.w}px`;
      card.style.height = `${item.h}px`;
      card.style.zIndex = String(item.zIndex);

      if (item.kind === 'specimen') {
        const modeTag =
          item.prep.mode === 'ink-lift'
            ? 'INK LIFT'
            : item.prep.mode === 'duotone'
              ? 'DUOTONE'
              : item.prep.mode === 'mimeo-vec'
                ? 'MIMEO VEC'
                : item.prep.mode === 'trace'
                  ? 'TRACE'
                  : 'RAW';
        const showAlpha =
          item.showPrepped && hasTransparentPaper(item.prep.mode);
        const alphaClass = showAlpha
          ? isHexLight(resolvePrepColors(item.prep).ink)
            ? ' checker-bg-dark'
            : ' checker-bg'
          : '';
        const subText =
          item.source.kind === 'archive'
            ? item.source.attribution
            : item.source.kind === 'bench'
              ? `FROM ${item.source.fromApp.toUpperCase()}`
              : item.source.name;

        card.innerHTML = `
          <div class="card-head">
            <span class="card-title">${escapeHtml(item.label)}</span>
            <div class="card-badges">
              <span class="card-badge${item.showPrepped ? ' signal' : ''}">${item.showPrepped ? modeTag : 'RAW'}</span>
              <button type="button" class="card-lab-btn" data-open-lab="${item.id}" title="Open in Plate Lab">LAB →</button>
            </div>
          </div>
          <div class="specimen-body${alphaClass}">
            <img alt="${escapeAttr(item.label)}" />
          </div>
          <div class="specimen-foot">
            <span>${escapeHtml(subText)}</span>
            <span>${item.naturalW}×${item.naturalH}</span>
          </div>
          <div class="resize-handle" title="Drag to resize"></div>
        `;

        const imgEl = card.querySelector<HTMLImageElement>('img')!;
        void this.populateSpecimenCardImg(item, imgEl, token);

        card.querySelector<HTMLButtonElement>('[data-open-lab]')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.selectItem(item.id);
          this.setMode('lab');
        });

        card.addEventListener('dblclick', (ev) => {
          ev.stopPropagation();
          this.selectItem(item.id);
          this.setMode('lab');
        });
      } else if (item.kind === 'note') {
        card.classList.add('note-card', `accent-${item.accent}`);
        card.innerHTML = `
          <div class="card-head">
            <span class="card-title">${escapeHtml(item.label)}</span>
            <span class="card-badge">NOTE</span>
          </div>
          <div class="note-body">${escapeHtml(item.body)}</div>
          <div class="resize-handle" title="Drag to resize"></div>
        `;
      } else {
        card.innerHTML = `
          <div class="card-head">
            <span class="card-title">${escapeHtml(item.label)}</span>
            <span class="card-badge">PALETTE</span>
          </div>
          <div class="swatch-grid">
            ${item.colors
              .map(
                (hex) => `
              <div class="swatch-chip" data-copy-hex="${escapeAttr(hex)}" style="background:${escapeAttr(hex)}" title="Click to copy ${escapeAttr(hex)}">
                <span class="swatch-hex">${escapeHtml(hex)}</span>
              </div>`
              )
              .join('')}
          </div>
          <div class="resize-handle" title="Drag to resize"></div>
        `;
        card.querySelectorAll<HTMLElement>('[data-copy-hex]').forEach((chip) => {
          chip.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const hex = chip.dataset.copyHex || '';
            void copyTextToClipboard(hex).then((ok) =>
              showBenchToast(ok ? `COPIED ${hex}` : 'COPY FAILED')
            );
          });
        });
      }

      this.bindCardDrag(card, item);
      this.surfaceEl.appendChild(card);
    }
  }

  private async populateSpecimenCardImg(
    spec: SpecimenCard,
    imgEl: HTMLImageElement,
    token: number
  ): Promise<void> {
    try {
      // Fast initial raw thumb if archive and raw preview
      if (!spec.showPrepped && spec.source.kind === 'archive' && spec.source.thumbUrl) {
        imgEl.src = resolveFetchableImageUrl(spec.source.thumbUrl);
      }
      const loaded = await this.loadSpecimenImage(spec);
      if (token !== this.stageRenderToken) return;
      if (spec.showPrepped) {
        const res = renderPreparedPlatePreview(loaded, spec.prep, spec.label, 640);
        if (token !== this.stageRenderToken) return;
        imgEl.src = res.dataUrl;
      } else {
        imgEl.src = loaded.src;
      }
    } catch {
      if (spec.source.kind === 'archive' && spec.source.thumbUrl) {
        imgEl.src = resolveFetchableImageUrl(spec.source.thumbUrl);
      }
    }
  }

  private renderStageSelectionState(): void {
    if (this.mode !== 'pinboard') return;
    this.surfaceEl.querySelectorAll<HTMLElement>('.board-card').forEach((el) => {
      el.classList.toggle('selected', el.dataset.itemId === this.selectedId);
    });
  }

  private bindCardDrag(card: HTMLElement, item: BoardItem): void {
    card.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const target = ev.target as HTMLElement;
      if (target.closest('button') || target.closest('[data-copy-hex]')) return;
      ev.stopPropagation();

      const isResize = target.classList.contains('resize-handle');
      item.zIndex = this.getNextZIndex();
      card.style.zIndex = String(item.zIndex);
      this.selectItem(item.id);

      let lastX = ev.clientX;
      let lastY = ev.clientY;
      const aspect = item.w / Math.max(40, item.h);

      const onMove = (me: PointerEvent) => {
        const zoom = this.viewport.getState().zoom || 1;
        const dx = (me.clientX - lastX) / zoom;
        const dy = (me.clientY - lastY) / zoom;
        lastX = me.clientX;
        lastY = me.clientY;

        if (isResize) {
          if (item.kind === 'specimen' && !me.shiftKey) {
            item.w = clampRange(Math.round(item.w + dx), 160, 1200);
            item.h = clampRange(Math.round(item.w / aspect), 140, 1200);
          } else {
            item.w = clampRange(Math.round(item.w + dx), 160, 1200);
            item.h = clampRange(Math.round(item.h + dy), 110, 1200);
          }
          card.style.width = `${item.w}px`;
          card.style.height = `${item.h}px`;
        } else {
          item.x = clampRange(Math.round(item.x + dx), -200, BOARD_W - 80);
          item.y = clampRange(Math.round(item.y + dy), -120, BOARD_H - 80);
          card.style.left = `${item.x}px`;
          card.style.top = `${item.y}px`;
        }
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        this.schedulePersist();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  private async renderPlateLabStage(token: number, fitAfter = false): Promise<void> {
    const spec = this.getActiveSpecimen();
    if (!spec) {
      this.labDocSize = { width: 520, height: 320 };
      this.surfaceEl.style.width = '520px';
      this.surfaceEl.style.height = '320px';
      this.surfaceEl.innerHTML = `
        <div class="lab-empty">
          <strong>NO SPECIMEN SELECTED</strong>
          Pick an archival plate from the Foraging Strip below, drop an image, or press Ctrl+V to paste from your clipboard.
        </div>
      `;
      if (fitAfter) requestAnimationFrame(() => this.viewport.fit());
      return;
    }

    try {
      const img = await this.loadSpecimenImage(spec);
      if (token !== this.stageRenderToken) return;

      const colors = resolvePrepColors(spec.prep);
      const maxStageEdge = 820;

      if (this.cropMode) {
        const oriented = renderOrientedSourceCanvas(img, spec.prep, 1200);
        const aspect = oriented.width / Math.max(1, oriented.height);
        const stageW = aspect >= 1 ? maxStageEdge : Math.round(maxStageEdge * aspect);
        const stageH = aspect >= 1 ? Math.round(maxStageEdge / aspect) : maxStageEdge;
        this.labDocSize = { width: stageW, height: stageH };
        this.surfaceEl.style.width = `${stageW}px`;
        this.surfaceEl.style.height = `${stageH}px`;

        const c = spec.prep.crop;
        this.surfaceEl.innerHTML = `
          <div class="lab-frame bg-dark">
            <img class="lab-img" src="${oriented.toDataURL('image/png')}" alt="Crop source" />
            <div class="crop-overlay" id="crop-overlay">
              <div class="crop-box" id="crop-box" style="left:${(c.x * 100).toFixed(2)}%;top:${(c.y * 100).toFixed(2)}%;width:${(c.w * 100).toFixed(2)}%;height:${(c.h * 100).toFixed(2)}%">
                <div class="crop-grid"></div>
                <div class="crop-handle nw" data-crop-h="nw"></div>
                <div class="crop-handle ne" data-crop-h="ne"></div>
                <div class="crop-handle sw" data-crop-h="sw"></div>
                <div class="crop-handle se" data-crop-h="se"></div>
              </div>
            </div>
          </div>
        `;
        this.bindCropOverlay(spec, oriented.width, oriented.height);
      } else {
        const prepared = renderPreparedPlatePreview(img, spec.prep, spec.label, 1100);
        if (token !== this.stageRenderToken) return;

        const aspect = prepared.width / Math.max(1, prepared.height);
        const stageW = aspect >= 1 ? maxStageEdge : Math.round(maxStageEdge * aspect);
        const stageH = aspect >= 1 ? Math.round(maxStageEdge / aspect) : maxStageEdge;
        this.labDocSize = { width: stageW, height: stageH };
        this.surfaceEl.style.width = `${stageW}px`;
        this.surfaceEl.style.height = `${stageH}px`;

        const bgClass =
          this.labBackdrop === 'checker'
            ? isHexLight(colors.ink)
              ? 'checker-bg-dark'
              : 'checker-bg'
            : this.labBackdrop === 'dark'
              ? 'bg-dark'
              : 'bg-paper';

        let beforeMarkup = '';
        if (this.splitCompare) {
          const rawPrep = {
            ...clonePrep(spec.prep),
            mode: 'original' as const,
            invert: false,
            despeckle: false,
            blackPoint: 0,
            whitePoint: 1,
            gamma: 1,
          };
          const rawPreview = renderPreparedPlatePreview(img, rawPrep, spec.label, 1100);
          beforeMarkup = `
            <div class="lab-before-wrap" id="lab-before-wrap" style="clip-path:inset(0 ${(100 - this.splitPct).toFixed(2)}% 0 0)">
              <img class="lab-img" src="${rawPreview.dataUrl}" alt="Raw source" />
            </div>
            <div class="lab-split-tag left">RAW</div>
            <div class="lab-split-tag right">${spec.prep.mode.toUpperCase()}</div>
            <div class="lab-split-line" id="lab-split-line" style="left:${this.splitPct.toFixed(2)}%">
              <div class="lab-split-knob">⇄</div>
            </div>
          `;
        }

        this.surfaceEl.innerHTML = `
          <div class="lab-frame ${bgClass}" style="--lab-paper-bg:${colors.paper}">
            <img class="lab-img" src="${prepared.dataUrl}" alt="${escapeAttr(spec.label)}" />
            ${beforeMarkup}
          </div>
        `;

        if (this.splitCompare) {
          this.bindSplitCompareDrag();
        }
      }

      this.updateHud(spec);
      if (fitAfter) requestAnimationFrame(() => this.viewport.fit());
    } catch {
      this.labDocSize = { width: 520, height: 300 };
      this.surfaceEl.style.width = '520px';
      this.surfaceEl.style.height = '300px';
      this.surfaceEl.innerHTML = `
        <div class="lab-empty">
          <strong>COULD NOT LOAD SPECIMEN IMAGE</strong>
          Check CORS access or configure a Cloudflare Worker relay URL under <b>URL / RELAY</b> in the Foraging Strip.
        </div>
      `;
      if (fitAfter) requestAnimationFrame(() => this.viewport.fit());
    }
  }

  private bindSplitCompareDrag(): void {
    const line = this.surfaceEl.querySelector<HTMLElement>('#lab-split-line');
    const beforeWrap = this.surfaceEl.querySelector<HTMLElement>('#lab-before-wrap');
    const frame = this.surfaceEl.querySelector<HTMLElement>('.lab-frame');
    if (!line || !beforeWrap || !frame) return;

    line.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      const onMove = (me: PointerEvent) => {
        const rect = frame.getBoundingClientRect();
        const pct = clampRange(((me.clientX - rect.left) / Math.max(1, rect.width)) * 100, 2, 98);
        this.splitPct = pct;
        line.style.left = `${pct.toFixed(2)}%`;
        beforeWrap.style.clipPath = `inset(0 ${(100 - pct).toFixed(2)}% 0 0)`;
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  private bindCropOverlay(spec: SpecimenCard, orientedW: number, orientedH: number): void {
    const overlay = this.surfaceEl.querySelector<HTMLElement>('#crop-overlay');
    const box = this.surfaceEl.querySelector<HTMLElement>('#crop-box');
    if (!overlay || !box) return;

    box.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      const handle = (ev.target as HTMLElement).dataset.cropH as
        | 'nw'
        | 'ne'
        | 'sw'
        | 'se'
        | undefined;
      const rect = overlay.getBoundingClientRect();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const init = { ...spec.prep.crop };
      const ratio = getAspectRatioNumber(spec.prep.aspect);
      const imgAspect = orientedW / Math.max(1, orientedH);
      const normRatio = ratio ? ratio / imgAspect : null;

      const onMove = (me: PointerEvent) => {
        const dx = (me.clientX - startX) / Math.max(1, rect.width);
        const dy = (me.clientY - startY) / Math.max(1, rect.height);
        const minSize = 0.08;

        let nx = init.x;
        let ny = init.y;
        let nw = init.w;
        let nh = init.h;

        if (!handle) {
          nx = clampRange(init.x + dx, 0, 1 - init.w);
          ny = clampRange(init.y + dy, 0, 1 - init.h);
        } else {
          if (handle === 'se') {
            nw = clampRange(init.w + dx, minSize, 1 - init.x);
            nh = normRatio ? nw / normRatio : clampRange(init.h + dy, minSize, 1 - init.y);
            if (ny + nh > 1) {
              nh = 1 - ny;
              if (normRatio) nw = nh * normRatio;
            }
          } else if (handle === 'sw') {
            const right = init.x + init.w;
            nx = clampRange(init.x + dx, 0, right - minSize);
            nw = right - nx;
            nh = normRatio ? nw / normRatio : clampRange(init.h + dy, minSize, 1 - init.y);
            if (ny + nh > 1) {
              nh = 1 - ny;
              if (normRatio) {
                nw = nh * normRatio;
                nx = right - nw;
              }
            }
          } else if (handle === 'ne') {
            const bottom = init.y + init.h;
            nw = clampRange(init.w + dx, minSize, 1 - init.x);
            nh = normRatio ? nw / normRatio : clampRange(init.h - dy, minSize, bottom);
            ny = bottom - nh;
            if (ny < 0) {
              ny = 0;
              nh = bottom;
              if (normRatio) nw = nh * normRatio;
            }
          } else if (handle === 'nw') {
            const right = init.x + init.w;
            const bottom = init.y + init.h;
            nx = clampRange(init.x + dx, 0, right - minSize);
            nw = right - nx;
            nh = normRatio ? nw / normRatio : clampRange(init.h - dy, minSize, bottom);
            ny = bottom - nh;
            if (ny < 0) {
              ny = 0;
              nh = bottom;
              if (normRatio) {
                nw = nh * normRatio;
                nx = right - nw;
              }
            }
          }
        }

        spec.prep.crop = {
          x: Number(clampRange(nx, 0, 1 - minSize).toFixed(4)),
          y: Number(clampRange(ny, 0, 1 - minSize).toFixed(4)),
          w: Number(clampRange(nw, minSize, 1).toFixed(4)),
          h: Number(clampRange(nh, minSize, 1).toFixed(4)),
        };

        box.style.left = `${(spec.prep.crop.x * 100).toFixed(2)}%`;
        box.style.top = `${(spec.prep.crop.y * 100).toFixed(2)}%`;
        box.style.width = `${(spec.prep.crop.w * 100).toFixed(2)}%`;
        box.style.height = `${(spec.prep.crop.h * 100).toFixed(2)}%`;
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        this.schedulePersist();
        this.updateHud(spec);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  /* ==================== PULL-UP FORAGING DRAWER ==================== */

  private setStripMode(next: 'collapsed' | 'strip' | 'expanded'): void {
    const prev = this.stripMode;
    this.stripMode = next;
    this.proofStripEl.classList.toggle('collapsed', next === 'collapsed');
    this.proofStripEl.classList.toggle('expanded', next === 'expanded');
    if (next !== 'collapsed' && this.drawerTab === 'bus') {
      void this.refreshBenchAssets();
    }
    this.renderDrawer();
    if (prev === 'collapsed' || next === 'collapsed') {
      requestAnimationFrame(() => this.viewport.fit());
    }
  }

  private renderDrawer(): void {
    const isExp = this.stripMode === 'expanded';
    const isCol = this.stripMode === 'collapsed';
    const relayConfigured = hasCorsRelay();
    const clickHint = this.mode === 'lab' ? 'CLICK TO OPEN IN LAB' : 'CLICK TO PIN ON BOARD';

    let bodyHtml = '';

    const renderPlateCard = (
      p: ArchivePlateResult,
      sourceAttr: 'curated' | 'forage' | 'aic',
      corpusTag: string
    ) => `
      <div class="proof-thumb-card" role="button" tabindex="0" data-plate-src="${sourceAttr}" data-plate-id="${escapeAttr(p.id)}" title="${escapeAttr(p.title)} — ${escapeAttr(p.creator)}">
        <div class="proof-thumb-media">
          <img src="${escapeAttr(sourceAttr === 'aic' ? resolveFetchableImageUrl(p.thumbUrl) : p.thumbUrl)}" alt="${escapeAttr(p.title)}" loading="lazy" crossorigin="anonymous" />
          <span class="proof-corpus-tag">${escapeHtml(corpusTag)}</span>
          <div class="proof-card-actions">
            <button type="button" class="proof-action-btn primary" data-act-pin="${escapeAttr(p.id)}" data-act-src="${sourceAttr}" title="Pin specimen to board">+ PIN</button>
            <button type="button" class="proof-action-btn" data-act-lab="${escapeAttr(p.id)}" data-act-src="${sourceAttr}" title="Open directly in Plate Lab">LAB →</button>
            ${
              p.bookQuery
                ? `<button type="button" class="proof-action-btn" data-act-book="${escapeAttr(p.id)}" title="Find sibling plates from the same book">BOOK</button>`
                : ''
            }
          </div>
        </div>
        <div class="proof-thumb-meta">
          <div class="proof-thumb-title">${escapeHtml(p.title)}</div>
          <div class="proof-thumb-sub">${escapeHtml(p.date ? `${p.date} · ${p.creator}` : p.creator)}</div>
        </div>
      </div>`;

    if (this.drawerTab === 'forage') {
      const corpusLabel =
        this.forageCorpus === 'ia-books'
          ? 'IA BOOKS'
          : this.forageCorpus === 'wellcome'
            ? 'WELLCOME'
            : 'COMMONS';
      const corpusBadge =
        this.forageCorpus === 'ia-books'
          ? 'IA'
          : this.forageCorpus === 'wellcome'
            ? 'WLC'
            : 'WIKI';

      const cardsHtml = this.forageLoading
        ? `<div class="drawer-note">FORAGING ${corpusLabel} (CORS-CLEAN PUBLIC DOMAIN)...</div>`
        : this.forageError
          ? `<div class="drawer-note drawer-error">
              <span>${escapeHtml(describeForageError(this.forageError, corpusLabel))}</span>
              <span class="drawer-error-actions">
                <button type="button" class="tool-btn" id="btn-forage-retry">RETRY</button>
                <button type="button" class="tool-btn" data-dtab="curated">BROWSE CURATED</button>
              </span>
            </div>`
          : this.forageResults.length === 0
            ? `<div class="drawer-note">No matching plates found in ${corpusLabel}. Try another term, clear orientation filter, or click <b>SHUFFLE</b>.</div>`
            : `${this.forageResults
                .map((p) => renderPlateCard(p, 'forage', corpusBadge))
                .join('')}${
                this.forageHasMore
                  ? `<button type="button" class="proof-load-more-rail" id="btn-more-rail" ${this.forageLoadingMore ? 'disabled' : ''}>${this.forageLoadingMore ? 'LOADING…' : 'LOAD\nMORE +'}</button>`
                  : ''
              }`;

      const bookBanner = this.activeBookFilter
        ? `<div class="book-filter-banner">
             <span>SAME BOOK: <strong>${escapeHtml(this.activeBookFilter.title)}</strong></span>
             <button type="button" class="micro-btn" id="btn-clear-book">× CLEAR BOOK</button>
           </div>`
        : '';

      const totalTag = this.forageTotalHits
        ? `${this.forageTotalHits.toLocaleString()} IN CORPUS · `
        : '';

      bodyHtml = `
        <div class="forage-subbar">
          <div class="chip-row">
            ${FORAGE_SUBJECT_CHIPS.map(
              (q) =>
                `<button type="button" class="chip-btn${this.forageQuery.toLowerCase() === q ? ' active' : ''}" data-quick-forage="${escapeAttr(q)}">${escapeHtml(q)}</button>`
            ).join('')}
          </div>
          <div style="font-size:9px;color:var(--ink-muted);letter-spacing:0.08em">
            ${totalTag}SHOWING <strong style="color:var(--ink-primary)">${this.forageResults.length}</strong> PLATES
          </div>
        </div>
        ${bookBanner}
        <div class="proof-rail">${cardsHtml}</div>
        ${
          this.forageHasMore && !this.forageLoading
            ? `<div class="proof-load-more-sheet">
                 <button type="button" id="btn-more-sheet" ${this.forageLoadingMore ? 'disabled' : ''}>
                   ${this.forageLoadingMore ? 'FORAGING MORE PLATES…' : 'LOAD MORE PLATES (+)'}
                 </button>
               </div>`
            : ''
        }
      `;
    } else if (this.drawerTab === 'curated') {
      const plates =
        this.activePackId === 'all'
          ? CURATED_PLATES
          : CURATED_PLATES.filter((p) => p.pack === this.activePackId);

      bodyHtml = `
        <div class="proof-rail">
          ${plates.map((p) => renderPlateCard(p, 'curated', 'CUR')).join('')}
        </div>
      `;
    } else if (this.drawerTab === 'relay') {
      const aicRail = relayConfigured
        ? this.aicLoading
          ? `<div class="drawer-note">SEARCHING ART INSTITUTE OF CHICAGO (VIA RELAY)...</div>`
          : this.aicError
            ? `<div class="drawer-note">${escapeHtml(this.aicError)}</div>`
            : this.aicResults.length === 0
              ? `<div class="drawer-note">Relay active. Search AIC CC0 Prints &amp; Drawings above.</div>`
              : this.aicResults.map((p) => renderPlateCard(p, 'aic', 'AIC')).join('')
        : `<div class="drawer-note">AIC IIIF blocks direct browser fetches (HTTP 403). Deploy <code>worker/cors-relay.ts</code> and paste your Worker URL to unlock live AIC / Met / Cleveland foraging.</div>`;

      bodyHtml = `
        <div class="drawer-inline-form">
          <div class="drawer-box">
            <div class="drawer-box-title">DIRECT IMAGE URL IMPORT</div>
            <div class="search-row">
              <input type="url" class="field-input" id="input-direct-url" placeholder="https://upload.wikimedia.org/... or CORS-enabled URL" />
              <button type="button" class="tool-btn signal" id="btn-import-url">PIN</button>
            </div>
          </div>
          <div class="drawer-box">
            <div class="drawer-box-title">OPTIONAL CORS RELAY (UNLOCKS AIC / MET)</div>
            <div class="search-row">
              <input type="url" class="field-input" id="input-relay-url" value="${escapeAttr(getCorsRelayUrl())}" placeholder="https://your-worker.workers.dev" />
              <button type="button" class="tool-btn" id="btn-save-relay">SAVE</button>
            </div>
          </div>
        </div>
        ${
          relayConfigured
            ? `<div class="proof-rail">${aicRail}</div>`
            : `<div style="padding:0 10px 10px">${aicRail}</div>`
        }
      `;
    } else {
      const busCards =
        this.benchAssets.length === 0
          ? `<div class="drawer-note">No shared plates on the <b>BRUTALBENCH</b> bus yet. Export from MIMEOGRAPHIST, TESSELATOR, or GEOMETER, or push a prepared plate from BRICOLEUR.</div>`
          : this.benchAssets
              .map((a) => {
                const thumbUrl = a.thumbDataUrl || '';
                return `
                  <div class="proof-thumb-card" data-bus-id="${escapeAttr(a.id)}" title="${escapeAttr(a.label)} (${escapeAttr(a.fromApp)})" style="position:relative;cursor:pointer">
                    <div class="proof-thumb-media checker-bg">
                      ${thumbUrl ? `<img src="${thumbUrl}" alt="${escapeAttr(a.label)}" />` : `<span style="font-size:10px;color:var(--ink-muted)">${escapeHtml(a.kind.toUpperCase())}</span>`}
                    </div>
                    <div class="proof-thumb-meta">
                      <div class="proof-thumb-title">${escapeHtml(a.label)}</div>
                      <div class="proof-thumb-sub">${escapeHtml(a.fromApp.toUpperCase())} · ${escapeHtml(a.kind)}</div>
                    </div>
                    <button type="button" class="bench-tray-del" data-bus-del="${escapeAttr(a.id)}" title="Remove from Transfer Bus" style="position:absolute;top:4px;right:4px">×</button>
                  </div>`;
              })
              .join('');

      bodyHtml = `<div class="proof-rail">${busCards}</div>`;
    }

    const headExtras =
      this.drawerTab === 'forage'
        ? `<div class="strip-sep"></div>
           ${(
             [
               ['ia-books', 'IA BOOKS'],
               ['wellcome', 'WELLCOME'],
               ['wikimedia', 'COMMONS'],
             ] as const
           )
             .map(
               ([c, lbl]) =>
                 `<button type="button" class="chip-btn${this.forageCorpus === c ? ' active' : ''}" data-corpus="${c}">${lbl}</button>`
             )
             .join('')}
           <div class="strip-sep"></div>
           <input type="text" class="strip-search" id="input-forage-q" value="${escapeAttr(this.forageQuery)}" placeholder="Forage 1600s–1920s plates..." />
           <button type="button" class="strip-tab active" id="btn-forage-go">GO</button>
           <button type="button" class="strip-tab" id="btn-forage-shuffle" title="Surprise me: random vintage book plates">SHUFFLE</button>
           <div class="strip-sep"></div>
           ${(
             [
               ['all', 'ANY'],
               ['portrait', 'PORT'],
               ['landscape', 'LAND'],
               ['square', 'SQ'],
             ] as const
           )
             .map(
               ([o, lbl]) =>
                 `<button type="button" class="chip-btn${this.forageOrientation === o ? ' active' : ''}" data-orient="${o}" title="Filter aspect orientation">${lbl}</button>`
             )
             .join('')}
           <button type="button" class="chip-btn${this.forageSmartExpand ? ' active' : ''}" id="btn-forage-expand" title="Expand modern terms into vintage archival synonyms">SYN</button>`
        : this.drawerTab === 'curated'
          ? `<div class="strip-sep"></div>
             <button type="button" class="chip-btn${this.activePackId === 'all' ? ' active' : ''}" data-pack="all">ALL</button>
             ${CURATED_PACKS.map(
               (pk) =>
                 `<button type="button" class="chip-btn${this.activePackId === pk.id ? ' active' : ''}" data-pack="${pk.id}">${escapeHtml(pk.label.split(' ')[0])}</button>`
             ).join('')}`
          : this.drawerTab === 'relay' && relayConfigured
            ? `<div class="strip-sep"></div>
               <input type="text" class="strip-search" id="input-aic-q" value="${escapeAttr(this.aicQuery)}" placeholder="Search AIC CC0 Prints..." />
               <button type="button" class="strip-tab active" id="btn-aic-go">AIC GO</button>`
            : this.drawerTab === 'bus' && this.benchAssets.length > 0
              ? `<div class="strip-sep"></div>
                 <button type="button" class="strip-tab" id="btn-clear-bus" title="Clear all assets on the BRUTALBENCH Transfer Bus">CLEAR BUS</button>`
              : '';

    this.proofStripEl.innerHTML = `
      <div class="proof-pull-bar" id="proof-pull-bar" title="Toggle Masonry Contact Sheet (A)">
        <span class="proof-pull-grip"></span>
        <span>${isExp ? '▼ DOCK FORAGING STRIP' : isCol ? '▲ OPEN FORAGING STRIP' : '▲ EXPAND MASONRY SHEET [A]'}</span>
        <span class="proof-pull-grip"></span>
      </div>
      <div class="proof-strip-head">
        <div class="proof-strip-left">
          <button type="button" class="strip-tab${this.drawerTab === 'forage' ? ' active' : ''}" data-dtab="forage">FORAGE</button>
          <button type="button" class="strip-tab${this.drawerTab === 'curated' ? ' active' : ''}" data-dtab="curated">CURATED</button>
          <button type="button" class="strip-tab${this.drawerTab === 'relay' ? ' active' : ''}" data-dtab="relay">URL / RELAY${relayConfigured ? ' ●' : ''}</button>
          <button type="button" class="strip-tab${this.drawerTab === 'bus' ? ' active' : ''}" data-dtab="bus">BENCH BUS (${this.benchAssets.length})</button>
          ${headExtras}
        </div>
        <div class="proof-strip-right">
          <span style="font-size:9px;color:var(--ink-muted);letter-spacing:0.06em">${clickHint}</span>
          <button type="button" class="strip-tab" id="btn-strip-toggle">${isCol ? 'SHOW' : isExp ? 'DOCK' : 'SHEET'}</button>
          ${!isCol ? `<button type="button" class="strip-tab" id="btn-strip-hide">HIDE</button>` : ''}
        </div>
      </div>
      <div class="proof-body">${bodyHtml}</div>
    `;

    this.bindDrawerEvents();
  }

  private findDrawerPlate(source: string, id: string): ArchivePlateResult | undefined {
    if (source === 'curated') return CURATED_PLATES.find((p) => p.id === id);
    if (source === 'forage') return this.forageResults.find((p) => p.id === id);
    if (source === 'aic') return this.aicResults.find((p) => p.id === id);
    return undefined;
  }

  private bindDrawerEvents(): void {
    this.q('#proof-pull-bar').addEventListener('click', () => {
      if (this.stripMode === 'collapsed') this.setStripMode('strip');
      else if (this.stripMode === 'strip') this.setStripMode('expanded');
      else this.setStripMode('strip');
    });

    this.q('#btn-strip-toggle').addEventListener('click', () => {
      if (this.stripMode === 'collapsed') this.setStripMode('strip');
      else if (this.stripMode === 'strip') this.setStripMode('expanded');
      else this.setStripMode('strip');
    });

    this.proofStripEl.querySelector('#btn-strip-hide')?.addEventListener('click', () => {
      this.setStripMode('collapsed');
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-dtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.dtab as DrawerTab;
        this.drawerTab = tab;
        if (this.stripMode === 'collapsed') this.setStripMode('strip');
        if (tab === 'forage' && this.forageResults.length === 0 && !this.forageLoading) {
          void this.runForageSearch({ reset: true });
        } else if (tab === 'bus') {
          void this.refreshBenchAssets();
        } else {
          this.renderDrawer();
        }
      });
    });

    this.proofStripEl.querySelector('#btn-forage-retry')?.addEventListener('click', () => {
      void this.runForageSearch({ reset: true });
    });

    // Curated pack chips
    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-pack]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activePackId = btn.dataset.pack || 'all';
        this.renderDrawer();
      });
    });

    // Forage corpus, orientation, synonyms, quick subjects, shuffle, load more
    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-corpus]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.forageCorpus = btn.dataset.corpus as ForageCorpus;
        this.activeBookFilter = null;
        void this.runForageSearch({ reset: true });
      });
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-orient]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.forageOrientation = btn.dataset.orient as OrientationFilter;
        void this.runForageSearch({ reset: true });
      });
    });

    this.proofStripEl.querySelector('#btn-forage-expand')?.addEventListener('click', () => {
      this.forageSmartExpand = !this.forageSmartExpand;
      void this.runForageSearch({ reset: true });
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-quick-forage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.forageQuery = btn.dataset.quickForage || 'woodcut';
        this.activeBookFilter = null;
        void this.runForageSearch({ reset: true });
      });
    });

    const forageInput = this.proofStripEl.querySelector<HTMLInputElement>('#input-forage-q');
    const forageGo = this.proofStripEl.querySelector<HTMLButtonElement>('#btn-forage-go');
    if (forageInput && forageGo) {
      forageInput.addEventListener('input', () => {
        this.forageQuery = forageInput.value;
      });
      forageInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          this.activeBookFilter = null;
          void this.runForageSearch({ reset: true });
        }
      });
      forageGo.addEventListener('click', () => {
        this.activeBookFilter = null;
        void this.runForageSearch({ reset: true });
      });
    }

    this.proofStripEl.querySelector('#btn-forage-shuffle')?.addEventListener('click', () => {
      const seed = SHUFFLE_SEEDS[Math.floor(Math.random() * SHUFFLE_SEEDS.length)];
      this.forageQuery = seed;
      this.activeBookFilter = null;
      const randomOffset = Math.floor(Math.random() * 60);
      const randomPage = 1 + Math.floor(Math.random() * 6);
      void this.runForageSearch({ reset: true, startOffset: randomOffset, startPage: randomPage });
    });

    this.proofStripEl.querySelector('#btn-clear-book')?.addEventListener('click', () => {
      this.activeBookFilter = null;
      void this.runForageSearch({ reset: true });
    });

    this.proofStripEl.querySelector('#btn-more-rail')?.addEventListener('click', () => {
      void this.runForageSearch({ reset: false });
    });
    this.proofStripEl.querySelector('#btn-more-sheet')?.addEventListener('click', () => {
      void this.runForageSearch({ reset: false });
    });

    // Masonry card quick action buttons (+ PIN, LAB ->, SAME BOOK)
    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-act-pin]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const plate = this.findDrawerPlate(btn.dataset.actSrc || '', btn.dataset.actPin || '');
        if (plate) this.addArchiveSpecimen(plate, { openInLab: false });
      });
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-act-lab]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const plate = this.findDrawerPlate(btn.dataset.actSrc || '', btn.dataset.actLab || '');
        if (plate) this.addArchiveSpecimen(plate, { openInLab: true });
      });
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-act-book]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const plate = this.forageResults.find((p) => p.id === btn.dataset.actBook);
        if (plate?.bookQuery) {
          this.activeBookFilter = {
            title: plate.bookTitle || plate.title,
            query: plate.bookQuery,
          };
          void this.runForageSearch({ reset: true });
        }
      });
    });

    // Clicking the card itself
    this.proofStripEl.querySelectorAll<HTMLElement>('[data-plate-id]').forEach((card) => {
      card.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('button')) return;
        const plate = this.findDrawerPlate(
          card.dataset.plateSrc || '',
          card.dataset.plateId || ''
        );
        if (plate) this.addArchiveSpecimen(plate);
      });
    });

    // AIC search & relay config
    const aicInput = this.proofStripEl.querySelector<HTMLInputElement>('#input-aic-q');
    const aicGo = this.proofStripEl.querySelector<HTMLButtonElement>('#btn-aic-go');
    if (aicInput && aicGo) {
      aicInput.addEventListener('input', () => {
        this.aicQuery = aicInput.value;
      });
      aicInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') void this.runAicSearch();
      });
      aicGo.addEventListener('click', () => void this.runAicSearch());
    }

    this.proofStripEl.querySelector('#btn-import-url')?.addEventListener('click', () => {
      const inp = this.proofStripEl.querySelector<HTMLInputElement>('#input-direct-url');
      const raw = inp?.value.trim() || '';
      if (!raw) return;
      void this.addUrlSpecimen(raw);
      if (inp) inp.value = '';
    });

    this.proofStripEl.querySelector('#btn-save-relay')?.addEventListener('click', () => {
      const inp = this.proofStripEl.querySelector<HTMLInputElement>('#input-relay-url');
      setCorsRelayUrl(inp?.value || '');
      showBenchToast(hasCorsRelay() ? 'SAVED CORS RELAY (AIC UNLOCKED)' : 'CLEARED CORS RELAY', {
        tone: 'signal',
      });
      this.renderDrawer();
    });

    this.proofStripEl.querySelector('#btn-clear-bus')?.addEventListener('click', () => {
      void clearBenchAssets().then(() => this.refreshBenchAssets());
    });

    this.proofStripEl.querySelectorAll<HTMLButtonElement>('[data-bus-del]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = btn.dataset.busDel;
        if (id) void deleteBenchAsset(id).then(() => this.refreshBenchAssets());
      });
    });

    this.proofStripEl.querySelectorAll<HTMLElement>('[data-bus-id]').forEach((card) => {
      card.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('button')) return;
        const id = card.dataset.busId;
        if (!id) return;
        void getBenchAsset(id).then((asset) => {
          if (asset?.blob) void this.addBenchAssetSpecimen(asset);
        });
      });
    });
  }

  private async runForageSearch(opts: {
    reset: boolean;
    startOffset?: number;
    startPage?: number;
  }): Promise<void> {
    if (opts.reset) {
      this.forageLoading = true;
      this.forageLoadingMore = false;
      this.forageError = '';
      this.forageNextOffset = opts.startOffset ?? 0;
      this.forageNextPage = opts.startPage ?? 1;
      this.forageTotalHits = undefined;
    } else {
      if (this.forageLoadingMore || !this.forageHasMore) return;
      this.forageLoadingMore = true;
    }
    this.renderDrawer();

    try {
      let page = await searchForageCorpus(this.forageCorpus, this.forageQuery, {
        offset: this.forageNextOffset,
        page: this.forageNextPage,
        orientation: this.forageOrientation,
        smartExpand: this.forageSmartExpand,
        bookQuery: this.activeBookFilter?.query,
      });

      // If a shuffled random offset/page overshot the corpus size, retry cleanly from page 1 / offset 0
      if (
        opts.reset &&
        page.items.length === 0 &&
        ((opts.startOffset ?? 0) > 0 || (opts.startPage ?? 1) > 1)
      ) {
        this.forageNextOffset = 0;
        this.forageNextPage = 1;
        page = await searchForageCorpus(this.forageCorpus, this.forageQuery, {
          offset: 0,
          page: 1,
          orientation: this.forageOrientation,
          smartExpand: this.forageSmartExpand,
          bookQuery: this.activeBookFilter?.query,
        });
      }

      if (opts.reset) {
        this.forageResults = page.items;
      } else {
        const seen = new Set(this.forageResults.map((x) => x.id));
        for (const item of page.items) {
          if (!seen.has(item.id)) this.forageResults.push(item);
        }
      }
      this.forageHasMore = page.hasMore;
      if (typeof page.nextOffset === 'number') this.forageNextOffset = page.nextOffset;
      if (typeof page.nextPage === 'number') this.forageNextPage = page.nextPage;
      if (typeof page.totalHits === 'number') this.forageTotalHits = page.totalHits;
    } catch (err) {
      this.forageError = err instanceof Error ? err.message : 'Archival search failed';
      if (opts.reset) this.forageResults = [];
      this.forageHasMore = false;
    } finally {
      this.forageLoading = false;
      this.forageLoadingMore = false;
      this.renderDrawer();
    }
  }

  private async runAicSearch(): Promise<void> {
    this.aicLoading = true;
    this.aicError = '';
    this.renderDrawer();
    try {
      this.aicResults = await searchAicPublicDomain(this.aicQuery, {
        printsOnly: true,
        limit: 18,
      });
    } catch (err) {
      this.aicError = err instanceof Error ? err.message : 'AIC search failed';
      this.aicResults = [];
    } finally {
      this.aicLoading = false;
      this.renderDrawer();
    }
  }

  /* ==================== INSPECTOR ==================== */

  private renderInspector(): void {
    if (this.mode === 'pinboard') {
      this.renderPinboardInspector();
    } else if (this.mode === 'collage') {
      this.renderCollageInspector();
    } else {
      this.renderLabInspector();
    }
    this.bindAccordionToggles();
  }

  private bindAccordionToggles(): void {
    this.inspectorEl.querySelectorAll<HTMLElement>('[data-toggle-sec]').forEach((head) => {
      head.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('button')) return;
        const sec = head.dataset.toggleSec as SectionId;
        this.openSections[sec] = !this.openSections[sec];
        head.closest('.section')?.classList.toggle('collapsed', !this.openSections[sec]);
      });
    });
  }

  private renderPinboardInspector(): void {
    const sel = this.getSelectedItem();
    const activeSpec = this.getActiveSpecimen();

    let sec1Html = '';
    if (!sel) {
      sec1Html = `
        <div class="empty-inspector">
          Click any specimen, note, or swatch card on the cutting mat to inspect it.<br/><br/>
          Or pick plates from the <b>Foraging Strip</b> below, drag files in, or press <b>Ctrl+V</b>.
        </div>
      `;
    } else if (sel.kind === 'specimen') {
      const srcLine =
        sel.source.kind === 'archive'
          ? `${escapeHtml(sel.source.attribution)}${sel.source.license ? ` · ${escapeHtml(sel.source.license)}` : ''}${
              sel.source.archiveUrl
                ? ` · <a href="${escapeAttr(sel.source.archiveUrl)}" target="_blank" rel="noopener">SOURCE ↗</a>`
                : ''
            }`
          : sel.source.kind === 'bench'
            ? `Received from ${escapeHtml(sel.source.fromApp.toUpperCase())} (${escapeHtml(sel.source.name)})`
            : `Local file: ${escapeHtml(sel.source.name)}`;

      sec1Html = `
        <div class="ctrl-row">
          <div class="ctrl-label"><span>SPECIMEN LABEL</span><strong>${sel.naturalW}×${sel.naturalH}</strong></div>
          <input type="text" class="field-input" id="inp-item-label" aria-label="Specimen label" value="${escapeAttr(sel.label)}" />
        </div>
        <div class="meta-box">${srcLine} · <a href="#" id="btn-copy-credit">COPY CREDIT</a></div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>BOARD PREVIEW</span></div>
          <div class="seg-row">
            <button type="button" class="seg-btn${!sel.showPrepped ? ' active' : ''}" data-show-prep="0">RAW SCAN</button>
            <button type="button" class="seg-btn${sel.showPrepped ? ' active' : ''}" data-show-prep="1">PREPPED</button>
          </div>
        </div>
        <button type="button" class="full-btn signal" id="ins-open-lab">OPEN IN PLATE LAB →</button>
        <div class="btn-grid-2">
          <button type="button" class="full-btn" id="ins-sample-pal">SAMPLE PALETTE</button>
          <button type="button" class="full-btn" id="ins-dup-item">DUPLICATE</button>
        </div>
        <div class="btn-grid-2">
          <button type="button" class="full-btn" id="ins-to-front">TO FRONT</button>
          <button type="button" class="full-btn warn" id="ins-del-item">DELETE</button>
        </div>
      `;
    } else if (sel.kind === 'note') {
      sec1Html = `
        <div class="ctrl-row">
          <div class="ctrl-label"><span>NOTE TITLE</span></div>
          <input type="text" class="field-input" id="inp-item-label" aria-label="Note title" value="${escapeAttr(sel.label)}" />
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>BODY</span></div>
          <textarea class="field-textarea" id="inp-note-body">${escapeHtml(sel.body)}</textarea>
        </div>
        <div class="ctrl-row">
          <div class="ctrl-label"><span>ACCENT</span></div>
          <div class="seg-row">
            ${(['neutral', 'signal', 'warn'] as const)
              .map(
                (a) =>
                  `<button type="button" class="seg-btn${sel.accent === a ? ' active' : ''}" data-note-acc="${a}">${a.toUpperCase()}</button>`
              )
              .join('')}
          </div>
        </div>
        <button type="button" class="full-btn warn" id="ins-del-item">DELETE NOTE</button>
      `;
    } else {
      sec1Html = `
        <div class="ctrl-row">
          <div class="ctrl-label"><span>SWATCH LABEL</span></div>
          <input type="text" class="field-input" id="inp-item-label" aria-label="Swatch name" value="${escapeAttr(sel.label)}" />
        </div>
        <div class="meta-box">${sel.colors.join(' · ')}</div>
        <button type="button" class="full-btn signal" id="ins-pub-palette">PUBLISH TO SUITE PALETTES ★</button>
        <button type="button" class="full-btn" id="ins-copy-hexes">COPY HEX LIST</button>
        <button type="button" class="full-btn warn" id="ins-del-item">DELETE SWATCH</button>
      `;
    }

    const quickPrepHtml =
      sel?.kind === 'specimen'
        ? `
        <div class="ctrl-row">
          <div class="ctrl-label"><span>TREATMENT</span><strong>${sel.prep.mode.toUpperCase()}</strong></div>
          <div class="seg-row">
            ${(
              [
                ['original', 'ORIG'],
                ['ink-lift', 'INK LIFT'],
                ['duotone', 'DUO'],
                ['mimeo-vec', 'MIMEO'],
                ['trace', 'TRACE'],
              ] as const
            )
              .map(
                ([m, lbl]) =>
                  `<button type="button" class="seg-btn${sel.prep.mode === m ? ' active' : ''}" data-qmode="${m}">${lbl}</button>`
              )
              .join('')}
          </div>
        </div>
        ${
          sel.prep.mode === 'ink-lift'
            ? `<div class="ctrl-row">
                 <div class="ctrl-label"><span>PAPER KNOCKOUT</span><strong id="val-qthresh">${Math.round(sel.prep.threshold * 100)}%</strong></div>
                 <input type="range" class="slider" id="rng-qthresh" min="0.10" max="0.95" step="0.01" value="${sel.prep.threshold}" />
               </div>`
            : ''
        }
        <div class="btn-grid-2">
          <button type="button" class="full-btn${sel.prep.invert ? ' outline-signal' : ''}" id="btn-qinv">INVERT</button>
          <button type="button" class="full-btn${sel.prep.despeckle ? ' outline-signal' : ''}" id="btn-qdesp">DESPECKLE</button>
        </div>
      `
        : `<div class="empty-inspector">Select a specimen card to quick-prep or open in Plate Lab.</div>`;

    this.inspectorEl.innerHTML = `
      <div class="section${this.openSections.sec1 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec1">
          <div class="section-head-left">
            <span class="section-title">01 SELECTION</span>
            <span class="section-badge">${sel ? sel.kind.toUpperCase() : 'NONE'}</span>
          </div>
        </div>
        <div class="section-body">${sec1Html}</div>
      </div>

      <div class="section${this.openSections.sec2 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec2">
          <div class="section-head-left">
            <span class="section-title">02 QUICK PREP</span>
          </div>
        </div>
        <div class="section-body">${quickPrepHtml}</div>
      </div>

      <div class="section${this.openSections.sec3 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec3">
          <div class="section-head-left">
            <span class="section-title">03 SUITE HANDOFF</span>
            <span class="section-badge">${activeSpec ? activeSpec.label.slice(0, 12) : '—'}</span>
          </div>
        </div>
        <div class="section-body">
          <button type="button" class="full-btn signal" id="ho-push-tessel" ${activeSpec ? '' : 'disabled'}>PUSH TO TESSELATOR TRAY</button>
          <div class="btn-grid-2">
            <button type="button" class="full-btn outline-signal" id="ho-open-tessel" ${activeSpec ? '' : 'disabled'}>OPEN TESSEL ↗</button>
            <button type="button" class="full-btn" id="ho-open-mimeo" ${activeSpec ? '' : 'disabled'}>SEND MIMEO ↗</button>
          </div>
          <div class="btn-grid-2">
            <button type="button" class="full-btn" id="ho-dl-png" ${activeSpec ? '' : 'disabled'}>EXPORT .PNG</button>
            <button type="button" class="full-btn" id="ho-dl-svg" ${activeSpec ? '' : 'disabled'}>EXPORT .SVG</button>
          </div>
        </div>
      </div>
    `;

    // Wire Pinboard inspector events
    this.inspectorEl.querySelector('#btn-copy-credit')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      if (sel?.kind !== 'specimen') return;
      void copyTextToClipboard(formatCreditLine(creditFromSpecimen(sel))).then((ok) =>
        showBenchToast(ok ? 'CREDIT COPIED' : 'COPY FAILED', { tone: ok ? 'signal' : 'warn' })
      );
    });

    const labelInp = this.inspectorEl.querySelector<HTMLInputElement>('#inp-item-label');
    if (labelInp && sel) {
      labelInp.addEventListener('input', () => {
        sel.label = labelInp.value;
        const cardTitle = this.surfaceEl.querySelector<HTMLElement>(
          `.board-card[data-item-id="${sel.id}"] .card-title`
        );
        if (cardTitle) cardTitle.textContent = sel.label;
        this.schedulePersist();
      });
    }

    if (sel?.kind === 'specimen') {
      this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-show-prep]').forEach((btn) => {
        btn.addEventListener('click', () => {
          sel.showPrepped = btn.dataset.showPrep === '1';
          this.schedulePersist();
          this.renderInspector();
          void this.renderStage();
        });
      });

      this.inspectorEl.querySelector('#ins-open-lab')?.addEventListener('click', () => {
        this.setMode('lab');
      });
      this.inspectorEl.querySelector('#ins-sample-pal')?.addEventListener('click', () => {
        void this.samplePaletteFromSpecimen(sel);
      });
      this.inspectorEl.querySelector('#ins-dup-item')?.addEventListener('click', () => {
        this.duplicateSpecimen(sel);
      });
      this.inspectorEl.querySelector('#ins-to-front')?.addEventListener('click', () => {
        sel.zIndex = this.getNextZIndex();
        this.schedulePersist();
        void this.renderStage();
      });

      this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-qmode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          sel.prep.mode = btn.dataset.qmode as PlateTreatmentMode;
          sel.showPrepped = sel.prep.mode !== 'original';
          this.schedulePersist();
          this.renderInspector();
          void this.renderStage();
        });
      });

      const qThresh = this.inspectorEl.querySelector<HTMLInputElement>('#rng-qthresh');
      if (qThresh) {
        qThresh.addEventListener('input', () => {
          sel.prep.threshold = Number(qThresh.value);
          sel.showPrepped = true;
          const out = this.inspectorEl.querySelector('#val-qthresh');
          if (out) out.textContent = `${Math.round(sel.prep.threshold * 100)}%`;
          this.schedulePersist();
          void this.renderStage();
        });
      }

      this.inspectorEl.querySelector('#btn-qinv')?.addEventListener('click', () => {
        sel.prep.invert = !sel.prep.invert;
        sel.showPrepped = true;
        this.schedulePersist();
        this.renderInspector();
        void this.renderStage();
      });

      this.inspectorEl.querySelector('#btn-qdesp')?.addEventListener('click', () => {
        sel.prep.despeckle = !sel.prep.despeckle;
        sel.showPrepped = true;
        this.schedulePersist();
        this.renderInspector();
        void this.renderStage();
      });
    } else if (sel?.kind === 'note') {
      const bodyInp = this.inspectorEl.querySelector<HTMLTextAreaElement>('#inp-note-body');
      bodyInp?.addEventListener('input', () => {
        sel.body = bodyInp.value;
        const bodyEl = this.surfaceEl.querySelector<HTMLElement>(
          `.board-card[data-item-id="${sel.id}"] .note-body`
        );
        if (bodyEl) bodyEl.textContent = sel.body;
        this.schedulePersist();
      });
      this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-note-acc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          sel.accent = btn.dataset.noteAcc as NoteCard['accent'];
          this.schedulePersist();
          this.renderInspector();
          void this.renderStage();
        });
      });
    } else if (sel?.kind === 'swatch') {
      this.inspectorEl.querySelector('#ins-pub-palette')?.addEventListener('click', () => {
        void publishSwatchesAsBenchPalette(sel.label, sel.colors, 'bricoleur').then((pal) => {
          showBenchToast(`PUBLISHED "${pal.name}" ACROSS BRUTALBENCH ★`, { tone: 'signal' });
        });
      });
      this.inspectorEl.querySelector('#ins-copy-hexes')?.addEventListener('click', () => {
        void copyTextToClipboard(sel.colors.join(', ')).then((ok) =>
          showBenchToast(ok ? 'COPIED PALETTE HEX LIST' : 'COPY FAILED')
        );
      });
    }

    this.inspectorEl.querySelector('#ins-del-item')?.addEventListener('click', () => {
      if (sel) this.removeBoardItem(sel.id);
    });

    this.wireHandoffButtons();
  }

  private renderLabInspector(): void {
    const spec = this.getActiveSpecimen();
    if (!spec) {
      this.inspectorEl.innerHTML = `
        <div class="section">
          <div class="section-head"><span class="section-title">01 PLATE LAB</span></div>
          <div class="section-body">
            <div class="empty-inspector">Select or forage a specimen from the strip below to begin plate preparation.</div>
          </div>
        </div>
      `;
      return;
    }

    const p = spec.prep;

    const treatmentBody =
      p.mode === 'ink-lift'
        ? `
          <div class="ctrl-row">
            <div class="ctrl-label"><span>KNOCKOUT THRESHOLD</span><strong id="val-thresh">${Math.round(p.threshold * 100)}%</strong></div>
            <input type="range" class="slider" id="rng-thresh" min="0.08" max="0.95" step="0.01" value="${p.threshold}" />
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>EDGE SOFTNESS</span><strong id="val-soft">${Math.round(p.softness * 100)}%</strong></div>
            <input type="range" class="slider" id="rng-soft" min="0.01" max="0.40" step="0.01" value="${p.softness}" />
          </div>
          ${this.renderInkToneControl(p.inkTone)}
          ${p.inkTone === 'primary' || p.inkTone === 'spot' ? this.renderPalettePicker() : ''}
        `
        : p.mode === 'duotone'
          ? `
            ${this.renderInkToneControl(p.inkTone)}
            ${this.renderPalettePicker()}
            <button type="button" class="full-btn${p.invertPalette ? ' outline-signal' : ''}" id="btn-inv-pal">INVERT STOCK / INK</button>
          `
          : p.mode === 'mimeo-vec'
            ? `
              <div class="ctrl-row">
                <div class="ctrl-label"><span>VECTOR ENGINE</span></div>
                <div class="seg-row">
                  ${(
                    [
                      ['bitmap-dither', '1-BIT'],
                      ['halftone-transfer', 'HALFTONE'],
                      ['photocopy', 'COPIER'],
                    ] as const
                  )
                    .map(
                      ([g, lbl]) =>
                        `<button type="button" class="seg-btn${p.mimeoGenerator === g ? ' active' : ''}" data-mgen="${g}">${lbl}</button>`
                    )
                    .join('')}
                </div>
              </div>
              <div class="ctrl-row">
                <div class="ctrl-label"><span>DENSITY SCALE</span><strong id="val-mscale">${p.mimeoScale.toFixed(2)}×</strong></div>
                <input type="range" class="slider" id="rng-mscale" min="0.50" max="3.00" step="0.05" value="${p.mimeoScale}" />
              </div>
              <div class="ctrl-row">
                <div class="ctrl-label"><span>SEED</span></div>
                <div class="search-row">
                  <input type="text" class="field-input" id="inp-mseed" value="${escapeAttr(p.mimeoSeed)}" />
                  <button type="button" class="tool-btn" id="btn-mseed-rnd">RND</button>
                </div>
              </div>
              ${this.renderInkToneControl(p.inkTone)}
              ${p.inkTone === 'primary' || p.inkTone === 'spot' ? this.renderPalettePicker() : ''}
            `
            : p.mode === 'trace'
              ? `
                <div class="ctrl-row">
                  <div class="ctrl-label"><span>INK THRESHOLD</span><strong id="val-thresh">${Math.round(p.threshold * 100)}%</strong></div>
                  <input type="range" class="slider" id="rng-thresh" min="0.08" max="0.95" step="0.01" value="${p.threshold}" />
                </div>
                <div class="ctrl-row">
                  <div class="ctrl-label"><span>CURVES</span></div>
                  <div class="seg-row">
                    ${(
                      [
                        [0, 'SHARP'],
                        [1, 'SMOOTH'],
                        [2, 'FLUID'],
                      ] as const
                    )
                      .map(
                        ([v, lbl]) =>
                          `<button type="button" class="seg-btn${(p.traceSmooth ?? 0) === v ? ' active' : ''}" data-tsmooth="${v}">${lbl}</button>`
                      )
                      .join('')}
                  </div>
                </div>
                <div class="ctrl-row">
                  <div class="ctrl-label"><span>SPECK CLEANUP</span><strong id="val-tspeck">${Math.round(p.traceSpeck ?? 6)} PX²</strong></div>
                  <input type="range" class="slider" id="rng-tspeck" min="0" max="80" step="1" value="${p.traceSpeck ?? 6}" />
                </div>
                ${this.renderInkToneControl(p.inkTone)}
                ${p.inkTone === 'primary' || p.inkTone === 'spot' ? this.renderPalettePicker() : ''}
                <div class="meta-box">Filled vector paths traced from the plate. <b>.SVG</b> scales, recolors and cuts cleanly; <b>.PNG</b> renders sharp at any size.</div>
              `
              : `<div class="meta-box">Clean cropped &amp; leveled original plate. <b>INK LIFT</b> strips the paper to transparency, <b>TRACE</b> turns the ink into real vector paths, <b>MIMEO</b> re-screens it as 1-bit / halftone.</div>`;

    this.inspectorEl.innerHTML = `
      <div class="section${this.openSections.sec1 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec1">
          <div class="section-head-left">
            <span class="section-title">01 CROP &amp; GEOMETRY</span>
            <span class="section-badge">${p.rotateDeg}°</span>
          </div>
        </div>
        <div class="section-body">
          <div class="ctrl-row">
            <div class="ctrl-label"><span>ASPECT RATIO</span></div>
            <div class="seg-row">
              ${(['free', '1:1', '4:5', '3:4', '16:9'] as CropAspectId[])
                .map(
                  (asp) =>
                    `<button type="button" class="seg-btn${p.aspect === asp ? ' active' : ''}" data-aspect="${asp}">${asp.toUpperCase()}</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="btn-grid-2">
            <button type="button" class="full-btn${this.cropMode ? ' signal' : ' outline-signal'}" id="lab-toggle-crop">${this.cropMode ? 'DONE CROPPING' : 'EDIT CROP [K]'}</button>
            <button type="button" class="full-btn${p.autoTrim ? ' outline-signal' : ''}" id="lab-autotrim">AUTO-TRIM</button>
          </div>
          <div class="btn-grid-3">
            <button type="button" class="full-btn" id="lab-rot">ROT 90°</button>
            <button type="button" class="full-btn${p.flipX ? ' outline-signal' : ''}" id="lab-fliph">FLIP H</button>
            <button type="button" class="full-btn${p.flipY ? ' outline-signal' : ''}" id="lab-flipv">FLIP V</button>
          </div>
          <button type="button" class="full-btn" id="lab-reset-crop">RESET CROP FRAME</button>
        </div>
      </div>

      <div class="section${this.openSections.sec2 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec2">
          <div class="section-head-left">
            <span class="section-title">02 LEVELS &amp; CLEANUP</span>
          </div>
        </div>
        <div class="section-body">
          <div class="ctrl-row">
            <div class="ctrl-label"><span>BLACK POINT</span><strong id="val-bp">${Math.round(p.blackPoint * 100)}%</strong></div>
            <input type="range" class="slider" id="rng-bp" min="0" max="0.60" step="0.01" value="${p.blackPoint}" />
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>WHITE POINT</span><strong id="val-wp">${Math.round(p.whitePoint * 100)}%</strong></div>
            <input type="range" class="slider" id="rng-wp" min="0.40" max="1.00" step="0.01" value="${p.whitePoint}" />
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>MIDTONE GAMMA</span><strong id="val-gam">${p.gamma.toFixed(2)}</strong></div>
            <input type="range" class="slider" id="rng-gam" min="0.40" max="2.40" step="0.02" value="${p.gamma}" />
          </div>
          <div class="btn-grid-2">
            <button type="button" class="full-btn${p.invert ? ' outline-signal' : ''}" id="lab-inv">INVERT PLATE</button>
            <button type="button" class="full-btn${p.despeckle ? ' outline-signal' : ''}" id="lab-desp">DESPECKLE</button>
          </div>
        </div>
      </div>

      <div class="section${this.openSections.sec3 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec3">
          <div class="section-head-left">
            <span class="section-title">03 TREATMENT</span>
            <span class="section-badge">${p.mode.toUpperCase()}</span>
          </div>
        </div>
        <div class="section-body">
          <div class="seg-row">
            ${(
              [
                ['original', 'ORIG'],
                ['ink-lift', 'INK LIFT'],
                ['duotone', 'DUO'],
                ['mimeo-vec', 'MIMEO'],
                ['trace', 'TRACE'],
              ] as const
            )
              .map(
                ([m, lbl]) =>
                  `<button type="button" class="seg-btn${p.mode === m ? ' active' : ''}" data-tmode="${m}">${lbl}</button>`
              )
              .join('')}
          </div>
          ${treatmentBody}
        </div>
      </div>

      <div class="section${this.openSections.sec4 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec4">
          <div class="section-head-left">
            <span class="section-title">04 HANDOFF &amp; EXPORT</span>
          </div>
        </div>
        <div class="section-body">
          <button type="button" class="full-btn signal" id="ho-push-tessel">PUSH TO TESSELATOR TRAY</button>
          <div class="btn-grid-2">
            <button type="button" class="full-btn outline-signal" id="ho-open-tessel">OPEN TESSEL ↗</button>
            <button type="button" class="full-btn" id="ho-open-mimeo">SEND MIMEO ↗</button>
          </div>
          <div class="btn-grid-2">
            <button type="button" class="full-btn" id="ho-dl-png">EXPORT .PNG</button>
            <button type="button" class="full-btn" id="ho-dl-svg">EXPORT .SVG</button>
          </div>
          <div class="btn-grid-2">
            <button type="button" class="full-btn" id="lab-fork-board">FORK TO BOARD</button>
            <button type="button" class="full-btn" id="lab-sample-pal">SAMPLE PALETTE</button>
          </div>
        </div>
      </div>
    `;

    this.wireLabInspectorEvents(spec);
    this.wireHandoffButtons();
  }

  private renderInkToneControl(inkTone: InkToneChoice): string {
    return `
      <div class="ctrl-row">
        <div class="ctrl-label"><span>INK COLOR</span></div>
        <div class="seg-row">
          ${(
            [
              ['black', 'BLK'],
              ['white', 'WHT'],
              ['primary', 'PAL INK'],
              ['spot', 'SPOT'],
            ] as const
          )
            .map(
              ([tone, lbl]) =>
                `<button type="button" class="seg-btn${inkTone === tone ? ' active' : ''}" data-inktone="${tone}">${lbl}</button>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  private renderPalettePicker(): string {
    return `
      <div class="ctrl-row">
        <div class="ctrl-label"><span>PRINT PALETTE</span></div>
        <div class="pal-editor-slot"></div>
      </div>
    `;
  }

  /** Points a prep at a palette: by id, plus an inline copy when the id alone can't find it. */
  private applyPalette(prep: SpecimenCard['prep'], pal: BenchPaletteSpec): void {
    prep.paletteId = pal.id;
    // Customs live in one browser's IndexedDB and live editor drafts nowhere, so inline them.
    const resolvable = !pal.isCustom && getBenchPalette(pal.id).id === pal.id;
    prep.palette = resolvable
      ? null
      : {
          name: pal.name,
          family: 'custom',
          ground: pal.ground,
          ramp: pal.ramp.map((st) => ({ ...st })),
          ...(pal.spots?.length ? { spots: [...pal.spots] } : {}),
          ...(pal.interp ? { interp: pal.interp } : {}),
        };
  }

  /**
   * One editor for the app's lifetime, moved into each fresh inspector render so an open
   * popover, its scroll and its draft survive rebuilds. It edits the selected specimen's prep.
   */
  private bindPaletteEditor(spec: SpecimenCard, commit: (fit?: boolean) => void): void {
    const slot = this.inspectorEl.querySelector('.pal-editor-slot');
    if (!slot) return;
    this.paletteTarget = { spec, commit };
    if (!this.paletteHost) {
      this.paletteHost = document.createElement('div');
      this.paletteEditor = mountBenchPaletteEditor(this.paletteHost, {
        currentApp: 'bricoleur',
        value: spec.prep.paletteId,
        onPreview: (pal) => {
          if (!this.paletteTarget) return;
          this.applyPalette(this.paletteTarget.spec.prep, pal);
          this.paletteTarget.commit(false);
        },
        onChange: (pal) => {
          if (!this.paletteTarget) return;
          this.applyPalette(this.paletteTarget.spec.prep, pal);
          this.paletteTarget.commit(false);
        },
      });
    }
    this.paletteEditor?.setValue(spec.prep.paletteId, spec.prep.palette ?? null);
    slot.replaceWith(this.paletteHost);
  }

  private wireLabInspectorEvents(spec: SpecimenCard): void {
    const p = spec.prep;
    const commit = (fit = false) => {
      spec.showPrepped = p.mode !== 'original' || p.invert || p.despeckle;
      this.schedulePersist();
      void this.renderStage(fit);
    };

    // Aspect ratio
    this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-aspect]').forEach((btn) => {
      btn.addEventListener('click', () => {
        p.aspect = btn.dataset.aspect as CropAspectId;
        const oriented = getOrientedDimensions(spec.naturalW, spec.naturalH, p.rotateDeg);
        p.crop = fitCropRectToAspect(p.crop, p.aspect, oriented.width, oriented.height);
        this.renderInspector();
        commit(true);
      });
    });

    this.inspectorEl.querySelector('#lab-toggle-crop')?.addEventListener('click', () => {
      this.cropMode = !this.cropMode;
      if (this.cropMode) this.splitCompare = false;
      this.renderToolbar();
      this.renderInspector();
      void this.renderStage(true);
    });

    this.inspectorEl.querySelector('#lab-autotrim')?.addEventListener('click', () => {
      p.autoTrim = !p.autoTrim;
      this.renderInspector();
      commit(true);
    });

    this.inspectorEl.querySelector('#lab-rot')?.addEventListener('click', () => {
      p.rotateDeg = ((p.rotateDeg + 90) % 360) as 0 | 90 | 180 | 270;
      p.crop = { x: 0, y: 0, w: 1, h: 1 };
      this.renderInspector();
      commit(true);
    });

    this.inspectorEl.querySelector('#lab-fliph')?.addEventListener('click', () => {
      p.flipX = !p.flipX;
      this.renderInspector();
      commit(false);
    });

    this.inspectorEl.querySelector('#lab-flipv')?.addEventListener('click', () => {
      p.flipY = !p.flipY;
      this.renderInspector();
      commit(false);
    });

    this.inspectorEl.querySelector('#lab-reset-crop')?.addEventListener('click', () => {
      p.crop = { x: 0, y: 0, w: 1, h: 1 };
      p.aspect = 'free';
      p.autoTrim = false;
      this.renderInspector();
      commit(true);
    });

    // Levels
    this.bindSlider('#rng-bp', '#val-bp', (v) => {
      p.blackPoint = v;
      commit(false);
    }, (v) => `${Math.round(v * 100)}%`);

    this.bindSlider('#rng-wp', '#val-wp', (v) => {
      p.whitePoint = v;
      commit(false);
    }, (v) => `${Math.round(v * 100)}%`);

    this.bindSlider('#rng-gam', '#val-gam', (v) => {
      p.gamma = v;
      commit(false);
    }, (v) => v.toFixed(2));

    this.inspectorEl.querySelector('#lab-inv')?.addEventListener('click', () => {
      p.invert = !p.invert;
      this.renderInspector();
      commit(false);
    });

    this.inspectorEl.querySelector('#lab-desp')?.addEventListener('click', () => {
      p.despeckle = !p.despeckle;
      this.renderInspector();
      commit(false);
    });

    // Treatment mode
    this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-tmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        p.mode = btn.dataset.tmode as PlateTreatmentMode;
        this.renderInspector();
        commit(false);
      });
    });

    this.bindSlider('#rng-thresh', '#val-thresh', (v) => {
      p.threshold = v;
      commit(false);
    }, (v) => `${Math.round(v * 100)}%`);

    this.bindSlider('#rng-soft', '#val-soft', (v) => {
      p.softness = v;
      commit(false);
    }, (v) => `${Math.round(v * 100)}%`);

    this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-tsmooth]').forEach((btn) => {
      btn.addEventListener('click', () => {
        p.traceSmooth = Number(btn.dataset.tsmooth) as TraceSmoothing;
        this.renderInspector();
        commit(false);
      });
    });

    this.bindSlider('#rng-tspeck', '#val-tspeck', (v) => {
      p.traceSpeck = v;
      commit(false);
    }, (v) => `${Math.round(v)} PX²`);

    this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-inktone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        p.inkTone = btn.dataset.inktone as InkToneChoice;
        this.renderInspector();
        commit(false);
      });
    });

    this.bindPaletteEditor(spec, commit);

    this.inspectorEl.querySelector('#btn-inv-pal')?.addEventListener('click', () => {
      p.invertPalette = !p.invertPalette;
      this.renderInspector();
      commit(false);
    });

    this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-mgen]').forEach((btn) => {
      btn.addEventListener('click', () => {
        p.mimeoGenerator = btn.dataset.mgen as PlatePrepStateMimeoGen;
        this.renderInspector();
        commit(false);
      });
    });

    this.bindSlider('#rng-mscale', '#val-mscale', (v) => {
      p.mimeoScale = v;
      commit(false);
    }, (v) => `${v.toFixed(2)}×`);

    const seedInp = this.inspectorEl.querySelector<HTMLInputElement>('#inp-mseed');
    seedInp?.addEventListener('change', () => {
      p.mimeoSeed = seedInp.value.trim() || 'BRIC-01';
      commit(false);
    });
    this.inspectorEl.querySelector('#btn-mseed-rnd')?.addEventListener('click', () => {
      p.mimeoSeed = randomSeedString();
      this.renderInspector();
      commit(false);
    });

    this.inspectorEl.querySelector('#lab-fork-board')?.addEventListener('click', () => {
      this.duplicateSpecimen(spec);
      showBenchToast('FORKED PREPARED COPY ONTO PINBOARD', { tone: 'signal' });
    });

    this.inspectorEl.querySelector('#lab-sample-pal')?.addEventListener('click', () => {
      void this.samplePaletteFromSpecimen(spec);
    });
  }

  private bindSlider(
    inputSel: string,
    valSel: string,
    onChange: (val: number) => void,
    format: (val: number) => string
  ): void {
    const inp = this.inspectorEl.querySelector<HTMLInputElement>(inputSel);
    const out = this.inspectorEl.querySelector<HTMLElement>(valSel);
    if (!inp) return;
    inp.addEventListener('input', () => {
      const v = Number(inp.value);
      if (out) out.textContent = format(v);
      onChange(v);
    });
  }

  private wireHandoffButtons(): void {
    this.inspectorEl.querySelector('#ho-push-tessel')?.addEventListener('click', () => {
      void this.pushActiveToTesselator(false);
    });
    this.inspectorEl.querySelector('#ho-open-tessel')?.addEventListener('click', () => {
      void this.pushActiveToTesselator(true);
    });
    this.inspectorEl.querySelector('#ho-open-mimeo')?.addEventListener('click', () => {
      void this.sendActiveToMimeographist();
    });
    this.inspectorEl.querySelector('#ho-dl-png')?.addEventListener('click', () => {
      void this.downloadActivePlate('png');
    });
    this.inspectorEl.querySelector('#ho-dl-svg')?.addEventListener('click', () => {
      void this.downloadActivePlate('svg');
    });
  }

  /* ==================== BOARD MUTATIONS ==================== */

  private nextBoardPosition(): { x: number; y: number } {
    const count = this.doc.items.length;
    const col = count % 4;
    const row = Math.floor(count / 4) % 3;
    return {
      x: 110 + col * 420 + (row % 2) * 24,
      y: 110 + row * 380,
    };
  }

  private addArchiveSpecimen(
    plate: ArchivePlateResult,
    opts?: { openInLab?: boolean }
  ): void {
    const pos = this.nextBoardPosition();
    const ar = plate.aspectRatio && plate.aspectRatio > 0.1 ? plate.aspectRatio : 0.8;
    const cardW = 360;
    const cardH = clampRange(Math.round(cardW / ar), 220, 520);
    const natW = plate.width || Math.round(1000 * Math.min(1.6, ar));
    const natH = plate.height || Math.round(natW / ar);

    const spec: SpecimenCard = {
      kind: 'specimen',
      id: createBenchId('spec'),
      label: plate.title.toUpperCase().slice(0, 32),
      tags: plate.pack ? [plate.pack] : [plate.provider],
      x: pos.x,
      y: pos.y,
      w: cardW,
      h: cardH,
      zIndex: this.getNextZIndex(),
      naturalW: natW,
      naturalH: natH,
      source: {
        kind: 'archive',
        url: plate.url,
        thumbUrl: plate.thumbUrl,
        attribution: `${plate.creator}${plate.date ? ` (${plate.date})` : ''}`,
        archiveUrl: plate.archiveUrl,
        provider: plate.provider,
        license: plate.license,
      },
      prep: createDefaultPrep('ink-lift'),
      showPrepped: false,
      createdAt: Date.now(),
    };
    this.doc.items.push(spec);
    this.doc.activeSpecimenId = spec.id;
    this.selectedId = spec.id;
    this.schedulePersist();

    if (opts?.openInLab) {
      if (this.stripMode === 'expanded') {
        this.stripMode = 'strip';
        this.proofStripEl.classList.remove('expanded');
      }
      this.setMode('lab');
      showBenchToast(`LOADED IN LAB: ${spec.label}`, { tone: 'signal' });
      return;
    }

    this.renderInspector();
    this.renderToolbar();
    void this.renderStage(this.mode === 'lab');
    this.updateHud(spec);
    showBenchToast(
      this.mode === 'lab' ? `LOADED IN LAB: ${spec.label}` : `PINNED: ${spec.label}`
    );
  }

  private async addUrlSpecimen(url: string): Promise<void> {
    try {
      const img = await loadCorsSafeImage(url);
      const pos = this.nextBoardPosition();
      const aspect = (img.naturalWidth || 800) / Math.max(1, img.naturalHeight || 800);
      const w = 360;
      const h = clampRange(Math.round(w / aspect), 200, 520);
      const filePart = decodeURIComponent(url.split('/').pop()?.split('?')[0] || 'URL PLATE')
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .toUpperCase()
        .slice(0, 32);

      const spec: SpecimenCard = {
        kind: 'specimen',
        id: createBenchId('spec'),
        label: filePart || 'URL SPECIMEN',
        tags: ['url'],
        x: pos.x,
        y: pos.y,
        w,
        h,
        zIndex: this.getNextZIndex(),
        naturalW: img.naturalWidth || 800,
        naturalH: img.naturalHeight || 800,
        source: {
          kind: 'archive',
          url,
          thumbUrl: url,
          attribution: new URL(url).hostname,
          archiveUrl: url,
          provider: 'url',
          license: 'External URL',
        },
        prep: createDefaultPrep('ink-lift'),
        showPrepped: false,
        createdAt: Date.now(),
      };
      this.doc.items.push(spec);
      this.doc.activeSpecimenId = spec.id;
      this.selectedId = spec.id;
      this.schedulePersist();
      this.renderInspector();
      this.renderToolbar();
      void this.renderStage(this.mode === 'lab');
      showBenchToast(`IMPORTED URL: ${spec.label}`, { tone: 'signal' });
    } catch {
      showBenchToast('COULD NOT LOAD URL (CORS BLOCKED — TRY RELAY OR PASTE IMAGE)', {
        tone: 'warn',
      });
    }
  }

  private async handleDroppedFiles(files: FileList): Promise<void> {
    const jsonFile = Array.from(files).find((f) => /\.json$/i.test(f.name));
    if (jsonFile) {
      try {
        const loaded = await parseAndHydratePortableBoard(await jsonFile.text());
        this.doc = loaded;
        this.selectedId = this.doc.activeSpecimenId ?? this.doc.items[0]?.id ?? null;
        this.schedulePersist();
        this.renderAll(true);
        showBenchToast(`LOADED BOARD: ${jsonFile.name.toUpperCase()}`, { tone: 'signal' });
        return;
      } catch {
        showBenchToast('INVALID BOARD JSON', { tone: 'warn' });
      }
    }
    await this.handleImageFiles(files);
  }

  private async handleImageFiles(files: FileList): Promise<void> {
    for (const file of Array.from(files)) {
      if (file.type.startsWith('image/') || /\.svg$/i.test(file.name)) {
        await this.addBlobSpecimen(file, file.name);
      }
    }
  }

  private async addBlobSpecimen(blob: Blob, rawName: string): Promise<void> {
    const stored = await putLocalBlob(blob, rawName);
    const url = await resolveLocalBlobUrl(stored.id);
    let nw = 800;
    let nh = 800;
    if (url) {
      try {
        const img = await loadCorsSafeImage(url);
        nw = img.naturalWidth || 800;
        nh = img.naturalHeight || 800;
      } catch {
        // Keep defaults
      }
    }

    const pos = this.nextBoardPosition();
    const aspect = nw / Math.max(1, nh);
    const w = 360;
    const h = clampRange(Math.round(w / aspect), 200, 520);
    const label =
      rawName
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .toUpperCase()
        .slice(0, 32) || 'LOCAL PLATE';

    const spec: SpecimenCard = {
      kind: 'specimen',
      id: createBenchId('spec'),
      label,
      tags: ['local'],
      x: pos.x,
      y: pos.y,
      w,
      h,
      zIndex: this.getNextZIndex(),
      naturalW: nw,
      naturalH: nh,
      source: {
        kind: 'blob',
        blobId: stored.id,
        name: rawName,
        mimeType: stored.mimeType,
      },
      prep: createDefaultPrep('ink-lift'),
      showPrepped: false,
      createdAt: Date.now(),
    };
    this.doc.items.push(spec);
    this.doc.activeSpecimenId = spec.id;
    this.selectedId = spec.id;
    this.schedulePersist();
    this.renderInspector();
    this.renderToolbar();
    void this.renderStage(this.mode === 'lab');
    this.updateHud(spec);
    showBenchToast(`ADDED PLATE: ${spec.label}`, { tone: 'signal' });
  }

  private async addBenchAssetSpecimen(asset: BenchAsset): Promise<void> {
    if (!asset.blob) return;
    const stored = await putLocalBlob(asset.blob, asset.label || 'bench-plate');
    const url = await resolveLocalBlobUrl(stored.id);
    let nw = asset.width || 800;
    let nh = asset.height || 800;
    if (url) {
      try {
        const img = await loadCorsSafeImage(url);
        nw = img.naturalWidth || nw;
        nh = img.naturalHeight || nh;
      } catch {
        // Keep metadata defaults
      }
    }

    const pos = this.nextBoardPosition();
    const aspect = nw / Math.max(1, nh);
    const w = 360;
    const h = clampRange(Math.round(w / aspect), 200, 520);

    const spec: SpecimenCard = {
      kind: 'specimen',
      id: createBenchId('spec'),
      label: (asset.label || 'BENCH PLATE').toUpperCase().slice(0, 32),
      tags: [asset.fromApp],
      x: pos.x,
      y: pos.y,
      w,
      h,
      zIndex: this.getNextZIndex(),
      naturalW: nw,
      naturalH: nh,
      source: {
        kind: 'bench',
        blobId: stored.id,
        name: asset.label,
        mimeType: stored.mimeType,
        fromApp: asset.fromApp,
      },
      prep: createDefaultPrep('original'),
      showPrepped: false,
      createdAt: Date.now(),
    };
    this.doc.items.push(spec);
    this.doc.activeSpecimenId = spec.id;
    this.selectedId = spec.id;
    this.schedulePersist();
    this.renderInspector();
    this.renderToolbar();
    void this.renderStage(this.mode === 'lab');
    showBenchToast(`RECEIVED FROM ${asset.fromApp.toUpperCase()}: ${spec.label}`, {
      tone: 'signal',
    });
  }

  private addNoteCard(): void {
    const pos = this.nextBoardPosition();
    const note: NoteCard = {
      kind: 'note',
      id: createBenchId('note'),
      label: `NOTE // ${String(this.doc.items.length + 1).padStart(2, '0')}`,
      body: 'Reference notes, print stock ideas, or grid cues...',
      x: pos.x,
      y: pos.y,
      w: 320,
      h: 190,
      zIndex: this.getNextZIndex(),
      accent: 'neutral',
      createdAt: Date.now(),
    };
    this.doc.items.push(note);
    this.selectedId = note.id;
    this.schedulePersist();
    this.renderInspector();
    void this.renderStage();
  }

  private duplicateSpecimen(spec: SpecimenCard): void {
    const copy: SpecimenCard = {
      ...spec,
      id: createBenchId('spec'),
      label: `${spec.label.slice(0, 26)} COPY`,
      x: Math.min(BOARD_W - 220, spec.x + 36),
      y: Math.min(BOARD_H - 220, spec.y + 36),
      zIndex: this.getNextZIndex(),
      prep: clonePrep(spec.prep),
      showPrepped: true,
      createdAt: Date.now(),
    };
    this.doc.items.push(copy);
    this.doc.activeSpecimenId = copy.id;
    this.selectedId = copy.id;
    this.schedulePersist();
    this.renderInspector();
    if (this.mode === 'pinboard') void this.renderStage();
  }

  private async samplePaletteFromSpecimen(spec: SpecimenCard): Promise<void> {
    try {
      const img = await this.loadSpecimenImage(spec);
      const colors = extractSpecimenPalette(img, 5);
      const card: SwatchCard = {
        kind: 'swatch',
        id: createBenchId('sw'),
        label: `PALETTE // ${spec.label.slice(0, 18)}`,
        colors,
        sourceLabel: spec.label,
        x: Math.min(BOARD_W - 360, spec.x + 28),
        y: Math.min(BOARD_H - 180, spec.y + spec.h + 18),
        w: 340,
        h: 120,
        zIndex: this.getNextZIndex(),
        createdAt: Date.now(),
      };
      this.doc.items.push(card);
      if (this.mode === 'pinboard') {
        this.selectedId = card.id;
        this.renderInspector();
        void this.renderStage();
      }
      this.schedulePersist();
      showBenchToast(`SAMPLED 5-TONE PALETTE ONTO PINBOARD`, {
        tone: 'signal',
        actionLabel: 'PUBLISH TO BUS ★',
        onAction: () => {
          void publishSwatchesAsBenchPalette(card.label, card.colors, 'bricoleur').then((pal) => {
            showBenchToast(`PUBLISHED "${pal.name}" ACROSS BRUTALBENCH ★`, { tone: 'signal' });
          });
        },
      });
    } catch {
      showBenchToast('COULD NOT SAMPLE PALETTE (CORS ERROR)', { tone: 'warn' });
    }
  }

  private removeBoardItem(id: string): void {
    const index = this.doc.items.findIndex((it) => it.id === id);
    if (index < 0) return;
    const removed = this.doc.items[index];
    const wasSelected = this.selectedId === id;
    const wasActive = this.doc.activeSpecimenId === id;
    const collage = this.doc.collage;
    const removedLayers = collage
      ? collage.layers.map((l, i) => ({ l, i })).filter(({ l }) => l.specId === id)
      : [];

    this.doc.items = this.doc.items.filter((it) => it.id !== id);
    if (collage) {
      collage.layers = collage.layers.filter((l) => l.specId !== id);
    }
    if (wasSelected) {
      this.selectedId = this.doc.items[0]?.id ?? null;
    }
    if (wasActive) {
      this.doc.activeSpecimenId =
        this.doc.items.find((it) => it.kind === 'specimen')?.id ?? null;
    }
    this.schedulePersist();
    this.renderInspector();
    this.renderToolbar();
    void this.renderStage();
    this.updateHud();

    let restored = false;
    const UNDO_MS = 8000;
    showBenchToast(`DELETED "${removed.label}"`, {
      actionLabel: 'UNDO',
      durationMs: UNDO_MS,
      onAction: () => {
        if (restored || this.doc.items.some((it) => it.id === id)) return;
        restored = true;
        this.doc.items.splice(Math.min(index, this.doc.items.length), 0, removed);
        if (removedLayers.length > 0) {
          const layers = this.collage.layers;
          for (const { l, i } of removedLayers) layers.splice(Math.min(i, layers.length), 0, l);
        }
        if (wasActive) this.doc.activeSpecimenId = id;
        this.selectedId = id;
        this.schedulePersist();
        this.renderAll();
        showBenchToast(`RESTORED "${removed.label}"`, { tone: 'signal' });
      },
    });

    // Uploaded images live in IndexedDB; only drop the blob once UNDO can no longer bring it back
    window.setTimeout(() => {
      if (!restored) void pruneUnusedBlobs(this.doc);
    }, UNDO_MS + 500);
  }

  private autoTidyBoard(): void {
    const gap = 28;
    const padX = 72;
    const padY = 82;
    const cols = 4;
    const colW = Math.floor((BOARD_W - padX * 2 - gap * (cols - 1)) / cols);
    const colHeights = new Array(cols).fill(padY);

    const sorted = [...this.doc.items].sort((a, b) => a.createdAt - b.createdAt);
    for (const item of sorted) {
      let bestCol = 0;
      for (let c = 1; c < cols; c++) {
        if (colHeights[c] < colHeights[bestCol]) bestCol = c;
      }
      const ratio = item.w / Math.max(60, item.h);
      item.w = colW;
      item.h =
        item.kind === 'swatch'
          ? 124
          : item.kind === 'note'
            ? 200
            : clampRange(Math.round(colW / ratio), 220, 520);
      item.x = padX + bestCol * (colW + gap);
      item.y = colHeights[bestCol];
      colHeights[bestCol] += item.h + gap;
    }

    this.schedulePersist();
    void this.renderStage(true);
    showBenchToast('ARRANGED BOARD INTO CONTACT SHEET');
  }

  /* ==================== EXPORTS & TRANSFER BUS HANDOFF ==================== */

  private async exportBoardJson(): Promise<void> {
    try {
      const json = await serializeBoardToPortableJson(this.doc);
      downloadTextFile('bricoleur-board.bricoleur.json', json, 'application/json');
      showBenchToast('SAVED PORTABLE .BRICOLEUR.JSON BOARD', { tone: 'signal' });
    } catch {
      showBenchToast('COULD NOT SERIALIZE BOARD JSON', { tone: 'warn' });
    }
  }

  private async downloadActivePlate(format: 'png' | 'svg'): Promise<void> {
    if (this.mode === 'collage') {
      await this.downloadCollage(format);
      return;
    }
    const spec = this.getActiveSpecimen();
    if (!spec) {
      showBenchToast('SELECT A SPECIMEN FIRST', { tone: 'warn' });
      return;
    }
    try {
      const img = await this.loadSpecimenImage(spec);
      const payload = await withCredits(
        await exportPreparedPlatePayload(img, spec.prep, spec.label, {
          forceFormat: format,
          scale: this.pngScale,
        }),
        [creditFromSpecimen(spec)]
      );
      const slug = spec.label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'plate';
      downloadBlob(`bricoleur-${slug}-${spec.prep.mode}.${payload.ext}`, payload.blob);
      showBenchToast(
        `EXPORTED ${payload.ext.toUpperCase()} (${payload.width}×${payload.height})`,
        { tone: 'signal' }
      );
    } catch {
      showBenchToast('EXPORT FAILED (CHECK PLATE CORS)', { tone: 'warn' });
    }
  }

  private async pushActiveToTesselator(openTab: boolean): Promise<void> {
    if (this.mode === 'collage') {
      await this.sendCollage('tesselator', openTab);
      return;
    }
    const spec = this.getActiveSpecimen();
    if (!spec) {
      showBenchToast('SELECT A SPECIMEN FIRST', { tone: 'warn' });
      return;
    }
    try {
      const img = await this.loadSpecimenImage(spec);
      const payload = await withCredits(
        await exportPreparedPlatePayload(img, spec.prep, spec.label, { scale: 2 }),
        [creditFromSpecimen(spec)]
      );

      // Omit sessionId so any already-open TESSELATOR tab refreshes its Transfer Tray
      // AND places the plate immediately into its selected cell.
      const res = await this.busController.sendToStudio(
        'tesselator',
        {
          kind: 'plate-image',
          label: spec.label,
          blob: payload.blob,
          mimeType: payload.mimeType,
          width: payload.width,
          height: payload.height,
          paletteId: spec.prep.paletteId,
          hasAlpha: hasTransparentPaper(spec.prep.mode),
        },
        { openTab }
      );

      void this.refreshBenchAssets();

      if (openTab) {
        showBenchToast(`SENT "${spec.label}" TO TESSELATOR ↗`, { tone: 'signal' });
      } else {
        showBenchToast(`PUSHED "${spec.label}" TO TESSELATOR TRAY`, {
          tone: 'signal',
          actionLabel: 'OPEN TESSEL ↗',
          onAction: () => {
            openOrFocusStudioWindow('tesselator', res.targetUrl);
          },
        });
      }
    } catch {
      showBenchToast('COULD NOT PREPARE PLATE FOR TESSELATOR (CORS ERROR)', { tone: 'warn' });
    }
  }

  private async sendActiveToMimeographist(): Promise<void> {
    if (this.mode === 'collage') {
      await this.sendCollage('mimeographist', true);
      return;
    }
    const spec = this.getActiveSpecimen();
    if (!spec) {
      showBenchToast('SELECT A SPECIMEN FIRST', { tone: 'warn' });
      return;
    }
    try {
      const img = await this.loadSpecimenImage(spec);
      const payload = await withCredits(
        await exportPreparedPlatePayload(img, spec.prep, spec.label, {
          forceFormat: 'png',
          scale: 2,
        }),
        [creditFromSpecimen(spec)]
      );

      await this.busController.sendToStudio(
        'mimeographist',
        {
          kind: 'plate-image',
          label: spec.label,
          blob: payload.blob,
          mimeType: payload.mimeType,
          width: payload.width,
          height: payload.height,
          paletteId: spec.prep.paletteId,
        },
        { openTab: true, expectReturn: true }
      );
      showBenchToast(`SENT "${spec.label}" TO MIMEOGRAPHIST ↗`, { tone: 'signal' });
    } catch {
      showBenchToast('COULD NOT SEND PLATE TO MIMEOGRAPHIST (CORS ERROR)', { tone: 'warn' });
    }
  }

  private async initBenchHandoff(): Promise<void> {
    await this.refreshBenchAssets();
    this.busController = createStudioBusController({
      appId: 'bricoleur',
      onReceiveAsset: async (asset) => {
        if (asset.blob) {
          await this.addBenchAssetSpecimen(asset);
        }
      },
      onAssetsChanged: () => {
        void this.refreshBenchAssets();
      },
    });
    await this.busController.init();
  }

  private async refreshBenchAssets(): Promise<void> {
    const all = await listBenchAssetMeta();
    this.benchAssets = all.filter((a) => Boolean(a.hasBlob));
    if (this.drawerTab === 'bus') {
      this.renderDrawer();
    } else {
      const busTab = this.proofStripEl.querySelector<HTMLButtonElement>('[data-dtab="bus"]');
      if (busTab) busTab.textContent = `BENCH BUS (${this.benchAssets.length})`;
    }
  }

  /* ==================== COLLAGE ==================== */

  private get collage(): CollageDocument {
    if (!this.doc.collage) this.doc.collage = createDefaultCollage();
    return this.doc.collage;
  }

  private getCollageLayer(): CollageLayer | null {
    if (!this.collageSel) return null;
    return this.collage.layers.find((l) => l.id === this.collageSel) ?? null;
  }

  private findSpecimen(id: string): SpecimenCard | null {
    return (
      this.doc.items.find((it): it is SpecimenCard => it.kind === 'specimen' && it.id === id) ?? null
    );
  }

  private addSpecimenToCollage(spec: SpecimenCard, switchMode: boolean): void {
    const { w, h } = getCollageSize(this.collage);
    const n = this.collage.layers.length;
    const layer: CollageLayer = {
      id: createBenchId('layer'),
      specId: spec.id,
      cx: Math.round(w / 2 + ((n % 5) - 2) * w * 0.06),
      cy: Math.round(h / 2 + ((n % 3) - 1) * h * 0.06),
      w: Math.round(w * 0.5),
      rotation: 0,
      flipX: false,
      opacity: 1,
      blend: hasTransparentPaper(spec.prep.mode) ? 'normal' : 'multiply',
    };
    this.collage.layers.push(layer);
    this.collageSel = layer.id;
    this.schedulePersist();
    if (switchMode) {
      this.setMode('collage');
    } else {
      this.renderAll();
    }
    showBenchToast(`PLACED "${spec.label}" ON COLLAGE`, { tone: 'signal' });
  }

  private selectCollageLayer(id: string | null): void {
    this.collageSel = id;
    this.surfaceEl.querySelectorAll<HTMLElement>('.collage-layer').forEach((el) => {
      el.classList.toggle('selected', el.dataset.layerId === id);
    });
    const layer = this.getCollageLayer();
    if (layer) this.doc.activeSpecimenId = layer.specId;
    this.renderToolbar();
    this.renderInspector();
  }

  private editCollageLayerPlate(): void {
    const layer = this.getCollageLayer();
    if (!layer) return;
    this.selectedId = layer.specId;
    this.doc.activeSpecimenId = layer.specId;
    this.setMode('lab');
  }

  private applyCollageLayerStyle(el: HTMLElement, layer: CollageLayer): void {
    el.style.left = `${layer.cx}px`;
    el.style.top = `${layer.cy}px`;
    el.style.width = `${layer.w}px`;
    el.style.transform = `translate(-50%, -50%) rotate(${layer.rotation}deg)`;
    el.style.opacity = String(layer.opacity);
    el.style.mixBlendMode = layer.blend;
    const img = el.querySelector<HTMLElement>('img');
    if (img) img.style.transform = layer.flipX ? 'scaleX(-1)' : '';
  }

  private renderCollageStage(token: number): void {
    const doc = this.collage;
    const { w, h } = getCollageSize(doc);
    this.surfaceEl.style.width = `${w}px`;
    this.surfaceEl.style.height = `${h}px`;
    const paper = doc.paper === 'none' ? '' : `background:${doc.paper}`;
    this.surfaceEl.innerHTML = `
      <div class="collage-board${doc.paper === 'none' ? ' checker-bg' : ''}" style="width:${w}px;height:${h}px;${paper}">
        ${
          doc.layers.length === 0
            ? `<div class="collage-empty"><strong>EMPTY ARTBOARD</strong>Pick plates under <b>ADD PLATES</b> in the inspector, or select a plate on the pinboard and press <b>+ COLLAGE</b>.</div>`
            : ''
        }
      </div>
    `;
    const board = this.surfaceEl.querySelector<HTMLElement>('.collage-board')!;

    doc.layers.forEach((layer) => {
      const spec = this.findSpecimen(layer.specId);
      if (!spec) return;
      const el = document.createElement('div');
      el.className = `collage-layer${layer.id === this.collageSel ? ' selected' : ''}`;
      el.dataset.layerId = layer.id;
      el.innerHTML = `
        <img alt="${escapeAttr(spec.label)}" draggable="false" />
        <div class="cl-handle cl-rotate" title="Drag to rotate (shift snaps 15°)"></div>
        <div class="cl-handle cl-resize" title="Drag to scale"></div>
      `;
      this.applyCollageLayerStyle(el, layer);
      board.appendChild(el);
      this.bindCollageLayerDrag(el, layer);

      const imgEl = el.querySelector<HTMLImageElement>('img')!;
      void this.loadSpecimenImage(spec)
        .then((img) => {
          if (token !== this.stageRenderToken) return;
          imgEl.src = renderPreparedPlatePreview(img, spec.prep, spec.label, 1100).dataUrl;
        })
        .catch(() => {
          el.classList.add('broken');
        });
    });
  }

  private bindCollageLayerDrag(el: HTMLElement, layer: CollageLayer): void {
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      ev.preventDefault();
      if (this.collageSel !== layer.id) this.selectCollageLayer(layer.id);

      const target = ev.target as HTMLElement;
      const mode = target.classList.contains('cl-rotate')
        ? 'rotate'
        : target.classList.contains('cl-resize')
          ? 'resize'
          : 'move';

      const rect = el.getBoundingClientRect();
      const cxClient = rect.left + rect.width / 2;
      const cyClient = rect.top + rect.height / 2;
      const startAngle = Math.atan2(ev.clientY - cyClient, ev.clientX - cxClient);
      const startDist = Math.max(4, Math.hypot(ev.clientX - cxClient, ev.clientY - cyClient));
      const startRot = layer.rotation;
      const startW = layer.w;
      let lastX = ev.clientX;
      let lastY = ev.clientY;

      const onMove = (me: PointerEvent) => {
        if (mode === 'move') {
          const zoom = this.viewport.getState().zoom || 1;
          layer.cx = Math.round(layer.cx + (me.clientX - lastX) / zoom);
          layer.cy = Math.round(layer.cy + (me.clientY - lastY) / zoom);
          lastX = me.clientX;
          lastY = me.clientY;
        } else if (mode === 'rotate') {
          const a = Math.atan2(me.clientY - cyClient, me.clientX - cxClient);
          let deg = startRot + ((a - startAngle) * 180) / Math.PI;
          deg = ((((deg + 180) % 360) + 360) % 360) - 180;
          if (me.shiftKey) deg = Math.round(deg / 15) * 15;
          layer.rotation = Math.round(deg * 10) / 10;
        } else {
          const d = Math.hypot(me.clientX - cxClient, me.clientY - cyClient);
          layer.w = clampRange(Math.round((startW * d) / startDist), 24, 6000);
        }
        this.applyCollageLayerStyle(el, layer);
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        this.schedulePersist();
        this.renderInspector();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  /** Returns true when the key was a collage command. */
  private handleCollageKey(ev: KeyboardEvent): boolean {
    const layer = this.getCollageLayer();
    if (ev.key === 'Escape' && layer) {
      this.selectCollageLayer(null);
      return true;
    }
    if (!layer) return false;
    const step = ev.shiftKey ? 10 : 1;
    const nudge: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (nudge[ev.key]) {
      layer.cx += nudge[ev.key][0];
      layer.cy += nudge[ev.key][1];
      const el = this.surfaceEl.querySelector<HTMLElement>(`[data-layer-id="${layer.id}"]`);
      if (el) this.applyCollageLayerStyle(el, layer);
      this.schedulePersist();
      return true;
    }
    if (ev.key === 'Delete' || ev.key === 'Backspace') {
      this.removeCollageLayer(layer.id);
      return true;
    }
    if (ev.key === ']' || ev.key === '[') {
      this.moveCollageLayer(layer.id, ev.key === ']' ? 'front' : 'back');
      return true;
    }
    return false;
  }

  private removeCollageLayer(id: string): void {
    this.collage.layers = this.collage.layers.filter((l) => l.id !== id);
    if (this.collageSel === id) this.collageSel = null;
    this.schedulePersist();
    this.renderAll();
  }

  private moveCollageLayer(id: string, to: 'front' | 'back'): void {
    const layers = this.collage.layers;
    const i = layers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const [l] = layers.splice(i, 1);
    if (to === 'front') layers.push(l);
    else layers.unshift(l);
    this.schedulePersist();
    void this.renderStage();
  }

  private renderCollageInspector(): void {
    const doc = this.collage;
    const layer = this.getCollageLayer();
    const dis = layer ? '' : 'disabled';
    const l: CollageLayer = layer ?? {
      id: '',
      specId: '',
      cx: 0,
      cy: 0,
      w: 0,
      rotation: 0,
      flipX: false,
      opacity: 1,
      blend: 'normal',
    };
    const layerSpec = layer ? this.findSpecimen(layer.specId) : null;
    const specimens = this.doc.items.filter((it): it is SpecimenCard => it.kind === 'specimen');
    const used = new Set(doc.layers.map((x) => x.specId));
    const credits = collectCollageCredits(
      doc.layers.map((x) => this.findSpecimen(x.specId)).filter((x): x is SpecimenCard => Boolean(x))
    );

    this.inspectorEl.innerHTML = `
      <div class="section${this.openSections.sec1 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec1">
          <div class="section-head-left">
            <span class="section-title">01 ARTBOARD</span>
            <span class="section-badge">${COLLAGE_SIZES[doc.size].w}×${COLLAGE_SIZES[doc.size].h}</span>
          </div>
        </div>
        <div class="section-body">
          <div class="ctrl-row">
            <div class="ctrl-label"><span>SIZE</span></div>
            <div class="chip-grid">
              ${(Object.keys(COLLAGE_SIZES) as CollageSizeId[])
                .map(
                  (id) =>
                    `<button type="button" class="seg-btn${doc.size === id ? ' active' : ''}" data-csize="${id}">${COLLAGE_SIZES[id].label}</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>PAPER</span></div>
            <div class="chip-grid">
              ${COLLAGE_PAPERS.map(
                ([hex, lbl]) =>
                  `<button type="button" class="seg-btn paper-chip${doc.paper === hex ? ' active' : ''}" data-cpaper="${hex}">${
                    hex === 'none' ? '' : `<i style="background:${hex}"></i>`
                  }${lbl}</button>`
              ).join('')}
            </div>
          </div>
        </div>
      </div>

      <div class="section${this.openSections.sec2 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec2">
          <div class="section-head-left">
            <span class="section-title">02 LAYER</span>
            <span class="section-badge">${layerSpec ? escapeHtml(layerSpec.label) : 'NONE SELECTED'}</span>
          </div>
        </div>
        <div class="section-body">
          <div class="ctrl-row">
            <div class="ctrl-label"><span>ROTATION</span><strong id="val-crot">${Math.round(l.rotation)}°</strong></div>
            <input type="range" class="slider" id="rng-crot" min="-180" max="180" step="1" value="${l.rotation}" ${dis} />
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>OPACITY</span><strong id="val-cop">${Math.round(l.opacity * 100)}%</strong></div>
            <input type="range" class="slider" id="rng-cop" min="0.05" max="1" step="0.01" value="${l.opacity}" ${dis} />
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>BLEND</span></div>
            <div class="seg-row">
              ${(
                [
                  ['normal', 'NORMAL'],
                  ['multiply', 'MULTIPLY'],
                  ['screen', 'SCREEN'],
                  ['difference', 'DIFF'],
                ] as const
              )
                .map(
                  ([b, lbl]) =>
                    `<button type="button" class="seg-btn${layer && l.blend === b ? ' active' : ''}" data-cblend="${b}" ${dis}>${lbl}</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="btn-grid-3">
            <button type="button" class="full-btn${l.flipX ? ' outline-signal' : ''}" id="col-flip" ${dis}>FLIP</button>
            <button type="button" class="full-btn" id="col-back" ${dis} title="Send to back ([)">TO BACK</button>
            <button type="button" class="full-btn" id="col-front" ${dis} title="Bring to front (])">TO FRONT</button>
          </div>
          <div class="btn-grid-3">
            <button type="button" class="full-btn" id="col-dup" ${dis}>DUPLICATE</button>
            <button type="button" class="full-btn" id="col-edit" ${dis}>EDIT PLATE</button>
            <button type="button" class="full-btn warn" id="col-del" ${dis} title="Remove layer (Delete)">REMOVE</button>
          </div>
        </div>
      </div>

      <div class="section${this.openSections.sec3 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec3">
          <div class="section-head-left">
            <span class="section-title">03 ADD PLATES</span>
            <span class="section-badge">${specimens.length} ON BOARD</span>
          </div>
        </div>
        <div class="section-body">
          ${
            specimens.length === 0
              ? `<div class="meta-box">No plates on the pinboard yet. Forage or upload some first.</div>`
              : `<div class="collage-plate-grid">
                  ${specimens
                    .map(
                      (sp) => `
                    <button type="button" class="collage-plate-pick${used.has(sp.id) ? ' used' : ''}" data-cadd="${escapeAttr(sp.id)}" title="Place ${escapeAttr(sp.label)}">
                      <img alt="" data-cthumb="${escapeAttr(sp.id)}" />
                      <span>${escapeHtml(sp.label)}</span>
                    </button>`
                    )
                    .join('')}
                </div>`
          }
        </div>
      </div>

      <div class="section${this.openSections.sec4 ? '' : ' collapsed'}">
        <div class="section-head" data-toggle-sec="sec4">
          <div class="section-head-left">
            <span class="section-title">04 OUTPUT</span>
            <span class="section-badge">${this.pngScale}× PNG</span>
          </div>
        </div>
        <div class="section-body">
          <div class="btn-grid-2">
            <button type="button" class="full-btn" id="col-dl-png" ${doc.layers.length ? '' : 'disabled'}>EXPORT .PNG</button>
            <button type="button" class="full-btn" id="col-dl-svg" ${doc.layers.length ? '' : 'disabled'}>EXPORT .SVG</button>
          </div>
          <div class="btn-grid-2">
            <button type="button" class="full-btn outline-signal" id="col-tessel" ${doc.layers.length ? '' : 'disabled'}>SEND TESSEL ↗</button>
            <button type="button" class="full-btn" id="col-mimeo" ${doc.layers.length ? '' : 'disabled'}>SEND MIMEO ↗</button>
          </div>
          <div class="ctrl-row">
            <div class="ctrl-label"><span>CREDITS</span><a href="#" id="col-copy-credits">COPY</a></div>
            <div class="meta-box collage-credits">${
              credits.length ? escapeHtml(formatCreditsText(credits)).replace(/\n/g, '<br/>') : 'Credits for every plate you place show up here and ride along inside each export.'
            }</div>
          </div>
        </div>
      </div>
    `;

    // Thumbnails for the plate picker
    this.inspectorEl.querySelectorAll<HTMLImageElement>('[data-cthumb]').forEach((imgEl) => {
      const sp = this.findSpecimen(imgEl.dataset.cthumb || '');
      if (!sp) return;
      void this.loadSpecimenImage(sp)
        .then((img) => {
          imgEl.src = sp.showPrepped
            ? renderPreparedPlatePreview(img, sp.prep, sp.label, 640).dataUrl
            : img.src;
        })
        .catch(() => {
          if (sp.source.kind === 'archive' && sp.source.thumbUrl) {
            imgEl.src = resolveFetchableImageUrl(sp.source.thumbUrl);
          }
        });
    });

    this.wireCollageInspector(layer);
  }

  private wireCollageInspector(layer: CollageLayer | null): void {
    const q = <T extends HTMLElement = HTMLElement>(sel: string) =>
      this.inspectorEl.querySelector<T>(sel);
    const layerEl = () =>
      layer ? this.surfaceEl.querySelector<HTMLElement>(`[data-layer-id="${layer.id}"]`) : null;
    const restyle = () => {
      const el = layerEl();
      if (el && layer) this.applyCollageLayerStyle(el, layer);
      this.schedulePersist();
    };

    this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-csize]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prev = getCollageSize(this.collage);
        this.collage.size = btn.dataset.csize as CollageSizeId;
        const next = getCollageSize(this.collage);
        // Keep the composition where it was, relative to the artboard
        const k = Math.min(next.w / prev.w, next.h / prev.h);
        for (const l of this.collage.layers) {
          l.cx = Math.round((l.cx / prev.w) * next.w);
          l.cy = Math.round((l.cy / prev.h) * next.h);
          l.w = Math.round(l.w * k);
        }
        this.schedulePersist();
        this.renderAll(true);
      });
    });

    this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-cpaper]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.collage.paper = btn.dataset.cpaper || 'none';
        this.schedulePersist();
        this.renderInspector();
        void this.renderStage();
      });
    });

    this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-cadd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sp = this.findSpecimen(btn.dataset.cadd || '');
        if (sp) this.addSpecimenToCollage(sp, false);
      });
    });

    if (layer) {
      this.bindSlider('#rng-crot', '#val-crot', (v) => {
        layer.rotation = v;
        restyle();
      }, (v) => `${Math.round(v)}°`);
      this.bindSlider('#rng-cop', '#val-cop', (v) => {
        layer.opacity = v;
        restyle();
      }, (v) => `${Math.round(v * 100)}%`);
      this.inspectorEl.querySelectorAll<HTMLButtonElement>('[data-cblend]').forEach((btn) => {
        btn.addEventListener('click', () => {
          layer.blend = btn.dataset.cblend as CollageBlend;
          restyle();
          this.renderInspector();
        });
      });
      q('#col-flip')?.addEventListener('click', () => {
        layer.flipX = !layer.flipX;
        restyle();
        this.renderInspector();
      });
      q('#col-back')?.addEventListener('click', () => this.moveCollageLayer(layer.id, 'back'));
      q('#col-front')?.addEventListener('click', () => this.moveCollageLayer(layer.id, 'front'));
      q('#col-dup')?.addEventListener('click', () => {
        const copy: CollageLayer = { ...layer, id: createBenchId('layer'), cx: layer.cx + 40, cy: layer.cy + 40 };
        this.collage.layers.push(copy);
        this.collageSel = copy.id;
        this.schedulePersist();
        this.renderAll();
      });
      q('#col-edit')?.addEventListener('click', () => this.editCollageLayerPlate());
      q('#col-del')?.addEventListener('click', () => this.removeCollageLayer(layer.id));
    }

    q('#col-dl-png')?.addEventListener('click', () => void this.downloadCollage('png'));
    q('#col-dl-svg')?.addEventListener('click', () => void this.downloadCollage('svg'));
    q('#col-tessel')?.addEventListener('click', () => void this.sendCollage('tesselator', true));
    q('#col-mimeo')?.addEventListener('click', () => void this.sendCollage('mimeographist', true));
    q('#col-copy-credits')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      const specs = this.collage.layers
        .map((x) => this.findSpecimen(x.specId))
        .filter((x): x is SpecimenCard => Boolean(x));
      void copyTextToClipboard(formatCreditsText(collectCollageCredits(specs))).then((ok) =>
        showBenchToast(ok ? 'CREDITS COPIED' : 'COPY FAILED', { tone: ok ? 'signal' : 'warn' })
      );
    });
  }

  private async buildCollageExport(): Promise<{
    svg: string;
    width: number;
    height: number;
    credits: ReturnType<typeof collectCollageCredits>;
  }> {
    const plates = new Map<string, CollagePlateSource>();
    for (const layer of this.collage.layers) {
      if (plates.has(layer.specId)) continue;
      const spec = this.findSpecimen(layer.specId);
      if (!spec) continue;
      const img = await this.loadSpecimenImage(spec);
      const payload = await exportPreparedPlatePayload(img, spec.prep, spec.label, { scale: 2 });
      plates.set(spec.id, { spec, payload });
    }
    return buildCollageSvg(this.collage, plates);
  }

  private async downloadCollage(format: 'png' | 'svg'): Promise<void> {
    if (this.collage.layers.length === 0) {
      showBenchToast('ADD A PLATE TO THE COLLAGE FIRST', { tone: 'warn' });
      return;
    }
    try {
      const built = await this.buildCollageExport();
      const size = this.collage.size;
      if (format === 'svg') {
        downloadBlob(
          `bricoleur-collage-${size}.svg`,
          new Blob([built.svg], { type: 'image/svg+xml;charset=utf-8' })
        );
        showBenchToast(`EXPORTED COLLAGE .SVG (${built.width}×${built.height})`, { tone: 'signal' });
      } else {
        const blob = await rasterizeCollage(built.svg, built.width, built.height, this.pngScale, built.credits);
        downloadBlob(`bricoleur-collage-${size}@${this.pngScale}x.png`, blob);
        showBenchToast(
          `EXPORTED COLLAGE .PNG (${built.width * this.pngScale}×${built.height * this.pngScale})`,
          { tone: 'signal' }
        );
      }
    } catch {
      showBenchToast('COLLAGE EXPORT FAILED (CHECK PLATE CORS)', { tone: 'warn' });
    }
  }

  private async sendCollage(target: 'tesselator' | 'mimeographist', openTab: boolean): Promise<void> {
    if (this.collage.layers.length === 0) {
      showBenchToast('ADD A PLATE TO THE COLLAGE FIRST', { tone: 'warn' });
      return;
    }
    try {
      const built = await this.buildCollageExport();
      const blob = await rasterizeCollage(built.svg, built.width, built.height, 2, built.credits);
      await this.busController.sendToStudio(
        target,
        {
          kind: 'plate-image',
          label: `COLLAGE ${COLLAGE_SIZES[this.collage.size].label}`,
          blob,
          mimeType: 'image/png',
          width: built.width * 2,
          height: built.height * 2,
          hasAlpha: this.collage.paper === 'none',
        },
        target === 'mimeographist' ? { openTab, expectReturn: true } : { openTab }
      );
      showBenchToast(`SENT COLLAGE TO ${target.toUpperCase()} ↗`, { tone: 'signal' });
    } catch {
      showBenchToast(`COULD NOT SEND COLLAGE TO ${target.toUpperCase()}`, { tone: 'warn' });
    }
  }

  private updateHud(activeSpecOverride?: SpecimenCard): void {
    const specimens = this.doc.items.filter((i) => i.kind === 'specimen').length;
    const spec = activeSpecOverride ?? this.getActiveSpecimen();

    if (this.mode === 'collage') {
      const sz = COLLAGE_SIZES[this.collage.size];
      this.hudLeftEl.innerHTML = `MODE <strong>03 COLLAGE</strong> · <strong>${sz.label}</strong> ${sz.w}×${sz.h} · LAYERS <strong>${this.collage.layers.length}</strong>`;
    } else if (this.mode === 'pinboard') {
      this.hudLeftEl.innerHTML = `MODE <strong>01 PINBOARD</strong> · SPECIMENS <strong>${specimens}</strong> · CARDS <strong>${this.doc.items.length}</strong>`;
    } else if (spec) {
      const cw = Math.round(spec.naturalW * spec.prep.crop.w);
      const ch = Math.round(spec.naturalH * spec.prep.crop.h);
      this.hudLeftEl.innerHTML = `MODE <strong>02 PLATE LAB</strong> · <strong>${escapeHtml(spec.label)}</strong> · CROP <strong>${cw}×${ch}</strong> · <strong>${spec.prep.mode.toUpperCase()}</strong>`;
    } else {
      this.hudLeftEl.innerHTML = `MODE <strong>02 PLATE LAB</strong> · NO SPECIMEN`;
    }

    const persistLabel = this.saveState === 'saving' ? 'SAVING…' : 'SAVED LOCAL';
    this.hudRightEl.innerHTML = `<strong>${persistLabel}</strong> · DROP FILES OR PASTE (CTRL+V)`;
  }
}

type PlatePrepStateMimeoGen = 'bitmap-dither' | 'halftone-transfer' | 'photocopy';

/** Turns raw fetch failures into something a person can act on. */
function describeForageError(raw: string, corpusLabel: string): string {
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(raw)) {
    return `Couldn't reach ${corpusLabel}. You may be offline, or the archive is down or blocking requests right now.`;
  }
  if (/\b(429|rate)/i.test(raw)) {
    return `${corpusLabel} is rate limiting searches. Wait a minute, then retry.`;
  }
  return `${corpusLabel} search failed: ${raw}`;
}

/** Treatments whose output drops the paper to transparency. */
function hasTransparentPaper(mode: PlateTreatmentMode): boolean {
  return mode === 'ink-lift' || mode === 'mimeo-vec' || mode === 'trace';
}

function isHexLight(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return false;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 165;
}

function clampRange(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
