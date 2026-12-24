import * as THREE from 'three';
import type { KeyringConfig, SwitchTolerances } from '../types/clicker';
import { csgSubtract, csgUnion, mergeGeometriesClean, normalizeGeometryForCSG } from './csgOps';

export const BASE_FLOOR_THICKNESS_MM = 1.6;
export const CAP_ROOF_THICKNESS_MM = 2.2;
export const SWITCH_CHAMBER_EXTRA_MM = 0.8;
export const HIDDEN_SWITCH_POCKET_DEPTH_MM = 2.6;
export const HIDDEN_BASE_FLOOR_MM = 1.4;
export const HIDDEN_CAP_POCKET_SIZE_MM = 12.6;
export const HIDDEN_CAP_POCKET_DEPTH_MM = 4.6;
export const HIDDEN_CAP_STEM_BOTTOM_CLEARANCE_MM = 0.2;

const SOCKET_OVERLAP_MM = 0.05;
const SOCKET_TOP_PROTRUSION_MM = 2.0;
const KEYRING_WALL_OVERLAP_MM = 2.5;
const KEYRING_MAX_HEIGHT_MM = 6.4;
const CROSS_BOTTOM_OVERLAP_MM = 0.5;
const STEM_ROOF_OVERLAP_MM = 0.2;
const HIDDEN_CAP_STEM_ROOF_OVERLAP_MM = 0.25;
const HIDDEN_CAP_POCKET_RADIUS_MM = 1.4;

/**
 * Altura total de la base MX estándar: piso cerrado (1.6 mm) + cámara inferior + labio de anclaje.
 * Default: 1.6 + 9.5 + 1.5 = 12.60 mm.
 */
export function getBaseHeightMm(tolerances: SwitchTolerances): number {
  return BASE_FLOOR_THICKNESS_MM + tolerances.innerCavityDepthMm + tolerances.plateThicknessMm;
}

/**
 * Altura mínima total de la base MX para switch oculto al ras:
 * pozo superior (2.6 mm) + labio de anclaje (1.5 mm) + cámara inferior (9.5 mm) + piso (1.4 mm).
 * Default: 15.00 mm.
 */
export function getHiddenBaseHeightMm(tolerances: SwitchTolerances): number {
  return (
    HIDDEN_SWITCH_POCKET_DEPTH_MM +
    tolerances.plateThicknessMm +
    tolerances.innerCavityDepthMm +
    HIDDEN_BASE_FLOOR_MM
  );
}

/**
 * Altura total estándar de la tapa MX: profundidad del vástago + holgura de recorrido + techo sólido.
 * Default: 4.0 + 1.8 + 2.2 = 8.00 mm.
 */
export function getCapBaseHeightMm(tolerances: SwitchTolerances): number {
  return tolerances.stemDepthMm + tolerances.capTravelClearanceMm + CAP_ROOF_THICKNESS_MM;
}

/**
 * Crea una forma 2D de rectángulo redondeado centrada en (0, 0) con devanado CCW.
 */
export function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const w = Math.max(0.1, width);
  const h = Math.max(0.1, height);
  const hw = w / 2;
  const hh = h / 2;
  const r = Math.max(0, Math.min(radius, hw - 0.001, hh - 0.001));

  const shape = new THREE.Shape();
  if (r <= 1e-4) {
    shape.moveTo(-hw, -hh);
    shape.lineTo(hw, -hh);
    shape.lineTo(hw, hh);
    shape.lineTo(-hw, hh);
    shape.closePath();
    return shape;
  }

  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hh - r);
  shape.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hh);
  shape.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hh + r);
  shape.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false);
  shape.closePath();

  return shape;
}

/**
 * Extruye un THREE.Shape a lo largo de +Z de modo que su cara inferior quede exactamente
 * en `zOffsetMm` y su cara superior en `zOffsetMm + depthMm` (incluso con chaflán activo).
 */
