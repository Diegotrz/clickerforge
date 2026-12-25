import * as THREE from 'three';
import {
  MX_SWITCH_PITCH_MM,
  computeSwitchPositionsX,
  type ClickerBuildResult,
  type KeyringConfig,
  type MagnetConfig,
  type SwitchTolerances,
  type TemplateConfig,
} from '../types/clicker';
import { computeColorLayers, snapToLayers, snapUpToLayers, type ColorBand } from '../cad/colorLayers';
import { mergeGeometriesClean, validateGeometry } from '../cad/geometryOps';
import { sectionWallMm } from '../cad/figureSource';
import {
  CAP_POCKET_RIM_MM,
  SWITCH_CHAMBER_EXTRA_MM,
  TARGET_WALL_MM,
  attachCrownKeyringIfNeeded,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  carveAddon,
  createCapCavity,
  createCrownKeyringGeometry,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
  getMinimumFootprintMm,
  type KeyringAnchors,
} from '../cad/mxGeometry';
import { estimatePrintMetrics } from '../cad/printMetrics';
import { sanitizeInitials } from './templateCatalog';

export { TEMPLATE_CATALOG, sanitizeInitials, type TemplateMeta } from './templateCatalog';
export { computeColorLayers } from '../cad/colorLayers';

const RELIEF_OVERLAP_MM = 0.15;

function createCircleShape(cx: number, cy: number, radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absarc(cx, cy, radius, 0, Math.PI * 2, false);
  return shape;
}

