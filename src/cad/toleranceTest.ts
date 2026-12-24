import * as THREE from 'three';
import { DEFAULT_TOLERANCES, type SwitchTolerances } from '../types/clicker';
import { csgSubtract, mergeGeometriesClean, normalizeGeometryForCSG } from './csgOps';
import {
  BASE_FLOOR_THICKNESS_MM,
  SWITCH_CHAMBER_EXTRA_MM,
  createMxStemPostGeometry,
  createRoundedRectShape,
  extrudeShapeZ,
} from './mxGeometry';

export interface ToleranceTestPack {
  baseTestGeometry: THREE.BufferGeometry;
  stemTestGeometry: THREE.BufferGeometry;
  combinedGeometry: THREE.BufferGeometry;
  summary: string;
}

const SOCKET_TEST_SIZES_MM = [14.0, 14.15, 14.3] as const;
const STEM_CROSS_TEST_WIDTHS_MM = [1.25, 1.35, 1.45] as const;

function createMarkerBars(count: number, centerX: number, centerY: number, baseZ: number): THREE.BufferGeometry {
  const barW = 1.0;
  const barD = 2.6;
  const barH = 0.65;
  const gap = 1.8;
  const totalW = count * barW + (count - 1) * (gap - barW);
  const startX = centerX - totalW / 2 + barW / 2;

  const bars: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const bar = new THREE.BoxGeometry(barW, barD, barH + 0.15);
    bar.translate(startX + i * gap, centerY, baseZ + (barH - 0.15) / 2);
    bars.push(normalizeGeometryForCSG(bar));
    bar.dispose();
  }

  const merged = mergeGeometriesClean(bars);
  for (const bar of bars) bar.dispose();
  return merged;
}

function createOffsetBoxZ(
  centerX: number,
  centerY: number,
  width: number,
  depth: number,
  zMin: number,
  zMax: number,
): THREE.BufferGeometry {
  const h = Math.max(0.05, zMax - zMin);
  const box = new THREE.BoxGeometry(width, depth, h);
  box.translate(centerX, centerY, zMin + h / 2);
  const norm = normalizeGeometryForCSG(box);
  box.dispose();
  return norm;
}

/**
 * Genera en 1 clic una placa rápida de calibración (~8 min en Creality K1 Max):
 * - 3 sockets MX reales (14.00, 14.15, 14.30 mm) con labio de 1.5 mm, cámara inferior y marcas (1, 2, 3 barras).
 * - 3 crucetas (+) (1.25, 1.35, 1.45 mm de ancho) con marcas (1, 2, 3 barras).
 * - `combinedGeometry`: ambas piezas lado a lado apoyadas en Z = 0.
 */
