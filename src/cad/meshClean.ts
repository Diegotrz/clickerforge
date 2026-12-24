import * as THREE from 'three';
import { weld, weldInPlace, type WeldedMesh } from './meshShells';

/** Celda de soldadura final (1 µm): dos vértices en la misma celda son el mismo punto impreso. */
export const PRINT_WELD_MM = 1e-3;
/** Clave numérica de la arista dirigida a → b (los índices soldados caben de sobra en 26 bits). */
function edgeKey(a: number, b: number): number {
  return a * 0x4000000 + b;
}

/** Doble de área (mm²) por debajo de la cual un triángulo se considera degenerado. */
const SLIVER_DOUBLE_AREA_MM2 = 4e-6;

function doubleArea(pos: Float32Array, a: number, b: number, c: number): number {
  const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
  const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  return Math.sqrt(nx * nx + ny * ny + nz * nz);
}

function dist2(pos: Float32Array, a: number, b: number): number {
  const x = pos[a] - pos[b], y = pos[a + 1] - pos[b + 1], z = pos[a + 2] - pos[b + 2];
  return x * x + y * y + z * z;
}

/**
 * Quita triángulos colapsados y agujas sin abrir la malla: soldar por celdas conserva el cierre,
 * y cada aguja con tres vértices distintos se resuelve volteando su arista larga con el vecino
 * en vez de borrarla (borrarla deja una costura en T).
 */
export function cleanMesh(source: Float32Array, weldMm = PRINT_WELD_MM): WeldedMesh {
  const { pos, ids: allIds, vertexCount } = weld(source, weldMm);
  let ids = allIds;

  const dropCollapsed = (): number => {
    let kept = 0;
    for (let t = 0; t < ids.length; t += 3) {
      if (ids[t] === ids[t + 1] || ids[t + 1] === ids[t + 2] || ids[t + 2] === ids[t]) continue;
      if (kept !== t) {
        ids.copyWithin(kept, t, t + 3);
        pos.copyWithin(kept * 3, t * 3, t * 3 + 9);
      }
      kept += 3;
    }
    ids = ids.subarray(0, kept);
    return kept;
  };
  let write = dropCollapsed();

  const swapCorner = (corner: number, from: number): void => {
    ids[corner] = ids[from];
    pos.copyWithin(corner * 3, from * 3, from * 3 + 3);
  };

  for (let pass = 0; pass < 10; pass++) {
    // arista larga (dirigida en sentido opuesto) -> primer índice del triángulo aguja
    const wanted = new Map<number, number>();
    for (let t = 0; t < write; t += 3) {
      const p = t * 3;
      if (doubleArea(pos, p, p + 3, p + 6) > SLIVER_DOUBLE_AREA_MM2) continue;
      const d = [dist2(pos, p, p + 3), dist2(pos, p + 3, p + 6), dist2(pos, p + 6, p)];
      const e = d[0] >= d[1] && d[0] >= d[2] ? 0 : d[1] >= d[2] ? 1 : 2;
      wanted.set(edgeKey(ids[t + ((e + 1) % 3)], ids[t + e]), t * 4 + e);
    }
    if (wanted.size === 0) break;

    const touched = new Set<number>();
    let folded = false;
    for (let t = 0; t < write; t += 3) {
      if (touched.has(t)) continue;
      for (let e = 0; e < 3; e++) {
        const packed = wanted.get(edgeKey(ids[t + e], ids[t + ((e + 1) % 3)]));
        if (packed === undefined) continue;
        const sliver = packed >> 2;
        const k = packed & 3;
        if (sliver === t || touched.has(sliver)) continue;
        // aguja (u, v, w) y vecino (v, u, x) -> (u, x, w) y (x, v, w)
        const v = sliver + ((k + 1) % 3);
        const u2 = t + ((e + 1) % 3);
        const x = t + ((e + 2) % 3);
        const w = sliver + ((k + 2) % 3);
        if (ids[x] === ids[w]) {
          // Pliegue: la aguja y su vecino son el mismo triángulo en sentidos opuestos y se anulan
          ids.fill(ids[t], t, t + 3);
          ids.fill(ids[t], sliver, sliver + 3);
          folded = true;
        } else {
          swapCorner(v, x); // aguja: (u, x, w)
          swapCorner(u2, w); // vecino: (v, w, x), la misma orientación que (x, v, w)
        }
        touched.add(sliver);
        touched.add(t);
        break;
      }
    }
    if (touched.size === 0) break;
    if (folded) write = dropCollapsed();
  }
  return write === allIds.length
    ? { pos, ids, vertexCount }
    : { pos: pos.slice(0, write * 3), ids: ids.slice(0, write), vertexCount };
}

export function cleanSoup(source: Float32Array, weldMm = PRINT_WELD_MM): Float32Array {
  return cleanMesh(source, weldMm).pos;
}

/** Un vértice a menos de esto de una arista se considera apoyado en ella. */
const T_JUNCTION_MM = 2e-3;
const MAX_SEALABLE_EDGES = 4000;

/**
 * Cierra las costuras en T que deja el CSG: donde un triángulo tiene la arista entera y sus
 * vecinos la tienen partida, lo subdivide por esos mismos vértices. No inventa superficie.
 */
