import * as THREE from 'three';
import { DEFAULT_TOLERANCES, type KeyringAnchors, type KeyringConfig, type SwitchTolerances } from '../types/clicker';
import {
  MX_BELOW_PLATE_MM,
  MX_BODY_BELOW_PLATE_MM,
  MX_FLANGE_SIZE_MM,
  MX_HOUSING_TOP_MM,
  MX_TRAVEL_MM,
} from './mxSwitch';

/*
 * Cotas del clicker y cálculos de pose. Sin dependencias de CSG: el hilo principal importa
 * este módulo y el motor booleano queda solo en el Web Worker.
 */

export const BASE_FLOOR_THICKNESS_MM = 1.6;
export const HIDDEN_BASE_FLOOR_MM = 1.4;
export const CAP_ROOF_THICKNESS_MM = 2.2;
export const SWITCH_CHAMBER_EXTRA_MM = 0.8;

/** Pared objetivo alrededor de las cavidades (tres líneas de 0.4 mm) y mínimo imprimible. */
export const TARGET_WALL_MM = 1.2;
export const MIN_WALL_MM = 0.85;

/** Separación base-tapa en reposo del modo oculto: 4.0 mm de recorrido + 0.4 mm de margen. */
export const DEFAULT_CLICK_GAP_MM = 4.4;
export const MIN_CLICK_GAP_MM = MX_TRAVEL_MM + 0.2;
export const MAX_CLICK_GAP_MM = 5.4;

/**
 * Bolsillo de la tapa que recibe la carcasa fija al pulsar. Sigue la pirámide del switch
 * (13.1 mm a la altura donde queda la boca con el click a fondo) y cierra a 45° para que el
 * techo se imprima sin puentes de 12 mm.
 */
export const CAP_POCKET_RIM_MM = 14.0;
export const CAP_POCKET_SHOULDER_MM = 12.6;
export const CAP_POCKET_ROOF_MM = 10.4;
export const CAP_POCKET_CHAMFER_MM = 1.1;
export const CAP_STEM_COLLAR_MM = 0.7;
/** Profundidad del bolsillo en figuras: recorrido + 1.0 mm sobre la carcasa. */
export const FIGURE_CAP_POCKET_DEPTH_MM = MX_TRAVEL_MM + 1.0;
const MIN_CAP_POCKET_DEPTH_MM = MX_TRAVEL_MM + 0.9;

/** Rangos con los que la geometría sigue siendo imprimible y el switch encaja. */
export const TOLERANCE_LIMITS: Record<keyof SwitchTolerances, readonly [min: number, max: number]> = {
  socketSizeMm: [13.9, 14.6],
  plateThicknessMm: [1.1, 2.0],
  innerCavityDepthMm: [7.7, 12.5],
  // Con una ranura mayor el poste tendría que engordar hasta rozar la carcasa del switch
  stemCrossLengthMm: [3.85, 4.3],
  stemCrossWidthMm: [1.1, 1.6],
  stemOuterDiameterMm: [5.0, 6.4],
  stemDepthMm: [3.2, 4.8],
  capTravelClearanceMm: [0.8, 3.5],
  layerHeightMm: [0.08, 0.32],
};

/** Acota valores a medio escribir o presets guardados corruptos antes de generar la malla. */
export function clampTolerances(tolerances: SwitchTolerances): SwitchTolerances {
  const out = { ...tolerances };
  for (const key of Object.keys(TOLERANCE_LIMITS) as Array<keyof SwitchTolerances>) {
    const [min, max] = TOLERANCE_LIMITS[key];
    out[key] = Number.isFinite(out[key]) ? Math.min(max, Math.max(min, out[key])) : DEFAULT_TOLERANCES[key];
  }
  return out;
}

/** Ancho libre bajo el cuerpo del switch: solo bajan los pines y las patillas de PCB. */
const PIN_CHAMBER_SIZE_MM = 12.6;
const BODY_CLEARANCE_MM = 0.8;
const MIN_FREE_DEPTH_MM = MX_BELOW_PLATE_MM + 0.9;
/** Holgura total de la brida de 15.6 mm en el pozo; crece con la compensación del socket. */
const FLANGE_CLEARANCE_MM = 0.35;

/** Lado del pozo oculto que aloja la brida de 15.6 mm (16.1 mm por defecto). */
export function getHiddenPocketSizeMm(tolerances: SwitchTolerances): number {
  return MX_FLANGE_SIZE_MM + FLANGE_CLEARANCE_MM + Math.max(0, tolerances.socketSizeMm - 14.0);
}

/**
 * Hundimiento de la placa bajo el corte para dejar `clickGapMm` entre base y tapa en reposo.
 * La tapa descansa siempre a la altura de la carcasa (6.6 mm sobre la placa).
 */
