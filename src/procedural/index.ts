import {
  extractIsolines,
  fmt,
  Noise2D,
  pointsToPathD,
  PRNG,
} from 'mimeographist/core';
import type { ProceduralPlateId } from '../types';

export interface ProceduralPlateMeta {
  id: ProceduralPlateId;
  name: string;
  tagline: string;
  defaultSeed: string;
  defaultComplexity: number;
  defaultDensity: number;
  defaultStrokeWeight: number;
}

export const PROCEDURAL_PLATES: ProceduralPlateMeta[] = [
  {
    id: 'topographic',
    name: 'TOPO CONTOURS',
    tagline: 'Marching-squares elevation isolines & survey ticks',
    defaultSeed: 'TOPO-44',
    defaultComplexity: 55,
    defaultDensity: 60,
    defaultStrokeWeight: 1.4,
  },
  {
    id: 'moire',
    name: 'MOIRÉ RULING',
    tagline: 'Rotated optical interference lines & wave plates',
    defaultSeed: 'MOIR-19',
    defaultComplexity: 50,
    defaultDensity: 62,
    defaultStrokeWeight: 1.2,
  },
  {
    id: 'warp-field',
    name: 'WARP STRATA',
    tagline: 'Domain-warped flow bands & silk topography',
    defaultSeed: 'WARP-07',
    defaultComplexity: 62,
    defaultDensity: 56,
    defaultStrokeWeight: 1.5,
  },
  {
    id: 'swiss-construct',
    name: 'SWISS CONSTRUCT',
    tagline: 'Modular Bauhaus/brutalist grid partitions & arcs',
    defaultSeed: 'GRID-88',
    defaultComplexity: 52,
    defaultDensity: 55,
    defaultStrokeWeight: 1.6,
  },
  {
    id: 'orbital-diagram',
    name: 'ORBITAL DIAGRAM',
    tagline: 'Celestial epicycloids, reticles & harmonic orbits',
    defaultSeed: 'ORBT-31',
    defaultComplexity: 58,
    defaultDensity: 50,
    defaultStrokeWeight: 1.3,
  },
  {
    id: 'monoliths',
    name: 'MONOLITHS',
    tagline: 'Isometric brutalist architectural block studies',
    defaultSeed: 'MONO-63',
    defaultComplexity: 54,
    defaultDensity: 58,
    defaultStrokeWeight: 1.5,
  },
];

export interface ProceduralPlateRenderOptions {
  generatorId: ProceduralPlateId;
  seed: string;
  width: number;
  height: number;
  complexity: number; // 10..100
  density: number; // 10..100
  strokeWeight: number; // 0.5..4.0
  primaryInk: string;
  spotInk: string;
  paper: string;
  transparentBg?: boolean;
}

/**
 * Generates a 100% deterministic, zero-DOM, pure-vector SVG plate suitable for
 * direct embedding into BRICOLEUR covers, SVG exports, or MIMEOGRAPHIST density maps.
 */
