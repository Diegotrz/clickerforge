import * as THREE from 'three';
import { geometryFromPositions, positionsOf } from './geometryOps';
import { concatPositions, countOpenEdges, flipWinding, splitShells, type Shell } from './meshShells';

/**
 * Malla externa saneada, en sus unidades originales: vértices soldados, separada en cáscaras,
 * todas con normales hacia fuera y sin cavidades internas (el clicker necesita la figura maciza).
 */
export interface FigureSource {
  shells: Shell[];
  positions: Float32Array;
  triangleCount: number;
  filledCavities: number;
  /** Se calcula al pedirlo: ver {@link countSourceOpenEdges}. */
  openEdges?: number;
}

/** Aristas sin cerrar de la malla original (0 si es un sólido correcto). */
export function countSourceOpenEdges(source: FigureSource): number {
  source.openEdges ??= source.shells.reduce((sum, s) => sum + countOpenEdges(s.ids), 0);
  return source.openEdges;
}

const cache = new WeakMap<THREE.BufferGeometry, FigureSource>();

function insideBox(inner: Shell, outer: Shell): boolean {
  for (let k = 0; k < 3; k++) {
    if (inner.min[k] < outer.min[k] || inner.max[k] > outer.max[k]) return false;
  }
  return true;
}

export function getFigureSource(geometry: THREE.BufferGeometry): FigureSource {
  const known = cache.get(geometry);
  if (known) return known;

  const clean = geometry.userData.__csgNormalized === true ? geometry : geometryFromPositions(positionsOf(geometry));
  let shells = splitShells(positionsOf(clean)).filter((s) => s.pos.length >= 9 * 4);
  if (clean !== geometry) clean.dispose();

  const flip = (s: Shell): void => {
    flipWinding(s.pos, s.ids);
    s.volumeMm3 = -s.volumeMm3;
  };
  // Una matriz con espejo (escala negativa en GLB) invierte la malla entera
  if (shells.reduce((sum, s) => sum + s.volumeMm3, 0) < 0) shells.forEach(flip);

  const solids = shells.filter((s) => s.volumeMm3 >= 0);
  let filledCavities = 0;
  shells = shells.filter((s) => {
    if (s.volumeMm3 >= 0) return true;
    if (solids.some((o) => o.volumeMm3 > -s.volumeMm3 && insideBox(s, o))) {
      filledCavities++;
      return false;
    }
    flip(s);
    return true;
  });

  const positions = concatPositions(shells.map((s) => s.pos));
  const source: FigureSource = {
    shells,
    positions,
    triangleCount: positions.length / 9,
    filledCavities,
  };
  cache.set(geometry, source);
  return source;
}