export function getHiddenPocketDepthMm(clickGapMm = DEFAULT_CLICK_GAP_MM): number {
  const gap = Number.isFinite(clickGapMm) ? clickGapMm : DEFAULT_CLICK_GAP_MM;
  return MX_HOUSING_TOP_MM - Math.min(MAX_CLICK_GAP_MM, Math.max(MIN_CLICK_GAP_MM, gap));
}

/** Cámara bajo el labio; nunca deja menos de 9.2 mm libres bajo la placa para cuerpo y pines. */
export function getChamberDepthMm(tolerances: SwitchTolerances): number {
  return Math.max(tolerances.innerCavityDepthMm, MIN_FREE_DEPTH_MM - tolerances.plateThicknessMm);
}

/** Altura de la base estándar: piso + cámara + labio (12.6 mm por defecto). */
export function getBaseHeightMm(tolerances: SwitchTolerances): number {
  return BASE_FLOOR_THICKNESS_MM + getChamberDepthMm(tolerances) + tolerances.plateThicknessMm;
}

/** Altura mínima de la base con switch oculto: piso + cámara + labio + pozo de la brida. */
export function getHiddenBaseHeightMm(tolerances: SwitchTolerances, clickGapMm?: number): number {
  return (
    HIDDEN_BASE_FLOOR_MM +
    getChamberDepthMm(tolerances) +
    tolerances.plateThicknessMm +
    getHiddenPocketDepthMm(clickGapMm)
  );
}

/** Profundidad del bolsillo en tapas de plantilla, imagen y "Solo Tapa". */
export function getCapPocketDepthMm(tolerances: SwitchTolerances): number {
  return Math.max(MIN_CAP_POCKET_DEPTH_MM, tolerances.stemDepthMm + tolerances.capTravelClearanceMm);
}

/** Altura estándar de la tapa: bolsillo + techo sólido (8.0 mm por defecto). */
export function getCapBaseHeightMm(tolerances: SwitchTolerances): number {
  return getCapPocketDepthMm(tolerances) + CAP_ROOF_THICKNESS_MM;
}

/** Lado exterior mínimo de un cuerpo recto para alojar el switch con pared objetivo. */
export function getMinimumFootprintMm(tolerances: SwitchTolerances): number {
  return tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM + 4.4;
}

/**
 * Radio del poste de la cruceta. Ø5.6 es el máximo que entra con seguridad en la abertura de la
 * carcasa; solo crece si la ranura configurada dejaría menos de 0.55 mm en sus esquinas.
 */
export function getStemRadiusMm(tolerances: SwitchTolerances): number {
  const slotCorner = Math.hypot(tolerances.stemCrossLengthMm / 2, tolerances.stemCrossWidthMm / 2);
  return Math.max(tolerances.stemOuterDiameterMm / 2, slotCorner + 0.55);
}

/** Pared mínima del poste, medida en las esquinas de la ranura. */
export function getStemWallMm(tolerances: SwitchTolerances): number {
  return (
    getStemRadiusMm(tolerances) -
    Math.hypot(tolerances.stemCrossLengthMm / 2, tolerances.stemCrossWidthMm / 2)
  );
}

/** Tramo prismático de una cavidad; `z` relativo al plano de contacto base-tapa. */
export interface CavitySlab {
  zMin: number;
  zMax: number;
  halfSizeMm: number;
  cornerRadiusMm: number;
}

/** Envolvente por tramos de la cavidad de la base (z ≤ 0). */
export function getBaseCavitySlabs(tolerances: SwitchTolerances, pocketDepthMm: number): CavitySlab[] {
  const plate = -pocketDepthMm;
  const lip = plate - tolerances.plateThicknessMm;
  const bottom = lip - getChamberDepthMm(tolerances);
  const wide = tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM;
  const narrow = Math.min(wide, PIN_CHAMBER_SIZE_MM);
  const taperTop = Math.min(lip - 0.2, plate - MX_BODY_BELOW_PLATE_MM - BODY_CLEARANCE_MM);
  const taperBottom = Math.max(bottom + 0.1, taperTop - (wide - narrow) / 2);
  const slabs: CavitySlab[] = [
    { zMin: bottom, zMax: taperBottom, halfSizeMm: narrow / 2, cornerRadiusMm: 1.2 },
    { zMin: taperBottom, zMax: lip, halfSizeMm: wide / 2, cornerRadiusMm: 0.6 },
    { zMin: lip, zMax: plate, halfSizeMm: tolerances.socketSizeMm / 2, cornerRadiusMm: 0.25 },
  ];
  if (pocketDepthMm > 0) {
    slabs.push({ zMin: plate, zMax: 0, halfSizeMm: getHiddenPocketSizeMm(tolerances) / 2, cornerRadiusMm: 0.6 });
  }
  return slabs;
}

