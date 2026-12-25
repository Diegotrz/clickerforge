import * as THREE from 'three';
import type { ClickerBuildResult, Image25DConfig, KeyringConfig, MagnetConfig, SwitchTolerances } from '../types/clicker';
import { computeColorLayers, snapToLayers, snapUpToLayers, type ColorBand } from '../cad/colorLayers';
import { geometryFromPositions, mergeGeometriesClean, validateGeometry } from '../cad/geometryOps';
import { TriangleSink, type Loop } from '../cad/loopMesh';
import { cleanSoup } from '../cad/meshClean';
import {
  attachCrownKeyringIfNeeded,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  createCapCavity,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
  getMinimumFootprintMm,
  type KeyringAnchors,
} from '../cad/mxGeometry';
import { estimatePrintMetrics } from '../cad/printMetrics';
import { quantizeHeightGrid, type HeightGrid } from './heightGrid';

export {
  createSampleHeightGrid,
  decodeImageFileToHeightGrid,
  quantizeHeightGrid,
  type HeightGrid,
} from './heightGrid';

const RELIEF_OVERLAP_MM = 0.15;
/** Fracción de celda que se retira cada esquina donde dos píxeles solo se tocan en diagonal. */
const DIAGONAL_INSET = 0.04;

/**
 * Contornos de las celdas con nivel ≥ `minLevel`, con el sólido a la izquierda. Extruir el
 * contorno da paredes continuas; una caja por tramo dejaba caras internas y aristas no-manifold.
 */
export function traceMaskLoops(
  quantized: Uint8Array,
  width: number,
  height: number,
  minLevel: number,
  spanMm: number,
): Loop[] {
  const on = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && quantized[(height - 1 - y) * width + x] >= minLevel;
  const stride = width + 1;
  // Aristas de salida por vértice de rejilla; bits: 1 = +X, 2 = +Y, 4 = −X, 8 = −Y
  const outgoing = new Uint8Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) outgoing[y * stride + x] |= 1;
      if (!on(x + 1, y)) outgoing[y * stride + x + 1] |= 2;
      if (!on(x, y + 1)) outgoing[(y + 1) * stride + x + 1] |= 4;
      if (!on(x - 1, y)) outgoing[(y + 1) * stride + x] |= 8;
    }
  }
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  const cellX = spanMm / width;
  const cellY = spanMm / height;
  const loops: Loop[] = [];

  for (let start = 0; start < outgoing.length; start++) {
    while (outgoing[start] !== 0) {
      const first = Math.log2(outgoing[start] & -outgoing[start]);
      const loop: Array<[number, number]> = [];
      let vertex = start;
      let dir = first;
      do {
        outgoing[vertex] &= ~(1 << dir);
        vertex += DX[dir] + DY[dir] * stride;
        const options = vertex === start ? outgoing[vertex] | (1 << first) : outgoing[vertex];
        const left = (dir + 1) % 4;
        const next = options & (1 << left) ? left : options & (1 << dir) ? dir : (dir + 3) % 4;
        if (next !== dir) {
          // En un toque diagonal se gira hacia la propia celda y se separa la esquina
          const pinch = isPinch(on, vertex % stride, Math.floor(vertex / stride));
          const inset = pinch ? DIAGONAL_INSET : 0;
          const gx = (vertex % stride) + (DX[next] - DX[dir]) * inset;
          const gy = Math.floor(vertex / stride) + (DY[next] - DY[dir]) * inset;
          loop.push([gx * cellX - spanMm / 2, gy * cellY - spanMm / 2]);
        }
        dir = next;
      } while (!(vertex === start && dir === first));
      loops.push(loop);
    }
  }
  return loops;
}

/** El vértice de rejilla tiene exactamente dos celdas activas, opuestas en diagonal. */
function isPinch(on: (x: number, y: number) => boolean, x: number, y: number): boolean {
  const a = on(x, y);
  const b = on(x - 1, y);
  return a !== b && on(x - 1, y - 1) === a && on(x, y - 1) === b;
}

