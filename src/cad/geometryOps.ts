import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const DEGENERATE_AREA_SQ_EPS = 1e-12;
/** Tamaño de pieza (mm) a partir del cual vale el umbral absoluto de triángulo degenerado. */
const REFERENCE_SPAN_MM = 20;
const ZERO_NORMAL_SQ_EPS = 1e-12;

export function createEmptyNormalizedGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(0), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(0), 2));
  geo.userData.__csgNormalized = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function isFinite3(x: number, y: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
}

function isAlreadyNormalized(geometry: THREE.BufferGeometry): boolean {
  if (geometry.userData?.__csgNormalized !== true || geometry.index !== null) {
    return false;
  }
  const attrs = geometry.attributes;
  const keys = Object.keys(attrs);
  if (keys.length !== 3) return false;
  const pos = attrs.position;
  const norm = attrs.normal;
  const uv = attrs.uv;
  if (!pos || !norm || !uv) return false;
  return (
    pos.itemSize === 3 &&
    norm.itemSize === 3 &&
    uv.itemSize === 2 &&
    pos.array instanceof Float32Array &&
    norm.array instanceof Float32Array &&
    uv.array instanceof Float32Array &&
    pos.count === norm.count &&
    pos.count === uv.count
  );
}

/**
 * Umbral de área² proporcional a la pieza: un GLB de 3 cm exportado en metros tiene triángulos
 * de 1e-16 m⁴ perfectamente válidos que el valor absoluto descartaba enteros.
 */
function degenerateThresholdFor(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): number {
  const fast =
    attr.array instanceof Float32Array && attr.itemSize === 3 && !(attr instanceof THREE.InterleavedBufferAttribute)
      ? attr.array
      : null;
  let span = 0;
  for (let k = 0; k < 3; k++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < attr.count; i++) {
      const v = fast ? fast[i * 3 + k] : attr.getComponent(i, k);
      if (v < lo && v > -Infinity) lo = v;
      if (v > hi && v < Infinity) hi = v;
    }
    if (hi - lo > span) span = hi - lo;
  }
  if (!(span > 0)) return DEGENERATE_AREA_SQ_EPS;
  return DEGENERATE_AREA_SQ_EPS * Math.min(1, span / REFERENCE_SPAN_MM) ** 4;
}

/**
 * Normaliza cualquier BufferGeometry para uso seguro en three-bvh-csg:
 * - Fast-path si ya tiene `userData.__csgNormalized = true` (copia directa de TypedArrays).
 * - Usa Float32Array pre-asignados para evitar pausas de Garbage Collector en mallas densas.
 * - Convierte a no-indexada y garantiza exactamente: position, normal y uv.
 * - Elimina atributos extra (color, tangent, etc.) y grupos.
 * - Filtra triángulos con NaN/Infinity o área degenerada.
 * - Garantiza normales válidas y unitarias.
 */
