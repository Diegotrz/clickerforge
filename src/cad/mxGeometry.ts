import * as THREE from 'three';
import type { KeyringAnchors, KeyringConfig, SwitchTolerances } from '../types/clicker';
import { carveClosed, carveFlatFace, type Cavity } from './figureCarver';
import { geometryFromPositions, mergeGeometriesClean, normalizeGeometryForCSG, positionsOf } from './geometryOps';
import { TriangleSink, circleLoop, crossLoop, roundedRectLoop, type Loop } from './loopMesh';
import { SolidProbe } from './meshAudit';
import { cleanSoup } from './meshClean';
import {
  CAP_POCKET_CHAMFER_MM,
  CAP_POCKET_RIM_MM,
  CAP_POCKET_ROOF_MM,
  CAP_POCKET_SHOULDER_MM,
  CAP_STEM_COLLAR_MM,
  FIGURE_CAP_POCKET_DEPTH_MM,
  SWITCH_CHAMBER_EXTRA_MM,
  KEYRING_ANGLES,
  computeCrownKeyringTransform,
  computeSideKeyringPose,
  getBaseCavitySlabs,
  getBaseHeightMm,
  getCapCavitySlabs,
  getCapPocketDepthMm,
  getHiddenBaseHeightMm,
  getHiddenPocketDepthMm,
  getHiddenPocketSizeMm,
  getKeyringHeightMm,
  getStemRadiusMm,
} from './mxLayout';

export * from './mxLayout';

const CUTTER_OVERSHOOT_MM = 2.0;
const CAP_CUTTER_OVERSHOOT_MM = 0.5;
const KEYRING_WALL_OVERLAP_MM = 2.5;
/** Entrada de la ranura `+`: guía el encaje y compensa el pie de elefante de la primera capa. */
const SLOT_LEAD_HEIGHT_MM = 0.4;
const SLOT_LEAD_LENGTH_MM = 0.05;
const SLOT_LEAD_WIDTH_MM = 0.1;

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

/** Contorno de la boca de la cavidad de la base en su cara superior. */
export function baseCavityRim(tolerances: SwitchTolerances, pocketDepthMm: number): Loop {
  if (pocketDepthMm > 0) {
    const size = getHiddenPocketSizeMm(tolerances);
    return roundedRectLoop(size, size, 0.6);
  }
  return roundedRectLoop(tolerances.socketSizeMm, tolerances.socketSizeMm, 0.25);
}

/**
 * Cavidad del switch en la base como una sola superficie exacta (piso, cámara, labio, socket y
 * pozo de la brida). Con `overshootMm > 0` se cierra por arriba y sirve de cortador CSG; con 0
 * queda abierta en la boca para coserla directamente a la cara de corte.
 */
export function buildBaseCavitySurface(
  tolerances: SwitchTolerances,
  topZ: number,
  pocketDepthMm: number,
  overshootMm = 0,
): Float32Array {
  const sink = new TriangleSink();
  sink.flipped = overshootMm <= 0;
  const [pins, chamber, plate] = getBaseCavitySlabs(tolerances, pocketDepthMm);
  const wideSize = tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM;
  const pinLoop = roundedRectLoop(pins.halfSizeMm * 2, pins.halfSizeMm * 2, 1.2);
  const chamberLoop = roundedRectLoop(wideSize, wideSize, 0.6);
  const socketLoop = roundedRectLoop(tolerances.socketSizeMm, tolerances.socketSizeMm, 0.25);
  const rim = baseCavityRim(tolerances, pocketDepthMm);

  const floorZ = topZ + pins.zMin;
  const taperLowZ = topZ + pins.zMax;
  const taperHighZ = Math.min(topZ + chamber.zMax, taperLowZ + (wideSize - pins.halfSizeMm * 2) / 2);
  const lipZ = topZ + chamber.zMax;
  const plateZ = topZ + plate.zMax;
  const rimZ = topZ + Math.max(0, overshootMm);

  sink.flat([pinLoop], floorZ, false);
  sink.wall(pinLoop, floorZ, pinLoop, taperLowZ, 'out');
  sink.wall(pinLoop, taperLowZ, chamberLoop, taperHighZ, 'out');
  if (lipZ - taperHighZ > 1e-4) sink.wall(chamberLoop, taperHighZ, chamberLoop, lipZ, 'out');
  sink.flat([chamberLoop, socketLoop], lipZ, true);
  if (pocketDepthMm > 0) {
    sink.wall(socketLoop, lipZ, socketLoop, plateZ, 'out');
    sink.flat([rim, socketLoop], plateZ, false);
    sink.wall(rim, plateZ, rim, rimZ, 'out');
  } else {
    sink.wall(socketLoop, lipZ, socketLoop, rimZ, 'out');
  }
  if (overshootMm > 0) sink.flat([rim], rimZ, true);
  return sink.toPositions();
}

