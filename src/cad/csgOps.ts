import * as THREE from 'three';
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const DEGENERATE_AREA_SQ_EPS = 1e-12;
const ZERO_NORMAL_SQ_EPS = 1e-12;

let sharedEvaluator: Evaluator | null = null;

function getEvaluator(): Evaluator {
  if (!sharedEvaluator) {
    sharedEvaluator = new Evaluator();
    sharedEvaluator.useGroups = false;
    sharedEvaluator.attributes = ['position', 'normal', 'uv'];
  }
  return sharedEvaluator;
}

function createEmptyNormalizedGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(0), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(0), 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function isFinite3(x: number, y: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
}

/**
 * Normaliza cualquier BufferGeometry para uso seguro en three-bvh-csg:
 * - Clona la geometría (no muta la original).
 * - Convierte a no-indexada.
 * - Garantiza exactamente los atributos: position, normal y uv.
 * - Elimina atributos extra (color, tangent, etc.) y grupos.
 * - Filtra triángulos con NaN/Infinity o área degenerada.
 * - Garantiza normales válidas y unitarias.
 */
export function normalizeGeometryForCSG(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const posAttr = src.getAttribute('position');

  if (!posAttr || posAttr.count < 3) {
    src.dispose();
    return createEmptyNormalizedGeometry();
  }

  const rawNormal = src.getAttribute('normal');
  const rawUv = src.getAttribute('uv');
  const hasValidNormal = Boolean(rawNormal && rawNormal.itemSize >= 3 && rawNormal.count >= posAttr.count);
  const hasValidUv = Boolean(rawUv && rawUv.itemSize >= 2 && rawUv.count >= posAttr.count);

  const triTotal = Math.floor(posAttr.count / 3);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceNormal = new THREE.Vector3();

  for (let t = 0; t < triTotal; t++) {
    const i0 = t * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;

    const x0 = posAttr.getX(i0);
    const y0 = posAttr.getY(i0);
    const z0 = posAttr.getZ(i0);

    const x1 = posAttr.getX(i1);
    const y1 = posAttr.getY(i1);
    const z1 = posAttr.getZ(i1);

    const x2 = posAttr.getX(i2);
    const y2 = posAttr.getY(i2);
    const z2 = posAttr.getZ(i2);

    if (!isFinite3(x0, y0, z0) || !isFinite3(x1, y1, z1) || !isFinite3(x2, y2, z2)) {
      continue;
    }

    e1.set(x1 - x0, y1 - y0, z1 - z0);
    e2.set(x2 - x0, y2 - y0, z2 - z0);
    faceNormal.crossVectors(e1, e2);

    const areaSq = faceNormal.lengthSq();
    if (!Number.isFinite(areaSq) || areaSq <= DEGENERATE_AREA_SQ_EPS) {
      continue;
    }
    faceNormal.divideScalar(Math.sqrt(areaSq));

    positions.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);

    const indices = [i0, i1, i2];
    for (let k = 0; k < 3; k++) {
      const idx = indices[k];
      if (hasValidNormal && rawNormal) {
        const nx = rawNormal.getX(idx);
        const ny = rawNormal.getY(idx);
        const nz = rawNormal.getZ(idx);
        const nLenSq = nx * nx + ny * ny + nz * nz;
        if (isFinite3(nx, ny, nz) && nLenSq > ZERO_NORMAL_SQ_EPS) {
          const invLen = 1 / Math.sqrt(nLenSq);
          normals.push(nx * invLen, ny * invLen, nz * invLen);
        } else {
          normals.push(faceNormal.x, faceNormal.y, faceNormal.z);
        }
      } else {
        normals.push(faceNormal.x, faceNormal.y, faceNormal.z);
      }

      if (hasValidUv && rawUv) {
        const u = rawUv.getX(idx);
        const v = rawUv.getY(idx);
        uvs.push(Number.isFinite(u) ? u : 0, Number.isFinite(v) ? v : 0);
      } else {
        uvs.push(0, 0);
      }
    }
  }

  src.dispose();

  if (positions.length === 0) {
    return createEmptyNormalizedGeometry();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  out.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  out.clearGroups();
  out.computeBoundingBox();
  out.computeBoundingSphere();

  return out;
}

/**
 * Valida la integridad geométrica de un BufferGeometry (triángulos, NaN, degenerados).
 */
export function validateGeometry(geometry: THREE.BufferGeometry): {
  valid: boolean;
  triangleCount: number;
  hasNaN: boolean;
  warnings: string[];
} {
  const warnings: string[] = [];
  const posAttr = geometry.getAttribute('position');

  if (!posAttr || posAttr.count === 0) {
    return {
      valid: false,
      triangleCount: 0,
      hasNaN: false,
      warnings: ['La geometría no contiene vértices.'],
    };
  }

  const index = geometry.getIndex();
  const triCount = Math.floor((index ? index.count : posAttr.count) / 3);
  if (triCount === 0) {
    return {
      valid: false,
      triangleCount: 0,
      hasNaN: false,
      warnings: ['La geometría no contiene triángulos completos.'],
    };
  }

  let hasNaN = false;
  for (let i = 0; i < posAttr.count; i++) {
    if (!isFinite3(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i))) {
      hasNaN = true;
      break;
    }
  }

  const normalAttr = geometry.getAttribute('normal');
  if (!hasNaN && normalAttr) {
    for (let i = 0; i < normalAttr.count; i++) {
      if (!isFinite3(normalAttr.getX(i), normalAttr.getY(i), normalAttr.getZ(i))) {
        hasNaN = true;
        break;
      }
    }
  }

  if (hasNaN) {
    warnings.push('Se detectaron coordenadas o normales con valores NaN/Infinity.');
  }

  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cross = new THREE.Vector3();
  let degenerateCount = 0;

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    const x0 = posAttr.getX(i0);
    const y0 = posAttr.getY(i0);
    const z0 = posAttr.getZ(i0);
    e1.set(posAttr.getX(i1) - x0, posAttr.getY(i1) - y0, posAttr.getZ(i1) - z0);
    e2.set(posAttr.getX(i2) - x0, posAttr.getY(i2) - y0, posAttr.getZ(i2) - z0);
    cross.crossVectors(e1, e2);

    const areaSq = cross.lengthSq();
    if (!Number.isFinite(areaSq) || areaSq <= DEGENERATE_AREA_SQ_EPS) {
      degenerateCount++;
    }
  }

  if (degenerateCount > 0) {
    warnings.push(`Se detectaron ${degenerateCount} triángulo(s) degenerado(s).`);
  }

  if (!normalAttr) {
    warnings.push('La geometría no tenía normales precalculadas.');
  }

  return {
    valid: triCount > 0 && !hasNaN,
    triangleCount: triCount,
    hasNaN,
    warnings,
  };
}

