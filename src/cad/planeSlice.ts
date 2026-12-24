import cdt2d from 'three-bvh-csg/src/libs/cdt2d.js';
import type { Loop } from './loopMesh';
import type { Shell } from './meshShells';

/*
 * Corte de una malla por un plano horizontal en tiempo lineal. Cada cáscara se parte triángulo
 * a triángulo y el hueco se cierra con una triangulación restringida del contorno, así que el
 * resultado comparte exactamente los mismos vértices a ambos lados y sale cerrado.
 */

/** Los vértices a menos de esta distancia del plano se apartan de él para no generar agujas. */
const SNAP_MM = 0.01;
const POINT_GRID_MM = 1e-3;

interface Segment {
  a: number;
  b: number;
  /** Puntos intermedios ordenados de `a` a `b` donde otro tramo lo cruza. */
  mid: number[];
}

/** Contorno de corte ya planarizado: aristas dirigidas con el sólido a su izquierda. */
export interface SectionContour {
  points: Array<[number, number]>;
  edges: Array<[number, number]>;
}

export interface SlicedShell {
  lower: Float32Array;
  upper: Float32Array;
  contour: SectionContour | null;
}

function segmentCrossing(
  p: readonly [number, number],
  q: readonly [number, number],
  r: readonly [number, number],
  s: readonly [number, number],
): [number, number] | null {
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const ex = s[0] - r[0], ey = s[1] - r[1];
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((r[0] - p[0]) * ey - (r[1] - p[1]) * ex) / den;
  const u = ((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / den;
  if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
  return [p[0] + dx * t, p[1] + dy * t];
}

/** Inserta un vértice en cada cruce propio entre tramos (mallas que se autointersecan). */
function planarize(points: Array<[number, number]>, segments: Segment[], addPoint: (x: number, y: number) => number): void {
  if (segments.length < 4) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of segments) {
    for (const i of [s.a, s.b]) {
      const [x, y] = points[i];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const side = Math.min(256, Math.max(4, Math.ceil(Math.sqrt(segments.length))));
  const cell = Math.max(maxX - minX, maxY - minY, 1e-6) / side;
  const grid = new Map<number, number[]>();
  const seen = new Set<number>();

  segments.forEach((seg, si) => {
    const p = points[seg.a];
    const q = points[seg.b];
    const x0 = Math.floor((Math.min(p[0], q[0]) - minX) / cell);
    const x1 = Math.floor((Math.max(p[0], q[0]) - minX) / cell);
    const y0 = Math.floor((Math.min(p[1], q[1]) - minY) / cell);
    const y1 = Math.floor((Math.max(p[1], q[1]) - minY) / cell);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const key = gx * 1024 + gy;
        const bucket = grid.get(key);
        if (!bucket) {
          grid.set(key, [si]);
          continue;
        }
        for (const oi of bucket) {
          const pair = oi * segments.length + si;
          if (seen.has(pair)) continue;
          seen.add(pair);
          const other = segments[oi];
          if (other.a === seg.a || other.a === seg.b || other.b === seg.a || other.b === seg.b) continue;
          const hit = segmentCrossing(p, q, points[other.a], points[other.b]);
          if (!hit) continue;
          const id = addPoint(hit[0], hit[1]);
          if (id !== seg.a && id !== seg.b && !seg.mid.includes(id)) seg.mid.push(id);
          if (id !== other.a && id !== other.b && !other.mid.includes(id)) other.mid.push(id);
        }
        bucket.push(si);
      }
    }
  });

  for (const seg of segments) {
    if (seg.mid.length < 2) continue;
    const [ax, ay] = points[seg.a];
    seg.mid.sort(
      (i, j) => Math.hypot(points[i][0] - ax, points[i][1] - ay) - Math.hypot(points[j][0] - ax, points[j][1] - ay),
    );
  }
}

/** Une los extremos sueltos de una malla abierta con el tramo recto más corto disponible. */
function closeOpenChains(contour: SectionContour): void {
  const balance = new Map<number, number>();
  for (const [a, b] of contour.edges) {
    balance.set(a, (balance.get(a) ?? 0) - 1);
    balance.set(b, (balance.get(b) ?? 0) + 1);
  }
  const tails: number[] = [];
  const heads: number[] = [];
  for (const [id, n] of balance) {
    for (let k = 0; k < n; k++) tails.push(id);
    for (let k = 0; k < -n; k++) heads.push(id);
  }
  for (const tail of tails) {
    const [x, y] = contour.points[tail];
    let best = -1;
    let bestD = Infinity;
    heads.forEach((h, i) => {
      const d = Math.hypot(contour.points[h][0] - x, contour.points[h][1] - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return;
    contour.edges.push([tail, heads[best]]);
    heads.splice(best, 1);
  }
}

class Soup {
  data: Float32Array;
  length = 0;
  constructor(capacity = 9 * 256) {
    this.data = new Float32Array(capacity);
  }
  private reserve(): void {
    if (this.length + 9 <= this.data.length) return;
    const next = new Float32Array(this.data.length * 2 + 9);
    next.set(this.data);
    this.data = next;
  }
  push(...v: number[]): void {
    this.reserve();
    this.data.set(v, this.length);
    this.length += 9;
  }
  copy(src: Float32Array, at: number): void {
    this.reserve();
    const d = this.data;
    for (let k = 0; k < 9; k++) d[this.length + k] = src[at + k];
    this.length += 9;
  }
  done(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

/** Parte `shell` por `z = cutZ`. Las posiciones de la cáscara deben estar soldadas. */
export function sliceShell(shell: Shell, cutZ: number): SlicedShell {
  const empty = new Float32Array(0);
  if (shell.max[2] <= cutZ + SNAP_MM) return { lower: shell.pos, upper: empty, contour: null };
  if (shell.min[2] >= cutZ - SNAP_MM) return { lower: empty, upper: shell.pos, contour: null };

  const { pos, ids } = shell;
  const lower = new Soup(pos.length);
  const upper = new Soup(pos.length);
  const points: Array<[number, number]> = [];
  const pointIds = new Map<string, number>();
  const addPoint = (x: number, y: number): number => {
    const key = `${Math.round(x / POINT_GRID_MM)},${Math.round(y / POINT_GRID_MM)}`;
    let id = pointIds.get(key);
    if (id === undefined) {
      id = points.length;
      points.push([x, y]);
      pointIds.set(key, id);
    }
    return id;
  };
  const edgePoint = new Map<number, number>();
  const segments: Segment[] = [];
  const crossing: Array<{ tri: number; lone: number; loneAbove: boolean; seg: Segment | null; ab: number; ca: number }> = [];
  const zOf = (corner: number): number => {
    const z = pos[corner * 3 + 2];
    if (z >= cutZ) return z < cutZ + SNAP_MM ? cutZ + SNAP_MM : z;
    return z > cutZ - SNAP_MM ? cutZ - SNAP_MM : z;
  };
  const cut = (c0: number, c1: number): number => {
    // Orden canónico por id: los dos triángulos de la arista obtienen el mismo punto
    const [p, q] = ids[c0] < ids[c1] ? [c0, c1] : [c1, c0];
    const key = ids[p] * shell.vertexCount + ids[q];
    let id = edgePoint.get(key);
    if (id === undefined) {
      const t = (cutZ - zOf(p)) / (zOf(q) - zOf(p));
      id = addPoint(
        pos[p * 3] + (pos[q * 3] - pos[p * 3]) * t,
        pos[p * 3 + 1] + (pos[q * 3 + 1] - pos[p * 3 + 1]) * t,
      );
      edgePoint.set(key, id);
    }
    return id;
  };

  for (let tri = 0; tri < ids.length; tri += 3) {
    const above =
      (pos[tri * 3 + 2] >= cutZ ? 1 : 0) + (pos[tri * 3 + 5] >= cutZ ? 2 : 0) + (pos[tri * 3 + 8] >= cutZ ? 4 : 0);
    if (above === 0 || above === 7) {
      const out = above === 7 ? upper : lower;
      out.copy(pos, tri * 3);
      for (let k = 0; k < 3; k++) out.data[out.length - 7 + k * 3] = zOf(tri + k);
      continue;
    }
    // Vértice solitario a un lado del plano
    const loneAbove = above === 1 || above === 2 || above === 4;
    const mask = loneAbove ? above : 7 - above;
    const lone = mask === 1 ? 0 : mask === 2 ? 1 : 2;
    const a = tri + lone;
    const b = tri + ((lone + 1) % 3);
    const c = tri + ((lone + 2) % 3);
    const ab = cut(a, b);
    const ca = cut(c, a);
    let seg: Segment | null = null;
    if (ab !== ca) {
      // Con la normal hacia fuera, el sólido queda a la izquierda de este sentido
      seg = loneAbove ? { a: ab, b: ca, mid: [] } : { a: ca, b: ab, mid: [] };
      segments.push(seg);
    }
    crossing.push({ tri, lone, loneAbove, seg, ab, ca });
  }

  planarize(points, segments, addPoint);

  for (const { tri, lone, loneAbove, seg, ab, ca } of crossing) {
    const a = tri + lone;
    const b = tri + ((lone + 1) % 3);
    const c = tri + ((lone + 2) % 3);
    const A = [pos[a * 3], pos[a * 3 + 1], zOf(a)];
    const B = [pos[b * 3], pos[b * 3 + 1], zOf(b)];
    const C = [pos[c * 3], pos[c * 3 + 1], zOf(c)];
    const solo = loneAbove ? upper : lower;
    const pair = loneAbove ? lower : upper;
    // Cadena de `ab` a `ca` con los cruces intermedios
    const chain = seg ? [seg.a, ...seg.mid, seg.b] : [ab];
    if (chain[0] !== ab) chain.reverse();
    const P = (i: number): [number, number, number] => [points[i][0], points[i][1], cutZ];
    for (let i = 0; i + 1 < chain.length; i++) {
      solo.push(...A, ...P(chain[i]), ...P(chain[i + 1]));
      pair.push(...C, ...P(chain[i + 1]), ...P(chain[i]));
    }
    pair.push(...B, ...C, ...P(ab));
  }

  const contour: SectionContour = { points, edges: [] };
  for (const seg of segments) {
    const chain = [seg.a, ...seg.mid, seg.b];
    for (let i = 0; i + 1 < chain.length; i++) contour.edges.push([chain[i], chain[i + 1]]);
  }
  closeOpenChains(contour);
  return { lower: lower.done(), upper: upper.done(), contour };
}

/**
 * Triangula la sección mirando a +Z (`up`) o a −Z. Con `hole`, deja abierto ese contorno para
 * coserle una cavidad; devuelve `null` si el hueco no cabe entero dentro de la sección.
 */
export function capSection(contour: SectionContour, z: number, up: boolean, hole?: Loop): Float32Array | null {
  const points = contour.points.slice();
  const width = points.length + (hole?.length ?? 0) + 1;
  // Balance de aristas dirigidas: cruzarla de derecha a izquierda suma su valor al giro
  const wall = new Map<number, number>();
  const constraints: Array<[number, number]> = [];
  const constrained = new Set<number>();
  const constrain = (a: number, b: number): void => {
    const key = Math.min(a, b) * width + Math.max(a, b);
    if (constrained.has(key)) return;
    constrained.add(key);
    constraints.push([a, b]);
  };
  for (const [a, b] of contour.edges) {
    if (a === b) continue;
    constrain(a, b);
    wall.set(a * width + b, (wall.get(a * width + b) ?? 0) + 1);
    wall.set(b * width + a, (wall.get(b * width + a) ?? 0) - 1);
  }
  const holeEdges = new Set<number>();
  if (hole) {
    const base = points.length;
    hole.forEach(([x, y], i) => {
      points.push([x, y]);
      const a = base + i;
      const b = base + ((i + 1) % hole.length);
      constrain(a, b);
      holeEdges.add(a * width + b);
    });
    for (const [a, b] of contour.edges) {
      for (let i = 0; i < hole.length; i++) {
        if (segmentCrossing(points[a], points[b], hole[i], hole[(i + 1) % hole.length])) return null;
      }
    }
  }

  const tris = cdt2d(points, constraints, { delaunay: false });
  const owner = new Map<number, number>();
  tris.forEach((tri, t) => {
    const [a, b, c] = tri;
    const cross =
      (points[b][0] - points[a][0]) * (points[c][1] - points[a][1]) -
      (points[b][1] - points[a][1]) * (points[c][0] - points[a][0]);
    if (cross < 0) {
      tri[1] = c;
      tri[2] = b;
    }
    for (let e = 0; e < 3; e++) owner.set(tri[e] * width + tri[(e + 1) % 3], t);
  });

  // Número de giro por inundación desde el exterior (0) cruzando aristas
  const winding = new Int32Array(tris.length);
  const inHole = new Uint8Array(tris.length);
  const visited = new Uint8Array(tris.length);
  const queue: number[] = [];
  const enter = (t: number, w: number, h: number): void => {
    visited[t] = 1;
    winding[t] = w;
    inHole[t] = h;
    queue.push(t);
  };
  tris.forEach((tri, t) => {
    if (visited[t]) return;
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      if (owner.has(b * width + a)) continue;
      enter(t, wall.get(a * width + b) ?? 0, 0);
      while (queue.length > 0) {
        const cur = queue.pop()!;
        for (let k = 0; k < 3; k++) {
          const u = tris[cur][k];
          const v = tris[cur][(k + 1) % 3];
          const next = owner.get(v * width + u);
          if (next === undefined || visited[next]) continue;
          const crossesHole = holeEdges.has(u * width + v) || holeEdges.has(v * width + u);
          enter(next, winding[cur] + (wall.get(v * width + u) ?? 0), crossesHole ? 1 - inHole[cur] : inHole[cur]);
        }
      }
      return;
    }
  });

  const out = new Soup();
  for (let t = 0; t < tris.length; t++) {
    const w = winding[t];
    if (inHole[t]) {
      if (w !== 1) return null;
      continue;
    }
    const [a, b, c] = tris[t];
    const ccw = w > 0 === up;
    for (let k = 0; k < Math.abs(w); k++) {
      const [p, q, r] = ccw ? [a, b, c] : [a, c, b];
      out.push(points[p][0], points[p][1], z, points[q][0], points[q][1], z, points[r][0], points[r][1], z);
    }
  }
  return out.done();
}