/** Envolvente por tramos del bolsillo de la tapa (z ≥ 0). */
export function getCapCavitySlabs(pocketDepthMm: number): CavitySlab[] {
  const shoulder = pocketDepthMm - CAP_POCKET_CHAMFER_MM;
  return [
    { zMin: 0, zMax: shoulder, halfSizeMm: CAP_POCKET_RIM_MM / 2, cornerRadiusMm: 1.6 },
    { zMin: shoulder, zMax: pocketDepthMm, halfSizeMm: CAP_POCKET_SHOULDER_MM / 2, cornerRadiusMm: 1.4 },
  ];
}

const KEYRING_MAX_HEIGHT_MM = 6.4;
const KEYRING_HOLE_CLEARANCE_MM = 0.5;

export const KEYRING_ANGLES: Record<keyof KeyringAnchors, number> = {
  right: 0,
  corner: Math.PI / 4,
  top: Math.PI / 2,
  left: Math.PI,
};

export function getKeyringHeightMm(baseHeightMm: number): number {
  return Math.min(Math.max(2.0, baseHeightMm), KEYRING_MAX_HEIGHT_MM);
}

export interface SideKeyringPose {
  angle: number;
  innerRadius: number;
  heightMm: number;
  /** Punto de la pared del que nace la argolla, con los desplazamientos ya sumados. */
  origin: [number, number, number];
  /** Distancia del origen al centro del agujero. */
  holeOffsetMm: number;
  holeCenter: [number, number, number];
}

/** Pose de la argolla lateral: la usan la malla definitiva y el aro fantasma del visor. */
export function computeSideKeyringPose(
  keyring: KeyringConfig,
  anchors: KeyringAnchors,
  baseHeightMm: number,
): SideKeyringPose | null {
  if (!keyring.enabled || keyring.position === 'crown') return null;
  const heightMm = getKeyringHeightMm(baseHeightMm);
  const innerRadius = Math.max(1.0, keyring.innerDiameterMm / 2);
  const angle = KEYRING_ANGLES[keyring.position];
  const { outer } = anchors[keyring.position];
  const x = Math.cos(angle) * outer + (keyring.offsetXMm || 0);
  const y = Math.sin(angle) * outer + (keyring.offsetYMm || 0);
  // Nunca por encima de la base: chocaría con la tapa al pulsar
  const z = Math.min(Math.max(0, baseHeightMm - heightMm), Math.max(0, keyring.offsetZMm || 0));
  const holeOffsetMm = innerRadius + KEYRING_HOLE_CLEARANCE_MM;
  const heading = angle + THREE.MathUtils.degToRad(keyring.rotateZDeg || 0);
  return {
    angle,
    innerRadius,
    heightMm,
    origin: [x, y, z],
    holeOffsetMm,
    holeCenter: [
      x + Math.cos(heading) * holeOffsetMm,
      y + Math.sin(heading) * holeOffsetMm,
      z + heightMm / 2,
    ],
  };
}

/**
 * Muestrea la altura Z real más alta de la superficie de `geometry` en la coordenada `(targetX, targetY)`
 * mediante intersección baricéntrica 2D con cada triángulo (inmune a orejas o picos lejanos).
 */