function extrudeLoops(loops: Loop[], zMin: number, zMax: number): THREE.BufferGeometry {
  const sink = new TriangleSink();
  for (const loop of loops) sink.wall(loop, zMin, loop, zMax, 'out');
  sink.flat(loops, zMax, true);
  sink.flat(loops, zMin, false);
  // Los vértices alineados de la rejilla dan triángulos planos que hay que voltear, no borrar
  return geometryFromPositions(cleanSoup(sink.toPositions()));
}

/**
 * Construye un clicker MX 2.5D multicolor a partir de un HeightGrid puro (sin DOM).
 */
export function buildImage25DClickerFromGrid(
  grid: HeightGrid,
  config: Image25DConfig,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  infillFactor = 0.45,
  magnet?: MagnetConfig,
): ClickerBuildResult {
  const warnings: string[] = [];
  const minFootprint = getMinimumFootprintMm(tolerances);
  let sizeMm = Math.max(18, config.sizeMm || 34);

  if (sizeMm < minFootprint + 2) {
    warnings.push(
      `Tamaño ajustado a ${(minFootprint + 2).toFixed(1)} mm para respetar las paredes mínimas del socket MX.`
    );
    sizeMm = minFootprint + 2;
  }

  // Cada nivel ocupa capas completas para que la pausa M600 separe los colores sin mezclarlos
  const levels = Math.max(2, Math.min(4, config.levels)) as 2 | 3 | 4;
  const layerH = tolerances.layerHeightMm;
  const totalReliefMm = Math.max(0.4, Math.min(5.0, config.reliefHeightMm || 1.6));
  const stepHeightMm = snapToLayers(totalReliefMm / (levels - 1), layerH);

  const baseHeightMm = getBaseHeightMm(tolerances);
  const capBaseHeightMm = snapUpToLayers(getCapBaseHeightMm(tolerances), layerH);
  const cornerRadius = Math.min(6.0, sizeMm * 0.14);

  // Outer base and cap solids
  const baseShape = createRoundedRectShape(sizeMm, sizeMm, cornerRadius);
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
    switchPositionsX: [0],
    onWarnings: (w) => warnings.push(...w),
  });
  outerBaseSolid.dispose();

  const capSizeMm = sizeMm * 0.96;
  const capShape = createRoundedRectShape(capSizeMm, capSizeMm, cornerRadius * 0.9);
  const outerCapSolid = extrudeShapeZ(capShape, capBaseHeightMm, 0, {
    enabled: true,
    thickness: 0.35,
    size: 0.3,
    segments: 2,
  });
  const capBody = buildMxCapFromOuterSolid(outerCapSolid, tolerances);
  outerCapSolid.dispose();

  const quantized = quantizeHeightGrid(
    grid,
    levels,
    config.thresholdBias,
    config.invertRelief
  );

  // Build stacked relief geometries per quantized level (contorno extruido de cada máscara)
  const reliefSpanMm = capSizeMm * 0.86;
  const reliefGeos: THREE.BufferGeometry[] = [];
  const bandSpecs: ColorBand[] = [
    {
      label: 'Tapa Base (Nivel 1)',
      colorHex: config.layerColors[0] ?? '#ffffff',
      slot: 'level-0',
      heightMm: capBaseHeightMm,
    },
  ];

  let currentZ = capBaseHeightMm;
  for (let lvl = 1; lvl < levels; lvl++) {
    const loops = traceMaskLoops(quantized, grid.width, grid.height, lvl, reliefSpanMm);
    if (loops.length === 0) {
      warnings.push(`El nivel ${lvl + 1} quedó vacío con el umbral actual; ajusta el sesgo de contraste.`);
      continue;
    }

    const zMax = currentZ + stepHeightMm;
    reliefGeos.push(extrudeLoops(loops, currentZ - RELIEF_OVERLAP_MM, zMax));
    bandSpecs.push({
      label: `Relieve Nivel ${lvl + 1}`,
      colorHex: config.layerColors[lvl] ?? '#0ea5e9',
      slot: `level-${lvl as 1 | 2 | 3}`,
      heightMm: stepHeightMm,
    });
    currentZ = zMax;
  }

  const mergedCap = mergeGeometriesClean([capBody, ...reliefGeos]);
  capBody.dispose();
  for (const g of reliefGeos) g.dispose();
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