export function extrudeShapeZ(
  shape: THREE.Shape,
  depthMm: number,
  zOffsetMm = 0,
  bevel?: { enabled: boolean; thickness?: number; size?: number; segments?: number },
): THREE.BufferGeometry {
  const safeDepth = Math.max(0.05, depthMm);
  const bevelEnabled = Boolean(bevel?.enabled);

  if (bevelEnabled) {
    const thickness = Math.min(Math.max(0.02, bevel?.thickness ?? 0.35), safeDepth * 0.4);
    const size = Math.max(0.02, bevel?.size ?? 0.35);
    const segments = Math.max(1, Math.round(bevel?.segments ?? 2));
    const innerDepth = Math.max(0.05, safeDepth - thickness * 2);

    const raw = new THREE.ExtrudeGeometry(shape, {
      depth: innerDepth,
      curveSegments: 16,
      bevelEnabled: true,
      bevelThickness: thickness,
      bevelSize: size,
      bevelSegments: segments,
    });
    raw.translate(0, 0, zOffsetMm + thickness);
    const norm = normalizeGeometryForCSG(raw);
    raw.dispose();
    return norm;
  }

  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: safeDepth,
    curveSegments: 16,
    bevelEnabled: false,
  });
  raw.translate(0, 0, zOffsetMm);
  const norm = normalizeGeometryForCSG(raw);
  raw.dispose();
  return norm;
}

function createCenteredBoxZ(width: number, depth: number, zMin: number, zMax: number): THREE.BufferGeometry {
  const height = Math.max(0.02, zMax - zMin);
  const raw = new THREE.BoxGeometry(width, depth, height);
  raw.translate(0, 0, zMin + height / 2);
  const norm = normalizeGeometryForCSG(raw);
  raw.dispose();
  return norm;
}

/**
 * Sólido de recorte interno del socket MX:
 * - Si se pasa `baseTopZMm`, alinea el labio superior del socket exactamente a esa altura
 *   (útil para bases divididas de personajes que miden más de 12.6 mm).
 * - Por defecto (`topZ = getBaseHeightMm(tolerances)`), deja el piso cerrado inferior de 1.6 mm.
 * - Cámara inferior ensanchada `(socketSizeMm + 0.8) x (socketSizeMm + 0.8)` con altura `innerCavityDepthMm`.
 * - Recorte superior `socketSizeMm x socketSizeMm` con solape de 0.05 mm hacia la cámara inferior
 *   y sobresaliendo 2.0 mm arriba para evitar caras coplanares.
 */
export function createMxSocketCutoutGeometry(
  tolerances: SwitchTolerances,
  baseTopZMm?: number,
): THREE.BufferGeometry {
  const minBaseHeight = getBaseHeightMm(tolerances);
  const topZ = Math.max(minBaseHeight, baseTopZMm ?? minBaseHeight);
  const chamberTopZ = topZ - tolerances.plateThicknessMm;
  const chamberBottomZ = chamberTopZ - tolerances.innerCavityDepthMm;
  const chamberSize = tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM;

  const lowerChamber = createCenteredBoxZ(
    chamberSize,
    chamberSize,
    chamberBottomZ,
    chamberTopZ,
  );
  const upperSocket = createCenteredBoxZ(
    tolerances.socketSizeMm,
    tolerances.socketSizeMm,
    chamberTopZ - SOCKET_OVERLAP_MM,
    topZ + SOCKET_TOP_PROTRUSION_MM,
  );

  const combined = csgUnion(lowerChamber, upperSocket);
  lowerChamber.dispose();
  upperSocket.dispose();
  return combined;
}

/**
 * Sólido de recorte escalonado de 3 niveles para ocultar el switch MX al ras en la base:
 * 1. Pozo superior recto `(socketSizeMm + 0.8)²` bajando `HIDDEN_SWITCH_POCKET_DEPTH_MM` (2.6 mm) bajo el plano de corte.
 * 2. Labio de anclaje `socketSizeMm²` con grosor `plateThicknessMm`.
 * 3. Cámara inferior `(socketSizeMm + 0.8)²` de profundidad `innerCavityDepthMm` para clips/pines.
 */