/** Contorno de la boca del bolsillo de la tapa en Z = 0. */
export function capCavityRim(): Loop {
  return roundedRectLoop(CAP_POCKET_RIM_MM, CAP_POCKET_RIM_MM, 1.6);
}

function emitCrossSlot(sink: TriangleSink, tolerances: SwitchTolerances, mouthZ: number, slotTopZ: number): Loop {
  const slot = crossLoop(tolerances.stemCrossLengthMm, tolerances.stemCrossWidthMm);
  const mouth = crossLoop(
    tolerances.stemCrossLengthMm + SLOT_LEAD_LENGTH_MM * 2,
    tolerances.stemCrossWidthMm + SLOT_LEAD_WIDTH_MM * 2,
  );
  if (mouthZ < -1e-6) sink.wall(mouth, mouthZ, mouth, 0, 'in');
  sink.wall(mouth, 0, slot, SLOT_LEAD_HEIGHT_MM, 'in');
  sink.wall(slot, SLOT_LEAD_HEIGHT_MM, slot, slotTopZ, 'in');
  sink.flat([slot], slotTopZ, false);
  return mouth;
}

/**
 * Interior de la tapa como una sola superficie: bolsillo de la carcasa, techo a 45°, poste con
 * collar y ranura `+`. El poste nace en Z = 0, sobre la cama, y su boca descansa sobre la
 * carcasa del switch. Con `overshootMm > 0` devuelve el cortador CSG equivalente.
 */
export function buildCapCavitySurface(
  tolerances: SwitchTolerances,
  pocketDepthMm: number,
  overshootMm = 0,
): Float32Array {
  const sink = new TriangleSink();
  sink.flipped = overshootMm > 0;
  const mouthZ = -Math.max(0, overshootMm);
  const shoulderZ = pocketDepthMm - CAP_POCKET_CHAMFER_MM;
  const rim = capCavityRim();
  const shoulder = roundedRectLoop(CAP_POCKET_SHOULDER_MM, CAP_POCKET_SHOULDER_MM, 1.4);
  const roof = roundedRectLoop(CAP_POCKET_ROOF_MM, CAP_POCKET_ROOF_MM, 1.2);
  const stemRadius = getStemRadiusMm(tolerances);
  const post = circleLoop(stemRadius);
  const collar = circleLoop(stemRadius + CAP_STEM_COLLAR_MM);

  if (overshootMm > 0) sink.wall(rim, mouthZ, rim, 0, 'in');
  sink.wall(rim, 0, shoulder, shoulderZ, 'in');
  sink.wall(shoulder, shoulderZ, roof, pocketDepthMm, 'in');
  sink.flat([roof, collar], pocketDepthMm, false);
  sink.wall(post, mouthZ, post, pocketDepthMm - CAP_STEM_COLLAR_MM, 'out');
  sink.wall(post, pocketDepthMm - CAP_STEM_COLLAR_MM, collar, pocketDepthMm, 'out');
  const mouth = emitCrossSlot(sink, tolerances, mouthZ, tolerances.stemDepthMm);
  if (overshootMm > 0) {
    // Tapas inferiores del cortador: el anillo del bolsillo y la propia cruz
    sink.flat([rim, post], mouthZ, true);
    sink.flat([mouth], mouthZ, true);
  } else {
    sink.flat([post, mouth], 0, false);
  }
  return sink.toPositions();
}

