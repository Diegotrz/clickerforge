/**
 * Soldadura de vértices y separación de una malla en cáscaras conectadas.
 * Todo trabaja sobre TypedArrays (9 floats por triángulo) con una tabla hash numérica de
 * direccionamiento abierto: sin claves string ni objetos por vértice en mallas de 250k triángulos.
 */

export interface Shell {
  /** Posiciones, 9 floats por triángulo. */
  pos: Float32Array;
  /** Id de vértice soldado, 3 por triángulo. */
  ids: Uint32Array;
  vertexCount: number;
  volumeMm3: number;
  areaMm2: number;
  min: [number, number, number];
  max: [number, number, number];
}

/** Potencia de 2 con carga máxima del 50 %. */
function hashCapacity(entries: number): number {
  let cap = 16;
  while (cap < entries * 2) cap <<= 1;
  return cap;
}

function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b) ^ Math.imul(c, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Tamaño de celda de soldadura: una millonésima de la pieza, por encima del ruido de float32. */
export function weldCellFor(pos: Float32Array): number {
  let span = 0;
  for (let i = 0; i < pos.length; i++) {
    const v = Math.abs(pos[i]);
    if (v > span) span = v;
  }
  return Math.max(span * 1e-6, 1e-9);
}

/**
 * Asigna un id por posición única y reescribe cada vértice con las coordenadas de su
 * representante, de modo que las aristas compartidas queden idénticas bit a bit.
 */
export function weldInPlace(
  pos: Float32Array,
  cell = weldCellFor(pos),
): { ids: Uint32Array; vertexCount: number } {
  const n = pos.length / 3;
  const ids = new Uint32Array(n);
  const cap = hashCapacity(n);
  const mask = cap - 1;
  const slots = new Int32Array(cap).fill(-1); // índice del primer vértice con esa celda
  const q = new Int32Array(n * 3);
  const inv = 1 / cell;
  let vertexCount = 0;

  for (let i = 0; i < n; i++) {
    const b = i * 3;
    const qx = Math.round(pos[b] * inv);
    const qy = Math.round(pos[b + 1] * inv);
    const qz = Math.round(pos[b + 2] * inv);
    q[b] = qx;
    q[b + 1] = qy;
    q[b + 2] = qz;
    let slot = hash3(qx, qy, qz) & mask;
    for (;;) {
      const owner = slots[slot];
      if (owner < 0) {
        slots[slot] = i;
        ids[i] = vertexCount++;
        break;
      }
      const o = owner * 3;
      if (q[o] === qx && q[o + 1] === qy && q[o + 2] === qz) {
        ids[i] = ids[owner];
        pos[b] = pos[o];
        pos[b + 1] = pos[o + 1];
        pos[b + 2] = pos[o + 2];
        break;
      }
      slot = (slot + 1) & mask;
    }
  }
  return { ids, vertexCount };
}

/** Cuenta aristas dirigidas sin pareja opuesta (0 en una malla cerrada y orientada). */
export function countOpenEdges(ids: Uint32Array): number {
  const edgeCount = ids.length;
  const cap = hashCapacity(edgeCount);
  const mask = cap - 1;
  const lo = new Int32Array(cap).fill(-1);
  const hi = new Int32Array(cap);
  const balance = new Int16Array(cap);

  for (let t = 0; t < ids.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = ids[t + e];
      const b = ids[t + ((e + 1) % 3)];
      if (a === b) continue;
      const u = a < b ? a : b;
      const v = a < b ? b : a;
      let slot = hash3(u, v, 7) & mask;
      while (lo[slot] >= 0 && (lo[slot] !== u || hi[slot] !== v)) slot = (slot + 1) & mask;
      lo[slot] = u;
      hi[slot] = v;
      balance[slot] += a < b ? 1 : -1;
    }
  }
  let open = 0;
  for (let i = 0; i < cap; i++) open += Math.abs(balance[i]);
  return open;
}

