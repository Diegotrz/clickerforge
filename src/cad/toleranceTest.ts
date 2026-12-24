import * as THREE from 'three';
import { DEFAULT_TOLERANCES, type SwitchTolerances } from '../types/clicker';
import { csgSubtract, geometryFromPositions, mergeGeometriesClean, normalizeGeometryForCSG } from './csgOps';
import { TriangleSink, roundedRectLoop } from './loopMesh';
import {
  SWITCH_CHAMBER_EXTRA_MM,
  createMxStemPostGeometry,
  createRoundedRectShape,
  extrudeShapeZ,
  getStemWallMm,
} from './mxGeometry';
import { computeMeshVolumeMm3 } from './geometryOps';
import { estimateMinutesK1Max } from './printMetrics';

export interface ToleranceTestPack {
  baseTestGeometry: THREE.BufferGeometry;
  stemTestGeometry: THREE.BufferGeometry;
  combinedGeometry: THREE.BufferGeometry;
  estimatedMinutesK1Max: number;
  summary: string;
}

export const SOCKET_TEST_SIZES_MM = [14.0, 14.15, 14.3] as const;
/** Ranuras `+` con el poste de Ø5.6 y una cuarta con poste reforzado, que da ≥ 0.85 mm de pared. */
export const STEM_TEST_VARIANTS = [
  { crossWidthMm: 1.25, postDiameterMm: 5.6 },
  { crossWidthMm: 1.35, postDiameterMm: 5.6 },
  { crossWidthMm: 1.45, postDiameterMm: 5.6 },
  { crossWidthMm: 1.35, postDiameterMm: 6.1 },
] as const;

const PLATE_W = 62;
const PLATE_D = 22;
const SOCKET_SPACING = 20;
/** Alto bajo el labio: deja enganchar las pestañas. El cuerpo y los pines asoman por debajo. */
const SOCKET_CHAMBER_MM = 1.2;

function createMarkerBars(count: number, centerX: number, centerY: number, baseZ: number): THREE.BufferGeometry[] {
  const barH = 0.6;
  const overlap = 0.15;
  const gap = 1.8;
  return Array.from({ length: count }, (_, i) => {
    const bar = new THREE.BoxGeometry(1.0, 2.6, barH + overlap);
    bar.translate(centerX + (i - (count - 1) / 2) * gap, centerY, baseZ + (barH - overlap) / 2);
    return bar;
  });
}

/** Cortador pasante: cámara abierta por abajo y ventana del socket sobre el labio. */
function createOpenSocketCutter(socketMm: number, cx: number, cy: number, lipZ: number, topZ: number): THREE.BufferGeometry {
  const chamber = roundedRectLoop(socketMm + SWITCH_CHAMBER_EXTRA_MM, socketMm + SWITCH_CHAMBER_EXTRA_MM, 0.6);
  const socket = roundedRectLoop(socketMm, socketMm, 0.25);
  const sink = new TriangleSink();
  sink.flat([chamber], -1, false);
  sink.wall(chamber, -1, chamber, lipZ, 'out');
  sink.flat([chamber, socket], lipZ, true);
  sink.wall(socket, lipZ, socket, topZ + 1, 'out');
  sink.flat([socket], topZ + 1, true);
  return geometryFromPositions(sink.toPositions()).translate(cx, cy, 0);
}