/** Cavidad de la base con la cara superior en `topZ`; `pocketDepthMm = 0` en el modo compacto. */
export function createBaseCavity(tolerances: SwitchTolerances, topZ: number, pocketDepthMm = 0): Cavity {
  return {
    rim: baseCavityRim(tolerances, pocketDepthMm),
    surface: buildBaseCavitySurface(tolerances, topZ, pocketDepthMm, 0),
    closed: buildBaseCavitySurface(tolerances, topZ, pocketDepthMm, CUTTER_OVERSHOOT_MM),
    slabs: getBaseCavitySlabs(tolerances, pocketDepthMm).map((s) => ({
      ...s,
      zMin: s.zMin + topZ,
      zMax: s.zMax + topZ,
    })),
  };
}

/** Interior de la tapa (bolsillo, poste y ranura `+`) con la boca en `bottomZ`. */
export function createCapCavity(
  tolerances: SwitchTolerances,
  pocketDepthMm = getCapPocketDepthMm(tolerances),
  bottomZ = 0,
): Cavity {
  const lift = (pos: Float32Array): Float32Array => {
    for (let i = 2; i < pos.length; i += 3) pos[i] += bottomZ;
    return pos;
  };
  return {
    rim: capCavityRim(),
    surface: lift(buildCapCavitySurface(tolerances, pocketDepthMm, 0)),
    closed: lift(buildCapCavitySurface(tolerances, pocketDepthMm, CAP_CUTTER_OVERSHOOT_MM)),
    slabs: getCapCavitySlabs(pocketDepthMm).map((s) => ({
      ...s,
      zMin: s.zMin + bottomZ,
      zMax: s.zMax + bottomZ,
    })),
  };
}

export type { KeyringAnchors } from '../types/clicker';

/**
 * Mide dónde está de verdad la pared en cada dirección. Medir sobre la caja envolvente dejaba
 * la argolla flotando en figuras asimétricas (cola, orejas) y en la muesca del corazón.
 */
export function measureKeyringAnchors(positions: Float32Array, heightMm: number): KeyringAnchors {
  // Solo importan los triángulos a la altura de la argolla
  const near: number[] = [];
  for (let p = 0; p < positions.length; p += 9) {
    if (Math.min(positions[p + 2], positions[p + 5], positions[p + 8]) <= heightMm) near.push(p);
  }
  const slice = new Float32Array(near.length * 9);
  near.forEach((p, i) => slice.set(positions.subarray(p, p + 9), i * 9));
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.BufferAttribute(slice, 3));
  const probe = new SolidProbe(raw);

  const measure = (angle: number): { inner: number; outer: number } => {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let inner = Infinity;
    let outer = 0;
    for (const z of [0.61, heightMm * 0.51, heightMm - 0.61]) {
      for (const side of [0.013, 2.1, -2.1]) {
        const exit = probe.cast(-dy * side, dx * side, z, dx, dy, 0).at(-1)?.[1] ?? 0;
        if (exit <= 0) continue;
        inner = Math.min(inner, exit);
        outer = Math.max(outer, exit);
      }
    }
    return { inner: Math.min(inner, outer), outer };
  };
  return {
    right: measure(KEYRING_ANGLES.right),
    corner: measure(KEYRING_ANGLES.corner),
    top: measure(KEYRING_ANGLES.top),
    left: measure(KEYRING_ANGLES.left),
  };
}

/**
 * Argolla lateral apoyada en Z = 0, con el agujero fuera del cuerpo y la raíz hundida 2.5 mm en
 * la pared medida por `anchors` a cualquier altura.
 * Devuelve `null` si está deshabilitada o si va en la coronilla (`'crown'`).
 */
