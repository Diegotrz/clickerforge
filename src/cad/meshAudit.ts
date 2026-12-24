import type * as THREE from 'three';

/**
 * Herramientas numéricas de auditoría de mallas (sin CSG ni WebGL).
 * Miden la pieza tal como la verá el laminador: topología tras soldar vértices,
 * volumen por cáscara, espesores de pared y holgura vertical a lo largo del recorrido.
 */

export interface TopologyReport {
  triangleCount: number;
  /** Aristas dirigidas sin su opuesta: agujeros o costuras en T que OrcaSlicer intenta reparar. */
  openEdges: number;
  /** Aristas compartidas por más de dos triángulos. */
  nonManifoldEdges: number;
  degenerateTriangles: number;
  nonFiniteVertices: number;
  /** Volumen firmado (mm³) de cada cáscara conectada, de mayor a menor valor absoluto. */
  shellVolumesMm3: number[];
  volumeMm3: number;
}

/** Intervalo sólido `[inicio, fin]` a lo largo de un rayo, en mm. */
export type SolidInterval = [number, number];

const DEGENERATE_DOUBLE_AREA_MM2 = 1e-6;

function readTriangles(geometry: THREE.BufferGeometry): Float32Array {
  const attr = geometry.getAttribute('position');
  if (!attr) return new Float32Array(0);
  const index = geometry.getIndex();
  if (!index && attr.itemSize === 3 && attr.array instanceof Float32Array && !('isInterleavedBufferAttribute' in attr)) {
    return attr.array;
  }
  const count = Math.floor((index ? index.count : attr.count) / 3) * 3;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const v = index ? index.getX(i) : i;
    out[i * 3] = attr.getX(v);
    out[i * 3 + 1] = attr.getY(v);
    out[i * 3 + 2] = attr.getZ(v);
  }
  return out;
}

