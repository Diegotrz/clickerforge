import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYRING,
  DEFAULT_TOLERANCES,
  type ClickerBuildResult,
  type Mesh3DConfig,
  type SwitchTolerances,
} from '../types/clicker';
import { buildImage25DClickerFromGrid, createSampleHeightGrid } from '../generators/image25d';
import { convertExternalMeshToClicker, createSampleExternalMesh } from '../generators/meshConverter';
import { TEMPLATE_CATALOG, buildTemplateClicker } from '../generators/templates';
import { MESH_CONFIG, measureAssembly, templateConfigFor } from '../test/clickerAudit';
import {
  DEFAULT_CLICK_GAP_MM,
  MAX_CLICK_GAP_MM,
  MIN_CLICK_GAP_MM,
  MIN_WALL_MM,
  TOLERANCE_LIMITS,
  clampTolerances,
  getHiddenPocketDepthMm,
} from './mxGeometry';
import { MX_BELOW_PLATE_MM, MX_TRAVEL_MM } from './mxSwitch';

/** El switch entra, la cruceta agarra 4 mm y la tapa baja 4 mm sin tocar nada. */
function expectWorkingSwitch(
  result: ClickerBuildResult,
  tolerances: SwitchTolerances = DEFAULT_TOLERANCES,
): void {
  const report = measureAssembly(result, tolerances);
  expect(report.lipMm).toBeCloseTo(tolerances.plateThicknessMm, 2);
  expect(report.freeDepthMm).toBeGreaterThanOrEqual(9.2 - 1e-3);
  expect(report.freeDepthMm).toBeGreaterThan(MX_BELOW_PLATE_MM);
  expect(report.flangeInterferenceMm).toBeLessThanOrEqual(0);
  expect(report.engagementMm).toBeCloseTo(Math.min(4.0, tolerances.stemDepthMm), 2);
  expect(report.travelVsHousingMm).toBeGreaterThan(MX_TRAVEL_MM);
  expect(report.travelVsBaseMm).toBeGreaterThan(MX_TRAVEL_MM);
  expect(report.baseWallMm).toBeGreaterThanOrEqual(MIN_WALL_MM);
  expect(report.capSkirtMm).toBeGreaterThanOrEqual(MIN_WALL_MM);
}

describe('recorrido real de 4.0 mm sobre un switch MX virtual', () => {
  it.each(TEMPLATE_CATALOG.map((meta) => [meta.id, meta] as const))('plantilla %s', (_id, meta) => {
    expectWorkingSwitch(buildTemplateClicker(templateConfigFor(meta), DEFAULT_TOLERANCES, DEFAULT_KEYRING));
  });

  // Con el mínimo del control (22 mm) el corazón y el escudo dejaban pared 0.00
  it.each(['soft-heart', 'custom-initials'] as const)('plantilla %s al tamaño mínimo', (id) => {
    const meta = TEMPLATE_CATALOG.find((t) => t.id === id)!;
    const config = templateConfigFor(meta, { scaleMm: 22, initialsShape: 'shield' });
    expectWorkingSwitch(buildTemplateClicker(config, DEFAULT_TOLERANCES, DEFAULT_KEYRING));
  });

  it.each([22, 34])('imagen 2.5D de %i mm', (sizeMm) => {
    const result = buildImage25DClickerFromGrid(
      createSampleHeightGrid(40, 40),
      {
        fileName: null,
        levels: 3,
        thresholdBias: 0,
        invertRelief: false,
        sizeMm,
        resolution: 40,
        reliefHeightMm: 1.6,
        baseColorHex: '#000000',
        layerColors: ['#111111', '#222222', '#333333', '#444444'],
      },
      DEFAULT_TOLERANCES,
      DEFAULT_KEYRING,
    );
    expectWorkingSwitch(result);
  });

  const figure = createSampleExternalMesh();
  const figureCases: Array<[string, Partial<Mesh3DConfig>]> = [
    ['oculto', {}],
    ['oculto con el gap mínimo', { clickGapMm: MIN_CLICK_GAP_MM }],
    ['oculto con el gap máximo', { clickGapMm: MAX_CLICK_GAP_MM }],
    ['oculto con pedestal', { addReinforcementPedestal: true }],
    ['compacto', { switchStyle: 'compact' }],
    ['solo tapa', { convertMode: 'cap-only' }],
  ];
  it.each(figureCases)('figura 3D en modo %s', (_name, overrides) => {
    const config = { ...MESH_CONFIG, ...overrides };
    expectWorkingSwitch(convertExternalMeshToClicker(figure, config, DEFAULT_TOLERANCES, DEFAULT_KEYRING));
  });

  it('las tolerancias en sus dos extremos siguen dando un switch funcional', () => {
    const meta = TEMPLATE_CATALOG.find((t) => t.id === 'classic-keycap')!;
    for (const side of [0, 1]) {
      const tolerances = { ...DEFAULT_TOLERANCES };
      for (const key of Object.keys(TOLERANCE_LIMITS) as Array<keyof SwitchTolerances>) {
        tolerances[key] = TOLERANCE_LIMITS[key][side];
      }
      // Un poste mayor que Ø5.8 depende de la carcasa concreta: lo decide el test de tolerancia
      tolerances.stemOuterDiameterMm = Math.min(tolerances.stemOuterDiameterMm, 5.6);
      expectWorkingSwitch(buildTemplateClicker(templateConfigFor(meta), tolerances, DEFAULT_KEYRING), tolerances);
    }
  });
});

