import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYRING,
  DEFAULT_TOLERANCES,
  type Image25DConfig,
  type Mesh3DConfig,
  type TemplateConfig,
} from '../types/clicker';
import { validateGeometry } from '../cad/csgOps';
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
      pauseLayerNumber: 40,
    });
    expect(layers[2]).toMatchObject({
      layerIndex: 2,
      zStartMm: 8.8,
      zEndMm: 9.4,
      pauseLayerNumber: 44,
    });
  });

  it('builds valid geometries for all 8 templates', () => {
    for (const meta of TEMPLATE_CATALOG) {
      const cfg: TemplateConfig = {
        templateId: meta.id,
        scaleMm: meta.defaultScaleMm,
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
      res.baseGeometry.dispose();
      res.capGeometry.dispose();
    }
  });

  it('supports custom-initials with 1, 2, and 3 characters', () => {
    for (const sample of ['A', 'MX', 'DF3']) {
      const cfg: TemplateConfig = {
        templateId: 'custom-initials',
        scaleMm: 34,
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
  it('converts sample external mesh in split mode', () => {
    const source = createSampleExternalMesh();
    const cfg: Mesh3DConfig = {
      fileName: 'demo.glb',
      targetSizeMm: 34,
      convertMode: 'split',
      cutRatio: 0.48,
      rotateZDeg: 0,
      yUpToZUp: true,
      baseColorHex: '#334155',
      capColorHex: '#38bdf8',
    };

    const res = convertExternalMeshToClicker(source, cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    source.dispose();
    assertValidClickerResult(res);
    res.baseGeometry.dispose();
    res.capGeometry.dispose();
  });

  it('converts sample external mesh in cap-only mode', () => {
    const source = createSampleExternalMesh();
    const cfg: Mesh3DConfig = {
      fileName: 'demo.glb',
      targetSizeMm: 34,
      convertMode: 'cap-only',
      cutRatio: 0.45,
      rotateZDeg: 15,
      yUpToZUp: true,
      baseColorHex: '#1e293b',
      capColorHex: '#f59e0b',
    };

    const res = convertExternalMeshToClicker(source, cfg, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    source.dispose();
    assertValidClickerResult(res);
    res.baseGeometry.dispose();
    res.capGeometry.dispose();
  });
});
