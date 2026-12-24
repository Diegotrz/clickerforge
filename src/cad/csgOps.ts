import * as THREE from 'three';
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg';
import {
  createEmptyNormalizedGeometry,
  geometryFromPositions,
  getGeometryTriangleCount,
  normalizeGeometryForCSG,
  positionsOf,
} from './geometryOps';
import { cleanSoup, sealTJunctions } from './meshClean';

export * from './geometryOps';
export { removeFloatingIslands } from './islands';

let sharedEvaluator: Evaluator | null = null;

function getEvaluator(): Evaluator {
  if (!sharedEvaluator) {
    sharedEvaluator = new Evaluator();
    sharedEvaluator.useGroups = false;
    sharedEvaluator.attributes = ['position', 'normal', 'uv'];
    // El recorte por defecto parte cada triángulo por separado y deja costuras en T
    // (cientos de aristas abiertas por pieza); la triangulación restringida cierra la malla.
    // (la opción existe en 0.0.19 pero falta en sus tipos).
    (sharedEvaluator as Evaluator & { useCDTClipping: boolean }).useCDTClipping = true;
  }
  return sharedEvaluator;
}

function runCSG(
  a: THREE.BufferGeometry,
  b: THREE.BufferGeometry,
  operation: typeof ADDITION | typeof SUBTRACTION | typeof INTERSECTION,
): THREE.BufferGeometry {
  const normA = normalizeGeometryForCSG(a);
  const normB = normalizeGeometryForCSG(b);

  const countA = getGeometryTriangleCount(normA);
  const countB = getGeometryTriangleCount(normB);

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
  // Se sanea antes de normalizar: descartar las agujas del corte abriría costuras en la malla
  const clean = geometryFromPositions(sealTJunctions(cleanSoup(positionsOf(resultBrush.geometry))));

  brushA.disposeCacheData();
  brushB.disposeCacheData();
  resultBrush.disposeCacheData();
  resultBrush.geometry.dispose();
  normA.dispose();
  normB.dispose();
  return clean;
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
