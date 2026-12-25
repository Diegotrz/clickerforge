import type * as THREE from 'three';
import { SolidProbe, auditMeshTopology, measureFreeTravelMm, type SolidInterval } from '../cad/meshAudit';
import {
  MX_FLANGE_SIZE_MM,
  MX_HOUSING_TOP_MM,
  MX_STEM_PROTRUSION_MM,
  mxHousingTopAt,
} from '../cad/mxSwitch';
import {
  DEFAULT_TOLERANCES,
  type ClickerBuildResult,
  type Mesh3DConfig,
  type SwitchTolerances,
  type TemplateConfig,
} from '../types/clicker';
import type { TemplateMeta } from '../generators/templateCatalog';

/** Comprobaciones compartidas por las pruebas: miden la malla terminada, no las constantes. */

export const MESH_CONFIG: Mesh3DConfig = {
  fileName: 'demo.glb',
  switchStyle: 'hidden',
  clickGapMm: 4.4,
  autoScaleToSwitch: true,
  targetSizeMm: 36,
  convertMode: 'split',
  cutRatio: 0.48,
  flatBottomTrimMm: 0,
  selfSupportingRoof: true,
  preserveProtrusions: true,
  rotateXDeg: 0,
  rotateYDeg: 0,
  rotateZDeg: 0,
  switchOffsetXMm: 0,
  switchOffsetYMm: 0,
  addReinforcementPedestal: false,
  yUpToZUp: true,
  baseColorHex: '#334155',
  capColorHex: '#38bdf8',
};

export function templateConfigFor(meta: TemplateMeta, overrides: Partial<TemplateConfig> = {}): TemplateConfig {
  return {
    templateId: meta.id,
    scaleMm: meta.defaultScaleMm,
    switchCount: 1,
    baseColorHex: '#111111',
    primaryCapColorHex: '#222222',
    accentColorHex: '#333333',
    detailColorHex: '#444444',
    reliefHeightMm: 1.4,
    initialsText: 'CF',
    initialsShape: 'rounded',
    ...overrides,
  };
}

export interface AssemblyReport {
  lipMm: number;
  /** Hueco bajo la cara superior de la placa: cuerpo + pines necesitan 8.3 mm. */
  freeDepthMm: number;
  /** Material de la base que ocuparía la brida de 15.6 mm. */
  flangeInterferenceMm: number;
  /** Cuánto entra la cruceta `+` en la tapa en reposo. */
  engagementMm: number;
  travelVsHousingMm: number;
  travelVsBaseMm: number;
  slotDepthMm: number;
  /** Pared más fina entre la ranura `+` y el exterior del poste, por encima del chaflán de entrada. */
  postWallMm: number;
  capSkirtMm: number;
  baseWallMm: number;
}

function thinnestWall(
  probe: SolidProbe,
  heights: number[],
  pick: (intervals: SolidInterval[]) => number,
): number {
  let best = Infinity;
  for (const z of heights) {
    for (let step = 0; step < 72; step++) {
      const angle = ((step + 0.137) * Math.PI) / 36;
      const hits = probe.cast(0.001, 0.002, z, Math.cos(angle), Math.sin(angle), 0).filter((i) => i[1] > 0);
      best = Math.min(best, pick(hits));
    }
  }
  return best;
}

const thickest = (intervals: SolidInterval[]): number =>
  intervals.reduce((max, [from, to]) => Math.max(max, to - Math.max(0, from)), 0);