export function buildProceduralPlateSvg(opts: ProceduralPlateRenderOptions): string {
  const {
    generatorId,
    seed,
    width,
    height,
    complexity,
    density,
    strokeWeight,
    primaryInk,
    spotInk,
    paper,
    transparentBg = false,
  } = opts;
  const rng = new PRNG(`${generatorId}::${seed}`);
  const noise = new Noise2D(`${generatorId}::${seed}`);
  const compN = Math.max(0.1, Math.min(1, complexity / 100));
  const densN = Math.max(0.1, Math.min(1, density / 100));
  const sw = Math.max(0.5, Math.min(4.5, strokeWeight));

  const body: string[] = [];
  if (!transparentBg) {
    body.push(`<rect width="${fmt(width)}" height="${fmt(height)}" fill="${paper}"/>`);
  }

  if (generatorId === 'topographic') {
    const cols = 72;
    const rows = Math.max(36, Math.round((cols * height) / width));
    const grid = new Float32Array(cols * rows);
    const ox = rng.range(0, 400);
    const oy = rng.range(0, 400);
    const freq = 1.4 + compN * 3.2;

    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const nx = (i / (cols - 1)) * freq + ox;
        const ny = (j / (rows - 1)) * freq * (height / width) + oy;
        const n = noise.fbm(nx, ny, 4);
        const ridge = 1 - Math.abs(n * 2 - 1);
        grid[j * cols + i] = n * 0.65 + ridge * 0.35;
      }
    }

    const levels = Math.round(7 + densN * 18);
    for (let l = 1; l <= levels; l++) {
      const thresh = 0.12 + (l / (levels + 1)) * 0.78;
      const iso = extractIsolines(grid, cols, rows, width, height, thresh, {
        simplifyTolerance: 1.4,
        smoothPasses: 1,
        minLength: 10,
      });
      const isIndex = l % 5 === 0;
      const stroke = isIndex ? spotInk : primaryInk;
      const w = isIndex ? sw * 1.45 : sw * 0.85;
      const d = iso.paths.join(' ');
      if (d) {
        body.push(
          `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${fmt(w)}" stroke-linecap="round"/>`
        );
      }
    }
    // Survey crosshairs
    const marks = 4;
    for (let m = 0; m < marks; m++) {
      const mx = rng.range(width * 0.14, width * 0.86);
      const my = rng.range(height * 0.14, height * 0.86);
      const r = Math.min(width, height) * 0.018;
      body.push(
        `<path d="M${fmt(mx - r)} ${fmt(my)}H${fmt(mx + r)}M${fmt(mx)} ${fmt(my - r)}V${fmt(my + r)}" stroke="${spotInk}" stroke-width="${fmt(sw)}"/>`
      );
    }
  } else if (generatorId === 'moire') {
    const count = Math.round(28 + densN * 68);
    const angleA = rng.range(-18, 18);
    const angleB = angleA + rng.range(3.5, 16) * (0.4 + compN);
    const diag = Math.hypot(width, height);
    const cx = width * 0.5;
    const cy = height * 0.5;

    const buildRuling = (angleDeg: number, color: string, bend: number) => {
      const paths: string[] = [];
      const rad = (angleDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const steps = 22;
      for (let i = 0; i < count; i++) {
        const u = (i / (count - 1) - 0.5) * diag * 1.15;
        const pts: { x: number; y: number }[] = [];
        for (let s = 0; s <= steps; s++) {
          const v = (s / steps - 0.5) * diag * 1.15;
          const wave = Math.sin((v / diag) * Math.PI * (2 + compN * 4) + i * 0.14) * bend;
          const lx = u + wave;
          const ly = v;
          pts.push({
            x: cx + lx * cos - ly * sin,
            y: cy + lx * sin + ly * cos,
          });
        }
        paths.push(pointsToPathD(pts, false));
      }
      return `<path d="${paths.join(' ')}" fill="none" stroke="${color}" stroke-width="${fmt(sw * 0.9)}"/>`;
    };

    body.push(buildRuling(angleA, primaryInk, width * 0.014 * compN));
    body.push(buildRuling(angleB, spotInk, width * 0.022 * compN));

    // Optional concentric interference rings
    const rings = Math.round(6 + densN * 14);
    const rcx = width * rng.range(0.32, 0.68);
    const rcy = height * rng.range(0.32, 0.68);
    const maxR = Math.min(width, height) * 0.44;
    for (let r = 1; r <= rings; r++) {
      body.push(
        `<circle cx="${fmt(rcx)}" cy="${fmt(rcy)}" r="${fmt((maxR * r) / rings)}" fill="none" stroke="${primaryInk}" stroke-width="${fmt(sw * 0.7)}" stroke-opacity="0.72"/>`
      );
    }
  } else if (generatorId === 'warp-field') {
    const cols = 64;
    const rows = Math.max(36, Math.round((cols * height) / width));
    const grid = new Float32Array(cols * rows);
    const ox = rng.range(0, 300);
    const oy = rng.range(0, 300);
    const warpAmt = 0.8 + compN * 2.4;

    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = (i / (cols - 1)) * 2.6;
        const y = (j / (rows - 1)) * 2.6 * (height / width);
        const wx = noise.fbm(x + ox, y + oy, 3);
        const wy = noise.fbm(x + ox + 17.3, y + oy + 9.1, 3);
        const v = noise.fbm(x + wx * warpAmt, y + wy * warpAmt, 4);
        grid[j * cols + i] = Math.sin(v * Math.PI * (3 + densN * 5)) * 0.5 + 0.5;
      }
    }

    const levels = Math.round(8 + densN * 14);
    for (let l = 1; l <= levels; l++) {
      const thresh = l / (levels + 1);
      const iso = extractIsolines(grid, cols, rows, width, height, thresh, {
        simplifyTolerance: 1.5,
        smoothPasses: 1,
        minLength: 10,
      });
      const d = iso.paths.join(' ');
      if (d) {
        const useSpot = l % 4 === 0;
        body.push(
          `<path d="${d}" fill="none" stroke="${useSpot ? spotInk : primaryInk}" stroke-width="${fmt(useSpot ? sw * 1.3 : sw * 0.9)}"/>`
        );
      }
    }
  } else if (generatorId === 'swiss-construct') {
    const cols = Math.round(3 + compN * 4);
    const rows = Math.round(3 + compN * 5);
    const cw = width / cols;
    const ch = height / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        const y = r * ch;
        const roll = rng.next();
        const fill = rng.next() < 0.24 ? spotInk : primaryInk;

        if (roll < 0.22 * densN) {
          body.push(`<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(cw)}" height="${fmt(ch)}" fill="${fill}"/>`);
        } else if (roll < 0.48 * densN) {
          // Quarter arc / circle construct
          const corner = rng.int(0, 3);
          const rx = cw;
          const ry = ch;
          const d =
            corner === 0
              ? `M${fmt(x)} ${fmt(y)}H${fmt(x + rx)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x)} ${fmt(y + ry)}Z`
              : corner === 1
                ? `M${fmt(x + rx)} ${fmt(y)}V${fmt(y + ry)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x)} ${fmt(y)}Z`
                : corner === 2
                  ? `M${fmt(x + rx)} ${fmt(y + ry)}H${fmt(x)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x + rx)} ${fmt(y)}Z`
                  : `M${fmt(x)} ${fmt(y + ry)}V${fmt(y)}A${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(x + rx)} ${fmt(y + ry)}Z`;
          body.push(`<path d="${d}" fill="${fill}"/>`);
        } else if (roll < 0.72 * densN) {
          // Diagonal hatch lines inside cell
          const stripes = Math.round(4 + densN * 6);
          const dParts: string[] = [];
          for (let s = 0; s < stripes; s++) {
            const yy = y + (ch * (s + 0.5)) / stripes;
            dParts.push(`M${fmt(x)} ${fmt(yy)}H${fmt(x + cw)}`);
          }
          body.push(
            `<path d="${dParts.join(' ')}" stroke="${fill}" stroke-width="${fmt(sw * 1.1)}"/>`
          );
        } else if (roll < 0.88 * densN) {
          const rad = Math.min(cw, ch) * 0.36;
          body.push(
            `<circle cx="${fmt(x + cw * 0.5)}" cy="${fmt(y + ch * 0.5)}" r="${fmt(rad)}" fill="none" stroke="${fill}" stroke-width="${fmt(sw * 1.4)}"/>`
          );
        }
      }
    }
    // Hairline structural grid overlay
    const gridLines: string[] = [];
    for (let c = 1; c < cols; c++) {
      gridLines.push(`M${fmt(c * cw)} 0V${fmt(height)}`);
    }
    for (let r = 1; r < rows; r++) {
      gridLines.push(`M0 ${fmt(r * ch)}H${fmt(width)}`);
    }
    body.push(
      `<path d="${gridLines.join(' ')}" stroke="${primaryInk}" stroke-width="${fmt(sw * 0.7)}" stroke-opacity="0.45"/>`
    );
  } else if (generatorId === 'orbital-diagram') {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const baseR = Math.min(width, height) * 0.38;

    // Reticle axes & ticks
    body.push(
      `<path d="M${fmt(width * 0.08)} ${fmt(cy)}H${fmt(width * 0.92)}M${fmt(cx)} ${fmt(height * 0.08)}V${fmt(height * 0.92)}" stroke="${primaryInk}" stroke-width="${fmt(sw * 0.7)}" stroke-dasharray="4 4" stroke-opacity="0.6"/>`
    );

    // Concentric orbital rings
    const ringCount = Math.round(4 + densN * 8);
    for (let i = 1; i <= ringCount; i++) {
      const r = (baseR * i) / ringCount;
      const dashed = i % 3 === 0 ? ' stroke-dasharray="3 5"' : '';
      body.push(
        `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" fill="none" stroke="${i === ringCount ? spotInk : primaryInk}" stroke-width="${fmt(sw * (i === ringCount ? 1.3 : 0.85))}"${dashed}/>`
      );
    }

    // Harmonic epicycloid / Lissajous rosette
    const k1 = rng.int(2, Math.round(3 + compN * 5));
    const k2 = rng.int(3, Math.round(5 + compN * 6));
    const phase = rng.range(0, Math.PI * 2);
    const pts: { x: number; y: number }[] = [];
    const steps = 260;
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * Math.PI * 2;
      const r = baseR * (0.58 + 0.34 * Math.cos(k1 * t + phase));
      const x = cx + r * Math.cos(t) + baseR * 0.14 * Math.cos(k2 * t);
      const y = cy + r * Math.sin(t) - baseR * 0.14 * Math.sin(k2 * t);
      pts.push({ x, y });
    }
    body.push(
      `<path d="${pointsToPathD(pts, true)}" fill="none" stroke="${primaryInk}" stroke-width="${fmt(sw * 1.25)}"/>`
    );

    // Tilted elliptical orbit + celestial nodes
    const tilt = rng.range(-42, 42);
    body.push(
      `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(baseR * 1.06)}" ry="${fmt(baseR * 0.36)}" transform="rotate(${fmt(tilt)} ${fmt(cx)} ${fmt(cy)})" fill="none" stroke="${spotInk}" stroke-width="${fmt(sw * 1.2)}"/>`
    );
    const nodes = Math.round(5 + densN * 7);
    for (let n = 0; n < nodes; n++) {
      const a = rng.range(0, Math.PI * 2);
      const dist = baseR * rng.range(0.25, 1.02);
      const nx = cx + Math.cos(a) * dist;
      const ny = cy + Math.sin(a) * dist;
      const nr = rng.range(3, 9);
      body.push(
        `<circle cx="${fmt(nx)}" cy="${fmt(ny)}" r="${fmt(nr)}" fill="${n % 2 === 0 ? spotInk : primaryInk}"/>`
      );
    }
  } else {
    // monoliths — isometric concrete architectural block cluster
    const blocks = Math.round(8 + densN * 16);
    const list: { x: number; y: number; bw: number; bh: number; depth: number; spot: boolean }[] = [];
    for (let i = 0; i < blocks; i++) {
      const bw = width * rng.range(0.08, 0.24 * (1.2 - compN * 0.3));
      const bh = height * rng.range(0.14, 0.56);
      const x = rng.range(width * 0.1, width * 0.9 - bw);
      const y = rng.range(height * 0.12, height * 0.88 - bh);
      const depth = Math.min(bw, bh) * rng.range(0.22, 0.45);
      list.push({ x, y, bw, bh, depth, spot: rng.next() < 0.22 });
    }
    list.sort((a, b) => a.y + a.bh - (b.y + b.bh));

    for (const b of list) {
      const dx = b.depth * 0.72;
      const dy = -b.depth * 0.52;
      // Front face
      body.push(
        `<rect x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.bw)}" height="${fmt(b.bh)}" fill="${paper}" stroke="${primaryInk}" stroke-width="${fmt(sw * 1.15)}"/>`
      );
      // Top isometric face
      body.push(
        `<polygon points="${fmt(b.x)},${fmt(b.y)} ${fmt(b.x + dx)},${fmt(b.y + dy)} ${fmt(b.x + b.bw + dx)},${fmt(b.y + dy)} ${fmt(b.x + b.bw)},${fmt(b.y)}" fill="${b.spot ? spotInk : primaryInk}" stroke="${primaryInk}" stroke-width="${fmt(sw)}"/>`
      );
      // Side face with brutalist hatch
      const sx0 = b.x + b.bw;
      const sy0 = b.y;
      body.push(
        `<polygon points="${fmt(sx0)},${fmt(sy0)} ${fmt(sx0 + dx)},${fmt(sy0 + dy)} ${fmt(sx0 + dx)},${fmt(sy0 + b.bh + dy)} ${fmt(sx0)},${fmt(sy0 + b.bh)}" fill="${paper}" stroke="${primaryInk}" stroke-width="${fmt(sw)}"/>`
      );
      const ribs = Math.max(3, Math.round(b.bh / 18));
      const hatch: string[] = [];
      for (let r = 1; r < ribs; r++) {
        const yy = sy0 + (b.bh * r) / ribs;
        hatch.push(`M${fmt(sx0)} ${fmt(yy)}L${fmt(sx0 + dx)} ${fmt(yy + dy)}`);
      }
      body.push(`<path d="${hatch.join(' ')}" stroke="${primaryInk}" stroke-width="${fmt(sw * 0.75)}"/>`);
      // Window slit accents
      if (b.bw > width * 0.11) {
        const cols = rng.int(2, 4);
        for (let c = 0; c < cols; c++) {
          const wx = b.x + b.bw * (0.15 + (c * 0.7) / cols);
          body.push(
            `<line x1="${fmt(wx)}" y1="${fmt(b.y + 12)}" x2="${fmt(wx)}" y2="${fmt(b.y + b.bh - 12)}" stroke="${b.spot ? spotInk : primaryInk}" stroke-width="${fmt(sw * 0.65)}" stroke-opacity="0.55"/>`
          );
        }
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(width)} ${fmt(height)}" width="${fmt(width)}" height="${fmt(height)}">${body.join('')}</svg>`;
}
