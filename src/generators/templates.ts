import * as THREE from 'three';
import type {
  ClickerBuildResult,
  ColorLayerSpec,
  KeyringConfig,
  SwitchTolerances,
  TemplateConfig,
  TemplateId,
} from '../types/clicker';
import {
  mergeGeometriesClean,
  validateGeometry,
} from '../cad/csgOps';
import {
  SWITCH_CHAMBER_EXTRA_MM,
  attachCrownKeyringIfNeeded,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
} from '../cad/mxGeometry';
import { estimatePrintMetrics } from '../cad/stlExporter';

export interface TemplateMeta {
  id: TemplateId;
  name: string;
  description: string;
  defaultColors: {
    base: string;
    primary: string;
    accent: string;
    detail: string;
  };
  defaultScaleMm: number;
}

export const TEMPLATE_CATALOG: TemplateMeta[] = [
  {
    id: 'kawaii-paw',
    name: 'Patita Kawaii',
    description: 'Silueta de patita con almohadillas en relieve de 2 colores.',
    defaultColors: {
      base: '#f1f5f9',
      primary: '#ffffff',
      accent: '#f472b6',
      detail: '#fbcfe8',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'retro-controller',
    name: 'Control Retro',
    description: 'Mini mando clásico con cruceta y botones A/B en relieve.',
    defaultColors: {
      base: '#334155',
      primary: '#cbd5e1',
      accent: '#1e293b',
      detail: '#ef4444',
    },
    defaultScaleMm: 38,
  },
  {
    id: 'soft-heart',
    name: 'Corazón Suave',
    description: 'Corazón redondeado con borde perimetral y brillo en relieve.',
    defaultColors: {
      base: '#881337',
      primary: '#e11d48',
      accent: '#fda4af',
      detail: '#fff1f2',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'bicolor-capsule',
    name: 'Cápsula Bicolor',
    description: 'Esfera estilo cápsula con aro central y botón elevado.',
    defaultColors: {
      base: '#1e293b',
      primary: '#f8fafc',
      accent: '#0f172a',
      detail: '#ef4444',
    },
    defaultScaleMm: 33,
  },
  {
    id: 'mushroom',
    name: 'Honguito',
    description: 'Hongo tierno con sombrero contrastante y puntitos en relieve.',
    defaultColors: {
      base: '#78350f',
      primary: '#fef3c7',
      accent: '#dc2626',
      detail: '#ffffff',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'custom-initials',
    name: 'Iniciales / Texto',
    description: '1–3 caracteres gruesos procedurales sobre insignia o escudo.',
    defaultColors: {
      base: '#0f172a',
      primary: '#1e293b',
      accent: '#38bdf8',
      detail: '#f8fafc',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'frosted-donut',
    name: 'Dona Glaseada',
    description: 'Dona con glaseado ondulado y chispas de colores en relieve.',
    defaultColors: {
      base: '#92400e',
      primary: '#d97706',
      accent: '#ec4899',
      detail: '#fde047',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'classic-keycap',
    name: 'Tecla Clásica',
    description: 'Perfil esculpido limpio tipo keycap mecánico de escritorio.',
    defaultColors: {
      base: '#1e293b',
      primary: '#334155',
      accent: '#0ea5e9',
      detail: '#e0f2fe',
    },
    defaultScaleMm: 28,
  },
];

const RELIEF_OVERLAP_MM = 0.15;

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Calcula las bandas de color y el número de capa exacto de pausa M600 para OrcaSlicer.
 */
export function computeColorLayers(
  bands: Array<{ label: string; colorHex: string; heightMm: number }>,
  layerHeightMm: number,
  startZ = 0
): ColorLayerSpec[] {
  const safeLayerHeight = Math.max(0.05, layerHeightMm || 0.2);
  let cursorZ = roundMm(startZ);
  const layers: ColorLayerSpec[] = [];

  for (const band of bands) {
    if (band.heightMm <= 0.0005) continue;
    const zStartMm = roundMm(cursorZ);
    const zEndMm = roundMm(cursorZ + band.heightMm);
    const pauseLayerNumber = Math.max(1, Math.round(zStartMm / safeLayerHeight));
    layers.push({
      layerIndex: layers.length,
      label: band.label,
      colorHex: band.colorHex,
      zStartMm,
      zEndMm,
      pauseLayerNumber,
    });
    cursorZ = zEndMm;
  }

  return layers;
}

function getMinimumFootprintMm(tolerances: SwitchTolerances): number {
  return tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM + 4.4;
}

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

const VECTOR_FONT: Record<string, StrokeSegment[]> = {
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
  '-': [[0.20, 0.50, 0.80, 0.50]],
  '+': [[0.20, 0.50, 0.80, 0.50], [0.50, 0.22, 0.50, 0.78]],
  '.': [[0.50, 0.12, 0.50, 0.12]],
  '!': [[0.50, 0.95, 0.50, 0.34], [0.50, 0.12, 0.50, 0.12]],
};

function buildInitialsGeometry(
  rawText: string,
  maxWidth: number,
  maxHeight: number,
  zBottomMm: number,
  heightMm: number,
  yCenter = 0
): THREE.BufferGeometry[] {
  const cleaned = (rawText || 'CF')
    .toUpperCase()
    .replace(/[^A-Z0-9\-+.!]/g, '')
    .slice(0, 3);
  const chars = (cleaned.length > 0 ? cleaned : 'A').split('');
  const count = chars.length;

  const glyphAspect = 0.72;
  const gapRatio = 0.26;
  const totalUnitWidth = count * glyphAspect + (count - 1) * gapRatio;
  const glyphHeight = Math.min(maxHeight, maxWidth / totalUnitWidth);
  const glyphWidth = glyphHeight * glyphAspect;
  const gap = glyphHeight * gapRatio;
  const totalWidth = count * glyphWidth + (count - 1) * gap;
  const strokeRadius = Math.max(0.55, Math.min(1.5, glyphWidth * 0.15));

  const parts: THREE.BufferGeometry[] = [];
  const startX = -totalWidth / 2;
  const startY = yCenter - glyphHeight / 2;

  for (let i = 0; i < count; i++) {
    const ch = chars[i];
    const strokes = VECTOR_FONT[ch] ?? VECTOR_FONT.A;
    const gx = startX + i * (glyphWidth + gap);

    for (const [x0, y0, x1, y1] of strokes) {
      const cap = createCapsuleShape(
        gx + x0 * glyphWidth,
        startY + y0 * glyphHeight,
        gx + x1 * glyphWidth,
        startY + y1 * glyphHeight,
        strokeRadius,
        8
      );
      parts.push(extrudeRelief(cap, zBottomMm, heightMm, 0.05));
    }
  }

  return parts;
}

/**
 * Construye una plantilla clicker MX completa en mm (+Z arriba).
 */
export function buildTemplateClicker(
  config: TemplateConfig,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  infillFactor = 0.45
): ClickerBuildResult {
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

  const baseHeightMm = getBaseHeightMm(tolerances);
  const capBaseHeightMm = getCapBaseHeightMm(tolerances);
  const totalReliefMm = Math.max(0.6, Math.min(4.0, config.reliefHeightMm || 1.4));
  const layer1Mm = roundMm(totalReliefMm * 0.55);
  const layer2Mm = roundMm(totalReliefMm - layer1Mm);

  let outerBaseShape: THREE.Shape;
  let outerCapShape: THREE.Shape;
  let capExtras: THREE.BufferGeometry[] = [];
  let bandSpecs: Array<{ label: string; colorHex: string; heightMm: number }> = [];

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
      capExtras.push(
        extrudeRelief(
          createEllipseShape(0, -s * 0.15, s * 0.135, s * 0.098, 0),
          capBaseHeightMm + layer1Mm,
          layer2Mm,
          0.08
        )
      );
      for (const [cx, cy, rx, ry, rot] of toePositions) {
        capExtras.push(
          extrudeRelief(
            createEllipseShape(cx, cy, rx * 0.52, ry * 0.52, rot),
            capBaseHeightMm + layer1Mm,
            layer2Mm,
            0.06
          )
        );
      }

      bandSpecs = [
        { label: 'Cuerpo de Patita', colorHex: config.primaryCapColorHex, heightMm: capBaseHeightMm },
        { label: 'Almohadillas', colorHex: config.accentColorHex, heightMm: layer1Mm },
        { label: 'Brillo Interior', colorHex: config.detailColorHex, heightMm: layer2Mm },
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
      capExtras.push(
        extrudeRelief(
          createCircleShape(w * 0.21, -h * 0.06, btnR),
          capBaseHeightMm + layer1Mm,
          layer2Mm,
          0.08
        ),
        extrudeRelief(
          createCircleShape(w * 0.31, h * 0.07, btnR),
          capBaseHeightMm + layer1Mm,
          layer2Mm,
          0.08
        ),
        extrudeRelief(
          createCircleShape(dpadX, 0, dpadW * 0.35),
          capBaseHeightMm + layer1Mm,
          layer2Mm,
          0.04
        )
      );

      bandSpecs = [
        { label: 'Carcasa Control', colorHex: config.primaryCapColorHex, heightMm: capBaseHeightMm },
        { label: 'Cruceta y Base Botones', colorHex: config.accentColorHex, heightMm: layer1Mm },
        { label: 'Botones A / B', colorHex: config.detailColorHex, heightMm: layer2Mm },
      ];
      break;
    }

    case 'soft-heart': {
      const s = Math.max(scale * 1.12, minFootprint + 11);
      outerBaseShape = createHeartShape(s);
      outerCapShape = createHeartShape(s * 0.96);

      // Layer 1: Raised heart border rim
      const outerRim = createHeartShape(s * 0.90);
      const innerRim = createHeartShape(s * 0.72);
      const frame = createHollowFrameShape(outerRim, innerRim);
      capExtras.push(extrudeRelief(frame, capBaseHeightMm, layer1Mm, 0.08));

      // Layer 2: Glossy top-left highlight curve + small sparkle dot
      const shine = createCapsuleShape(-s * 0.26, s * 0.16, -s * 0.12, s * 0.26, Math.max(0.85, s * 0.045));
      const dot = createCircleShape(-s * 0.31, s * 0.02, Math.max(0.75, s * 0.036));
      capExtras.push(
        extrudeRelief(shine, capBaseHeightMm + layer1Mm, layer2Mm, 0.06),
        extrudeRelief(dot, capBaseHeightMm + layer1Mm, layer2Mm, 0.05)
      );

      bandSpecs = [
        { label: 'Corazón Base', colorHex: config.primaryCapColorHex, heightMm: capBaseHeightMm },
        { label: 'Borde en Relieve', colorHex: config.accentColorHex, heightMm: layer1Mm },
        { label: 'Brillo', colorHex: config.detailColorHex, heightMm: layer2Mm },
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
      capExtras.push(
        extrudeRelief(topHalf, capBaseHeightMm + layer1Mm, layer2Mm, 0.07),
        extrudeRelief(centerButton, capBaseHeightMm + layer1Mm, layer2Mm * 1.25, 0.09)
      );

      bandSpecs = [
        { label: 'Esfera Inferior', colorHex: config.primaryCapColorHex, heightMm: capBaseHeightMm },
        { label: 'Aro Central', colorHex: config.accentColorHex, heightMm: layer1Mm },
        { label: 'Cúpula y Botón', colorHex: config.detailColorHex, heightMm: layer2Mm },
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
        capExtras.push(
          extrudeRelief(createCircleShape(sx, sy, sr), capBaseHeightMm + layer1Mm, layer2Mm, 0.07)
        );
      }

      bandSpecs = [
        { label: 'Tallo', colorHex: config.primaryCapColorHex, heightMm: capBaseHeightMm },
        { label: 'Sombrero y Ojos', colorHex: config.accentColorHex, heightMm: layer1Mm },
        { label: 'Puntitos', colorHex: config.detailColorHex, heightMm: layer2Mm },
      ];
      break;
    }

    case 'custom-initials': {
      const w = Math.max(scale, minFootprint + 6);
      const h = config.initialsShape === 'shield' ? w * 1.06 : w;
      const isShield = config.initialsShape === 'shield';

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
      const textGeos = buildInitialsGeometry(
        config.initialsText,
        w * 0.62,
        h * 0.44,
        capBaseHeightMm + layer1Mm,
        layer2Mm,
        isShield ? h * 0.04 : 0
      );
      capExtras.push(...textGeos);

      bandSpecs = [
        { label: 'Placa Base', colorHex: config.primaryCapColorHex, heightMm: capBaseHeightMm },
        { label: 'Marco', colorHex: config.accentColorHex, heightMm: layer1Mm },
        { label: `Texto (${(config.initialsText || 'CF').toUpperCase().slice(0, 3)})`, colorHex: config.detailColorHex, heightMm: layer2Mm },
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
        capExtras.push(
          extrudeRelief(sprinkle, capBaseHeightMm + layer1Mm, layer2Mm, 0.05)
        );
      }

      bandSpecs = [
        { label: 'Masa de Dona', colorHex: config.primaryCapColorHex, heightMm: capBaseHeightMm },
        { label: 'Glaseado', colorHex: config.accentColorHex, heightMm: layer1Mm },
        { label: 'Chispas', colorHex: config.detailColorHex, heightMm: layer2Mm },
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
      capExtras.push(
        extrudeRelief(homingBar, capBaseHeightMm + layer1Mm, layer2Mm, 0.05),
        extrudeRelief(topAccent, capBaseHeightMm + layer1Mm, layer2Mm, 0.06)
      );

      bandSpecs = [
        { label: 'Cuerpo Keycap', colorHex: config.primaryCapColorHex, heightMm: capBaseHeightMm },
        { label: 'Bisel Superior', colorHex: config.accentColorHex, heightMm: layer1Mm },
        { label: 'Marca Táctil', colorHex: config.detailColorHex, heightMm: layer2Mm },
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
  const baseGeometry = buildMxBaseFromOuterSolid(outerBaseSolid, tolerances, keyring);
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
  const mergedCap =
    capExtras.length > 0 ? mergeGeometriesClean([capBody, ...capExtras]) : capBody;
  if (capExtras.length > 0) {
    capBody.dispose();
    for (const g of capExtras) g.dispose();
  }
  const capGeometry = attachCrownKeyringIfNeeded(mergedCap, keyring);

  const baseCheck = validateGeometry(baseGeometry);
  const capCheck = validateGeometry(capGeometry);
  warnings.push(...baseCheck.warnings, ...capCheck.warnings);

  const colorLayers = computeColorLayers(bandSpecs, tolerances.layerHeightMm, 0);
  const metrics = estimatePrintMetrics(baseGeometry, capGeometry, infillFactor);

  return {
    baseGeometry,
    capGeometry,
    colorLayers,
    estimatedVolumeCm3: metrics.volumeCm3,
    estimatedGramsPLA: metrics.gramsPLA,
    warnings,
  };
}