/** Copia de la cáscara con `matrix` aplicada (rotación propia + escala uniforme + traslación). */
export function transformShell(shell: Shell, matrix: THREE.Matrix4): Shell {
  const m = matrix.elements;
  const src = shell.pos;
  const pos = new Float32Array(src.length);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    pos[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    pos[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    pos[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    for (let k = 0; k < 3; k++) {
      const v = pos[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  const det = matrix.determinant();
  return {
    pos,
    ids: shell.ids,
    vertexCount: shell.vertexCount,
    volumeMm3: shell.volumeMm3 * det,
    areaMm2: shell.areaMm2 * Math.cbrt(Math.abs(det)) ** 2,
    min,
    max,
  };
}

const BUCKETS = 256;

/** Figura orientada (sin escalar) lista para medir secciones horizontales en ~O(√n). */
export class FigureSections {
  readonly pos: Float32Array;
  readonly min = [Infinity, Infinity, Infinity];
  readonly max = [-Infinity, -Infinity, -Infinity];
  private readonly start: Uint32Array;
  private readonly tris: Uint32Array;
  private readonly sections = new Map<number, Float32Array>();

  constructor(source: Float32Array, rotation: THREE.Matrix4) {
    const m = rotation.elements;
    const pos = new Float32Array(source.length);
    const { min, max } = this;
    for (let i = 0; i < source.length; i += 3) {
      const x = source[i], y = source[i + 1], z = source[i + 2];
      const rx = m[0] * x + m[4] * y + m[8] * z;
      const ry = m[1] * x + m[5] * y + m[9] * z;
      const rz = m[2] * x + m[6] * y + m[10] * z;
      pos[i] = rx; pos[i + 1] = ry; pos[i + 2] = rz;
      if (rx < min[0]) min[0] = rx;
      if (rx > max[0]) max[0] = rx;
      if (ry < min[1]) min[1] = ry;
      if (ry > max[1]) max[1] = ry;
      if (rz < min[2]) min[2] = rz;
      if (rz > max[2]) max[2] = rz;
    }
    this.pos = pos;

    const triCount = pos.length / 9;
    const lo = new Uint8Array(triCount);
    const hi = new Uint8Array(triCount);
    const start = new Uint32Array(BUCKETS + 1);
    for (let t = 0; t < triCount; t++) {
      const p = t * 9;
      const a = pos[p + 2], b = pos[p + 5], c = pos[p + 8];
      lo[t] = this.bucketOf(Math.min(a, b, c));
      hi[t] = this.bucketOf(Math.max(a, b, c));
      for (let k = lo[t]; k <= hi[t]; k++) start[k + 1]++;
    }
    for (let k = 0; k < BUCKETS; k++) start[k + 1] += start[k];
    const cursor = start.slice();
    const tris = new Uint32Array(start[BUCKETS]);
    for (let t = 0; t < triCount; t++) {
      for (let k = lo[t]; k <= hi[t]; k++) tris[cursor[k]++] = t;
    }
    this.start = start;
    this.tris = tris;
  }

  private bucketOf(z: number): number {
    const span = Math.max(this.max[2] - this.min[2], 1e-9);
    return Math.min(BUCKETS - 1, Math.max(0, Math.floor(((z - this.min[2]) / span) * BUCKETS)));
  }

  /** Tramos `[ax, ay, bx, by]` de la sección a la altura `z`, con el sólido a la izquierda. */
  at(z: number): Float32Array {
    const span = Math.max(this.max[2] - this.min[2], 1e-9);
    const key = Math.round(((z - this.min[2]) / span) * 8192);
    const known = this.sections.get(key);
    if (known) return known;
    // Media celda de desfase: evita pasar justo por anillos de vértices
    const plane = this.min[2] + ((key + 0.37) / 8192) * span;
    const out: number[] = [];
    if (plane > this.min[2] && plane < this.max[2]) {
      const { pos, tris, start } = this;
      const bucket = this.bucketOf(plane);
      for (let i = start[bucket]; i < start[bucket + 1]; i++) {
        const p = tris[i] * 9;
        const above = (pos[p + 2] >= plane ? 1 : 0) + (pos[p + 5] >= plane ? 2 : 0) + (pos[p + 8] >= plane ? 4 : 0);
        if (above === 0 || above === 7) continue;
        const loneAbove = above === 1 || above === 2 || above === 4;
        const mask = loneAbove ? above : 7 - above;
        const a = mask === 1 ? 0 : mask === 2 ? 1 : 2;
        const pa = p + a * 3;
        const pb = p + ((a + 1) % 3) * 3;
        const pc = p + ((a + 2) % 3) * 3;
        const tb = (plane - pos[pa + 2]) / (pos[pb + 2] - pos[pa + 2]);
        const tc = (plane - pos[pa + 2]) / (pos[pc + 2] - pos[pa + 2]);
        const bx = pos[pa] + (pos[pb] - pos[pa]) * tb;
        const by = pos[pa + 1] + (pos[pb + 1] - pos[pa + 1]) * tb;
        const cx = pos[pa] + (pos[pc] - pos[pa]) * tc;
        const cy = pos[pa + 1] + (pos[pc + 1] - pos[pa + 1]) * tc;
        if (loneAbove) out.push(bx, by, cx, cy);
        else out.push(cx, cy, bx, by);
      }
    }
    const segs = Float32Array.from(out);
    if (this.sections.size > 2000) this.sections.clear();
    this.sections.set(key, segs);
    return segs;
  }
}

function windingAt(segs: Float32Array, x: number, y: number): number {
  let w = 0;
  for (let i = 0; i < segs.length; i += 4) {
    const ay = segs[i + 1];
    const by = segs[i + 3];
    if (ay <= y === by <= y) continue;
    const t = (y - ay) / (by - ay);
    if (segs[i] + (segs[i + 2] - segs[i]) * t > x) w += by > ay ? 1 : -1;
  }
  return w;
}

/** Distancia entre un tramo y el cuadrado `|x|, |y| ≤ h`; 0 si se tocan. */
function segmentToSquare(ax: number, ay: number, bx: number, by: number, h: number): number {
  const da = Math.hypot(Math.max(Math.abs(ax) - h, 0), Math.max(Math.abs(ay) - h, 0));
  const db = Math.hypot(Math.max(Math.abs(bx) - h, 0), Math.max(Math.abs(by) - h, 0));
  let best = Math.min(da, db);
  if (best === 0) return 0;
  const dx = bx - ax;
  const dy = by - ay;
  // Recorte de Liang-Barsky contra el cuadrado
  const tx0 = dx === 0 ? (Math.abs(ax) <= h ? -Infinity : Infinity) : Math.min((-h - ax) / dx, (h - ax) / dx);
  const tx1 = dx === 0 ? (Math.abs(ax) <= h ? Infinity : -Infinity) : Math.max((-h - ax) / dx, (h - ax) / dx);
  const ty0 = dy === 0 ? (Math.abs(ay) <= h ? -Infinity : Infinity) : Math.min((-h - ay) / dy, (h - ay) / dy);
  const ty1 = dy === 0 ? (Math.abs(ay) <= h ? Infinity : -Infinity) : Math.max((-h - ay) / dy, (h - ay) / dy);
  if (Math.max(tx0, ty0, 0) <= Math.min(tx1, ty1, 1)) return 0;
  const len2 = dx * dx + dy * dy;
  if (len2 > 0) {
    for (let k = 0; k < 4; k++) {
      const cx = k & 1 ? h : -h;
      const cy = k & 2 ? h : -h;
      const t = Math.min(1, Math.max(0, ((cx - ax) * dx + (cy - ay) * dy) / len2));
      best = Math.min(best, Math.hypot(ax + dx * t - cx, ay + dy * t - cy));
    }
  }
  return best;
}

/**
 * Pared real (mm) entre el cuadrado de semilado `half` centrado en `(cx, cy)` y el exterior de
 * la sección `segs` escalada por `scale`, saturada en `limit`. Con cáscaras solapadas
 * (`overlapping`), los contornos que quedan dentro de otra no cuentan como pared. Devuelve 0 si
 * el cuadrado asoma o queda fuera del sólido.
 */
export function sectionWallMm(
  segs: Float32Array,
  cx: number,
  cy: number,
  scale: number,
  half: number,
  limit: number,
  overlapping = true,
): number {
  if (segs.length === 0 || windingAt(segs, cx, cy) <= 0) return 0;
  const nudge = 1e-3 / scale;
  let best = limit;
  for (let i = 0; i < segs.length; i += 4) {
    const ax = (segs[i] - cx) * scale;
    const ay = (segs[i + 1] - cy) * scale;
    const bx = (segs[i + 2] - cx) * scale;
    const by = (segs[i + 3] - cy) * scale;
    const reach = half + best;
    if (
      (ax > reach && bx > reach) || (ax < -reach && bx < -reach) ||
      (ay > reach && by > reach) || (ay < -reach && by < -reach)
    ) {
      continue;
    }
    const d = segmentToSquare(ax, ay, bx, by, half);
    if (d >= best) continue;
    if (overlapping) {
      const dx = segs[i + 2] - segs[i];
      const dy = segs[i + 3] - segs[i + 1];
      const len = Math.hypot(dx, dy);
      if (len === 0) continue;
      const mx = (segs[i] + segs[i + 2]) / 2 + (dy / len) * nudge;
      const my = (segs[i + 1] + segs[i + 3]) / 2 - (dx / len) * nudge;
      if (windingAt(segs, mx, my) > 0) continue;
    }
    best = d;
    if (best === 0) return 0;
  }
  return best;
}