export function createKeyringGeometry(
  keyring: KeyringConfig,
  anchors: KeyringAnchors,
  baseHeightMm: number,
): THREE.BufferGeometry | null {
  const pose = computeSideKeyringPose(keyring, anchors, baseHeightMm);
  if (!pose || keyring.position === 'crown') return null;

  const { heightMm: height, innerRadius: innerR, holeOffsetMm: holeCenterY } = pose;
  const outerR = innerR + Math.max(1.2, keyring.wallThicknessMm);
  const { inner, outer } = anchors[keyring.position];
  const rootY = -(outer - inner) - KEYRING_WALL_OVERLAP_MM;

  // Espacio local: la pared del clicker está en y = 0 y el agujero queda afuera
  const lugShape = new THREE.Shape();
  lugShape.moveTo(-outerR, rootY);
  lugShape.lineTo(outerR, rootY);
  lugShape.lineTo(outerR, holeCenterY);
  lugShape.absarc(0, holeCenterY, outerR, 0, Math.PI, false);
  lugShape.closePath();

  const holePath = new THREE.Path();
  holePath.absarc(0, holeCenterY, innerR, 0, Math.PI * 2, true);
  lugShape.holes.push(holePath);

  const lug = extrudeShapeZ(lugShape, height, 0, {
    enabled: true,
    thickness: Math.min(0.35, height * 0.1),
    size: 0.2,
    segments: 1,
  });
  if (keyring.rotateZDeg) lug.rotateZ(THREE.MathUtils.degToRad(keyring.rotateZDeg));

  lug.rotateZ(pose.angle - Math.PI / 2);
  lug.translate(...pose.origin);
  return lug;
}

/**
 * Aro toroidal vertical para la coronilla (16×32 segmentos), hundido ~38% de su radio exterior
 * en la superficie real del modelo.
 */
export function createCrownKeyringGeometry(
  keyring: KeyringConfig,
  capGeometry: THREE.BufferGeometry,
): THREE.BufferGeometry | null {
  if (!keyring.enabled || keyring.position !== 'crown') {
    return null;
  }
  const pose = computeCrownKeyringTransform(keyring, capGeometry);
  if (!pose) return null;

  const torus = new THREE.TorusGeometry(pose.majorRadius, pose.tubeRadius, 16, 32);
  torus.rotateX(Math.PI / 2); // plano XZ, agujero visible de frente
  if (pose.rotateZRad !== 0) torus.rotateZ(pose.rotateZRad);
  torus.translate(pose.position[0], pose.position[1], pose.position[2]);

  const clean = normalizeGeometryForCSG(torus);
  torus.dispose();
  return clean;
}

/** Quita de un añadido (argolla) lo que invadiría la cavidad del switch. */
export function carveAddon(addon: THREE.BufferGeometry | null, cavity: Cavity | null): THREE.BufferGeometry | null {
  if (!addon || !cavity) return addon;
  const pos = positionsOf(addon);
  const carved = carveClosed(pos, cavity);
  if (carved === pos) return addon;
  addon.dispose();
  return geometryFromPositions(carved);
}

/**
 * Si la argolla va en `'crown'`, la hunde en `capGeometry` y devuelve el conjunto (liberando la
 * entrada). Queda como cáscara propia: el laminador la funde por solape y la tapa, que ya reúne
 * varios relieves solapados, no pasa por un CSG que los interpretaría mal.
 */
export function attachCrownKeyringIfNeeded(
  capGeometry: THREE.BufferGeometry,
  keyring: KeyringConfig,
  cavity: Cavity | null = null,
): THREE.BufferGeometry {
  const crown = carveAddon(createCrownKeyringGeometry(keyring, capGeometry), cavity);
  if (!crown) return capGeometry;
  const joined = mergeGeometriesClean([capGeometry, crown]);
  capGeometry.dispose();
  crown.dispose();
  return joined;
}

function groundedSolid(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const solid = normalizeGeometryForCSG(source);
  solid.computeBoundingBox();
  const minZ = solid.boundingBox?.min.z ?? 0;
  if (Math.abs(minZ) > 1e-6) {
    solid.translate(0, 0, -minZ);
    solid.computeBoundingBox();
  }
  return solid;
}

export interface BaseBuildOptions {
  switchStyle?: 'hidden' | 'compact';
  clickGapMm?: number;
  /** Recibe las distancias medidas, para dibujar la vista previa de la argolla. */
  onAnchors?: (anchors: KeyringAnchors) => void;
}