export function normalizeGeometryForCSG(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (isAlreadyNormalized(geometry)) {
    const pos = geometry.getAttribute('position');
    const norm = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    const cloned = new THREE.BufferGeometry();
    cloned.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos.array as Float32Array), 3));
    cloned.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(norm.array as Float32Array), 3));
    cloned.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv.array as Float32Array), 2));
    cloned.clearGroups();
    cloned.userData.__csgNormalized = true;
    if (geometry.boundingBox) cloned.boundingBox = geometry.boundingBox.clone();
    else cloned.computeBoundingBox();
    if (geometry.boundingSphere) cloned.boundingSphere = geometry.boundingSphere.clone();
    else cloned.computeBoundingSphere();
    return cloned;
  }

  const src = geometry.index ? geometry.toNonIndexed() : geometry;
  const shouldDisposeSrc = src !== geometry;
  const posAttr = src.getAttribute('position');

  if (!posAttr || posAttr.count < 3) {
    if (shouldDisposeSrc) src.dispose();
    return createEmptyNormalizedGeometry();
  }

  const rawNormal = src.getAttribute('normal');
  const rawUv = src.getAttribute('uv');
  const hasValidNormal = Boolean(rawNormal && rawNormal.itemSize >= 3 && rawNormal.count >= posAttr.count);
  const hasValidUv = Boolean(rawUv && rawUv.itemSize >= 2 && rawUv.count >= posAttr.count);

  const posArray = posAttr.array;
  const posIsFastF32 =
    posArray instanceof Float32Array && posAttr.itemSize === 3 && !(posAttr instanceof THREE.InterleavedBufferAttribute);
  const normArray = hasValidNormal && rawNormal ? rawNormal.array : null;
  const normIsFastF32 = Boolean(
    hasValidNormal &&
      rawNormal &&
      normArray instanceof Float32Array &&
      rawNormal.itemSize === 3 &&
      !(rawNormal instanceof THREE.InterleavedBufferAttribute)
  );
  const uvArray = hasValidUv && rawUv ? rawUv.array : null;
  const uvIsFastF32 = Boolean(
    hasValidUv &&
      rawUv &&
      uvArray instanceof Float32Array &&
      rawUv.itemSize === 2 &&
      !(rawUv instanceof THREE.InterleavedBufferAttribute)
  );

  const minAreaSq = degenerateThresholdFor(posAttr);
  const triTotal = Math.floor(posAttr.count / 3);
  const posOut = new Float32Array(triTotal * 9);
  const normOut = new Float32Array(triTotal * 9);
  const uvOut = new Float32Array(triTotal * 6);
  let writeTri = 0;

  for (let t = 0; t < triTotal; t++) {
    const i0 = t * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;

    let x0: number, y0: number, z0: number;
    let x1: number, y1: number, z1: number;
    let x2: number, y2: number, z2: number;

    if (posIsFastF32) {
      const pBase = i0 * 3;
      const pa = posArray as Float32Array;
      x0 = pa[pBase];
      y0 = pa[pBase + 1];
      z0 = pa[pBase + 2];
      x1 = pa[pBase + 3];
      y1 = pa[pBase + 4];
      z1 = pa[pBase + 5];
      x2 = pa[pBase + 6];
      y2 = pa[pBase + 7];
      z2 = pa[pBase + 8];
    } else {
      x0 = posAttr.getX(i0);
      y0 = posAttr.getY(i0);
      z0 = posAttr.getZ(i0);
      x1 = posAttr.getX(i1);
      y1 = posAttr.getY(i1);
      z1 = posAttr.getZ(i1);
      x2 = posAttr.getX(i2);
      y2 = posAttr.getY(i2);
      z2 = posAttr.getZ(i2);
    }

    if (!isFinite3(x0, y0, z0) || !isFinite3(x1, y1, z1) || !isFinite3(x2, y2, z2)) {
      continue;
    }

    const e1x = x1 - x0;
    const e1y = y1 - y0;
    const e1z = z1 - z0;
    const e2x = x2 - x0;
    const e2y = y2 - y0;
    const e2z = z2 - z0;

    const fx = e1y * e2z - e1z * e2y;
    const fy = e1z * e2x - e1x * e2z;
    const fz = e1x * e2y - e1y * e2x;

    const areaSq = fx * fx + fy * fy + fz * fz;
    if (!Number.isFinite(areaSq) || areaSq <= minAreaSq) {
      continue;
    }
    const invArea = 1 / Math.sqrt(areaSq);
    const fnx = fx * invArea;
    const fny = fy * invArea;
    const fnz = fz * invArea;

    const pOut = writeTri * 9;
    posOut[pOut] = x0;
    posOut[pOut + 1] = y0;
    posOut[pOut + 2] = z0;
    posOut[pOut + 3] = x1;
    posOut[pOut + 4] = y1;
    posOut[pOut + 5] = z1;
    posOut[pOut + 6] = x2;
    posOut[pOut + 7] = y2;
    posOut[pOut + 8] = z2;

    if (normIsFastF32) {
      const na = normArray as Float32Array;
      for (let k = 0; k < 3; k++) {
        const s = (i0 + k) * 3;
        const d = pOut + k * 3;
        const nx = na[s];
        const ny = na[s + 1];
        const nz = na[s + 2];
        const nLenSq = nx * nx + ny * ny + nz * nz;
        if (isFinite3(nx, ny, nz) && nLenSq > ZERO_NORMAL_SQ_EPS) {
          const invLen = 1 / Math.sqrt(nLenSq);
          normOut[d] = nx * invLen;
          normOut[d + 1] = ny * invLen;
          normOut[d + 2] = nz * invLen;
        } else {
          normOut[d] = fnx;
          normOut[d + 1] = fny;
          normOut[d + 2] = fnz;
        }
      }
    } else if (hasValidNormal && rawNormal) {
      for (let k = 0; k < 3; k++) {
        const idx = i0 + k;
        const d = pOut + k * 3;
        const nx = rawNormal.getX(idx);
        const ny = rawNormal.getY(idx);
        const nz = rawNormal.getZ(idx);
        const nLenSq = nx * nx + ny * ny + nz * nz;
        if (isFinite3(nx, ny, nz) && nLenSq > ZERO_NORMAL_SQ_EPS) {
          const invLen = 1 / Math.sqrt(nLenSq);
          normOut[d] = nx * invLen;
          normOut[d + 1] = ny * invLen;
          normOut[d + 2] = nz * invLen;
        } else {
          normOut[d] = fnx;
          normOut[d + 1] = fny;
          normOut[d + 2] = fnz;
        }
      }
    } else {
      normOut[pOut] = fnx;
      normOut[pOut + 1] = fny;
      normOut[pOut + 2] = fnz;
      normOut[pOut + 3] = fnx;
      normOut[pOut + 4] = fny;
      normOut[pOut + 5] = fnz;
      normOut[pOut + 6] = fnx;
      normOut[pOut + 7] = fny;
      normOut[pOut + 8] = fnz;
    }

    const uOut = writeTri * 6;
    if (uvIsFastF32) {
      const ua = uvArray as Float32Array;
      const sBase = i0 * 2;
      for (let k = 0; k < 6; k++) {
        const val = ua[sBase + k];
        uvOut[uOut + k] = Number.isFinite(val) ? val : 0;
      }
    } else if (hasValidUv && rawUv) {
      for (let k = 0; k < 3; k++) {
        const idx = i0 + k;
        const u = rawUv.getX(idx);
        const v = rawUv.getY(idx);
        uvOut[uOut + k * 2] = Number.isFinite(u) ? u : 0;
        uvOut[uOut + k * 2 + 1] = Number.isFinite(v) ? v : 0;
      }
    }

    writeTri++;
  }

  if (shouldDisposeSrc) src.dispose();

  if (writeTri === 0) {
    return createEmptyNormalizedGeometry();
  }

  const finalPos = writeTri === triTotal ? posOut : posOut.slice(0, writeTri * 9);
  const finalNorm = writeTri === triTotal ? normOut : normOut.slice(0, writeTri * 9);
  const finalUv = writeTri === triTotal ? uvOut : uvOut.slice(0, writeTri * 6);

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(finalPos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(finalNorm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(finalUv, 2));
  out.clearGroups();
  out.userData.__csgNormalized = true;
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

export function getGeometryTriangleCount(geometry: THREE.BufferGeometry): number {
  const pos = geometry.getAttribute('position');
  if (!pos) return 0;
  const idx = geometry.getIndex();
  return Math.floor((idx ? idx.count : pos.count) / 3);
}

/**
 * Une múltiples geometrías normalizadas en una sola sin conflictos de atributos ni índices.
 */
export function mergeGeometriesClean(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = [];

  for (const geo of geometries) {
    if (!geo) continue;
    const norm = normalizeGeometryForCSG(geo);
    if (getGeometryTriangleCount(norm) > 0) {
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

/** Posiciones no indexadas de la geometría (9 floats por triángulo); puede ser el array original. */
export function positionsOf(geometry: THREE.BufferGeometry): Float32Array {
  const attr = geometry.getAttribute('position');
  if (!attr) return new Float32Array(0);
  const index = geometry.getIndex();
  if (
    !index &&
    attr.itemSize === 3 &&
    attr.array instanceof Float32Array &&
    !(attr instanceof THREE.InterleavedBufferAttribute)
  ) {
    return attr.array;
  }
  const count = index ? index.count : attr.count;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const v = index ? index.getX(i) : i;
    out[i * 3] = attr.getX(v);
    out[i * 3 + 1] = attr.getY(v);
    out[i * 3 + 2] = attr.getZ(v);
  }
  return out;
}

/**
 * Geometría normalizada con normales planas a partir de posiciones crudas; descarta
 * triángulos no finitos o degenerados.
 */
export function geometryFromPositions(pos: Float32Array): THREE.BufferGeometry {
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return normalizeGeometryForCSG(raw);
}