export function flipWinding(pos: Float32Array, ids?: Uint32Array): void {
  for (let p = 0; p < pos.length; p += 9) {
    for (let k = 0; k < 3; k++) {
      const tmp = pos[p + 3 + k];
      pos[p + 3 + k] = pos[p + 6 + k];
      pos[p + 6 + k] = tmp;
    }
  }
  if (!ids) return;
  for (let t = 0; t < ids.length; t += 3) {
    const tmp = ids[t + 1];
    ids[t + 1] = ids[t + 2];
    ids[t + 2] = tmp;
  }
}

function measureShell(pos: Float32Array): Pick<Shell, 'volumeMm3' | 'areaMm2' | 'min' | 'max'> {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) {
    const a = i % 3;
    const v = pos[i];
    if (v < min[a]) min[a] = v;
    if (v > max[a]) max[a] = v;
  }
  // Medido desde el centro de la cáscara: en mallas abiertas el signo no depende del origen
  const ox = (min[0] + max[0]) / 2;
  const oy = (min[1] + max[1]) / 2;
  const oz = (min[2] + max[2]) / 2;
  let vol = 0;
  let area = 0;
  for (let p = 0; p < pos.length; p += 9) {
    const ax = pos[p] - ox, ay = pos[p + 1] - oy, az = pos[p + 2] - oz;
    const bx = pos[p + 3] - ox, by = pos[p + 4] - oy, bz = pos[p + 5] - oz;
    const cx = pos[p + 6] - ox, cy = pos[p + 7] - oy, cz = pos[p + 8] - oz;
    vol += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    area += Math.sqrt(nx * nx + ny * ny + nz * nz);
  }
  return { volumeMm3: vol / 6, areaMm2: area / 2, min, max };
}

/** Malla con vértices ya soldados: `ids` identifica cada esquina de `pos`. */
export interface WeldedMesh {
  pos: Float32Array;
  ids: Uint32Array;
  vertexCount: number;
}

export function weld(source: Float32Array, cell?: number): WeldedMesh {
  const pos = source.slice(0, Math.floor(source.length / 9) * 9);
  return { pos, ...weldInPlace(pos, cell) };
}

/** Separa la malla en cáscaras conectadas por vértices, de mayor a menor área. */
export function splitShells(source: Float32Array | WeldedMesh, cell?: number): Shell[] {
  const { pos, ids, vertexCount } = source instanceof Float32Array ? weld(source, cell) : source;
  const triCount = pos.length / 9;
  if (triCount === 0) return [];

  const parent = new Uint32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  };
  for (let t = 0; t < ids.length; t += 3) {
    const a = find(ids[t]);
    const b = find(ids[t + 1]);
    if (a !== b) parent[a] = b;
    const c = find(ids[t + 2]);
    const r = find(b);
    if (c !== r) parent[c] = r;
  }

  const shellOfRoot = new Int32Array(vertexCount).fill(-1);
  const triShell = new Uint32Array(triCount);
  const sizes: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const root = find(ids[t * 3]);
    let s = shellOfRoot[root];
    if (s < 0) {
      s = sizes.length;
      shellOfRoot[root] = s;
      sizes.push(0);
    }
    triShell[t] = s;
    sizes[s]++;
  }

  if (sizes.length === 1) return [{ pos, ids, vertexCount, ...measureShell(pos) }];

  const outPos = sizes.map((n) => new Float32Array(n * 9));
  const outIds = sizes.map((n) => new Uint32Array(n * 3));
  const cursor = new Uint32Array(sizes.length);
  for (let t = 0; t < triCount; t++) {
    const s = triShell[t];
    const w = cursor[s]++;
    outPos[s].set(pos.subarray(t * 9, t * 9 + 9), w * 9);
    outIds[s].set(ids.subarray(t * 3, t * 3 + 3), w * 3);
  }
  return outPos
    .map((p, s) => ({ pos: p, ids: outIds[s], vertexCount, ...measureShell(p) }))
    .sort((a, b) => b.areaMm2 - a.areaMm2);
}

export function concatPositions<T extends Float32Array | Uint32Array>(parts: T[]): T {
  if (parts.length === 1) return parts[0];
  let total = 0;
  for (const p of parts) total += p.length;
  const out = (parts[0] instanceof Uint32Array ? new Uint32Array(total) : new Float32Array(total)) as T;
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