export function sealTJunctions(source: Float32Array): Float32Array {
  let pos = source;
  for (let pass = 0; pass < 3; pass++) {
    const welded = pos.slice();
    const { ids } = weldInPlace(welded, PRINT_WELD_MM);
    const balance = new Map<number, { count: number; corner: number }>();
    for (let t = 0; t < ids.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = ids[t + e];
        const b = ids[t + ((e + 1) % 3)];
        const key = a < b ? edgeKey(a, b) : edgeKey(b, a);
        const entry = balance.get(key);
        if (!entry) balance.set(key, { count: a < b ? 1 : -1, corner: t + e });
        else {
          entry.count += a < b ? 1 : -1;
          if (entry.count === 0) balance.delete(key);
        }
      }
    }
    if (balance.size === 0 || balance.size > MAX_SEALABLE_EDGES) return pos;

    const rim = new Map<number, number>(); // vértice soldado -> esquina con sus coordenadas
    for (const { corner } of balance.values()) {
      const next = corner - (corner % 3) + ((corner + 1) % 3);
      rim.set(ids[corner], corner);
      rim.set(ids[next], next);
    }
    const splits = new Map<number, { edge: number; points: number[] }>(); // triángulo -> corte
    for (const { corner } of balance.values()) {
      const tri = corner - (corner % 3);
      if (splits.has(tri)) continue;
      const next = tri + ((corner + 1) % 3);
      const a = corner * 3;
      const b = next * 3;
      const dx = welded[b] - welded[a], dy = welded[b + 1] - welded[a + 1], dz = welded[b + 2] - welded[a + 2];
      const len2 = dx * dx + dy * dy + dz * dz;
      const on: Array<[number, number]> = [];
      for (const [id, c] of rim) {
        if (id === ids[corner] || id === ids[next]) continue;
        const p = c * 3;
        const px = welded[p] - welded[a], py = welded[p + 1] - welded[a + 1], pz = welded[p + 2] - welded[a + 2];
        const t = (px * dx + py * dy + pz * dz) / len2;
        if (t <= 0 || t >= 1) continue;
        if (Math.hypot(px - dx * t, py - dy * t, pz - dz * t) < T_JUNCTION_MM) on.push([t, c]);
      }
      if (on.length > 0) {
        on.sort((p, q) => p[0] - q[0]);
        splits.set(tri, { edge: corner - tri, points: on.map(([, c]) => c) });
      }
    }
    if (splits.size === 0) return pos;

    const out: number[] = [];
    const push = (corner: number): void => {
      out.push(welded[corner * 3], welded[corner * 3 + 1], welded[corner * 3 + 2]);
    };
    for (let t = 0; t < ids.length; t += 3) {
      const split = splits.get(t);
      if (!split) {
        push(t);
        push(t + 1);
        push(t + 2);
        continue;
      }
      const apex = t + ((split.edge + 2) % 3);
      const chain = [t + split.edge, ...split.points, t + ((split.edge + 1) % 3)];
      for (let i = 0; i + 1 < chain.length; i++) {
        push(chain[i]);
        push(chain[i + 1]);
        push(apex);
      }
    }
    pos = cleanSoup(Float32Array.from(out));
  }
  return pos;
}

/**
 * Normales suavizadas salvo en aristas vivas: cada esquina promedia las caras vecinas que se
 * desvían menos de `creaseDeg`. Solo afecta al sombreado en pantalla.
 */
export function creasedNormals({ pos, ids, vertexCount }: WeldedMesh, creaseDeg = 38): Float32Array {
  const corners = pos.length / 3;
  const triCount = corners / 3;
  const face = new Float32Array(triCount * 3); // normal ponderada por área
  const unit = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const p = t * 9;
    const ux = pos[p + 3] - pos[p], uy = pos[p + 4] - pos[p + 1], uz = pos[p + 5] - pos[p + 2];
    const vx = pos[p + 6] - pos[p], vy = pos[p + 7] - pos[p + 1], vz = pos[p + 8] - pos[p + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    face[t * 3] = nx; face[t * 3 + 1] = ny; face[t * 3 + 2] = nz;
    unit[t * 3] = nx / len; unit[t * 3 + 1] = ny / len; unit[t * 3 + 2] = nz / len;
  }

  const start = new Uint32Array(vertexCount + 1);
  for (let i = 0; i < corners; i++) start[ids[i] + 1]++;
  for (let v = 0; v < vertexCount; v++) start[v + 1] += start[v];
  const cursor = start.slice();
  const around = new Uint32Array(corners);
  for (let i = 0; i < corners; i++) around[cursor[ids[i]]++] = (i / 3) | 0;

  const cosLimit = Math.cos(THREE.MathUtils.degToRad(creaseDeg));
  const out = new Float32Array(pos.length);
  for (let i = 0; i < corners; i++) {
    const f = ((i / 3) | 0) * 3;
    const fx = unit[f], fy = unit[f + 1], fz = unit[f + 2];
    let nx = 0, ny = 0, nz = 0;
    for (let k = start[ids[i]]; k < start[ids[i] + 1]; k++) {
      const g = around[k] * 3;
      if (unit[g] * fx + unit[g + 1] * fy + unit[g + 2] * fz < cosLimit) continue;
      nx += face[g]; ny += face[g + 1]; nz += face[g + 2];
    }
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    const o = i * 3;
    if (len > 1e-12) {
      out[o] = nx / len; out[o + 1] = ny / len; out[o + 2] = nz / len;
    } else {
      out[o] = fx; out[o + 1] = fy; out[o + 2] = fz;
    }
  }
  return out;
}