/** Analiza la topología de la malla soldando vértices a `weldMm`. */
export function auditMeshTopology(geometry: THREE.BufferGeometry, weldMm = 1e-3): TopologyReport {
  const pos = readTriangles(geometry);
  const triCount = Math.floor(pos.length / 9);
  const scale = 1 / weldMm;
  const ids = new Map<string, number>();
  const corner = new Int32Array(triCount * 3);
  let nonFiniteVertices = 0;

  for (let i = 0; i < triCount * 3; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) nonFiniteVertices++;
    const key = `${Math.round(x * scale)},${Math.round(y * scale)},${Math.round(z * scale)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    corner[i] = id;
  }

  const vertexCount = ids.size;
  const parent = new Int32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  };

  // clave sin dirección -> [balance de direcciones, usos]
  const edges = new Map<number, [number, number]>();
  let degenerateTriangles = 0;

  for (let t = 0; t < triCount; t++) {
    const a = corner[t * 3];
    const b = corner[t * 3 + 1];
    const c = corner[t * 3 + 2];
    const p = t * 9;
    const e1x = pos[p + 3] - pos[p], e1y = pos[p + 4] - pos[p + 1], e1z = pos[p + 5] - pos[p + 2];
    const e2x = pos[p + 6] - pos[p], e2y = pos[p + 7] - pos[p + 1], e2z = pos[p + 8] - pos[p + 2];
    const area2 = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
    if (a === b || b === c || c === a || !(area2 > DEGENERATE_DOUBLE_AREA_MM2)) degenerateTriangles++;
    parent[find(a)] = find(b);
    parent[find(b)] = find(c);
    if (a === b || b === c || c === a) continue;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = u < v ? u * vertexCount + v : v * vertexCount + u;
      const entry = edges.get(key);
      const dir = u < v ? 1 : -1;
      if (entry) {
        entry[0] += dir;
        entry[1]++;
      } else {
        edges.set(key, [dir, 1]);
      }
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const [balance, uses] of edges.values()) {
    openEdges += Math.abs(balance);
    if (uses > 2) nonManifoldEdges++;
  }

  const shells = new Map<number, number>();
  let volumeMm3 = 0;
  for (let t = 0; t < triCount; t++) {
    const p = t * 9;
    const vol =
      (pos[p] * (pos[p + 4] * pos[p + 8] - pos[p + 5] * pos[p + 7]) +
        pos[p + 1] * (pos[p + 5] * pos[p + 6] - pos[p + 3] * pos[p + 8]) +
        pos[p + 2] * (pos[p + 3] * pos[p + 7] - pos[p + 4] * pos[p + 6])) /
      6;
    volumeMm3 += vol;
    const root = find(corner[t * 3]);
    shells.set(root, (shells.get(root) ?? 0) + vol);
  }

  return {
    triangleCount: triCount,
    openEdges,
    nonManifoldEdges,
    degenerateTriangles,
    nonFiniteVertices,
    shellVolumesMm3: [...shells.values()].sort((a, b) => Math.abs(b) - Math.abs(a)),
    volumeMm3,
  };
}

function columnKey(x: number, y: number): number {
  return (x + 50_000) * 100_003 + (y + 50_000);
}

/** Preparación de una malla para lanzar muchos rayos contra ella. */
export class SolidProbe {
  private readonly pos: Float32Array;
  private readonly triCount: number;
  /** Triángulos por celda XY de 1 mm; se construye con la primera columna. */
  private columns: Map<number, number[]> | null = null;

  constructor(geometry: THREE.BufferGeometry) {
    this.pos = readTriangles(geometry);
    this.triCount = Math.floor(this.pos.length / 9);
  }

  /**
   * Intervalos con material a lo largo del rayo (número de giro > 0), incluyendo la parte
   * anterior al origen (distancias negativas). Es la misma regla que usa el laminador al
   * unir cáscaras solapadas.
   */
  cast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    candidates?: number[],
  ): SolidInterval[] {
    const { pos } = this;
    const count = candidates ? candidates.length : this.triCount;
    const hits: Array<[number, number]> = [];
    for (let i = 0; i < count; i++) {
      const p = (candidates ? candidates[i] : i) * 9;
      const ax = pos[p], ay = pos[p + 1], az = pos[p + 2];
      const e1x = pos[p + 3] - ax, e1y = pos[p + 4] - ay, e1z = pos[p + 5] - az;
      const e2x = pos[p + 6] - ax, e2y = pos[p + 7] - ay, e2z = pos[p + 8] - az;
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (det > -1e-12 && det < 1e-12) continue;
      const inv = 1 / det;
      const sx = ox - ax, sy = oy - ay, sz = oz - az;
      const u = (sx * px + sy * py + sz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y;
      const qy = sz * e1x - sx * e1z;
      const qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      // det > 0: el rayo entra por la cara frontal
      hits.push([(e2x * qx + e2y * qy + e2z * qz) * inv, det > 0 ? 1 : -1]);
    }
    hits.sort((a, b) => a[0] - b[0]);

    const out: SolidInterval[] = [];
    let winding = 0;
    let start = 0;
    for (const [dist, step] of hits) {
      const next = winding + step;
      if (winding <= 0 && next > 0) start = dist;
      else if (winding > 0 && next <= 0 && dist - start > 1e-4) {
        const last = out[out.length - 1];
        if (last && start - last[1] < 1e-4) last[1] = dist;
        else out.push([start, dist]);
      }
      winding = next;
    }
    return out;
  }

  /** Intervalos sólidos en Z de la columna vertical `(x, y)`. */
  column(x: number, y: number): SolidInterval[] {
    this.columns ??= this.binColumns();
    const candidates = this.columns.get(columnKey(Math.floor(x), Math.floor(y)));
    return candidates ? this.cast(x, y, 0, 0, 0, 1, candidates) : [];
  }

  private binColumns(): Map<number, number[]> {
    const { pos } = this;
    const cells = new Map<number, number[]>();
    for (let t = 0; t < this.triCount; t++) {
      const p = t * 9;
      const x0 = Math.floor(Math.min(pos[p], pos[p + 3], pos[p + 6]));
      const x1 = Math.floor(Math.max(pos[p], pos[p + 3], pos[p + 6]));
      const y0 = Math.floor(Math.min(pos[p + 1], pos[p + 4], pos[p + 7]));
      const y1 = Math.floor(Math.max(pos[p + 1], pos[p + 4], pos[p + 7]));
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const key = columnKey(x, y);
          const cell = cells.get(key);
          if (cell) cell.push(t);
          else cells.set(key, [t]);
        }
      }
    }
    return cells;
  }
}

/**
 * Recorrido vertical libre (mm) de una pieza móvil hasta tocar otra fija, columna por columna.
 * `movingZ` es la altura a la que descansa el Z = 0 de la pieza móvil.
 */
export function measureFreeTravelMm(
  moving: SolidProbe,
  movingZ: number,
  fixedColumn: (x: number, y: number) => SolidInterval[],
  halfSpanMm: number,
  stepMm = 0.5,
): { travelMm: number; at: [number, number] } {
  let travelMm = Infinity;
  let at: [number, number] = [0, 0];
  // Desfase irracional para no caer sobre aristas alineadas con la rejilla
  const jitter = 0.0137;
  for (let x = -halfSpanMm + jitter; x <= halfSpanMm; x += stepMm) {
    for (let y = -halfSpanMm + jitter * 1.7; y <= halfSpanMm; y += stepMm) {
      const fixed = fixedColumn(x, y);
      if (fixed.length === 0) continue;
      const solid = moving.column(x, y);
      for (const [lo, hi] of solid) {
        for (const [fixedLo, fixedHi] of fixed) {
          if (hi + movingZ <= fixedLo) continue;
          const gap = lo + movingZ - fixedHi;
          if (gap < travelMm) {
            travelMm = gap;
            at = [x, y];
          }
        }
      }
    }
  }
  return { travelMm, at };
}