/**
 * Calcula el volumen firmado de una malla cerrada en mm³ usando el teorema de la divergencia.
 * Positivo para mallas con normales hacia afuera (CCW).
 */
export function computeMeshVolumeMm3(geometry: THREE.BufferGeometry): number {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    return 0;
  }

  const index = geometry.getIndex();
  const triCount = Math.floor((index ? index.count : posAttr.count) / 3);
  let volume6 = 0;

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    const x0 = posAttr.getX(i0);
    const y0 = posAttr.getY(i0);
    const z0 = posAttr.getZ(i0);

    const x1 = posAttr.getX(i1);
    const y1 = posAttr.getY(i1);
    const z1 = posAttr.getZ(i1);

    const x2 = posAttr.getX(i2);
    const y2 = posAttr.getY(i2);
    const z2 = posAttr.getZ(i2);

    if (!isFinite3(x0, y0, z0) || !isFinite3(x1, y1, z1) || !isFinite3(x2, y2, z2)) {
      continue;
    }

    // v0 . (v1 x v2)
    const cx = y1 * z2 - z1 * y2;
    const cy = z1 * x2 - x1 * z2;
    const cz = x1 * y2 - y1 * x2;
    volume6 += x0 * cx + y0 * cy + z0 * cz;
  }

  return volume6 / 6;
}

function getTriangleCount(geometry: THREE.BufferGeometry): number {
  const pos = geometry.getAttribute('position');
  if (!pos) return 0;
  const idx = geometry.getIndex();
  return Math.floor((idx ? idx.count : pos.count) / 3);
}

function runCSG(
  a: THREE.BufferGeometry,
  b: THREE.BufferGeometry,
  operation: typeof ADDITION | typeof SUBTRACTION | typeof INTERSECTION,
): THREE.BufferGeometry {
  const normA = normalizeGeometryForCSG(a);
  const normB = normalizeGeometryForCSG(b);

  const countA = getTriangleCount(normA);
  const countB = getTriangleCount(normB);

  if (operation === ADDITION) {
    if (countA === 0) {
      normA.dispose();
      return normB;
    }
    if (countB === 0) {
      normB.dispose();
      return normA;
    }
  } else if (operation === SUBTRACTION) {
    if (countA === 0) {
      normB.dispose();
      return normA;
    }
    if (countB === 0) {
      normB.dispose();
      return normA;
    }
  } else if (operation === INTERSECTION) {
    if (countA === 0 || countB === 0) {
      normA.dispose();
      normB.dispose();
      return createEmptyNormalizedGeometry();
    }
  }

  const brushA = new Brush(normA);
  const brushB = new Brush(normB);
  brushA.updateMatrixWorld(true);
  brushB.updateMatrixWorld(true);

  const evaluator = getEvaluator();
  const resultBrush = evaluator.evaluate(brushA, brushB, operation);
  const cleanResult = normalizeGeometryForCSG(resultBrush.geometry);

  brushA.disposeCacheData();
  brushB.disposeCacheData();
  resultBrush.disposeCacheData();
  resultBrush.geometry.dispose();
  normA.dispose();
  normB.dispose();

  return cleanResult;
}

/**
 * Unión booleana CSG (A ∪ B) con normalización automática de atributos.
 */
export function csgUnion(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  return runCSG(a, b, ADDITION);
}

/**
 * Sustracción booleana CSG (A − B) con normalización automática de atributos.
 */
export function csgSubtract(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  return runCSG(a, b, SUBTRACTION);
}

/**
 * Intersección booleana CSG (A ∩ B) con normalización automática de atributos.
 */
export function csgIntersect(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  return runCSG(a, b, INTERSECTION);
}

/**
 * Une múltiples geometrías normalizadas en una sola sin conflictos de atributos ni índices.
 */
export function mergeGeometriesClean(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = [];

  for (const geo of geometries) {
    if (!geo) continue;
    const norm = normalizeGeometryForCSG(geo);
    if (getTriangleCount(norm) > 0) {
      normalized.push(norm);
    } else {
      norm.dispose();
    }
  }

  if (normalized.length === 0) {
    return createEmptyNormalizedGeometry();
  }

  if (normalized.length === 1) {
    return normalized[0];
  }

  const merged = mergeGeometries(normalized, false);
  for (const norm of normalized) {
    norm.dispose();
  }

  if (!merged) {
    throw new Error('No se pudieron fusionar las geometrías normalizadas.');
  }

  const clean = normalizeGeometryForCSG(merged);
  merged.dispose();
  return clean;
}