/** Monta el clicker sobre un switch MX virtual y mide encaje, recorrido y paredes. */
export function measureAssembly(
  result: Pick<ClickerBuildResult, 'baseGeometry' | 'capGeometry'>,
  tolerances: SwitchTolerances = DEFAULT_TOLERANCES,
): AssemblyReport {
  const base = new SolidProbe(result.baseGeometry);
  const cap = new SolidProbe(result.capGeometry);

  const [lipBottom, plateTop] = base.column(tolerances.socketSizeMm / 2 + 0.15, 1.31).at(-1) ?? [NaN, NaN];
  const floorTop = Math.max(0, ...base.column(0.31, 0.17).map(([, to]) => to));

  let flangeInterferenceMm = 0;
  const f = MX_FLANGE_SIZE_MM / 2 - 0.05;
  for (const [x, y] of [[f, 0.3], [-f, 0.3], [0.3, f], [0.3, -f], [f - 0.1, f - 0.1], [0.1 - f, f - 0.1]]) {
    for (const [from, to] of base.column(x, y)) {
      flangeInterferenceMm = Math.max(flangeInterferenceMm, to - Math.max(from, plateTop) - 1e-3);
    }
  }

  const slotCeiling = cap.column(0.031, 0.017)[0]?.[0] ?? NaN;
  const postBottom = cap.column(1.75, 1.63)[0]?.[0] ?? NaN;
  const restZ =
    plateTop +
    Math.max(MX_HOUSING_TOP_MM + MX_STEM_PROTRUSION_MM - slotCeiling, MX_HOUSING_TOP_MM - postBottom);
  const housing = (x: number, y: number): SolidInterval[] => {
    const top = mxHousingTopAt(x, y);
    return top === null ? [] : [[plateTop - 5, plateTop + top]];
  };
  const baseTop = result.baseGeometry.boundingBox!.max.z;

  return {
    lipMm: plateTop - lipBottom,
    freeDepthMm: plateTop - floorTop,
    flangeInterferenceMm,
    engagementMm: plateTop + MX_HOUSING_TOP_MM + MX_STEM_PROTRUSION_MM - (restZ + postBottom),
    travelVsHousingMm: measureFreeTravelMm(cap, restZ, housing, 8, 0.5).travelMm,
    travelVsBaseMm: measureFreeTravelMm(cap, restZ, (x, y) => base.column(x, y), 20, 1.0).travelMm,
    slotDepthMm: slotCeiling - postBottom,
    postWallMm: thinnestWall(cap, [0.6, 2, 3.8], ([post]) => (post && post[0] < 3.5 ? post[1] - post[0] : 0)),
    capSkirtMm: thinnestWall(cap, [0.6, 2, 3.5], (hits) => thickest(hits.filter(([from]) => from > 3.6))),
    baseWallMm: thinnestWall(
      base,
      [plateTop - 9, plateTop - 5, plateTop - 0.7, plateTop + 1].filter((z) => z < baseTop - 0.1),
      thickest,
    ),
  };
}

export interface IntegrityReport {
  openEdges: number;
  degenerateTriangles: number;
  nonFiniteVertices: number;
  invertedShells: number;
  minZ: number;
}

export const CLEAN_MESH: IntegrityReport = {
  openEdges: 0,
  degenerateTriangles: 0,
  nonFiniteVertices: 0,
  invertedShells: 0,
  minZ: 0,
};

export function checkIntegrity(geometry: THREE.BufferGeometry): IntegrityReport {
  const { openEdges, degenerateTriangles, nonFiniteVertices, shellVolumesMm3 } = auditMeshTopology(geometry);
  geometry.computeBoundingBox();
  return {
    openEdges,
    degenerateTriangles,
    nonFiniteVertices,
    invertedShells: shellVolumesMm3.filter((v) => v <= 0).length,
    // `+ 0` convierte -0 en 0; 1 µm de ruido de float32 no despega la pieza de la cama
    minZ: Math.round(geometry.boundingBox!.min.z * 1000) / 1000 + 0,
  };
}

/**
 * Puntos donde un relieve cuelga a menos de 1 mm sobre la tapa sin nada debajo. El vuelo de
 * 0.05 mm del bisel no cuenta: el hueco debe seguir ahí 0.12 mm más allá en las cuatro direcciones.
 */
export function floatingColumns(geometry: THREE.BufferGeometry, stepMm = 1.1): number {
  const probe = new SolidProbe(geometry);
  const box = geometry.boundingBox!;
  const hangs = (x: number, y: number): boolean => {
    const intervals = probe.column(x, y);
    return intervals.some(([from], i) => {
      const gap = i > 0 ? from - intervals[i - 1][1] : 0;
      return gap > 0.05 && gap < 1.0;
    });
  };
  let floating = 0;
  for (let x = box.min.x + 0.313; x < box.max.x; x += stepMm) {
    for (let y = box.min.y + 0.217; y < box.max.y; y += stepMm) {
      if (
        Math.hypot(x, y) > 8 && // el interior del bolsillo del switch no es un relieve
        hangs(x, y) &&
        [[0.12, 0], [-0.12, 0], [0, 0.12], [0, -0.12]].every(([dx, dy]) => hangs(x + dx, y + dy))
      ) {
        floating++;
      }
    }
  }
  return floating;
}