describe('separación en reposo del modo oculto', () => {
  it('nunca permite menos recorrido que el del switch, venga lo que venga', () => {
    // El control bajaba a 2.5 mm: la tapa chocaba con la base a mitad del click
    for (const requested of [Number.NaN, -3, 2.5, 4.2, 5.0, 99]) {
      const gapAtRest = 6.6 - getHiddenPocketDepthMm(requested);
      expect(gapAtRest).toBeGreaterThanOrEqual(MX_TRAVEL_MM + 0.2 - 1e-9);
      expect(gapAtRest).toBeLessThanOrEqual(MAX_CLICK_GAP_MM + 1e-9);
    }
    expect(DEFAULT_CLICK_GAP_MM - MX_TRAVEL_MM).toBeCloseTo(0.4, 6);
  });

  it('el gap del control es el que queda entre las piezas', () => {
    const figure = createSampleExternalMesh();
    for (const clickGapMm of [4.2, 4.8, 5.4]) {
      const result = convertExternalMeshToClicker(
        figure,
        { ...MESH_CONFIG, clickGapMm },
        DEFAULT_TOLERANCES,
        { ...DEFAULT_KEYRING, enabled: false },
      );
      expect(measureAssembly(result).travelVsBaseMm).toBeCloseTo(clickGapMm, 1);
    }
  });
});

describe('poste de la cruceta', () => {
  it('la ranura tiene techo a 4.0 mm y pared continua en todo el contorno', () => {
    const meta = TEMPLATE_CATALOG[0];
    const report = measureAssembly(buildTemplateClicker(templateConfigFor(meta), DEFAULT_TOLERANCES, DEFAULT_KEYRING));
    expect(report.slotDepthMm).toBeCloseTo(4.0, 2);
    // Ø5.6 no admite 0.85 mm: el vástago real mide 4.0 mm y el poste debe caber en la carcasa
    expect(report.postWallMm).toBeGreaterThan(0.6);
  });

  it('un poste Ø6.1 sí alcanza la pared mínima de 0.85 mm', () => {
    const tolerances = { ...DEFAULT_TOLERANCES, stemOuterDiameterMm: 6.1 };
    const result = buildTemplateClicker(templateConfigFor(TEMPLATE_CATALOG[0]), tolerances, DEFAULT_KEYRING);
    expect(measureAssembly(result, tolerances).postWallMm).toBeGreaterThanOrEqual(MIN_WALL_MM);
  });
});

describe('clampTolerances', () => {
  it('acota valores a medio escribir y repone los que no son números', () => {
    const typed = { ...DEFAULT_TOLERANCES, socketSizeMm: 1, stemDepthMm: 40, layerHeightMm: Number.NaN };
    const safe = clampTolerances(typed);
    expect(safe.socketSizeMm).toBe(13.9);
    expect(safe.stemDepthMm).toBe(4.8);
    expect(safe.layerHeightMm).toBe(DEFAULT_TOLERANCES.layerHeightMm);
    expect(clampTolerances(DEFAULT_TOLERANCES)).toEqual(DEFAULT_TOLERANCES);
  });
});

it('la sonda mide de verdad: detecta una tapa que choca', () => {
  // Control negativo: una base con un taco encima no deja recorrido completo
  const result = buildTemplateClicker(templateConfigFor(TEMPLATE_CATALOG[7]), DEFAULT_TOLERANCES, DEFAULT_KEYRING);
  const block = new THREE.BoxGeometry(3, 3, 8).translate(9.5, 0, 14);
  const pos = result.baseGeometry.getAttribute('position').array as Float32Array;
  const extra = block.toNonIndexed().getAttribute('position').array as Float32Array;
  const joined = new Float32Array(pos.length + extra.length);
  joined.set(pos);
  joined.set(extra, pos.length);
  const baseGeometry = new THREE.BufferGeometry();
  baseGeometry.setAttribute('position', new THREE.BufferAttribute(joined, 3));
  baseGeometry.computeBoundingBox();
  expect(measureAssembly({ ...result, baseGeometry }).travelVsBaseMm).toBeLessThan(MX_TRAVEL_MM);
});
