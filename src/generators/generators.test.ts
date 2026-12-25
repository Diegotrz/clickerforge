import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYRING,
  DEFAULT_TOLERANCES,
  MX_SWITCH_PITCH_MM,
  computeSwitchPositionsX,
  type Image25DConfig,
  type Mesh3DConfig,
  type SwitchCount,
  type TemplateConfig,
} from '../types/clicker';
import {
  computeMeshVolumeMm3,
  csgUnion,
  mergeGeometriesClean,
  splitConnectedComponents,
  validateGeometry,
} from '../cad/csgOps';
import { SolidProbe, measureFreeTravelMm } from '../cad/meshAudit';
import { SWITCH_CHAMBER_EXTRA_MM, getBaseHeightMm, getHiddenBaseHeightMm } from '../cad/mxGeometry';
import { CLEAN_MESH, checkIntegrity } from '../test/clickerAudit';
import {
  TEMPLATE_CATALOG,
  buildTemplateClicker,
  computeColorLayers,
} from './templates';
import {
  buildImage25DClickerFromGrid,
  createSampleHeightGrid,
  quantizeHeightGrid,
} from './image25d';
import {
  computeMeshTransformSummary,
  convertExternalMeshToClicker,
  createSampleExternalMesh,
} from './meshConverter';

function assertValidClickerResult(result: ReturnType<typeof buildTemplateClicker>) {
  const baseCheck = validateGeometry(result.baseGeometry);
  const capCheck = validateGeometry(result.capGeometry);

  expect(baseCheck.valid).toBe(true);
  expect(baseCheck.hasNaN).toBe(false);
  expect(baseCheck.triangleCount).toBeGreaterThan(0);

  expect(capCheck.valid).toBe(true);
  expect(capCheck.hasNaN).toBe(false);
  expect(capCheck.triangleCount).toBeGreaterThan(0);

  result.baseGeometry.computeBoundingBox();
  result.capGeometry.computeBoundingBox();
  const baseBox = result.baseGeometry.boundingBox!;
  const capBox = result.capGeometry.boundingBox!;

  expect(baseBox.max.x - baseBox.min.x).toBeGreaterThan(0);
  expect(baseBox.max.y - baseBox.min.y).toBeGreaterThan(0);
  expect(baseBox.max.z - baseBox.min.z).toBeGreaterThan(0);

  expect(capBox.max.x - capBox.min.x).toBeGreaterThan(0);
  expect(capBox.max.y - capBox.min.y).toBeGreaterThan(0);
  expect(capBox.max.z - capBox.min.z).toBeGreaterThan(0);

  expect(result.estimatedVolumeCm3).toBeGreaterThan(0);
  expect(result.estimatedGramsPLA).toBeGreaterThan(0);
  expect(result.colorLayers.length).toBeGreaterThan(0);

  // Color layers must be strictly ordered in Z
  for (let i = 0; i < result.colorLayers.length; i++) {
    const layer = result.colorLayers[i];
    expect(layer.layerIndex).toBe(i);
    expect(layer.zEndMm).toBeGreaterThan(layer.zStartMm);
    expect(layer.pauseLayerNumber).toBeGreaterThanOrEqual(1);
    if (i > 0) {
      expect(layer.zStartMm).toBeGreaterThanOrEqual(result.colorLayers[i - 1].zEndMm - 0.01);
    }
  }
}