function createEllipseShape(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotationRad = 0,
  segments = 28
): THREE.Shape {
  const shape = new THREE.Shape();
  const cosR = Math.cos(rotationRad);
  const sinR = Math.sin(rotationRad);
  for (let i = 0; i <= segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const lx = Math.cos(t) * rx;
    const ly = Math.sin(t) * ry;
    const x = cx + lx * cosR - ly * sinR;
    const y = cy + lx * sinR + ly * cosR;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function createCapsuleShape(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  capSegments = 10
): THREE.Shape {
  const shape = new THREE.Shape();
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);

  if (len < 1e-4) {
    shape.absarc(x0, y0, radius, 0, Math.PI * 2, false);
    return shape;
  }

  const baseAngle = Math.atan2(dy, dx);
  const startA = baseAngle - Math.PI / 2;
  const endA = baseAngle + Math.PI / 2;

  for (let i = 0; i <= capSegments; i++) {
    const a = startA + (i / capSegments) * Math.PI;
    const x = x1 + Math.cos(a) * radius;
    const y = y1 + Math.sin(a) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = 0; i <= capSegments; i++) {
    const a = endA + (i / capSegments) * Math.PI;
    const x = x0 + Math.cos(a) * radius;
    const y = y0 + Math.sin(a) * radius;
    shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function createHeartShape(scale: number, yOffset = 0): THREE.Shape {
  const s = scale / 2.0;
  const shape = new THREE.Shape();
  const segments = 64;
  for (let i = 0; i <= segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y =
      13 * Math.cos(t) -
      5 * Math.cos(2 * t) -
      2 * Math.cos(3 * t) -
      Math.cos(4 * t);
    const px = (x / 16) * s;
    const py = ((y + 1.8) / 15.8) * s + yOffset;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  shape.closePath();
  return shape;
}

/** Pared (mm) entre el contorno y un cuadrado centrado de semilado `half`; 0 si asoma. */
function outlineWallMm(shape: THREE.Shape, half: number): number {
  const pts = shape.getPoints(24);
  const segs = new Float32Array(pts.length * 4);
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    segs.set([p.x, p.y, q.x, q.y], i * 4);
  });
  // `sectionWallMm` espera el sólido a la izquierda (antihorario)
  if (THREE.ShapeUtils.isClockWise(pts)) {
    for (let i = 0; i < segs.length; i += 4) segs.set([segs[i + 2], segs[i + 3], segs[i], segs[i + 1]], i);
  }
  return sectionWallMm(segs, 0, 0, 1, half, 30);
}

/** Altura (fracción del tamaño) del centro del mayor cuadrado inscrito en el corazón. */
const HEART_CENTER_Y = (() => {
  let best = 0;
  let bestWall = -1;
  for (let y = -0.2; y <= 0.2; y += 0.005) {
    const wall = outlineWallMm(createHeartShape(100, -y * 100), 24);
    if (wall > bestWall) {
      bestWall = wall;
      best = y;
    }
  }
  return best;
})();

/** Corazón con el switch en su zona más ancha, no en el centro de su caja envolvente. */
function createCenteredHeart(scale: number, center = scale): THREE.Shape {
  return createHeartShape(scale, -HEART_CENTER_Y * center);
}

/** Menor tamaño ≥ `from` cuyo contorno deja la pared objetivo alrededor del switch. */
function growToFit(
  from: number,
  tolerances: SwitchTolerances,
  outline: (size: number) => { base: THREE.Shape; cap: THREE.Shape },
): number {
  const baseHalf = (tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM) / 2;
  let size = from;
  for (let i = 0; i < 80; i++) {
    const { base, cap } = outline(size);
    if (
      outlineWallMm(base, baseHalf) >= TARGET_WALL_MM &&
      outlineWallMm(cap, CAP_POCKET_RIM_MM / 2) >= TARGET_WALL_MM
    ) {
      break;
    }
    size += 0.5;
  }
  return size;
}

function createShieldShape(width: number, height: number): THREE.Shape {
  const hw = width / 2;
  const hh = height / 2;
  const rTop = width * 0.14;
  const shape = new THREE.Shape();

  shape.moveTo(-hw + rTop, hh);
  shape.lineTo(hw - rTop, hh);
  shape.quadraticCurveTo(hw, hh, hw, hh - rTop);
  shape.lineTo(hw, -hh * 0.05);
  shape.bezierCurveTo(hw, -hh * 0.58, hw * 0.42, -hh * 0.85, 0, -hh);
  shape.bezierCurveTo(-hw * 0.42, -hh * 0.85, -hw, -hh * 0.58, -hw, -hh * 0.05);
  shape.lineTo(-hw, hh - rTop);
  shape.quadraticCurveTo(-hw, hh, -hw + rTop, hh);
  shape.closePath();
  return shape;
}

function createHollowFrameShape(
  outerShape: THREE.Shape,
  innerShape: THREE.Shape
): THREE.Shape {
  const pts = innerShape.getPoints(48);
  const hole = new THREE.Path();
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    if (i === pts.length - 1) hole.moveTo(p.x, p.y);
    else hole.lineTo(p.x, p.y);
  }
  hole.closePath();
  outerShape.holes.push(hole);
  return outerShape;
}

function createScallopedRingShape(
  outerR: number,
  innerR: number,
  lobes: number,
  amplitude: number
): THREE.Shape {
  const outer = new THREE.Shape();
  const segs = 96;
  for (let i = 0; i <= segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    const wave = Math.sin(t * lobes) * amplitude;
    const r = outerR + wave;
    const x = Math.cos(t) * r;
    const y = Math.sin(t) * r;
    if (i === 0) outer.moveTo(x, y);
    else outer.lineTo(x, y);
  }
  outer.closePath();

  const hole = new THREE.Path();
  hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
  outer.holes.push(hole);
  return outer;
}

function extrudeRelief(
  shape: THREE.Shape,
  zBottomMm: number,
  heightMm: number,
  bevelSize = 0.08
): THREE.BufferGeometry {
  return extrudeShapeZ(
    shape,
    heightMm + RELIEF_OVERLAP_MM,
    zBottomMm - RELIEF_OVERLAP_MM,
    bevelSize > 0
      ? { enabled: true, thickness: Math.min(0.18, heightMm * 0.25), size: bevelSize, segments: 2 }
      : { enabled: false }
  );
}

/**
 * Fuente vectorial procedural gruesa (sin fuentes externas ni red).
 * Cada glifo se define en coordenadas normalizadas x in [0, 1], y in [0, 1].
 */
type StrokeSegment = [number, number, number, number];

/** Un glifo por cada carácter de `INITIALS_CHARSET`. */
export const VECTOR_FONT: Record<string, StrokeSegment[]> = {
  A: [[0.08, 0.05, 0.5, 0.95], [0.92, 0.05, 0.5, 0.95], [0.22, 0.36, 0.78, 0.36]],
  B: [
    [0.14, 0.05, 0.14, 0.95],
    [0.14, 0.95, 0.68, 0.95],
    [0.68, 0.95, 0.84, 0.82],
    [0.84, 0.82, 0.84, 0.63],
    [0.84, 0.63, 0.68, 0.51],
    [0.14, 0.51, 0.72, 0.51],
    [0.72, 0.51, 0.88, 0.38],
    [0.88, 0.38, 0.88, 0.18],
    [0.88, 0.18, 0.70, 0.05],
    [0.70, 0.05, 0.14, 0.05],
  ],
  C: [
    [0.88, 0.80, 0.68, 0.95],
    [0.68, 0.95, 0.34, 0.95],
    [0.34, 0.95, 0.14, 0.76],
    [0.14, 0.76, 0.14, 0.24],
    [0.14, 0.24, 0.34, 0.05],
    [0.34, 0.05, 0.68, 0.05],
    [0.68, 0.05, 0.88, 0.20],
  ],
  D: [
    [0.14, 0.05, 0.14, 0.95],
    [0.14, 0.95, 0.58, 0.95],
    [0.58, 0.95, 0.86, 0.72],
    [0.86, 0.72, 0.86, 0.28],
    [0.86, 0.28, 0.58, 0.05],
    [0.58, 0.05, 0.14, 0.05],
  ],
  E: [
    [0.16, 0.05, 0.16, 0.95],
    [0.16, 0.95, 0.86, 0.95],
    [0.16, 0.50, 0.72, 0.50],
    [0.16, 0.05, 0.86, 0.05],
  ],
  F: [
    [0.16, 0.05, 0.16, 0.95],
    [0.16, 0.95, 0.86, 0.95],
    [0.16, 0.50, 0.72, 0.50],
  ],
  G: [
    [0.86, 0.82, 0.66, 0.95],
    [0.66, 0.95, 0.34, 0.95],
    [0.34, 0.95, 0.14, 0.75],
    [0.14, 0.75, 0.14, 0.25],
    [0.14, 0.25, 0.34, 0.05],
    [0.34, 0.05, 0.70, 0.05],
    [0.70, 0.05, 0.86, 0.22],
    [0.86, 0.22, 0.86, 0.46],
    [0.86, 0.46, 0.52, 0.46],
  ],
  H: [
    [0.14, 0.05, 0.14, 0.95],
    [0.86, 0.05, 0.86, 0.95],
    [0.14, 0.50, 0.86, 0.50],
  ],
  I: [
    [0.24, 0.95, 0.76, 0.95],
    [0.50, 0.05, 0.50, 0.95],
    [0.24, 0.05, 0.76, 0.05],
  ],
  J: [
    [0.30, 0.95, 0.84, 0.95],
    [0.72, 0.95, 0.72, 0.24],
    [0.72, 0.24, 0.54, 0.05],
    [0.54, 0.05, 0.30, 0.05],
    [0.30, 0.05, 0.14, 0.24],
  ],
  K: [
    [0.16, 0.05, 0.16, 0.95],
    [0.86, 0.95, 0.18, 0.46],
    [0.38, 0.60, 0.88, 0.05],
  ],
  L: [
    [0.18, 0.95, 0.18, 0.05],
    [0.18, 0.05, 0.86, 0.05],
  ],
  M: [
    [0.10, 0.05, 0.10, 0.95],
    [0.10, 0.95, 0.50, 0.36],
    [0.50, 0.36, 0.90, 0.95],
    [0.90, 0.95, 0.90, 0.05],
  ],
  N: [
    [0.14, 0.05, 0.14, 0.95],
    [0.14, 0.95, 0.86, 0.05],
    [0.86, 0.05, 0.86, 0.95],
  ],
  O: [
    [0.32, 0.95, 0.68, 0.95],
    [0.68, 0.95, 0.88, 0.74],
    [0.88, 0.74, 0.88, 0.26],
    [0.88, 0.26, 0.68, 0.05],
    [0.68, 0.05, 0.32, 0.05],
    [0.32, 0.05, 0.12, 0.26],
    [0.12, 0.26, 0.12, 0.74],
    [0.12, 0.74, 0.32, 0.95],
  ],
  P: [
    [0.16, 0.05, 0.16, 0.95],
    [0.16, 0.95, 0.68, 0.95],
    [0.68, 0.95, 0.86, 0.80],
    [0.86, 0.80, 0.86, 0.60],
    [0.86, 0.60, 0.68, 0.45],
    [0.68, 0.45, 0.16, 0.45],
  ],
  Q: [
    [0.32, 0.95, 0.68, 0.95],
    [0.68, 0.95, 0.86, 0.74],
    [0.86, 0.74, 0.86, 0.30],
    [0.86, 0.30, 0.68, 0.10],
    [0.68, 0.10, 0.32, 0.10],
    [0.32, 0.10, 0.14, 0.30],
    [0.14, 0.30, 0.14, 0.74],
    [0.14, 0.74, 0.32, 0.95],
    [0.58, 0.28, 0.90, 0.02],
  ],
  R: [
    [0.16, 0.05, 0.16, 0.95],
    [0.16, 0.95, 0.66, 0.95],
    [0.66, 0.95, 0.84, 0.80],
    [0.84, 0.80, 0.84, 0.60],
    [0.84, 0.60, 0.66, 0.46],
    [0.66, 0.46, 0.16, 0.46],
    [0.52, 0.46, 0.86, 0.05],
  ],
  S: [
    [0.84, 0.82, 0.66, 0.95],
    [0.66, 0.95, 0.32, 0.95],
    [0.32, 0.95, 0.14, 0.80],
    [0.14, 0.80, 0.14, 0.64],
    [0.14, 0.64, 0.32, 0.52],
    [0.32, 0.52, 0.68, 0.48],
    [0.68, 0.48, 0.86, 0.35],
    [0.86, 0.35, 0.86, 0.18],
    [0.86, 0.18, 0.68, 0.05],
    [0.68, 0.05, 0.32, 0.05],
    [0.32, 0.05, 0.14, 0.18],
  ],
  T: [
    [0.10, 0.95, 0.90, 0.95],
    [0.50, 0.05, 0.50, 0.95],
  ],
  U: [
    [0.14, 0.95, 0.14, 0.28],
    [0.14, 0.28, 0.34, 0.05],
    [0.34, 0.05, 0.66, 0.05],
    [0.66, 0.05, 0.86, 0.28],
    [0.86, 0.28, 0.86, 0.95],
  ],
  V: [
    [0.10, 0.95, 0.50, 0.05],
    [0.50, 0.05, 0.90, 0.95],
  ],
  W: [
    [0.06, 0.95, 0.26, 0.05],
    [0.26, 0.05, 0.50, 0.62],
    [0.50, 0.62, 0.74, 0.05],
    [0.74, 0.05, 0.94, 0.95],
  ],
  X: [
    [0.12, 0.95, 0.88, 0.05],
    [0.12, 0.05, 0.88, 0.95],
  ],
  Y: [
    [0.12, 0.95, 0.50, 0.48],
    [0.88, 0.95, 0.50, 0.48],
    [0.50, 0.48, 0.50, 0.05],
  ],
  Z: [
    [0.12, 0.95, 0.88, 0.95],
    [0.88, 0.95, 0.12, 0.05],
    [0.12, 0.05, 0.88, 0.05],
  ],
  '0': [
    [0.32, 0.95, 0.68, 0.95],
    [0.68, 0.95, 0.86, 0.74],
    [0.86, 0.74, 0.86, 0.26],
    [0.86, 0.26, 0.68, 0.05],
    [0.68, 0.05, 0.32, 0.05],
    [0.32, 0.05, 0.14, 0.26],
    [0.14, 0.26, 0.14, 0.74],
    [0.14, 0.74, 0.32, 0.95],
    [0.24, 0.20, 0.76, 0.80],
  ],
  '1': [
    [0.26, 0.76, 0.54, 0.95],
    [0.54, 0.95, 0.54, 0.05],
    [0.24, 0.05, 0.82, 0.05],
  ],
  '2': [
    [0.16, 0.76, 0.34, 0.95],
    [0.34, 0.95, 0.68, 0.95],
    [0.68, 0.95, 0.86, 0.76],
    [0.86, 0.76, 0.86, 0.56],
    [0.86, 0.56, 0.14, 0.05],
    [0.14, 0.05, 0.88, 0.05],
  ],
  '3': [
    [0.16, 0.82, 0.34, 0.95],
    [0.34, 0.95, 0.68, 0.95],
    [0.68, 0.95, 0.84, 0.78],
    [0.84, 0.78, 0.84, 0.62],
    [0.84, 0.62, 0.62, 0.50],
    [0.42, 0.50, 0.62, 0.50],
    [0.62, 0.50, 0.86, 0.38],
    [0.86, 0.38, 0.86, 0.20],
    [0.86, 0.20, 0.68, 0.05],
    [0.68, 0.05, 0.34, 0.05],
    [0.34, 0.05, 0.16, 0.18],
  ],
  '4': [
    [0.72, 0.05, 0.72, 0.95],
    [0.72, 0.95, 0.12, 0.34],
    [0.12, 0.34, 0.90, 0.34],
  ],
  '5': [
    [0.84, 0.95, 0.20, 0.95],
    [0.20, 0.95, 0.18, 0.54],
    [0.18, 0.54, 0.68, 0.54],
    [0.68, 0.54, 0.86, 0.38],
    [0.86, 0.38, 0.86, 0.18],
    [0.86, 0.18, 0.68, 0.05],
    [0.68, 0.05, 0.32, 0.05],
    [0.32, 0.05, 0.14, 0.18],
  ],
  '6': [
    [0.78, 0.86, 0.62, 0.95],
    [0.62, 0.95, 0.32, 0.95],
    [0.32, 0.95, 0.14, 0.70],
    [0.14, 0.70, 0.14, 0.24],
    [0.14, 0.24, 0.34, 0.05],
    [0.34, 0.05, 0.68, 0.05],
    [0.68, 0.05, 0.86, 0.24],
    [0.86, 0.24, 0.86, 0.40],
    [0.86, 0.40, 0.68, 0.54],
    [0.68, 0.54, 0.14, 0.54],
  ],
  '7': [
    [0.12, 0.95, 0.88, 0.95],
    [0.88, 0.95, 0.36, 0.05],
  ],
  '8': [
    [0.34, 0.95, 0.66, 0.95],
    [0.66, 0.95, 0.82, 0.80],
    [0.82, 0.80, 0.82, 0.64],
    [0.82, 0.64, 0.66, 0.52],
    [0.66, 0.52, 0.34, 0.52],
    [0.34, 0.52, 0.18, 0.64],
    [0.18, 0.64, 0.18, 0.80],
    [0.18, 0.80, 0.34, 0.95],
    [0.34, 0.52, 0.14, 0.36],
    [0.14, 0.36, 0.14, 0.18],
    [0.14, 0.18, 0.34, 0.05],
    [0.34, 0.05, 0.66, 0.05],
    [0.66, 0.05, 0.86, 0.18],
    [0.86, 0.18, 0.86, 0.36],
    [0.86, 0.36, 0.66, 0.52],
  ],
  '9': [
    [0.86, 0.48, 0.32, 0.48],
    [0.32, 0.48, 0.14, 0.62],
    [0.14, 0.62, 0.14, 0.78],
    [0.14, 0.78, 0.32, 0.95],
    [0.32, 0.95, 0.68, 0.95],
    [0.68, 0.95, 0.86, 0.74],
    [0.86, 0.74, 0.86, 0.24],
    [0.86, 0.24, 0.68, 0.05],
    [0.68, 0.05, 0.36, 0.05],
    [0.36, 0.05, 0.20, 0.14],
  ],
  'Ñ': [
    [0.14, 0.05, 0.14, 0.74],
    [0.14, 0.74, 0.86, 0.05],
    [0.86, 0.05, 0.86, 0.74],
    [0.26, 0.96, 0.74, 0.96],
  ],
  '&': [
    [0.88, 0.05, 0.30, 0.74],
    [0.30, 0.74, 0.44, 0.95],
    [0.44, 0.95, 0.62, 0.80],
    [0.62, 0.80, 0.16, 0.36],
    [0.16, 0.36, 0.16, 0.18],
    [0.16, 0.18, 0.36, 0.05],
    [0.36, 0.05, 0.56, 0.08],
    [0.56, 0.08, 0.88, 0.40],
  ],
  '?': [
    [0.18, 0.80, 0.36, 0.95],
    [0.36, 0.95, 0.66, 0.95],
    [0.66, 0.95, 0.82, 0.78],
    [0.82, 0.78, 0.50, 0.50],
    [0.50, 0.50, 0.50, 0.36],
    [0.50, 0.10, 0.50, 0.10],
  ],
  '-': [[0.20, 0.50, 0.80, 0.50]],
  '+': [[0.20, 0.50, 0.80, 0.50], [0.50, 0.22, 0.50, 0.78]],
  '.': [[0.50, 0.12, 0.50, 0.12]],
  '!': [[0.50, 0.95, 0.50, 0.34], [0.50, 0.12, 0.50, 0.12]],
};

function buildInitialsShapes(text: string, maxWidth: number, maxHeight: number, yCenter = 0): THREE.Shape[] {
  const chars = Array.from(text);
  const count = chars.length;

  const glyphAspect = 0.72;
  const gapRatio = 0.26;
  const totalUnitWidth = count * glyphAspect + (count - 1) * gapRatio;
  const glyphHeight = Math.min(maxHeight, maxWidth / totalUnitWidth);
  const glyphWidth = glyphHeight * glyphAspect;
  const gap = glyphHeight * gapRatio;
  const totalWidth = count * glyphWidth + (count - 1) * gap;
  const strokeRadius = Math.max(0.55, Math.min(1.5, glyphWidth * 0.15));

  const parts: THREE.Shape[] = [];
  const startX = -totalWidth / 2;
  const startY = yCenter - glyphHeight / 2;

  for (let i = 0; i < count; i++) {
    const ch = chars[i];
    const strokes = VECTOR_FONT[ch];
    const gx = startX + i * (glyphWidth + gap);

    // Radios casi iguales pero distintos: dos trazos que comparten punta no duplican aristas
    for (const [k, [x0, y0, x1, y1]] of strokes.entries()) {
      parts.push(createCapsuleShape(
        gx + x0 * glyphWidth,
        startY + y0 * glyphHeight,
        gx + x1 * glyphWidth,
        startY + y1 * glyphHeight,
        strokeRadius * (1 + 0.004 * k),
        8,
      ));
    }
  }

  return parts;
}

const MULTI_KEYCAP_GAP_MM = 1.2;
const MULTI_KEYCAP_OUTER_MM = MX_SWITCH_PITCH_MM - MULTI_KEYCAP_GAP_MM;
const MULTI_KEYCAP_BEVEL_SIZE_MM = 0.25;
const MULTI_KEYCAP_BODY_MM = MULTI_KEYCAP_OUTER_MM - MULTI_KEYCAP_BEVEL_SIZE_MM * 2;
const MULTI_KEYCAP_CORNER_RADIUS_MM = 2.6;

/** Relieves de una tecla individual de 17.85×17.85 mm dentro de una tira Multi-Switch. */
function buildMultiSwitchKeycapReliefs(
  config: TemplateConfig,
  capBaseHeightMm: number,
  layer1Mm: number,
  layer2Mm: number,
  layerH: number,
  singleChar: string | undefined,
  initialsLabelText: string,
): { extras: THREE.BufferGeometry[]; bands: ColorBand[] } {
  const extras: THREE.BufferGeometry[] = [];
  const addDetail = (shape: THREE.Shape, bevelSize: number, heightMm = layer2Mm): void => {
    extras.push(
      extrudeRelief(shape, capBaseHeightMm, layer1Mm, 0),
      extrudeRelief(shape, capBaseHeightMm + layer1Mm, heightMm, bevelSize),
    );
  };

  switch (config.templateId) {
    case 'kawaii-paw': {
      const s = 15.6;
      const palmMain = createEllipseShape(0, -s * 0.14, s * 0.25, s * 0.19, 0);
      const toePositions: Array<[number, number, number, number, number]> = [
        [-s * 0.26, s * 0.12, s * 0.088, s * 0.115, 0.35],
        [-s * 0.095, s * 0.24, s * 0.092, s * 0.12, 0.12],
        [s * 0.095, s * 0.24, s * 0.092, s * 0.12, -0.12],
        [s * 0.26, s * 0.12, s * 0.088, s * 0.115, -0.35],
      ];
      extras.push(extrudeRelief(palmMain, capBaseHeightMm, layer1Mm, 0.08));
      for (const [cx, cy, rx, ry, rot] of toePositions) {
        extras.push(extrudeRelief(createEllipseShape(cx, cy, rx, ry, rot), capBaseHeightMm, layer1Mm, 0.06));
      }
      addDetail(createEllipseShape(0, -s * 0.15, s * 0.135, s * 0.098, 0), 0.05);
      for (const [cx, cy, rx, ry, rot] of toePositions) {
        addDetail(createEllipseShape(cx, cy, rx * 0.52, ry * 0.52, rot), 0.04);
      }
      return {
        extras,
        bands: [
          { label: 'Cuerpo de Patita', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
          { label: 'Almohadillas', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
          { label: 'Brillo Interior', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
        ],
      };
    }

    case 'retro-controller': {
      const w = 15.6;
      const h = 12.0;
      const dpadX = -w * 0.25;
      const dpadArm = h * 0.42;
      const dpadW = 1.8;
      const dpadHGeo = extrudeRelief(createRoundedRectShape(dpadArm, dpadW, 0.35), capBaseHeightMm, layer1Mm, 0.04);
      dpadHGeo.translate(dpadX, 0, 0);
      const dpadVGeo = extrudeRelief(createRoundedRectShape(dpadW, dpadArm, 0.35), capBaseHeightMm, layer1Mm, 0.04);
      dpadVGeo.translate(dpadX, 0, 0);
      extras.push(dpadHGeo, dpadVGeo);

      const pillW = w * 0.11;
      const pillH = 1.1;
      for (const px of [-w * 0.04, w * 0.08]) {
        const pill = createCapsuleShape(px - pillW * 0.3, -h * 0.16, px + pillW * 0.3, -h * 0.12, pillH * 0.5);
        extras.push(extrudeRelief(pill, capBaseHeightMm, layer1Mm, 0.03));
      }

      const housing = createCapsuleShape(w * 0.19, -h * 0.08, w * 0.32, h * 0.08, h * 0.14);
      extras.push(extrudeRelief(housing, capBaseHeightMm, layer1Mm, 0.04));

      const btnR = h * 0.105;
      addDetail(createCircleShape(w * 0.21, -h * 0.06, btnR), 0.05);
      addDetail(createCircleShape(w * 0.31, h * 0.07, btnR), 0.05);
      addDetail(createCircleShape(dpadX, 0, dpadW * 0.35), 0.03);
      return {
        extras,
        bands: [
          { label: 'Carcasa Control', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
          { label: 'Cruceta y Base Botones', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
          { label: 'Botones A / B', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
        ],
      };
    }

    case 'soft-heart': {
      const s = 14.8;
      const cy = -HEART_CENTER_Y * s;
      const frame = createHollowFrameShape(createCenteredHeart(s * 0.90, s), createCenteredHeart(s * 0.70, s));
      extras.push(extrudeRelief(frame, capBaseHeightMm, layer1Mm, 0.06));
      addDetail(createCapsuleShape(-s * 0.26, cy + s * 0.16, -s * 0.12, cy + s * 0.26, 0.65), 0.04);
      addDetail(createCircleShape(-s * 0.31, cy + s * 0.02, 0.55), 0.04);
      return {
        extras,
        bands: [
          { label: 'Corazón Base', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
          { label: 'Borde en Relieve', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
          { label: 'Brillo', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
        ],
      };
    }

    case 'bicolor-capsule': {
      const r = 7.4;
      const bandW = r * 1.88;
      const bandH = r * 0.28;
      const bandShape = createRoundedRectShape(bandW, bandH, bandH * 0.35);
      const ringFrame = createHollowFrameShape(createCircleShape(0, 0, r * 0.38), createCircleShape(0, 0, r * 0.22));
      extras.push(
        extrudeRelief(bandShape, capBaseHeightMm, layer1Mm, 0.05),
        extrudeRelief(ringFrame, capBaseHeightMm, layer1Mm, 0.05),
      );
      const topHalf = new THREE.Shape();
      topHalf.absarc(0, 0, r * 0.88, Math.PI * 0.11, Math.PI * 0.89, false);
      topHalf.lineTo(-r * 0.38, bandH * 0.56);
      topHalf.absarc(0, 0, r * 0.42, Math.PI * 0.86, Math.PI * 0.14, true);
      topHalf.closePath();
      const centerButton = createCircleShape(0, 0, r * 0.21);
      addDetail(topHalf, 0.05);
      const buttonMm = snapToLayers(layer2Mm + layerH, layerH);
      addDetail(centerButton, 0.06, buttonMm);
      return {
        extras,
        bands: [
          { label: 'Esfera Inferior', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
          { label: 'Aro Central', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
          { label: 'Cúpula y Botón', colorHex: config.detailColorHex, slot: 'detail', heightMm: buttonMm },
        ],
      };
    }

    case 'mushroom': {
      const w = 15.0;
      const h = 14.0;
      const dome = new THREE.Shape();
      const domeR = w * 0.46;
      const domeY = -h * 0.04;
      dome.absarc(0, domeY, domeR, -0.05, Math.PI + 0.05, false);
      dome.quadraticCurveTo(0, domeY - h * 0.16, domeR * Math.cos(-0.05), domeY + domeR * Math.sin(-0.05));
      dome.closePath();
      extras.push(extrudeRelief(dome, capBaseHeightMm, layer1Mm, 0.06));
      const eyeR = 0.65;
      extras.push(
        extrudeRelief(createEllipseShape(-w * 0.11, -h * 0.26, eyeR, eyeR * 1.35), capBaseHeightMm, layer1Mm, 0.04),
        extrudeRelief(createEllipseShape(w * 0.11, -h * 0.26, eyeR, eyeR * 1.35), capBaseHeightMm, layer1Mm, 0.04),
      );
      const spots: Array<[number, number, number]> = [
        [0, domeY + domeR * 0.56, w * 0.105],
        [-domeR * 0.54, domeY + domeR * 0.28, w * 0.088],
        [domeR * 0.54, domeY + domeR * 0.28, w * 0.088],
        [-domeR * 0.24, domeY + domeR * 0.10, w * 0.068],
        [domeR * 0.26, domeY + domeR * 0.12, w * 0.064],
      ];
      for (const [sx, sy, sr] of spots) {
        addDetail(createCircleShape(sx, sy, sr), 0.05);
      }
      return {
        extras,
        bands: [
          { label: 'Tallo', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
          { label: 'Sombrero y Ojos', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
          { label: 'Puntitos', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
        ],
      };
    }

    case 'custom-initials': {
      const isShield = config.initialsShape === 'shield';
      const frameOuter = isShield
        ? createShieldShape(14.8, 15.2)
        : createRoundedRectShape(15.2, 15.2, 2.2);
      const frameInner = isShield
        ? createShieldShape(12.2, 12.6)
        : createRoundedRectShape(13.0, 13.0, 1.6);
      extras.push(
        extrudeRelief(createHollowFrameShape(frameOuter, frameInner), capBaseHeightMm, layer1Mm, 0.05),
      );
      if (singleChar) {
        for (const stroke of buildInitialsShapes(singleChar, 9.2, 8.4, isShield ? 0.5 : 0)) {
          addDetail(stroke, 0.04);
        }
      }
      return {
        extras,
        bands: [
          { label: 'Placa Base', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
          { label: 'Marco', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
          { label: `Texto (${initialsLabelText})`, colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
        ],
      };
    }

    case 'frosted-donut': {
      const r = 7.5;
      const glaze = createScallopedRingShape(r * 0.85, r * 0.25, 8, r * 0.075);
      extras.push(extrudeRelief(glaze, capBaseHeightMm, layer1Mm, 0.08));
      const sprinkleCount = 10;
      for (let i = 0; i < sprinkleCount; i++) {
        const angle = (i / sprinkleCount) * Math.PI * 2 + 0.18;
        const dist = r * (i % 2 === 0 ? 0.57 : 0.48);
        const cx = Math.cos(angle) * dist;
        const cy = Math.sin(angle) * dist;
        const tilt = angle + (i % 3 === 0 ? 0.9 : -0.6);
        const halfLen = r * 0.095;
        const dx = Math.cos(tilt) * halfLen;
        const dy = Math.sin(tilt) * halfLen;
        addDetail(createCapsuleShape(cx - dx, cy - dy, cx + dx, cy + dy, Math.max(0.45, r * 0.055), 6), 0.04);
      }
      return {
        extras,
        bands: [
          { label: 'Masa de Dona', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
          { label: 'Glaseado', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
          { label: 'Chispas', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
        ],
      };
    }

    case 'classic-keycap':
    default: {
      const s = 16.0;
      const plateauOuter = createRoundedRectShape(s * 0.84, s * 0.84, 2.0);
      const plateauInner = createRoundedRectShape(s * 0.66, s * 0.66, 1.4);
      extras.push(
        extrudeRelief(createHollowFrameShape(plateauOuter, plateauInner), capBaseHeightMm, layer1Mm, 0.12),
      );
      addDetail(createCapsuleShape(-s * 0.14, -s * 0.16, s * 0.14, -s * 0.16, 0.55, 6), 0.04);
      addDetail(createCircleShape(0, s * 0.10, s * 0.095), 0.05);
      return {
        extras,
        bands: [
          { label: 'Cuerpo Keycap', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
          { label: 'Bisel Superior', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
          { label: 'Marca Táctil', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
        ],
      };
    }
  }
}

function buildMultiSwitchTemplateClicker(
  config: TemplateConfig,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  infillFactor: number,
  magnet: MagnetConfig | undefined,
  switchCount: number,
  switchPositionsX: number[],
): ClickerBuildResult {
  const warnings: string[] = [];
  const minFootprint = getMinimumFootprintMm(tolerances);
  const layerH = tolerances.layerHeightMm;
  const baseHeightMm = getBaseHeightMm(tolerances);
  const capBaseHeightMm = snapUpToLayers(getCapBaseHeightMm(tolerances), layerH);
  const totalReliefMm = Math.max(0.6, Math.min(4.0, config.reliefHeightMm || 1.4));
  const layer1Mm = snapToLayers(totalReliefMm * 0.55, layerH);
  const layer2Mm = snapToLayers(totalReliefMm - layer1Mm, layerH);

  const keyOuterSpan = Math.max(minFootprint + 2.5, 23.0);
  const totalBaseW = (switchCount - 1) * MX_SWITCH_PITCH_MM + keyOuterSpan;
  const baseShape = createRoundedRectShape(totalBaseW, keyOuterSpan, 4.5);
  const outerBaseSolid = extrudeShapeZ(baseShape, baseHeightMm, 0, {
    enabled: true,
    thickness: 0.45,
    size: 0.4,
    segments: 2,
  });

  let keyringAnchors: KeyringAnchors | undefined;
  const baseGeometry = buildMxBaseFromOuterSolid(outerBaseSolid, tolerances, keyring, {
    onAnchors: (anchors) => {
      keyringAnchors = anchors;
    },
    magnet,
    switchPositionsX,
    onWarnings: (w) => warnings.push(...w),
  });
  outerBaseSolid.dispose();

  const initialsText = sanitizeInitials(config.initialsText, switchCount);
  const initialsChars = Array.from(initialsText);
  const crownCapIdx = Math.floor((switchCount - 1) / 2);
  let bandSpecs: ColorBand[] = [];
  let crownGeo: THREE.BufferGeometry | null = null;
  const capGeos: THREE.BufferGeometry[] = [];

  for (let i = 0; i < switchCount; i++) {
    const capShape = createRoundedRectShape(
      MULTI_KEYCAP_BODY_MM,
      MULTI_KEYCAP_BODY_MM,
      MULTI_KEYCAP_CORNER_RADIUS_MM,
    );
    const singleCapOuter = extrudeShapeZ(capShape, capBaseHeightMm, 0, {
      enabled: true,
      thickness: 0.35,
      size: MULTI_KEYCAP_BEVEL_SIZE_MM,
      segments: 2,
    });
    const capBody = buildMxCapFromOuterSolid(singleCapOuter, tolerances);
    singleCapOuter.dispose();

    const { extras, bands } = buildMultiSwitchKeycapReliefs(
      config,
      capBaseHeightMm,
      layer1Mm,
      layer2Mm,
      layerH,
      initialsChars[i],
      initialsText,
    );
    if (i === 0) bandSpecs = bands;

    const singleCap = mergeGeometriesClean([capBody, ...extras]);
    capBody.dispose();
    for (const g of extras) g.dispose();

    if (i === crownCapIdx && keyring.enabled && keyring.position === 'crown') {
      const carvedCrown = carveAddon(createCrownKeyringGeometry(keyring, singleCap), createCapCavity(tolerances));
      if (carvedCrown) {
        carvedCrown.translate(switchPositionsX[i], 0, 0);
        crownGeo = carvedCrown;
      }
    }

    singleCap.translate(switchPositionsX[i], 0, 0);
    capGeos.push(singleCap);
  }

  const mergedCap = mergeGeometriesClean(capGeos);
  for (const g of capGeos) g.dispose();
  const capBodyVertexCount = mergedCap.getAttribute('position').count;
  let capGeometry = mergedCap;
  if (crownGeo) {
    capGeometry = mergeGeometriesClean([mergedCap, crownGeo]);
    mergedCap.dispose();
    crownGeo.dispose();
  }

  const baseCheck = validateGeometry(baseGeometry);
  const capCheck = validateGeometry(capGeometry);
  warnings.push(...baseCheck.warnings, ...capCheck.warnings);

  const colorLayers = computeColorLayers(bandSpecs, tolerances.layerHeightMm, 0);
  const metrics = estimatePrintMetrics(baseGeometry, capGeometry, infillFactor);

  return {
    baseGeometry,
    capGeometry,
    colorLayers,
    keyringAnchors,
    capBodyVertexCount,
    switchPositionsX,
    estimatedVolumeCm3: metrics.volumeCm3,
    estimatedGramsPLA: metrics.gramsPLA,
    warnings,
  };
}

/**
 * Construye una plantilla clicker MX completa en mm (+Z arriba).
 */
export function buildTemplateClicker(
  config: TemplateConfig,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  infillFactor = 0.45,
  magnet?: MagnetConfig,
): ClickerBuildResult {
  const switchCount = config.switchCount ?? 1;
  const switchPositionsX = computeSwitchPositionsX(switchCount);
  if (switchCount > 1) {
    return buildMultiSwitchTemplateClicker(
      config,
      tolerances,
      keyring,
      infillFactor,
      magnet,
      switchCount,
      switchPositionsX,
    );
  }

  const warnings: string[] = [];
  const minFootprint = getMinimumFootprintMm(tolerances);
  const requestedScale = Math.max(18, config.scaleMm || 34);
  let scale = requestedScale;

  if (scale < minFootprint + 2) {
    warnings.push(
      `Tamaño ajustado de ${requestedScale.toFixed(1)} mm a ${(minFootprint + 2).toFixed(1)} mm para alojar el socket MX de ${tolerances.socketSizeMm.toFixed(2)} mm con paredes seguras.`
    );
    scale = minFootprint + 2;
  }

  // Los cambios de color caen en capas completas: la pausa M600 separa los tonos limpiamente
  const layerH = tolerances.layerHeightMm;
  const baseHeightMm = getBaseHeightMm(tolerances);
  const capBaseHeightMm = snapUpToLayers(getCapBaseHeightMm(tolerances), layerH);
  const totalReliefMm = Math.max(0.6, Math.min(4.0, config.reliefHeightMm || 1.4));
  const layer1Mm = snapToLayers(totalReliefMm * 0.55, layerH);
  const layer2Mm = snapToLayers(totalReliefMm - layer1Mm, layerH);

  let outerBaseShape: THREE.Shape;
  let outerCapShape: THREE.Shape;
  const capExtras: THREE.BufferGeometry[] = [];
  let bandSpecs: ColorBand[] = [];
  /** Detalle del color superior con su columna de apoyo: sin ella quedaría impreso en el aire. */
  const addDetail = (shape: THREE.Shape, bevelSize: number, heightMm = layer2Mm): void => {
    capExtras.push(
      extrudeRelief(shape, capBaseHeightMm, layer1Mm, 0),
      extrudeRelief(shape, capBaseHeightMm + layer1Mm, heightMm, bevelSize),
    );
  };

  switch (config.templateId) {
    case 'kawaii-paw': {
      const w = Math.max(scale, minFootprint + 4);
      const h = w * 0.94;
      outerBaseShape = createRoundedRectShape(w, h, w * 0.34);
      outerCapShape = createRoundedRectShape(w * 0.96, h * 0.96, w * 0.32);

      const s = w;
      const palmMain = createEllipseShape(0, -s * 0.14, s * 0.25, s * 0.19, 0);
      const toePositions: Array<[number, number, number, number, number]> = [
        [-s * 0.26, s * 0.12, s * 0.088, s * 0.115, 0.35],
        [-s * 0.095, s * 0.24, s * 0.092, s * 0.12, 0.12],
        [s * 0.095, s * 0.24, s * 0.092, s * 0.12, -0.12],
        [s * 0.26, s * 0.12, s * 0.088, s * 0.115, -0.35],
      ];

      capExtras.push(extrudeRelief(palmMain, capBaseHeightMm, layer1Mm, 0.12));
      for (const [cx, cy, rx, ry, rot] of toePositions) {
        capExtras.push(
          extrudeRelief(createEllipseShape(cx, cy, rx, ry, rot), capBaseHeightMm, layer1Mm, 0.1)
        );
      }

      // Layer 2: inner bright highlight pads on top of each pad
      addDetail(createEllipseShape(0, -s * 0.15, s * 0.135, s * 0.098, 0), 0.08);
      for (const [cx, cy, rx, ry, rot] of toePositions) {
        addDetail(createEllipseShape(cx, cy, rx * 0.52, ry * 0.52, rot), 0.06);
      }

      bandSpecs = [
        { label: 'Cuerpo de Patita', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
        { label: 'Almohadillas', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
        { label: 'Brillo Interior', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
      ];
      break;
    }

    case 'retro-controller': {
      const w = Math.max(scale, minFootprint + 10);
      const h = Math.max(w * 0.68, minFootprint + 2);
      outerBaseShape = createRoundedRectShape(w, h, h * 0.26);
      outerCapShape = createRoundedRectShape(w * 0.97, h * 0.96, h * 0.24);

      const dpadX = -w * 0.25;
      const dpadArm = h * 0.42;
      const dpadW = Math.max(2.2, h * 0.145);
      const dpadH = createRoundedRectShape(dpadArm, dpadW, 0.45);
      const dpadV = createRoundedRectShape(dpadW, dpadArm, 0.45);
      const dpadHGeo = extrudeRelief(dpadH, capBaseHeightMm, layer1Mm, 0.05);
      dpadHGeo.translate(dpadX, 0, 0);
      const dpadVGeo = extrudeRelief(dpadV, capBaseHeightMm, layer1Mm, 0.05);
      dpadVGeo.translate(dpadX, 0, 0);
      capExtras.push(dpadHGeo, dpadVGeo);

      // Select & Start pills
      const pillW = w * 0.11;
      const pillH = Math.max(1.4, h * 0.08);
      for (const px of [-w * 0.04, w * 0.08]) {
        const pill = createCapsuleShape(
          px - pillW * 0.3,
          -h * 0.16,
          px + pillW * 0.3,
          -h * 0.12,
          pillH * 0.5
        );
        capExtras.push(extrudeRelief(pill, capBaseHeightMm, layer1Mm, 0.04));
      }

      // Button housing pill (right)
      const housing = createCapsuleShape(
        w * 0.19,
        -h * 0.08,
        w * 0.32,
        h * 0.08,
        h * 0.14
      );
      capExtras.push(extrudeRelief(housing, capBaseHeightMm, layer1Mm, 0.05));

      // Layer 2: A & B raised buttons + D-pad center nub
      const btnR = Math.max(1.7, h * 0.105);
      addDetail(createCircleShape(w * 0.21, -h * 0.06, btnR), 0.08);
      addDetail(createCircleShape(w * 0.31, h * 0.07, btnR), 0.08);
      addDetail(createCircleShape(dpadX, 0, dpadW * 0.35), 0.04);

      bandSpecs = [
        { label: 'Carcasa Control', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
        { label: 'Cruceta y Base Botones', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
        { label: 'Botones A / B', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
      ];
      break;
    }

    case 'soft-heart': {
      const s = growToFit(Math.max(scale * 1.12, minFootprint + 11), tolerances, (size) => ({
        base: createCenteredHeart(size),
        cap: createCenteredHeart(size * 0.96, size),
      }));
      outerBaseShape = createCenteredHeart(s);
      outerCapShape = createCenteredHeart(s * 0.96, s);
      const cy = -HEART_CENTER_Y * s;

      // Layer 1: Raised heart border rim
      const outerRim = createCenteredHeart(s * 0.90, s);
      const innerRim = createCenteredHeart(s * 0.72, s);
      const frame = createHollowFrameShape(outerRim, innerRim);
      capExtras.push(extrudeRelief(frame, capBaseHeightMm, layer1Mm, 0.08));

      // Layer 2: Glossy top-left highlight curve + small sparkle dot
      addDetail(createCapsuleShape(-s * 0.26, cy + s * 0.16, -s * 0.12, cy + s * 0.26, Math.max(0.85, s * 0.045)), 0.06);
      addDetail(createCircleShape(-s * 0.31, cy + s * 0.02, Math.max(0.75, s * 0.036)), 0.05);

      bandSpecs = [
        { label: 'Corazón Base', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
        { label: 'Borde en Relieve', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
        { label: 'Brillo', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
      ];
      break;
    }

    case 'bicolor-capsule': {
      const d = Math.max(scale, minFootprint + 6);
      const r = d / 2;
      outerBaseShape = createCircleShape(0, 0, r);
      outerCapShape = createCircleShape(0, 0, r * 0.96);

      // Layer 1: Equatorial band + central ring collar
      const bandW = r * 1.88;
      const bandH = Math.max(2.6, r * 0.28);
      const bandShape = createRoundedRectShape(bandW, bandH, bandH * 0.35);
      const ringOuter = createCircleShape(0, 0, r * 0.38);
      const ringInner = createCircleShape(0, 0, r * 0.22);
      const ringFrame = createHollowFrameShape(ringOuter, ringInner);

      capExtras.push(
        extrudeRelief(bandShape, capBaseHeightMm, layer1Mm, 0.06),
        extrudeRelief(ringFrame, capBaseHeightMm, layer1Mm, 0.08)
      );

      // Layer 2: Top half semicircle accent + elevated center button
      const topHalf = new THREE.Shape();
      topHalf.absarc(0, 0, r * 0.88, Math.PI * 0.11, Math.PI * 0.89, false);
      topHalf.lineTo(-r * 0.38, bandH * 0.56);
      topHalf.absarc(0, 0, r * 0.42, Math.PI * 0.86, Math.PI * 0.14, true);
      topHalf.closePath();

      const centerButton = createCircleShape(0, 0, r * 0.21);
      addDetail(topHalf, 0.07);
      // El botón sobresale una capa más que la cúpula; la banda de color termina con él
      const buttonMm = snapToLayers(layer2Mm + layerH, layerH);
      addDetail(centerButton, 0.09, buttonMm);

      bandSpecs = [
        { label: 'Esfera Inferior', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
        { label: 'Aro Central', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
        { label: 'Cúpula y Botón', colorHex: config.detailColorHex, slot: 'detail', heightMm: buttonMm },
      ];
      break;
    }

    case 'mushroom': {
      const w = Math.max(scale, minFootprint + 6);
      const h = w * 0.92;
      outerBaseShape = createRoundedRectShape(w, h, w * 0.36);
      outerCapShape = createRoundedRectShape(w * 0.96, h * 0.96, w * 0.34);

      // Layer 1: Raised mushroom cap dome spanning upper ~62%
      const dome = new THREE.Shape();
      const domeR = w * 0.46;
      const domeY = -h * 0.04;
      dome.absarc(0, domeY, domeR, -0.05, Math.PI + 0.05, false);
      dome.quadraticCurveTo(0, domeY - h * 0.16, domeR * Math.cos(-0.05), domeY + domeR * Math.sin(-0.05));
      dome.closePath();
      capExtras.push(extrudeRelief(dome, capBaseHeightMm, layer1Mm, 0.1));

      // Layer 1 eyes on stem below the dome
      const eyeR = Math.max(0.85, w * 0.038);
      capExtras.push(
        extrudeRelief(createEllipseShape(-w * 0.11, -h * 0.26, eyeR, eyeR * 1.35), capBaseHeightMm, layer1Mm, 0.05),
        extrudeRelief(createEllipseShape(w * 0.11, -h * 0.26, eyeR, eyeR * 1.35), capBaseHeightMm, layer1Mm, 0.05)
      );

      // Layer 2: Polka dots on top of mushroom cap
      const spots: Array<[number, number, number]> = [
        [0, domeY + domeR * 0.56, w * 0.105],
        [-domeR * 0.54, domeY + domeR * 0.28, w * 0.088],
        [domeR * 0.54, domeY + domeR * 0.28, w * 0.088],
        [-domeR * 0.24, domeY + domeR * 0.10, w * 0.068],
        [domeR * 0.26, domeY + domeR * 0.12, w * 0.064],
      ];
      for (const [sx, sy, sr] of spots) {
        addDetail(createCircleShape(sx, sy, sr), 0.07);
      }

      bandSpecs = [
        { label: 'Tallo', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
        { label: 'Sombrero y Ojos', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
        { label: 'Puntitos', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
      ];
      break;
    }

    case 'custom-initials': {
      const isShield = config.initialsShape === 'shield';
      const minimumW = Math.max(scale, minFootprint + 6);
      const w = isShield
        ? growToFit(minimumW, tolerances, (size) => ({
            base: createShieldShape(size, size * 1.06),
            cap: createShieldShape(size * 0.96, size * 1.06 * 0.96),
          }))
        : minimumW;
      const h = isShield ? w * 1.06 : w;

      outerBaseShape = isShield
        ? createShieldShape(w, h)
        : createRoundedRectShape(w, h, w * 0.22);
      outerCapShape = isShield
        ? createShieldShape(w * 0.96, h * 0.96)
        : createRoundedRectShape(w * 0.96, h * 0.96, w * 0.2);

      // Layer 1: Border frame matching badge shape
      const frameOuter = isShield
        ? createShieldShape(w * 0.90, h * 0.90)
        : createRoundedRectShape(w * 0.90, h * 0.90, w * 0.18);
      const frameInner = isShield
        ? createShieldShape(w * 0.76, h * 0.76)
        : createRoundedRectShape(w * 0.76, h * 0.76, w * 0.14);
      capExtras.push(
        extrudeRelief(
          createHollowFrameShape(frameOuter, frameInner),
          capBaseHeightMm,
          layer1Mm,
          0.07
        )
      );

      // Layer 2: Embossed procedural vector initials (1-3 chars)
      const text = sanitizeInitials(config.initialsText);
      for (const stroke of buildInitialsShapes(text, w * 0.62, h * 0.44, isShield ? h * 0.04 : 0)) {
        addDetail(stroke, 0.05);
      }

      bandSpecs = [
        { label: 'Placa Base', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
        { label: 'Marco', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
        { label: `Texto (${text})`, colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
      ];
      break;
    }

    case 'frosted-donut': {
      const d = Math.max(scale, minFootprint + 6);
      const r = d / 2;
      outerBaseShape = createCircleShape(0, 0, r);
      outerCapShape = createCircleShape(0, 0, r * 0.96);

      // Layer 1: Wavy frosting glaze ring
      const glaze = createScallopedRingShape(r * 0.85, r * 0.25, 8, r * 0.075);
      capExtras.push(extrudeRelief(glaze, capBaseHeightMm, layer1Mm, 0.12));

      // Layer 2: Deterministic sprinkles distributed around frosting ring
      const sprinkleCount = 12;
      for (let i = 0; i < sprinkleCount; i++) {
        const angle = (i / sprinkleCount) * Math.PI * 2 + 0.18;
        const dist = r * (i % 2 === 0 ? 0.57 : 0.48);
        const cx = Math.cos(angle) * dist;
        const cy = Math.sin(angle) * dist;
        const tilt = angle + (i % 3 === 0 ? 0.9 : -0.6);
        const halfLen = r * 0.095;
        const dx = Math.cos(tilt) * halfLen;
        const dy = Math.sin(tilt) * halfLen;
        const sprinkle = createCapsuleShape(
          cx - dx,
          cy - dy,
          cx + dx,
          cy + dy,
          Math.max(0.65, r * 0.042),
          6
        );
        addDetail(sprinkle, 0.05);
      }

      bandSpecs = [
        { label: 'Masa de Dona', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
        { label: 'Glaseado', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
        { label: 'Chispas', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
      ];
      break;
    }

    case 'classic-keycap':
    default: {
      const s = Math.max(scale, minFootprint + 3);
      outerBaseShape = createRoundedRectShape(s, s, s * 0.16);
      outerCapShape = createRoundedRectShape(s * 0.96, s * 0.96, s * 0.14);

      // Sculpted stepped plateau (Cherry/OEM inspired)
      const plateauOuter = createRoundedRectShape(s * 0.80, s * 0.80, s * 0.14);
      const plateauInner = createRoundedRectShape(s * 0.64, s * 0.64, s * 0.10);
      capExtras.push(
        extrudeRelief(
          createHollowFrameShape(plateauOuter, plateauInner),
          capBaseHeightMm,
          layer1Mm,
          0.18
        )
      );

      // Layer 2: Crisp tactile homing bar + subtle center accent frame
      const homingBar = createCapsuleShape(-s * 0.14, -s * 0.16, s * 0.14, -s * 0.16, Math.max(0.65, s * 0.032), 6);
      const topAccent = createCircleShape(0, s * 0.10, s * 0.095);
      addDetail(homingBar, 0.05);
      addDetail(topAccent, 0.06);

      bandSpecs = [
        { label: 'Cuerpo Keycap', colorHex: config.primaryCapColorHex, slot: 'primary', heightMm: capBaseHeightMm },
        { label: 'Bisel Superior', colorHex: config.accentColorHex, slot: 'accent', heightMm: layer1Mm },
        { label: 'Marca Táctil', colorHex: config.detailColorHex, slot: 'detail', heightMm: layer2Mm },
      ];
      break;
    }
  }

  // Build Base solid (flat at Z = 0, height = baseHeightMm) with MX socket cutout & optional keyring
  const outerBaseSolid = extrudeShapeZ(outerBaseShape, baseHeightMm, 0, {
    enabled: true,
    thickness: 0.45,
    size: 0.4,
    segments: 2,
  });
  let keyringAnchors: KeyringAnchors | undefined;
  const baseGeometry = buildMxBaseFromOuterSolid(outerBaseSolid, tolerances, keyring, {
    onAnchors: (anchors) => {
      keyringAnchors = anchors;
    },
    magnet,
    switchPositionsX: [0],
    onWarnings: (w) => warnings.push(...w),
  });
  outerBaseSolid.dispose();

  // Build Cap solid (flat at Z = 0, height = capBaseHeightMm) with MX cavity & cross stem
  const outerCapSolid = extrudeShapeZ(outerCapShape, capBaseHeightMm, 0, {
    enabled: true,
    thickness: 0.35,
    size: 0.3,
    segments: 2,
  });
  const capBody = buildMxCapFromOuterSolid(outerCapSolid, tolerances);
  outerCapSolid.dispose();

  // Combine cap body + layered reliefs cleanly (+ optional crown keyring)
  const mergedCap = mergeGeometriesClean([capBody, ...capExtras]);
  capBody.dispose();
  for (const g of capExtras) g.dispose();
  const capBodyVertexCount = mergedCap.getAttribute('position').count;
  const capGeometry = attachCrownKeyringIfNeeded(mergedCap, keyring, createCapCavity(tolerances));

  const baseCheck = validateGeometry(baseGeometry);
  const capCheck = validateGeometry(capGeometry);
  warnings.push(...baseCheck.warnings, ...capCheck.warnings);

  const colorLayers = computeColorLayers(bandSpecs, tolerances.layerHeightMm, 0);
  const metrics = estimatePrintMetrics(baseGeometry, capGeometry, infillFactor);

  return {
    baseGeometry,
    capGeometry,
    colorLayers,
    keyringAnchors,
    capBodyVertexCount,
    switchPositionsX: [0],
    estimatedVolumeCm3: metrics.volumeCm3,
    estimatedGramsPLA: metrics.gramsPLA,
    warnings,
  };
}