export function sampleSurfaceZAtXY(
  geometry: THREE.BufferGeometry,
  targetX: number,
  targetY: number,
): number {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box || box.isEmpty()) return 0;

  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    return box.max.z * 0.85;
  }

  const index = geometry.getIndex();
  const triCount = Math.floor((index ? index.count : posAttr.count) / 3);
  const arr = posAttr.array;
  const isFastF32 =
    !index && arr instanceof Float32Array && posAttr.itemSize === 3 && !(posAttr instanceof THREE.InterleavedBufferAttribute);

  let bestZ = -Infinity;
  const EPS = 1e-6;

  for (let t = 0; t < triCount; t++) {
    let x0: number, y0: number, z0: number;
    let x1: number, y1: number, z1: number;
    let x2: number, y2: number, z2: number;

    if (isFastF32) {
      const b = t * 9;
      const fa = arr as Float32Array;
      x0 = fa[b]; y0 = fa[b + 1]; z0 = fa[b + 2];
      x1 = fa[b + 3]; y1 = fa[b + 4]; z1 = fa[b + 5];
      x2 = fa[b + 6]; y2 = fa[b + 7]; z2 = fa[b + 8];
    } else {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      x0 = posAttr.getX(i0); y0 = posAttr.getY(i0); z0 = posAttr.getZ(i0);
      x1 = posAttr.getX(i1); y1 = posAttr.getY(i1); z1 = posAttr.getZ(i1);
      x2 = posAttr.getX(i2); y2 = posAttr.getY(i2); z2 = posAttr.getZ(i2);
    }

    // Rechazo rápido AABB 2D
    const minX = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
    if (targetX < minX - EPS) continue;
    const maxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
    if (targetX > maxX + EPS) continue;
    const minY = y0 < y1 ? (y0 < y2 ? y0 : y2) : (y1 < y2 ? y1 : y2);
    if (targetY < minY - EPS) continue;
    const maxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : (y1 > y2 ? y1 : y2);
    if (targetY > maxY + EPS) continue;

    // Coordenadas baricéntricas 2D
    const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(denom) <= 1e-10) continue;

    const u = ((y1 - y2) * (targetX - x2) + (x2 - x1) * (targetY - y2)) / denom;
    if (u < -EPS || u > 1 + EPS) continue;
    const v = ((y2 - y0) * (targetX - x2) + (x0 - x2) * (targetY - y2)) / denom;
    if (v < -EPS || v > 1 + EPS) continue;
    const w = 1 - u - v;
    if (w < -EPS) continue;

    const zHit = u * z0 + v * z1 + w * z2;
    if (Number.isFinite(zHit) && zHit > bestZ) {
      bestZ = zHit;
    }
  }

  if (Number.isFinite(bestZ)) {
    return bestZ;
  }

  // Fallback: vértice más alto dentro de un radio creciente alrededor de (targetX, targetY)
  for (const radius of [3.5, 7.0, 12.0]) {
    const rSq = radius * radius;
    let maxNearZ = -Infinity;
    for (let i = 0; i < posAttr.count; i++) {
      const dx = posAttr.getX(i) - targetX;
      const dy = posAttr.getY(i) - targetY;
      if (dx * dx + dy * dy <= rSq) {
        const z = posAttr.getZ(i);
        if (z > maxNearZ) maxNearZ = z;
      }
    }
    if (Number.isFinite(maxNearZ)) {
      return maxNearZ;
    }
  }

  return box.max.z * 0.85;
}

export interface CrownKeyringTransform {
  majorRadius: number;
  tubeRadius: number;
  outerRadius: number;
  position: [number, number, number];
  rotateZRad: number;
  surfaceZ: number;
}

/**
 * Calcula las dimensiones y pose exacta del aro toroidal `'crown'` sobre `capGeometry`,
 * hundido un ~38% de su radio exterior dentro de la superficie real en `(cx + offsetX, cy + offsetY)`.
 * `capGeometry` es la tapa sin argolla; con una ya puesta el aro se apoyaría sobre sí mismo.
 */
export function computeCrownKeyringTransform(
  keyring: KeyringConfig,
  capGeometry: THREE.BufferGeometry,
): CrownKeyringTransform | null {
  capGeometry.computeBoundingBox();
  const box = capGeometry.boundingBox;
  if (!box || box.isEmpty()) {
    return null;
  }

  // Centro horizontal base de la mitad superior de la cabeza (no afectado por la base/cola)
  const midZ = box.min.z + (box.max.z - box.min.z) * 0.5;
  const posAttr = capGeometry.getAttribute('position');
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  if (posAttr) {
    const stride = Math.max(1, Math.floor(posAttr.count / 12000));
    for (let i = 0; i < posAttr.count; i += stride) {
      if (posAttr.getZ(i) >= midZ) {
        sumX += posAttr.getX(i);
        sumY += posAttr.getY(i);
        count++;
      }
    }
  }

  const baseCx = count >= 6 ? sumX / count : (box.min.x + box.max.x) / 2;
  const baseCy = count >= 6 ? sumY / count : (box.min.y + box.max.y) / 2;

  const targetX = baseCx + (keyring.offsetXMm || 0);
  const targetY = baseCy + (keyring.offsetYMm || 0);
  const surfaceZ = sampleSurfaceZAtXY(capGeometry, targetX, targetY);

  const tubeRadius = Math.max(0.7, keyring.wallThicknessMm / 2);
  const innerRadius = Math.max(1.0, keyring.innerDiameterMm / 2);
  const majorRadius = innerRadius + tubeRadius;
  const outerRadius = majorRadius + tubeRadius;

  // Hundir el aro un 38% de su radio exterior dentro de la cabeza para que nazca fundido sin huecos
  const centerZ = surfaceZ + outerRadius * 0.62 + (keyring.offsetZMm || 0);

  return {
    majorRadius,
    tubeRadius,
    outerRadius,
    position: [targetX, targetY, centerZ],
    rotateZRad: THREE.MathUtils.degToRad(keyring.rotateZDeg || 0),
    surfaceZ,
  };
}