describe('templates generator', () => {
  it('exposes exactly 8 templates in TEMPLATE_CATALOG', () => {
    expect(TEMPLATE_CATALOG).toHaveLength(8);
    const ids = new Set(TEMPLATE_CATALOG.map((t) => t.id));
    expect(ids.size).toBe(8);
  });

  it('computes color layers and OrcaSlicer pause layers accurately', () => {
    const layers = computeColorLayers(
      [
        { label: 'Base', colorHex: '#ffffff', heightMm: 8.0 },
        { label: 'Acento', colorHex: '#ec4899', heightMm: 0.8 },
        { label: 'Detalle', colorHex: '#fde047', heightMm: 0.6 },
      ],
      0.2,
      0
    );

    expect(layers).toHaveLength(3);
    expect(layers[0]).toMatchObject({
      layerIndex: 0,
      zStartMm: 0,
      zEndMm: 8,
      pauseLayerNumber: 1,
    });
    expect(layers[1]).toMatchObject({
      layerIndex: 1,
      zStartMm: 8,
      zEndMm: 8.8,
      pauseLayerNumber: 41, // la pausa va al empezar la primera capa del color nuevo
    });
    expect(layers[2]).toMatchObject({
      layerIndex: 2,
      zStartMm: 8.8,
      zEndMm: 9.4,
      pauseLayerNumber: 45,
    });
  });

  it('builds valid geometries for all 8 templates', () => {
    for (const meta of TEMPLATE_CATALOG) {
      const cfg: TemplateConfig = {
        templateId: meta.id,
        scaleMm: meta.defaultScaleMm,
        switchCount: 1,
        baseColorHex: meta.defaultColors.base,
        primaryCapColorHex: meta.defaultColors.primary,
        accentColorHex: meta.defaultColors.accent,
        detailColorHex: meta.defaultColors.detail,
        reliefHeightMm: 1.4,
        initialsText: 'CF',
        initialsShape: 'rounded',
      };

      const res = buildTemplateClicker(cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
      assertValidClickerResult(res);
      expect(res.switchPositionsX).toEqual([0]);
      res.baseGeometry.dispose();
      res.capGeometry.dispose();
    }
  });

  it('supports custom-initials with 1, 2, and 3 characters', () => {
    for (const sample of ['A', 'MX', 'DF3']) {
      const cfg: TemplateConfig = {
        templateId: 'custom-initials',
        scaleMm: 34,
        switchCount: 1,
        baseColorHex: '#0f172a',
        primaryCapColorHex: '#1e293b',
        accentColorHex: '#38bdf8',
        detailColorHex: '#f8fafc',
        reliefHeightMm: 1.6,
        initialsText: sample,
        initialsShape: sample.length === 3 ? 'shield' : 'rounded',
      };

      const res = buildTemplateClicker(cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
      assertValidClickerResult(res);
      res.baseGeometry.dispose();
      res.capGeometry.dispose();
    }
  });

  it('builds watertight Multi-Switch 2x1, 3x1, and 4x1 strips with 19.05 mm pitch and linear base width', () => {
    const noKeyring = { ...DEFAULT_KEYRING, enabled: false };
    const widths: number[] = [];

    for (const switchCount of [2, 3, 4] as SwitchCount[]) {
      const cfg: TemplateConfig = {
        templateId: 'classic-keycap',
        scaleMm: 28,
        switchCount,
        baseColorHex: '#1e293b',
        primaryCapColorHex: '#334155',
        accentColorHex: '#0ea5e9',
        detailColorHex: '#e0f2fe',
        reliefHeightMm: 1.4,
        initialsText: 'CF',
        initialsShape: 'rounded',
      };

      const res = buildTemplateClicker(cfg, DEFAULT_TOLERANCES, noKeyring);
      assertValidClickerResult(res);
      expect(res.switchPositionsX).toEqual(computeSwitchPositionsX(switchCount));
      for (let i = 1; i < res.switchPositionsX!.length; i++) {
        expect(res.switchPositionsX![i] - res.switchPositionsX![i - 1]).toBeCloseTo(MX_SWITCH_PITCH_MM, 3);
      }

      res.baseGeometry.computeBoundingBox();
      const box = res.baseGeometry.boundingBox!;
      widths.push(box.max.x - box.min.x);

      res.baseGeometry.dispose();
      res.capGeometry.dispose();
    }

    expect(widths[1] - widths[0]).toBeCloseTo(MX_SWITCH_PITCH_MM, 2);
    expect(widths[2] - widths[1]).toBeCloseTo(MX_SWITCH_PITCH_MM, 2);
  });

  it('builds valid Multi-Switch custom-initials strip with "LOVE" on 4x1', () => {
    const cfg: TemplateConfig = {
      templateId: 'custom-initials',
      scaleMm: 34,
      switchCount: 4,
      baseColorHex: '#0f172a',
      primaryCapColorHex: '#1e293b',
      accentColorHex: '#38bdf8',
      detailColorHex: '#f8fafc',
      reliefHeightMm: 1.6,
      initialsText: 'LOVE',
      initialsShape: 'rounded',
    };

    const res = buildTemplateClicker(cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    assertValidClickerResult(res);
    expect(res.switchPositionsX).toHaveLength(4);
    expect(res.colorLayers[2].label).toContain('LOVE');
    res.baseGeometry.dispose();
    res.capGeometry.dispose();
  });

  it('builds watertight 2x1 Multi-Switch strips for all 8 templates and supports crown keyring + magnet', () => {
    const magnet = { enabled: true, diameterMm: 6, depthMm: 2, clearanceMm: 0.25 };
    for (const meta of TEMPLATE_CATALOG) {
      const cfg: TemplateConfig = {
        templateId: meta.id,
        scaleMm: meta.defaultScaleMm,
        switchCount: 2,
        baseColorHex: meta.defaultColors.base,
        primaryCapColorHex: meta.defaultColors.primary,
        accentColorHex: meta.defaultColors.accent,
        detailColorHex: meta.defaultColors.detail,
        reliefHeightMm: 1.4,
        initialsText: 'AB',
        initialsShape: meta.id === 'custom-initials' ? 'shield' : 'rounded',
      };
      const keyring =
        meta.id === 'classic-keycap'
          ? { ...DEFAULT_KEYRING, enabled: true, position: 'crown' as const }
          : DEFAULT_KEYRING;
      const res = buildTemplateClicker(cfg, DEFAULT_TOLERANCES, keyring, 0.45, meta.id === 'classic-keycap' ? magnet : undefined);
      assertValidClickerResult(res);
      expect(res.switchPositionsX).toHaveLength(2);
      res.baseGeometry.dispose();
      res.capGeometry.dispose();
    }
  });
});

describe('image25d generator', () => {
  it('quantizes sample height grid cleanly for levels 2, 3, and 4', () => {
    const grid = createSampleHeightGrid(32, 32);
    for (const levels of [2, 3, 4] as const) {
      const q = quantizeHeightGrid(grid, levels, 0, false);
      expect(q.length).toBe(32 * 32);
      const maxVal = Math.max(...q);
      const minVal = Math.min(...q);
      expect(minVal).toBeGreaterThanOrEqual(0);
      expect(maxVal).toBeLessThanOrEqual(levels - 1);
    }
  });

  it('builds valid 2.5D clickers for levels 2, 3, 4 and invertRelief true/false', () => {
    const grid = createSampleHeightGrid(32, 32);
    for (const levels of [2, 3, 4] as const) {
      for (const invertRelief of [false, true]) {
        const cfg: Image25DConfig = {
          fileName: 'sample.png',
          levels,
          thresholdBias: 0,
          invertRelief,
          sizeMm: 34,
          resolution: 32,
          reliefHeightMm: 1.8,
          baseColorHex: '#1e293b',
          layerColors: ['#f8fafc', '#0ea5e9', '#ec4899', '#fde047'],
        };

        const res = buildImage25DClickerFromGrid(grid, cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
        assertValidClickerResult(res);
        expect(res.colorLayers.length).toBe(levels);
        res.baseGeometry.dispose();
        res.capGeometry.dispose();
      }
    }
  });
});

describe('meshConverter generator', () => {
  const baseMeshConfig: Mesh3DConfig = {
    fileName: 'demo.glb',
    switchStyle: 'hidden',
    clickGapMm: 4.4,
    autoScaleToSwitch: true,
    targetSizeMm: 34,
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

  it('converts sample external mesh in split hidden mode with sunken pocket and solid cap', () => {
    const source = createSampleExternalMesh();
    const summary = computeMeshTransformSummary(source, baseMeshConfig, DEFAULT_TOLERANCES);
    expect(summary.lowerHeightMm).toBeGreaterThanOrEqual(getHiddenBaseHeightMm(DEFAULT_TOLERANCES) - 0.15);

    const res = convertExternalMeshToClicker(source, baseMeshConfig, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    source.dispose();
    assertValidClickerResult(res);
    // Sin pedestal de refuerzo y con auto-escala activa, no debe haber advertencia de zócalo ni franja extra
    expect(res.colorLayers).toHaveLength(1);
    expect(res.warnings.join(' ')).not.toContain('zócalo');
    res.baseGeometry.computeBoundingBox();
    expect(res.baseGeometry.boundingBox!.max.z).toBeGreaterThanOrEqual(getHiddenBaseHeightMm(DEFAULT_TOLERANCES) - 0.15);
    res.baseGeometry.dispose();
    res.capGeometry.dispose();
  });

  it('converts sample external mesh in split compact mode with solid cap', () => {
    const source = createSampleExternalMesh();
    const cfg: Mesh3DConfig = {
      ...baseMeshConfig,
      switchStyle: 'compact',
    };
    const summary = computeMeshTransformSummary(source, cfg, DEFAULT_TOLERANCES);
    expect(summary.lowerHeightMm).toBeGreaterThanOrEqual(getBaseHeightMm(DEFAULT_TOLERANCES) - 0.15);

    const res = convertExternalMeshToClicker(source, cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    source.dispose();
    assertValidClickerResult(res);
    expect(res.colorLayers).toHaveLength(1);
    res.baseGeometry.dispose();
    res.capGeometry.dispose();
  });

  it('places crown keyring vertically on cap top instead of base', () => {
    const source = createSampleExternalMesh();
    const crownKeyring = { ...DEFAULT_KEYRING, enabled: true, position: 'crown' as const };
    const noKeyring = { ...DEFAULT_KEYRING, enabled: false };

    const withCrown = convertExternalMeshToClicker(source, baseMeshConfig, DEFAULT_TOLERANCES, crownKeyring);
    const withoutRing = convertExternalMeshToClicker(source, baseMeshConfig, DEFAULT_TOLERANCES, noKeyring);
    source.dispose();

    assertValidClickerResult(withCrown);
    withCrown.baseGeometry.computeBoundingBox();
    withoutRing.baseGeometry.computeBoundingBox();
    withCrown.capGeometry.computeBoundingBox();
    withoutRing.capGeometry.computeBoundingBox();

    // La base no debe crecer lateralmente con argolla 'crown'
    expect(withCrown.baseGeometry.boundingBox!.max.y).toBeCloseTo(withoutRing.baseGeometry.boundingBox!.max.y, 1);
    // La tapa sí debe crecer hacia +Z por la argolla en la coronilla
    expect(withCrown.capGeometry.boundingBox!.max.z).toBeGreaterThan(
      withoutRing.capGeometry.boundingBox!.max.z + 4.0
    );

    withCrown.baseGeometry.dispose();
    withCrown.capGeometry.dispose();
    withoutRing.baseGeometry.dispose();
    withoutRing.capGeometry.dispose();
  });

  it('converts sample external mesh in cap-only mode', () => {
    const source = createSampleExternalMesh();
    const cfg: Mesh3DConfig = {
      ...baseMeshConfig,
      convertMode: 'cap-only',
      cutRatio: 0.45,
      rotateZDeg: 15,
      baseColorHex: '#1e293b',
      capColorHex: '#f59e0b',
    };

    const res = convertExternalMeshToClicker(source, cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    source.dispose();
    assertValidClickerResult(res);
    res.baseGeometry.dispose();
    res.capGeometry.dispose();
  });

  it('centers asymmetric mesh with long tail on torso centroid and auto-scales cleanly to MX switch', () => {
    // Torso denso centrado en (0, 0) radio 8 mm + cola larga delgada saliendo hacia +X (hasta +34 mm)
    const torso = new THREE.CylinderGeometry(8, 8, 22, 32, 8);
    torso.rotateX(Math.PI / 2);
    torso.translate(0, 0, 11);

    const tail = new THREE.CylinderGeometry(1.4, 2.2, 26, 8, 1);
    tail.rotateZ(Math.PI / 2);
    tail.translate(21, 0, 10);

    const asymmetric = mergeGeometriesClean([torso, tail]);
    torso.dispose();
    tail.dispose();

    const cfg: Mesh3DConfig = {
      ...baseMeshConfig,
      yUpToZUp: false,
      autoScaleToSwitch: true,
      cutRatio: 0.5,
      addReinforcementPedestal: false,
    };

    const summary = computeMeshTransformSummary(asymmetric, cfg, DEFAULT_TOLERANCES);
    const minSwitchSpan = DEFAULT_TOLERANCES.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM + 4.4;

    // El centro del bounding box estaría en X ≈ +13 mm por la cola;
    // el centroide por mediana en la banda de corte debe quedarse en el torso (cerca de 0).
    expect(Math.abs(summary.centroidXYMm[0])).toBeLessThan(2.5);
    expect(Math.abs(summary.centroidXYMm[1])).toBeLessThan(1.5);

    // Auto-escala cubre ancho/fondo del switch MX y alturas mínimas de base oculta y tapa
    expect(summary.sectionWidthMm).toBeGreaterThanOrEqual(minSwitchSpan - 0.15);
    expect(summary.sectionDepthMm).toBeGreaterThanOrEqual(minSwitchSpan - 0.15);
    expect(summary.lowerHeightMm).toBeGreaterThanOrEqual(getHiddenBaseHeightMm(DEFAULT_TOLERANCES) - 0.15);
    expect(summary.upperHeightMm).toBeGreaterThanOrEqual(DEFAULT_TOLERANCES.stemDepthMm + 2.5 - 0.15);
    expect(summary.meetsSwitchRequirements).toBe(true);

    const res = convertExternalMeshToClicker(asymmetric, cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    assertValidClickerResult(res);
    // Sin pedestal ni bloques de refuerzo cuando la silueta ya cubre el switch
    expect(res.colorLayers).toHaveLength(1);
    expect(res.warnings).toHaveLength(0);

    res.baseGeometry.computeBoundingBox();
    expect(res.baseGeometry.boundingBox!.max.z).toBeCloseTo(summary.cutZMm, 1);

    asymmetric.dispose();
    res.baseGeometry.dispose();
    res.capGeometry.dispose();
  });

  it('trims rounded bottom flat at Z = 0 when flatBottomTrimMm > 0', () => {
    const sphere = new THREE.SphereGeometry(18, 28, 20);
    sphere.translate(0, 0, 18);

    const noKeyring = { ...DEFAULT_KEYRING, enabled: false };
    const baseCfg: Mesh3DConfig = {
      ...baseMeshConfig,
      yUpToZUp: false,
      autoScaleToSwitch: false,
      targetSizeMm: 36,
      cutRatio: 0.5,
      flatBottomTrimMm: 0,
      selfSupportingRoof: true,
    };
    const trimmedCfg: Mesh3DConfig = {
      ...baseCfg,
      flatBottomTrimMm: 2.0,
    };

    const untrimmedSummary = computeMeshTransformSummary(sphere, baseCfg, DEFAULT_TOLERANCES);
    const trimmedSummary = computeMeshTransformSummary(sphere, trimmedCfg, DEFAULT_TOLERANCES);
    expect(trimmedSummary.heightMm).toBeCloseTo(untrimmedSummary.heightMm - 2.0, 2);

    const trimmed = convertExternalMeshToClicker(sphere, trimmedCfg, DEFAULT_TOLERANCES, noKeyring);
    const untrimmed = convertExternalMeshToClicker(sphere, baseCfg, DEFAULT_TOLERANCES, noKeyring);
    sphere.dispose();

    assertValidClickerResult(trimmed);
    expect(trimmed.switchPositionsX).toEqual([0]);

    trimmed.baseGeometry.computeBoundingBox();
    trimmed.capGeometry.computeBoundingBox();
    untrimmed.baseGeometry.computeBoundingBox();
    untrimmed.capGeometry.computeBoundingBox();

    expect(trimmed.baseGeometry.boundingBox!.min.z).toBeCloseTo(0, 4);

    // Múltiples vértices planos sobre Z = 0 formando la tapa inferior recortada
    const pos = trimmed.baseGeometry.getAttribute('position');
    let groundVertices = 0;
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(pos.getZ(i)) < 1e-3) groundVertices++;
    }
    expect(groundVertices).toBeGreaterThanOrEqual(24);

    const trimmedTotalH =
      (trimmed.baseGeometry.boundingBox!.max.z - trimmed.baseGeometry.boundingBox!.min.z) +
      (trimmed.capGeometry.boundingBox!.max.z - trimmed.capGeometry.boundingBox!.min.z);
    const untrimmedTotalH =
      (untrimmed.baseGeometry.boundingBox!.max.z - untrimmed.baseGeometry.boundingBox!.min.z) +
      (untrimmed.capGeometry.boundingBox!.max.z - untrimmed.capGeometry.boundingBox!.min.z);
    expect(trimmedTotalH).toBeCloseTo(untrimmedTotalH - 2.0, 1);

    trimmed.baseGeometry.dispose();
    trimmed.capGeometry.dispose();
    untrimmed.baseGeometry.dispose();
    untrimmed.capGeometry.dispose();
  });

  it('preserves full upward-rising rear tail in baseGeometry when preserveProtrusions is enabled (Pikachu-like figure)', () => {
    // Cuerpo centrado en (0, 0) Z: 0..17, cabeza Z: 16..34 (radio 11.5 mm), cola conectada abajo y subiendo a Z = 27 mm
    const body = new THREE.CylinderGeometry(11.5, 12, 18, 28);
    body.rotateX(Math.PI / 2);
    body.translate(0, 0, 9);

    const head = new THREE.SphereGeometry(11.2, 28, 20);
    head.translate(0, 0, 23);

    const tailRoot = new THREE.BoxGeometry(10, 6, 6);
    tailRoot.translate(12, 0, 11);

    const tailShaft = new THREE.BoxGeometry(6.5, 6.5, 18);
    tailShaft.translate(16.25, 0, 18);

    const torsoAndHead = csgUnion(body, head);
    const withRoot = csgUnion(torsoAndHead, tailRoot);
    const pikachu = csgUnion(withRoot, tailShaft);
    body.dispose();
    head.dispose();
    tailRoot.dispose();
    tailShaft.dispose();
    torsoAndHead.dispose();
    withRoot.dispose();

    const noKeyring = { ...DEFAULT_KEYRING, enabled: false };
    const cfgKeep: Mesh3DConfig = {
      ...baseMeshConfig,
      yUpToZUp: false,
      autoScaleToSwitch: false,
      targetSizeMm: 32,
      cutRatio: 0.5,
      preserveProtrusions: true,
    };
    const cfgDrop: Mesh3DConfig = {
      ...cfgKeep,
      preserveProtrusions: false,
    };

    const summary = computeMeshTransformSummary(pikachu, cfgKeep, DEFAULT_TOLERANCES);
    const kept = convertExternalMeshToClicker(pikachu, cfgKeep, DEFAULT_TOLERANCES, noKeyring);
    const dropped = convertExternalMeshToClicker(pikachu, cfgDrop, DEFAULT_TOLERANCES, noKeyring);
    pikachu.dispose();

    assertValidClickerResult(kept);
    expect(checkIntegrity(kept.baseGeometry)).toEqual(CLEAN_MESH);
    expect(checkIntegrity(kept.capGeometry)).toEqual(CLEAN_MESH);

    kept.baseGeometry.computeBoundingBox();
    dropped.baseGeometry.computeBoundingBox();

    // La cola completa sube muy por encima de cutZ dentro de la base (no queda mocha)
    expect(kept.baseGeometry.boundingBox!.max.z).toBeGreaterThan(summary.cutZMm + 6);
    expect(dropped.baseGeometry.boundingBox!.max.z).toBeCloseTo(summary.cutZMm, 1);

    // La tapa conserva 1 solo componente conexo (sin punta de cola flotante)
    const capParts = splitConnectedComponents(kept.capGeometry);
    expect(capParts).toHaveLength(1);
    capParts.forEach((p) => p.dispose());

    // Volumen total intacto (sin perder el bloque superior de la cola)
    const keptVol = computeMeshVolumeMm3(kept.baseGeometry) + computeMeshVolumeMm3(kept.capGeometry);
    const droppedVol = computeMeshVolumeMm3(dropped.baseGeometry) + computeMeshVolumeMm3(dropped.capGeometry);
    expect(keptVol - droppedVol).toBeGreaterThan(300);

    // Sin aviso falso de "fragmentos sueltos" cuando todo se reasigna
    expect(kept.warnings.join(' ')).not.toContain('fragmentos sueltos');
    expect(kept.warnings.join(' ')).not.toContain('fragmentos flotantes');

    // plateDepthMm compensa la cola alta para que el switch MX siga sentado en el plano de corte
    expect(kept.baseGeometry.boundingBox!.max.z - (kept.plateDepthMm ?? 0)).toBeLessThan(summary.cutZMm);

    kept.baseGeometry.dispose();
    kept.capGeometry.dispose();
    dropped.baseGeometry.dispose();
    dropped.capGeometry.dispose();
  });

  it('trims close tail for 0.4 mm XY clearance against descending cap without losing 4 mm travel', () => {
    const body = new THREE.CylinderGeometry(11.5, 12, 18, 28);
    body.rotateX(Math.PI / 2);
    body.translate(0, 0, 9);

    const head = new THREE.CylinderGeometry(11.0, 11.0, 17, 28);
    head.rotateX(Math.PI / 2);
    head.translate(0, 0, 25.5);

    const tailRoot = new THREE.BoxGeometry(8, 6, 6);
    tailRoot.translate(11, 0, 11);

    // Muy pegada a la cabeza (solo 0.2 mm en X: 11.2 vs 11.0)
    const closeTail = new THREE.BoxGeometry(6, 6, 17);
    closeTail.translate(14.2, 0, 18.5);

    const a = csgUnion(body, head);
    const b = csgUnion(a, tailRoot);
    const figure = csgUnion(b, closeTail);
    body.dispose();
    head.dispose();
    tailRoot.dispose();
    closeTail.dispose();
    a.dispose();
    b.dispose();

    const noKeyring = { ...DEFAULT_KEYRING, enabled: false };
    const cfg: Mesh3DConfig = {
      ...baseMeshConfig,
      switchStyle: 'compact',
      yUpToZUp: false,
      autoScaleToSwitch: false,
      targetSizeMm: 30,
      cutRatio: 0.5,
      preserveProtrusions: true,
    };

    const summary = computeMeshTransformSummary(figure, cfg, DEFAULT_TOLERANCES);
    const res = convertExternalMeshToClicker(figure, cfg, DEFAULT_TOLERANCES, noKeyring);
    figure.dispose();

    assertValidClickerResult(res);
    expect(checkIntegrity(res.baseGeometry)).toEqual(CLEAN_MESH);
    expect(checkIntegrity(res.capGeometry)).toEqual(CLEAN_MESH);
    res.baseGeometry.computeBoundingBox();
    expect(res.baseGeometry.boundingBox!.max.z).toBeGreaterThan(summary.cutZMm + 4);

    // Verificar recorrido libre de 4.0 mm de la tapa bajando sobre la base+cola
    const baseProbe = new SolidProbe(res.baseGeometry);
    const capProbe = new SolidProbe(res.capGeometry);
    const travel = measureFreeTravelMm(capProbe, summary.cutZMm + 4.4, (x, y) => baseProbe.column(x, y), 18, 1.0);
    expect(travel.travelMm).toBeGreaterThanOrEqual(4.0);

    res.baseGeometry.dispose();
    res.capGeometry.dispose();
  });

  it('reattaches hanging upper appendage below cutZ symmetrically onto capGeometry', () => {
    const body = new THREE.CylinderGeometry(11.0, 11.5, 18, 28);
    body.rotateX(Math.PI / 2);
    body.translate(0, 0, 9);

    const head = new THREE.SphereGeometry(11.0, 28, 20);
    head.translate(0, 0, 24);

    // Oreja/apéndice que nace de la cabeza arriba y cuelga por debajo de cutZ = 17 hasta Z = 11
    const earArm = new THREE.BoxGeometry(8, 5, 5);
    earArm.translate(12, 0, 24);

    const hangingTip = new THREE.BoxGeometry(5.5, 5.5, 14);
    hangingTip.translate(16.0, 0, 18);

    const a = csgUnion(body, head);
    const b = csgUnion(a, earArm);
    const figure = csgUnion(b, hangingTip);
    body.dispose();
    head.dispose();
    earArm.dispose();
    hangingTip.dispose();
    a.dispose();
    b.dispose();

    const noKeyring = { ...DEFAULT_KEYRING, enabled: false };
    const cfgKeep: Mesh3DConfig = {
      ...baseMeshConfig,
      yUpToZUp: false,
      autoScaleToSwitch: false,
      targetSizeMm: 32,
      cutRatio: 0.5,
      preserveProtrusions: true,
    };
    const cfgDrop: Mesh3DConfig = {
      ...cfgKeep,
      preserveProtrusions: false,
    };

    const kept = convertExternalMeshToClicker(figure, cfgKeep, DEFAULT_TOLERANCES, noKeyring);
    const dropped = convertExternalMeshToClicker(figure, cfgDrop, DEFAULT_TOLERANCES, noKeyring);
    figure.dispose();

    assertValidClickerResult(kept);
    expect(checkIntegrity(kept.baseGeometry)).toEqual(CLEAN_MESH);
    expect(checkIntegrity(kept.capGeometry)).toEqual(CLEAN_MESH);

    kept.capGeometry.computeBoundingBox();
    dropped.capGeometry.computeBoundingBox();

    // La punta colgante quedó conservada en la tapa (aumenta su altura y volumen frente a descartarla)
    expect(kept.capGeometry.boundingBox!.max.z).toBeGreaterThan(dropped.capGeometry.boundingBox!.max.z + 3);
    expect(computeMeshVolumeMm3(kept.capGeometry)).toBeGreaterThan(computeMeshVolumeMm3(dropped.capGeometry) + 120);

    kept.baseGeometry.dispose();
    kept.capGeometry.dispose();
    dropped.baseGeometry.dispose();
    dropped.capGeometry.dispose();
  });
});