export function createMxHiddenSocketCutoutGeometry(
  tolerances: SwitchTolerances,
  baseTopZMm?: number,
): THREE.BufferGeometry {
  const minHiddenHeight = getHiddenBaseHeightMm(tolerances);
  const topZ = Math.max(minHiddenHeight, baseTopZMm ?? minHiddenHeight);
  const plateTopZ = topZ - HIDDEN_SWITCH_POCKET_DEPTH_MM;
  const chamberTopZ = plateTopZ - tolerances.plateThicknessMm;
  const chamberBottomZ = chamberTopZ - tolerances.innerCavityDepthMm;
  const wideSize = tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM;

  const upperPocket = createCenteredBoxZ(
    wideSize,
    wideSize,
    plateTopZ,
    topZ + SOCKET_TOP_PROTRUSION_MM,
  );
  const plateSlot = createCenteredBoxZ(
    tolerances.socketSizeMm,
    tolerances.socketSizeMm,
    chamberTopZ - SOCKET_OVERLAP_MM,
    plateTopZ + SOCKET_OVERLAP_MM,
  );
  const lowerChamber = createCenteredBoxZ(
    wideSize,
    wideSize,
    chamberBottomZ,
    chamberTopZ,
  );

  const upperAndSlot = csgUnion(upperPocket, plateSlot);
  upperPocket.dispose();
  plateSlot.dispose();

  const combined = csgUnion(upperAndSlot, lowerChamber);
  upperAndSlot.dispose();
  lowerChamber.dispose();
  return combined;
}

/**
 * Genera la argolla de llavero apoyada plana en Z = 0, altura `Math.min(baseHeightMm, 6.4)`,
 * chaflán suave y solapada 2.5 mm dentro de la pared según `position`.
 * Devuelve `null` si `!keyring.enabled` o si `keyring.position === 'crown'` (va en la tapa).
 */