/**
 * Base lista para OrcaSlicer a partir de un sólido exterior: lo apoya en Z = 0, talla la cavidad
 * del switch en su cara superior y le hunde la argolla lateral en la pared.
 */
export function buildMxBaseFromOuterSolid(
  outerBaseSolid: THREE.BufferGeometry,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  options?: BaseBuildOptions,
): THREE.BufferGeometry {
  const solid = groundedSolid(outerBaseSolid);
  const isHidden = options?.switchStyle === 'hidden';
  const minHeight = isHidden
    ? getHiddenBaseHeightMm(tolerances, options?.clickGapMm)
    : getBaseHeightMm(tolerances);
  const heightMm = Math.max(solid.boundingBox?.max.z ?? 0, minHeight);

  const anchors = measureKeyringAnchors(
    solid.getAttribute('position').array as Float32Array,
    getKeyringHeightMm(heightMm),
  );
  options?.onAnchors?.(anchors);
  const cavity = createBaseCavity(tolerances, heightMm, isHidden ? getHiddenPocketDepthMm(options?.clickGapMm) : 0);
  const body = geometryFromPositions(cleanSoup(carveFlatFace(positionsOf(solid), heightMm, true, cavity)));
  solid.dispose();
  const lug = carveAddon(createKeyringGeometry(keyring, anchors, heightMm), cavity);
  if (!lug) return body;
  const joined = mergeGeometriesClean([body, lug]);
  body.dispose();
  lug.dispose();
  return joined;
}

/**
 * Poste MX suelto y cerrado: ranura `+` en Z = 0 y cara superior plana en `roofZ + 0.2`.
 * Es la misma geometría que lleva la tapa por dentro.
 */
export function createMxStemPostGeometry(
  tolerances: SwitchTolerances,
  options?: { roofZ?: number },
): THREE.BufferGeometry {
  const roofZ = Math.max(
    tolerances.stemDepthMm + 0.6,
    options?.roofZ ?? getCapPocketDepthMm(tolerances),
  );
  const topZ = roofZ + 0.2;
  const radius = getStemRadiusMm(tolerances);
  const post = circleLoop(radius);
  const collar = circleLoop(radius + CAP_STEM_COLLAR_MM);
  const sink = new TriangleSink();
  sink.wall(post, 0, post, roofZ - CAP_STEM_COLLAR_MM, 'out');
  sink.wall(post, roofZ - CAP_STEM_COLLAR_MM, collar, roofZ, 'out');
  sink.wall(collar, roofZ, collar, topZ, 'out');
  sink.flat([collar], topZ, true);
  const mouth = emitCrossSlot(sink, tolerances, 0, tolerances.stemDepthMm);
  sink.flat([post, mouth], 0, false);
  return geometryFromPositions(sink.toPositions());
}

/**
 * Tapa imprimible boca arriba sin soportes: talla en el sólido el bolsillo de la carcasa y deja
 * dentro el poste `+`. Lo que el sólido no cubra no se rellena.
 */
export function buildMxCapFromOuterSolid(
  outerCapSolid: THREE.BufferGeometry,
  tolerances: SwitchTolerances,
  options?: { pocketDepthMm?: number },
): THREE.BufferGeometry {
  const solid = groundedSolid(outerCapSolid);
  const cavity = createCapCavity(tolerances, options?.pocketDepthMm);
  const cap = geometryFromPositions(cleanSoup(carveFlatFace(positionsOf(solid), 0, false, cavity)));
  solid.dispose();
  return cap;
}

/** Tapa de figura dividida (oculta o compacta): bolsillo de 5.0 mm y el resto macizo. */
export function buildMxFigureCapFromOuterSolid(
  outerCapSolid: THREE.BufferGeometry,
  tolerances: SwitchTolerances,
): THREE.BufferGeometry {
  return buildMxCapFromOuterSolid(outerCapSolid, tolerances, {
    pocketDepthMm: FIGURE_CAP_POCKET_DEPTH_MM,
  });
}
