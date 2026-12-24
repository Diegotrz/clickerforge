import * as THREE from 'three';
import { csgSubtract } from './csgOps';
import { geometryFromPositions, positionsOf } from './geometryOps';
import type { Loop } from './loopMesh';
import { concatPositions, weldInPlace, type Shell } from './meshShells';
import type { CavitySlab } from './mxLayout';
import { capSection, sliceShell, type SectionContour } from './planeSlice';

/** Cavidad del switch en las dos formas que admite el tallado. */
export interface Cavity {
  /** Contorno de la boca en la cara de corte. */
  rim: Loop;
  /** Superficie abierta en la boca, lista para coser. */
  surface: Float32Array;
  /** La misma cavidad cerrada, como cortador para CSG. */
  closed: Float32Array;
  /** Envolvente por tramos, en las mismas coordenadas que la pieza. */
  slabs: CavitySlab[];
}

const TOUCH_MARGIN_MM = 0.05;

function touchesSlabs(pos: Float32Array, slabs: CavitySlab[]): boolean {
  const boxes = slabs.map((s) => {
    const h = s.halfSizeMm + TOUCH_MARGIN_MM;
    return new THREE.Box3(new THREE.Vector3(-h, -h, s.zMin - TOUCH_MARGIN_MM), new THREE.Vector3(h, h, s.zMax + TOUCH_MARGIN_MM));
  });
  const reach = Math.max(...boxes.map((b) => b.max.x));
  const zLo = Math.min(...boxes.map((b) => b.min.z));
  const zHi = Math.max(...boxes.map((b) => b.max.z));
  const tri = new THREE.Triangle();
  for (let p = 0; p < pos.length; p += 9) {
    if (
      (pos[p] > reach && pos[p + 3] > reach && pos[p + 6] > reach) ||
      (pos[p] < -reach && pos[p + 3] < -reach && pos[p + 6] < -reach) ||
      (pos[p + 1] > reach && pos[p + 4] > reach && pos[p + 7] > reach) ||
      (pos[p + 1] < -reach && pos[p + 4] < -reach && pos[p + 7] < -reach) ||
      (pos[p + 2] > zHi && pos[p + 5] > zHi && pos[p + 8] > zHi) ||
      (pos[p + 2] < zLo && pos[p + 5] < zLo && pos[p + 8] < zLo)
    ) {
      continue;
    }
    tri.a.fromArray(pos, p);
    tri.b.fromArray(pos, p + 3);
    tri.c.fromArray(pos, p + 6);
    if (boxes.some((b) => b.intersectsTriangle(tri))) return true;
  }
  return false;
}

function overlapsCavity(pos: Float32Array, slabs: CavitySlab[]): boolean {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) {
    const k = i % 3;
    if (pos[i] < min[k]) min[k] = pos[i];
    if (pos[i] > max[k]) max[k] = pos[i];
  }
  return slabs.some(
    (s) =>
      min[0] < s.halfSizeMm && max[0] > -s.halfSizeMm &&
      min[1] < s.halfSizeMm && max[1] > -s.halfSizeMm &&
      min[2] < s.zMax && max[2] > s.zMin,
  );
}

/** Resta la cavidad a un sólido cerrado cualquiera; lo devuelve intacto si no la toca. */
export function carveClosed(pos: Float32Array, cavity: Cavity): Float32Array {
  if (pos.length === 0 || !overlapsCavity(pos, cavity.slabs)) return pos;
  const solid = geometryFromPositions(pos);
  const cutter = geometryFromPositions(cavity.closed);
  const carved = csgSubtract(solid, cutter);
  solid.dispose();
  cutter.dispose();
  const out = positionsOf(carved);
  carved.dispose();
  return out;
}

const FACE_EPS_MM = 1e-4;

/**
 * Talla la cavidad en la cara plana `z = faceZ` de un sólido prismático (`up`: la cara mira a
 * +Z). Rehace solo esa cara con el hueco y cose la cavidad; el resto de la malla no se toca.
 */
export function carveFlatFace(source: Float32Array, faceZ: number, up: boolean, cavity: Cavity): Float32Array {
  const pos = source.slice();
  const { ids } = weldInPlace(pos);
  const keep: number[] = [];
  const contour: SectionContour = { points: [], edges: [] };
  const pointOf = new Map<number, number>();
  const pending = new Map<string, [number, number]>();

  for (let t = 0; t < ids.length; t += 3) {
    const p = t * 3;
    const flat =
      Math.abs(pos[p + 2] - faceZ) < FACE_EPS_MM &&
      Math.abs(pos[p + 5] - faceZ) < FACE_EPS_MM &&
      Math.abs(pos[p + 8] - faceZ) < FACE_EPS_MM;
    if (!flat) {
      keep.push(p);
      continue;
    }
    for (let e = 0; e < 3; e++) {
      const a = t + e;
      const b = t + ((e + 1) % 3);
      for (const c of [a, b]) {
        if (pointOf.has(ids[c])) continue;
        pointOf.set(ids[c], contour.points.length);
        contour.points.push([pos[c * 3], pos[c * 3 + 1]]);
      }
      const u = pointOf.get(ids[a])!;
      const v = pointOf.get(ids[b])!;
      if (!pending.delete(`${v},${u}`)) pending.set(`${u},${v}`, up ? [u, v] : [v, u]);
    }
  }
  contour.edges = [...pending.values()];

  const walls = new Float32Array(keep.length * 9);
  keep.forEach((p, i) => walls.set(pos.subarray(p, p + 9), i * 9));
  const face =
    contour.edges.length > 0 && !touchesSlabs(walls, cavity.slabs)
      ? capSection(contour, faceZ, up, cavity.rim)
      : null;
  if (!face) return carveClosed(source, cavity);
  return concatPositions([walls, face, cavity.surface]);
}

/**
 * Corta la figura por `cutZ` y talla en cada mitad su cavidad. Donde la cavidad queda entera
 * dentro de una cáscara (lo normal) se cose su superficie a la cara de corte sin pasar por CSG:
 * el coste es lineal en triángulos. Solo recurre a CSG en las cáscaras que la cavidad atraviesa.
 */
export function splitAndCarve(
  shells: Shell[],
  cutZ: number,
  lowerCavity: Cavity | null,
  upperCavity: Cavity | null,
): { lower: Float32Array[]; upper: Float32Array[] } {
  const lower: Float32Array[] = [];
  const upper: Float32Array[] = [];

  for (const shell of shells) {
    const sliced = sliceShell(shell, cutZ);
    const { contour } = sliced;
    for (const [piece, cavity, up, out] of [
      [sliced.lower, lowerCavity, true, lower],
      [sliced.upper, upperCavity, false, upper],
    ] as const) {
      if (piece.length === 0) continue;
      if (!contour) {
        out.push(cavity ? carveClosed(piece, cavity) : piece);
        continue;
      }
      if (cavity && !touchesSlabs(piece, cavity.slabs)) {
        const cap = capSection(contour, cutZ, up, cavity.rim);
        if (cap) {
          out.push(piece, cap, cavity.surface);
          continue;
        }
      }
      const plain = capSection(contour, cutZ, up)!;
      const closed = concatPositions([piece, plain]);
      out.push(cavity ? carveClosed(closed, cavity) : closed);
    }
  }
  return { lower, upper };
}