export function buildToleranceTestPack(tolerances: SwitchTolerances = DEFAULT_TOLERANCES): ToleranceTestPack {
  const plateThicknessMm = Math.max(1.2, tolerances.plateThicknessMm);
  // Cámara compacta suficiente para enganchar pestañas reales del switch MX manteniendo ~8 min de impresión
  const testChamberDepthMm = Math.min(Math.max(4.5, tolerances.innerCavityDepthMm), 5.2);
  const baseHeightMm = BASE_FLOOR_THICKNESS_MM + testChamberDepthMm + plateThicknessMm;
  const chamberTopZ = BASE_FLOOR_THICKNESS_MM + testChamberDepthMm;

  const spacingX = 20.0;
  const plateW = 64.0;
  const plateD = 24.0;
  const baseShape = createRoundedRectShape(plateW, plateD, 3.0);
  let baseSolid = extrudeShapeZ(baseShape, baseHeightMm, 0, {
    enabled: true,
    thickness: 0.35,
    size: 0.3,
    segments: 2,
  });

  const cutouts: THREE.BufferGeometry[] = [];
  const baseMarkers: THREE.BufferGeometry[] = [];

  SOCKET_TEST_SIZES_MM.forEach((socketSize, idx) => {
    const cx = (idx - 1) * spacingX;
    const cy = 1.6;
    const chamberSize = socketSize + SWITCH_CHAMBER_EXTRA_MM;

    const lower = createOffsetBoxZ(cx, cy, chamberSize, chamberSize, BASE_FLOOR_THICKNESS_MM, chamberTopZ);
    const upper = createOffsetBoxZ(cx, cy, socketSize, socketSize, chamberTopZ - 0.05, baseHeightMm + 2.0);
    cutouts.push(lower, upper);

    baseMarkers.push(createMarkerBars(idx + 1, cx, -plateD / 2 + 3.0, baseHeightMm));
  });

  const allCutouts = mergeGeometriesClean(cutouts);
  for (const c of cutouts) c.dispose();

  const carvedBase = csgSubtract(baseSolid, allCutouts);
  baseSolid.dispose();
  allCutouts.dispose();

  const allBaseMarkers = mergeGeometriesClean(baseMarkers);
  for (const m of baseMarkers) m.dispose();

  const baseTestGeometry = mergeGeometriesClean([carvedBase, allBaseMarkers]);
  carvedBase.dispose();
  allBaseMarkers.dispose();

  // Segunda pieza: placa con 3 crucetas (+) de prueba
  const stemSpacingX = 14.0;
  const stemPlateW = 46.0;
  const stemPlateD = 18.0;
  const stemFloorMm = 2.0;
  const stemRoofZ = Math.max(tolerances.stemDepthMm + 1.0, 5.2);

  const stemPlateShape = createRoundedRectShape(stemPlateW, stemPlateD, 2.5);
  const stemParts: THREE.BufferGeometry[] = [
    extrudeShapeZ(stemPlateShape, stemFloorMm, 0, {
      enabled: true,
      thickness: 0.3,
      size: 0.25,
      segments: 2,
    }),
  ];

  STEM_CROSS_TEST_WIDTHS_MM.forEach((crossWidth, idx) => {
    const cx = (idx - 1) * stemSpacingX;
    const cy = 2.0;

    // Orientamos el vástago boca arriba apoyado en Z = stemFloorMm (solapado 0.2 mm hacia abajo)
    const testTol: SwitchTolerances = {
      ...tolerances,
      stemCrossWidthMm: crossWidth,
    };
    const rawStem = createMxStemPostGeometry(testTol, { roofZ: stemRoofZ });
    // Invertimos en X para que la entrada de la cruz (+) quede accesible desde arriba en la placa de prueba
    rawStem.rotateX(Math.PI);
    rawStem.translate(cx, cy, stemFloorMm + stemRoofZ + 0.15);
    stemParts.push(rawStem);

    stemParts.push(createMarkerBars(idx + 1, cx, -stemPlateD / 2 + 2.8, stemFloorMm));
  });

  const stemTestGeometry = mergeGeometriesClean(stemParts);
  for (const p of stemParts) p.dispose();

  // Asegurar que ambas geometrías apoyen planas en Z = 0
  baseTestGeometry.computeBoundingBox();
  if (baseTestGeometry.boundingBox && Math.abs(baseTestGeometry.boundingBox.min.z) > 1e-5) {
    baseTestGeometry.translate(0, 0, -baseTestGeometry.boundingBox.min.z);
  }
  stemTestGeometry.computeBoundingBox();
  if (stemTestGeometry.boundingBox && Math.abs(stemTestGeometry.boundingBox.min.z) > 1e-5) {
    stemTestGeometry.translate(0, 0, -stemTestGeometry.boundingBox.min.z);
  }

  // Combinar lado a lado sobre Z = 0 (placa base atrás, placa crucetas adelante)
  const baseForCombined = baseTestGeometry.clone();
  const stemForCombined = stemTestGeometry.clone();
  baseForCombined.translate(0, 13.0, 0);
  stemForCombined.translate(0, -14.0, 0);

  const combinedGeometry = mergeGeometriesClean([baseForCombined, stemForCombined]);
  baseForCombined.dispose();
  stemForCombined.dispose();

  const summary = [
    'Test rápido de tolerancia MX (~8 min en Creality K1 Max, capa 0.2 mm, PLA sin soportes):',
    `• Sockets con labio de ${plateThicknessMm.toFixed(2)} mm: 1 barra = 14.00 mm · 2 barras = 14.15 mm · 3 barras = 14.30 mm`,
    '• Crucetas (+): 1 barra = 1.25 mm · 2 barras = 1.35 mm · 3 barras = 1.45 mm',
    '• Prueba tu switch azul Temu en cada posición y guarda el valor que ajuste firme sin holgura.',
  ].join('\n');

  return {
    baseTestGeometry: normalizeGeometryForCSG(baseTestGeometry),
    stemTestGeometry: normalizeGeometryForCSG(stemTestGeometry),
    combinedGeometry,
    summary,
  };
}