function mergeAndDispose(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometriesClean(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * Placa rápida de calibración para el primer switch y la primera bobina:
 * - 3 sockets con el labio real y abiertos por debajo: se prueban con la pieza en la mano. Un
 *   fondo cerrado a 6.7 mm no dejaba enganchar el switch, que necesita 8.3 mm bajo la placa.
 * - 4 crucetas `+` idénticas a las de la tapa.
 * - `combinedGeometry`: ambas piezas lado a lado apoyadas en Z = 0.
 */
export function buildToleranceTestPack(tolerances: SwitchTolerances = DEFAULT_TOLERANCES): ToleranceTestPack {
  const plateThicknessMm = Math.max(1.2, tolerances.plateThicknessMm);
  const baseHeightMm = SOCKET_CHAMBER_MM + plateThicknessMm;

  const baseSolid = extrudeShapeZ(createRoundedRectShape(PLATE_W, PLATE_D, 3.0), baseHeightMm, 0, {
    enabled: true,
    thickness: 0.35,
    size: 0.3,
    segments: 2,
  });
  const cutters = mergeAndDispose(
    SOCKET_TEST_SIZES_MM.map((size, i) =>
      createOpenSocketCutter(size, (i - 1) * SOCKET_SPACING, 1.8, SOCKET_CHAMBER_MM, baseHeightMm),
    ),
  );
  const carvedBase = csgSubtract(baseSolid, cutters);
  baseSolid.dispose();
  cutters.dispose();
  const baseTestGeometry = mergeAndDispose([
    carvedBase,
    ...SOCKET_TEST_SIZES_MM.flatMap((_, i) =>
      createMarkerBars(i + 1, (i - 1) * SOCKET_SPACING, -PLATE_D / 2 + 2.0, baseHeightMm),
    ),
  ]);

  // Segunda pieza: crucetas con la ranura hacia arriba para probarlas sin despegar la placa
  const stemPlateW = 54.0;
  const stemPlateD = 14.0;
  const stemFloorMm = 1.2;
  const stemRoofZ = Math.max(tolerances.stemDepthMm + 1.0, 5.2);
  const stemParts: THREE.BufferGeometry[] = [
    extrudeShapeZ(createRoundedRectShape(stemPlateW, stemPlateD, 2.5), stemFloorMm, 0, {
      enabled: true,
      thickness: 0.3,
      size: 0.25,
      segments: 2,
    }),
  ];
  const variants = STEM_TEST_VARIANTS.map((v) => ({
    ...v,
    tolerances: { ...tolerances, stemCrossWidthMm: v.crossWidthMm, stemOuterDiameterMm: v.postDiameterMm },
  }));
  variants.forEach((variant, i) => {
    const cx = (i - (variants.length - 1) / 2) * 13.0;
    const post = createMxStemPostGeometry(variant.tolerances, { roofZ: stemRoofZ });
    post.rotateX(Math.PI);
    post.translate(cx, 1.6, stemFloorMm + stemRoofZ);
    stemParts.push(post, ...createMarkerBars(i + 1, cx, -stemPlateD / 2 + 2.2, stemFloorMm));
  });
  const stemTestGeometry = mergeAndDispose(stemParts);

  // Lado a lado sobre Z = 0 (placa base atrás, crucetas adelante)
  const combinedGeometry = mergeAndDispose([
    baseTestGeometry.clone().translate(0, 13.0, 0),
    stemTestGeometry.clone().translate(0, -14.0, 0),
  ]);

  const volumeCm3 = computeMeshVolumeMm3(combinedGeometry) / 1000;
  const estimatedMinutesK1Max = estimateMinutesK1Max(volumeCm3, 0.45);
  const summary = [
    `Test rápido de tolerancia MX (~${estimatedMinutesK1Max} min en Creality K1 Max, capa 0.2 mm, PLA sin soportes):`,
    `• Sockets con labio de ${plateThicknessMm.toFixed(2)} mm: 1 barra = 14.00 mm · 2 barras = 14.15 mm · 3 barras = 14.30 mm`,
    '• Crucetas (+): 1 barra = 1.25 mm · 2 barras = 1.35 mm · 3 barras = 1.45 mm',
    `• 4 barras = 1.35 mm con poste Ø6.1 (pared de ${getStemWallMm(variants[3].tolerances).toFixed(2)} mm): si entra en la carcasa de tu switch sin rozar, usa Ø6.1, es más resistente.`,
    '• Prueba tu switch en cada posición y guarda el valor que ajuste firme sin holgura.',
  ].join('\n');

  return {
    baseTestGeometry: normalizeGeometryForCSG(baseTestGeometry),
    stemTestGeometry: normalizeGeometryForCSG(stemTestGeometry),
    combinedGeometry,
    estimatedMinutesK1Max,
    summary,
  };
}