export function createKeyringGeometry(
  keyring: KeyringConfig,
  halfExtents: { x: number; y: number },
  baseHeightMm: number,
): THREE.BufferGeometry | null {
  if (!keyring.enabled || keyring.position === 'crown') {
    return null;
  }

  const height = Math.min(Math.max(2.0, baseHeightMm), KEYRING_MAX_HEIGHT_MM);
  const innerR = Math.max(1.0, keyring.innerDiameterMm / 2);
  const wallT = Math.max(1.2, keyring.wallThicknessMm);
  const outerR = innerR + wallT;

  // Espacio local del lug: la pared exterior del clicker está en y = 0,
  // el agujero queda afuera con margen limpio y el cuerpo se solapa 2.5 mm dentro.
  const holeClearance = 0.5;
  const holeCenterY = innerR + holeClearance;
  const backY = -KEYRING_WALL_OVERLAP_MM;

  const lugShape = new THREE.Shape();
  lugShape.moveTo(-outerR, backY);
  lugShape.lineTo(outerR, backY);
  lugShape.lineTo(outerR, holeCenterY);
  lugShape.absarc(0, holeCenterY, outerR, 0, Math.PI, false);
  lugShape.lineTo(-outerR, backY);
  lugShape.closePath();

  const holePath = new THREE.Path();
  holePath.absarc(0, holeCenterY, innerR, 0, Math.PI * 2, true);
  lugShape.holes.push(holePath);

  const ringBevel = {
    enabled: true,
    thickness: Math.min(0.35, height * 0.1),
    size: 0.2,
    segments: 1,
  };
  const cleanLug = extrudeShapeZ(lugShape, height, 0, ringBevel);
  const extraRotRad = THREE.MathUtils.degToRad(keyring.rotateZDeg || 0);
  if (extraRotRad) {
    cleanLug.rotateZ(extraRotRad);
  }

  if (keyring.position === 'top') {
    cleanLug.translate(0, halfExtents.y, 0);
  } else if (keyring.position === 'left') {
    cleanLug.rotateZ(Math.PI / 2);
    cleanLug.translate(-halfExtents.x, 0, 0);
  } else if (keyring.position === 'right') {
    cleanLug.rotateZ(-Math.PI / 2);
    cleanLug.translate(halfExtents.x, 0, 0);
  } else {
    // 'corner': esquina superior derecha (45°), solapando sobre el borde diagonal
    const cornerWallX = halfExtents.x * 0.88;
    const cornerWallY = halfExtents.y * 0.88;
    cleanLug.rotateZ(-Math.PI / 4);
    cleanLug.translate(cornerWallX, cornerWallY, 0);
  }

  const ox = keyring.offsetXMm || 0;
  const oy = keyring.offsetYMm || 0;
  const oz = Math.max(0, keyring.offsetZMm || 0);
  if (ox !== 0 || oy !== 0 || oz !== 0) {
    cleanLug.translate(ox, oy, oz);
  }

  return normalizeGeometryForCSG(cleanLug);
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

/**
 * Crea un aro toroidal vertical elegante (`THREE.TorusGeometry`, 16×32 segmentos) para la coronilla
 * (`Cabeza ↑Z`), hundido ~38% de su radio exterior en la superficie real del modelo.
 */
export function createCrownKeyringGeometry(
  keyring: KeyringConfig,
  capGeometry: THREE.BufferGeometry,
): THREE.BufferGeometry | null {
  if (!keyring.enabled || keyring.position !== 'crown') {
    return null;
  }

  const pose = computeCrownKeyringTransform(keyring, capGeometry);
  if (!pose) {
    return null;
  }

  const torus = new THREE.TorusGeometry(pose.majorRadius, pose.tubeRadius, 16, 32);
  // Orientar verticalmente en plano XZ (agujero visible de frente)
  torus.rotateX(Math.PI / 2);
  if (pose.rotateZRad !== 0) {
    torus.rotateZ(pose.rotateZRad);
  }
  torus.translate(pose.position[0], pose.position[1], pose.position[2]);

  const clean = normalizeGeometryForCSG(torus);
  torus.dispose();
  return clean;
}

/**
 * Si `keyring.enabled && keyring.position === 'crown'`, une la argolla vertical en la coronilla
 * de `capGeometry` y devuelve el sólido resultante (liberando la geometría de entrada).
 */
export function attachCrownKeyringIfNeeded(
  capGeometry: THREE.BufferGeometry,
  keyring: KeyringConfig,
): THREE.BufferGeometry {
  const crown = createCrownKeyringGeometry(keyring, capGeometry);
  if (!crown) {
    return capGeometry;
  }
  const united = csgUnion(capGeometry, crown);
  capGeometry.dispose();
  crown.dispose();
  return normalizeGeometryForCSG(united);
}

/**
 * Construye una base MX lista para OrcaSlicer a partir de un sólido exterior:
 * 1. Apoya el sólido en Z = 0.
 * 2. Une la argolla de llavero si está habilitada (y no es `'crown'`).
 * 3. Sustrae el recorte escalonado del socket MX (estándar o `'hidden'` hundido 6.6 mm).
 */
export function buildMxBaseFromOuterSolid(
  outerBaseSolid: THREE.BufferGeometry,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  options?: { switchStyle?: 'hidden' | 'compact' },
): THREE.BufferGeometry {
  const solid = normalizeGeometryForCSG(outerBaseSolid);
  solid.computeBoundingBox();

  if (solid.boundingBox && Math.abs(solid.boundingBox.min.z) > 1e-6) {
    solid.translate(0, 0, -solid.boundingBox.min.z);
    solid.computeBoundingBox();
  }

  const isHidden = options?.switchStyle === 'hidden';
  const minHeight = isHidden ? getHiddenBaseHeightMm(tolerances) : getBaseHeightMm(tolerances);
  const box = solid.boundingBox ?? new THREE.Box3(new THREE.Vector3(-12, -12, 0), new THREE.Vector3(12, 12, minHeight));
  const halfExtents = {
    x: Math.max((box.max.x - box.min.x) / 2, 1),
    y: Math.max((box.max.y - box.min.y) / 2, 1),
  };
  const baseHeightMm = Math.max(box.max.z - box.min.z, minHeight);

  let withKeyring = solid;
  const keyringGeo = createKeyringGeometry(keyring, halfExtents, baseHeightMm);
  if (keyringGeo) {
    const united = csgUnion(solid, keyringGeo);
    solid.dispose();
    keyringGeo.dispose();
    withKeyring = united;
  }

  const cutout = isHidden
    ? createMxHiddenSocketCutoutGeometry(tolerances, baseHeightMm)
    : createMxSocketCutoutGeometry(tolerances, baseHeightMm);
  const result = csgSubtract(withKeyring, cutout);
  withKeyring.dispose();
  cutout.dispose();

  result.computeBoundingBox();
  if (result.boundingBox && Math.abs(result.boundingBox.min.z) > 1e-5) {
    result.translate(0, 0, -result.boundingBox.min.z);
  }

  return normalizeGeometryForCSG(result);
}

/**
 * Crea el vástago cilíndrico MX con collar de refuerzo superior y cavidad en cruz (+).
 * Apoya en Z = 0 (impresión boca arriba sin soportes) y sube hasta `roofZ` con 0.2 mm de solape
 * para fusionarse limpiamente al techo interior de la tapa.
 */
export function createMxStemPostGeometry(
  tolerances: SwitchTolerances,
  options?: { roofZ?: number },
): THREE.BufferGeometry {
  const defaultRoofZ = getCapBaseHeightMm(tolerances) - CAP_ROOF_THICKNESS_MM;
  const roofZ = Math.max(tolerances.stemDepthMm + 0.2, options?.roofZ ?? defaultRoofZ);
  const outerRadius = Math.max(2.0, tolerances.stemOuterDiameterMm / 2);

  // Cilindro principal desde Z = 0 hasta roofZ + STEM_ROOF_OVERLAP_MM
  const postHeight = roofZ + STEM_ROOF_OVERLAP_MM;
  const post = new THREE.CylinderGeometry(outerRadius, outerRadius, postHeight, 36);
  post.rotateX(Math.PI / 2);
  post.translate(0, 0, postHeight / 2);

  // Collar cónico de refuerzo en la unión con el techo interior de la tapa
  const collarHeight = Math.min(1.4, Math.max(0.6, roofZ - tolerances.stemDepthMm + 0.4));
  const collarRadiusTop = outerRadius + 0.9;
  const collar = new THREE.CylinderGeometry(outerRadius, collarRadiusTop, collarHeight, 36);
  // En Three.js el eje Y va de abajo (-h/2) a arriba (+h/2). Tras rotateX(+PI/2), +Y pasa a +Z.
  collar.rotateX(Math.PI / 2);
  const collarTopZ = roofZ + STEM_ROOF_OVERLAP_MM;
  collar.translate(0, 0, collarTopZ - collarHeight / 2);

  const solidStem = csgUnion(post, collar);
  post.dispose();
  collar.dispose();

  // Cavidad en cruz (+) extendida -0.5 mm bajo Z = 0 para evitar coplanaridad
  const crossZMin = -CROSS_BOTTOM_OVERLAP_MM;
  const crossZMax = Math.min(roofZ - 0.4, tolerances.stemDepthMm);
  const armH = createCenteredBoxZ(
    tolerances.stemCrossLengthMm,
    tolerances.stemCrossWidthMm,
    crossZMin,
    crossZMax,
  );
  const armV = createCenteredBoxZ(
    tolerances.stemCrossWidthMm,
    tolerances.stemCrossLengthMm,
    crossZMin,
    crossZMax,
  );

  // Bisel de entrada muy suave para facilitar el encaje en el switch azul MX
  const chamferExtra = 0.25;
  const leadH = createCenteredBoxZ(
    tolerances.stemCrossLengthMm + chamferExtra * 2,
    tolerances.stemCrossWidthMm + chamferExtra * 2,
    crossZMin,
    0.4,
  );
  const leadV = createCenteredBoxZ(
    tolerances.stemCrossWidthMm + chamferExtra * 2,
    tolerances.stemCrossLengthMm + chamferExtra * 2,
    crossZMin,
    0.4,
  );

  const crossRaw = mergeGeometriesClean([armH, armV, leadH, leadV]);
  armH.dispose();
  armV.dispose();
  leadH.dispose();
  leadV.dispose();

  const stemWithCross = csgSubtract(solidStem, crossRaw);
  solidStem.dispose();
  crossRaw.dispose();

  return normalizeGeometryForCSG(stemWithCross);
}

/**
 * Construye una tapa MX imprimible boca arriba sin soportes (falda exterior y base del vástago en Z = 0):
 * - Vacía una cavidad interior para el cuerpo superior del switch y su recorrido de 4 mm.
 * - Centra e integra el vástago (+) en (0, 0).
 */
export function buildMxCapFromOuterSolid(
  outerCapSolid: THREE.BufferGeometry,
  tolerances: SwitchTolerances,
  options?: {
    wallThicknessMm?: number;
    skirtHeightMm?: number;
    maxCavityWidthMm?: number;
    maxCavityDepthMm?: number;
  },
): THREE.BufferGeometry {
  const solid = normalizeGeometryForCSG(outerCapSolid);
  solid.computeBoundingBox();

  if (solid.boundingBox && Math.abs(solid.boundingBox.min.z) > 1e-6) {
    solid.translate(0, 0, -solid.boundingBox.min.z);
    solid.computeBoundingBox();
  }

  const box = solid.boundingBox ?? new THREE.Box3(new THREE.Vector3(-12, -12, 0), new THREE.Vector3(12, 12, getCapBaseHeightMm(tolerances)));
  const outerW = Math.max(10, box.max.x - box.min.x);
  const outerD = Math.max(10, box.max.y - box.min.y);
  const outerH = Math.max(4, box.max.z - box.min.z);

  const wallT = Math.max(1.0, options?.wallThicknessMm ?? 2.0);
  const desiredRoofZ = options?.skirtHeightMm ?? (getCapBaseHeightMm(tolerances) - CAP_ROOF_THICKNESS_MM);
  const maxSafeRoofZ = Math.max(tolerances.stemDepthMm, outerH - CAP_ROOF_THICKNESS_MM);
  const roofZ = Math.max(3.6, Math.min(desiredRoofZ, maxSafeRoofZ, outerH - 1.2));

  // Cavidad centrada en (0, 0) asegurando pared mínima respecto a ambos bordes XY
  const minHalfX = Math.max(0, Math.min(Math.abs(box.min.x), Math.abs(box.max.x)) - wallT);
  const minHalfY = Math.max(0, Math.min(Math.abs(box.min.y), Math.abs(box.max.y)) - wallT);
  const fallbackHalfX = Math.max(3.6, outerW / 2 - wallT);
  const fallbackHalfY = Math.max(3.6, outerD / 2 - wallT);

  let cavityHalfX = Math.max(3.4, minHalfX > 3.4 ? minHalfX : fallbackHalfX);
  let cavityHalfY = Math.max(3.4, minHalfY > 3.4 ? minHalfY : fallbackHalfY);

  if (options?.maxCavityWidthMm !== undefined && Number.isFinite(options.maxCavityWidthMm)) {
    cavityHalfX = Math.max(3.4, Math.min(cavityHalfX, options.maxCavityWidthMm / 2));
  }
  if (options?.maxCavityDepthMm !== undefined && Number.isFinite(options.maxCavityDepthMm)) {
    cavityHalfY = Math.max(3.4, Math.min(cavityHalfY, options.maxCavityDepthMm / 2));
  }

  const cavityW = cavityHalfX * 2;
  const cavityD = cavityHalfY * 2;
  const cavityRadius = Math.min(2.6, Math.min(cavityW, cavityD) * 0.16);

  const cavityShape = createRoundedRectShape(cavityW, cavityD, cavityRadius);
  // Extender -0.5 mm bajo Z = 0 para evitar coplanaridad con el suelo de la tapa
  const cavityGeo = extrudeShapeZ(cavityShape, roofZ + CROSS_BOTTOM_OVERLAP_MM, -CROSS_BOTTOM_OVERLAP_MM);

  const shell = csgSubtract(solid, cavityGeo);
  solid.dispose();
  cavityGeo.dispose();

  const stem = createMxStemPostGeometry(tolerances, { roofZ });
  const finalCap = csgUnion(shell, stem);
  shell.dispose();
  stem.dispose();

  finalCap.computeBoundingBox();
  if (finalCap.boundingBox && Math.abs(finalCap.boundingBox.min.z) > 1e-5) {
    finalCap.translate(0, 0, -finalCap.boundingBox.min.z);
  }

  return normalizeGeometryForCSG(finalCap);
}

/**
 * Construye una tapa MX 100% sólida sin vaciado hueco grande (ideal para figuras 3D divididas):
 * - Apoya la cara plana de corte en Z = 0.
 * - Talla únicamente el alojamiento directo de la cruceta (+) con chaflán de entrada de 0.4 mm.
 * - Si `keyring` está activo con `position: 'crown'`, integra la argolla vertical en la coronilla.
 */
export function buildMxSolidCapFromOuterSolid(
  outerCapSolid: THREE.BufferGeometry,
  tolerances: SwitchTolerances,
  keyring?: KeyringConfig,
): THREE.BufferGeometry {
  const solid = normalizeGeometryForCSG(outerCapSolid);
  solid.computeBoundingBox();

  if (solid.boundingBox && Math.abs(solid.boundingBox.min.z) > 1e-6) {
    solid.translate(0, 0, -solid.boundingBox.min.z);
    solid.computeBoundingBox();
  }

  const box = solid.boundingBox;
  const maxDepth = box ? Math.max(1.2, box.max.z - box.min.z - 1.2) : tolerances.stemDepthMm;
  const crossZMin = -CROSS_BOTTOM_OVERLAP_MM;
  const crossZMax = Math.min(tolerances.stemDepthMm, maxDepth);

  // Cruceta (+) principal centrada en (0, 0)
  const armH = createCenteredBoxZ(
    tolerances.stemCrossLengthMm,
    tolerances.stemCrossWidthMm,
    crossZMin,
    crossZMax,
  );
  const armV = createCenteredBoxZ(
    tolerances.stemCrossWidthMm,
    tolerances.stemCrossLengthMm,
    crossZMin,
    crossZMax,
  );

  // Chaflán/paso de entrada de 0.4 mm para inserción limpia en el vástago azul MX
  const chamferExtra = 0.4;
  const leadH = createCenteredBoxZ(
    tolerances.stemCrossLengthMm + chamferExtra * 2,
    tolerances.stemCrossWidthMm + chamferExtra * 2,
    crossZMin,
    0.4,
  );
  const leadV = createCenteredBoxZ(
    tolerances.stemCrossWidthMm + chamferExtra * 2,
    tolerances.stemCrossLengthMm + chamferExtra * 2,
    crossZMin,
    0.4,
  );

  const crossCutout = mergeGeometriesClean([armH, armV, leadH, leadV]);
  armH.dispose();
  armV.dispose();
  leadH.dispose();
  leadV.dispose();

  const carved = csgSubtract(solid, crossCutout);
  solid.dispose();
  crossCutout.dispose();

  carved.computeBoundingBox();
  if (carved.boundingBox && Math.abs(carved.boundingBox.min.z) > 1e-5) {
    carved.translate(0, 0, -carved.boundingBox.min.z);
  }

  const normalized = normalizeGeometryForCSG(carved);
  return keyring ? attachCrownKeyringIfNeeded(normalized, keyring) : normalized;
}

/**
 * Construye una tapa MX para modo `'hidden'` ("Oculto al ras"):
 * - Apoya `outerCapSolid` en Z = 0.
 * - Talla en la cara inferior un bolsillo compacto de `12.6 × 12.6 mm` y `4.6 mm` de profundidad
 *   (esquinas redondeadas `r = 1.4 mm`, extendido `-0.5 mm` bajo Z = 0 para evitar coplanaridad).
 * - Desde el techo de ese bolsillo (con `0.25 mm` de solape hasta `Z = 4.85 mm`) baja el vástago
 *   cilíndrico (`stemOuterDiameterMm`, con collar cónico de refuerzo en el techo) hasta `Z = 0.2 mm`.
 * - Sustrae la cruceta `+` (`stemCrossLengthMm × stemCrossWidthMm`, profundidad `4.0 mm` desde `Z = 0.2`
 *   hasta `Z = 4.2 mm`) con chaflán/paso de entrada suave de `0.3 mm` en `Z = 0.2..0.6`.
 * - Si se pasa `keyring` con `position: 'crown'`, integra la argolla vertical en la coronilla.
 */
export function buildMxHiddenCapFromOuterSolid(
  outerCapSolid: THREE.BufferGeometry,
  tolerances: SwitchTolerances,
  keyring?: KeyringConfig,
): THREE.BufferGeometry {
  const solid = normalizeGeometryForCSG(outerCapSolid);
  solid.computeBoundingBox();

  if (solid.boundingBox && Math.abs(solid.boundingBox.min.z) > 1e-6) {
    solid.translate(0, 0, -solid.boundingBox.min.z);
    solid.computeBoundingBox();
  }

  const box = solid.boundingBox;
  const outerH = box ? Math.max(4.0, box.max.z - box.min.z) : HIDDEN_CAP_POCKET_DEPTH_MM + CAP_ROOF_THICKNESS_MM;
  const pocketDepth = Math.min(HIDDEN_CAP_POCKET_DEPTH_MM, Math.max(2.0, outerH - 1.2));

  // Bolsillo inferior compacto con esquinas redondeadas r = 1.4 mm, extendido -0.5 mm bajo Z = 0
  const pocketShape = createRoundedRectShape(
    HIDDEN_CAP_POCKET_SIZE_MM,
    HIDDEN_CAP_POCKET_SIZE_MM,
    HIDDEN_CAP_POCKET_RADIUS_MM,
  );
  const pocketCutout = extrudeShapeZ(
    pocketShape,
    pocketDepth + CROSS_BOTTOM_OVERLAP_MM,
    -CROSS_BOTTOM_OVERLAP_MM,
  );

  const shell = csgSubtract(solid, pocketCutout);
  solid.dispose();
  pocketCutout.dispose();

  // Vástago cilíndrico desde Z = 0.2 mm hasta Z = pocketDepth + 0.25 mm (solape en el techo)
  const stemBottomZ = HIDDEN_CAP_STEM_BOTTOM_CLEARANCE_MM;
  const stemTopZ = pocketDepth + HIDDEN_CAP_STEM_ROOF_OVERLAP_MM;
  const postHeight = Math.max(1.0, stemTopZ - stemBottomZ);
  const outerRadius = Math.max(2.0, tolerances.stemOuterDiameterMm / 2);

  const post = new THREE.CylinderGeometry(outerRadius, outerRadius, postHeight, 36);
  post.rotateX(Math.PI / 2);
  post.translate(0, 0, stemBottomZ + postHeight / 2);

  // Collar cónico de refuerzo en el techo (+Z = stemTopZ más ancho, bajando hacia outerRadius)
  const collarHeight = Math.min(1.0, Math.max(0.5, postHeight * 0.24));
  const collarRadiusTop = outerRadius + 0.9;
  const collar = new THREE.CylinderGeometry(collarRadiusTop, outerRadius, collarHeight, 36);
  collar.rotateX(Math.PI / 2);
  collar.translate(0, 0, stemTopZ - collarHeight / 2);

  const solidStem = csgUnion(post, collar);
  post.dispose();
  collar.dispose();

  // Cruceta (+) desde Z = 0.2 hasta Z = 4.2 (4.0 mm), extendida bajo 0.2 para evitar coplanaridad
  const crossZMin = stemBottomZ - CROSS_BOTTOM_OVERLAP_MM;
  const crossZMax = Math.min(pocketDepth - 0.2, stemBottomZ + tolerances.stemDepthMm);

  const armH = createCenteredBoxZ(
    tolerances.stemCrossLengthMm,
    tolerances.stemCrossWidthMm,
    crossZMin,
    crossZMax,
  );
  const armV = createCenteredBoxZ(
    tolerances.stemCrossWidthMm,
    tolerances.stemCrossLengthMm,
    crossZMin,
    crossZMax,
  );

  // Paso de entrada suave de 0.3 mm en Z = 0.2..0.6
  const chamferExtra = 0.3;
  const leadH = createCenteredBoxZ(
    tolerances.stemCrossLengthMm + chamferExtra * 2,
    tolerances.stemCrossWidthMm + chamferExtra * 2,
    crossZMin,
    stemBottomZ + 0.4,
  );
  const leadV = createCenteredBoxZ(
    tolerances.stemCrossWidthMm + chamferExtra * 2,
    tolerances.stemCrossLengthMm + chamferExtra * 2,
    crossZMin,
    stemBottomZ + 0.4,
  );

  const crossCutout = mergeGeometriesClean([armH, armV, leadH, leadV]);
  armH.dispose();
  armV.dispose();
  leadH.dispose();
  leadV.dispose();

  const stemWithCross = csgSubtract(solidStem, crossCutout);
  solidStem.dispose();
  crossCutout.dispose();

  const finalCap = csgUnion(shell, stemWithCross);
  shell.dispose();
  stemWithCross.dispose();

  finalCap.computeBoundingBox();
  if (finalCap.boundingBox && Math.abs(finalCap.boundingBox.min.z) > 1e-5) {
    finalCap.translate(0, 0, -finalCap.boundingBox.min.z);
  }

  const normalized = normalizeGeometryForCSG(finalCap);
  return keyring ? attachCrownKeyringIfNeeded(normalized, keyring) : normalized;
}
