import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYRING, DEFAULT_TOLERANCES, type KeyringPosition, type Mesh3DConfig } from '../types/clicker';
import { buildImage25DClickerFromGrid, createSampleHeightGrid } from '../generators/image25d';
import { convertExternalMeshToClicker, createSampleExternalMesh } from '../generators/meshConverter';
import { TEMPLATE_CATALOG, buildTemplateClicker } from '../generators/templates';
import { CLEAN_MESH, MESH_CONFIG, checkIntegrity, floatingColumns, templateConfigFor } from '../test/clickerAudit';
import { getFigureSource } from './figureSource';
import {
  csgSubtract,
  csgUnion,
  geometryFromPositions,
  mergeGeometriesClean,
  normalizeGeometryForCSG,
  positionsOf,
  removeFloatingIslands,
  validateGeometry,
} from './csgOps';
import { auditMeshTopology } from './meshAudit';
import { cleanSoup, sealTJunctions } from './meshClean';
import { flipWinding, splitShells } from './meshShells';
import { capSection, sliceShell } from './planeSlice';

const KEYRINGS: KeyringPosition[] = ['top', 'left', 'right', 'corner', 'crown'];

describe('STL cerrados, con normales hacia fuera y apoyados en Z = 0', () => {
  it.each(TEMPLATE_CATALOG.map((meta) => [meta.id, meta] as const))('plantilla %s', (_id, meta) => {
    for (const position of ['top', 'crown'] as const) {
      const keyring = { ...DEFAULT_KEYRING, position };
      const result = buildTemplateClicker(templateConfigFor(meta), DEFAULT_TOLERANCES, keyring);
      expect(checkIntegrity(result.baseGeometry)).toEqual(CLEAN_MESH);
      expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
      expect(result.warnings).toEqual([]);
    }
  });

  it.each([2, 3, 4] as const)('imagen 2.5D de %i niveles, normal e invertida', (levels) => {
    for (const invertRelief of [false, true]) {
      const result = buildImage25DClickerFromGrid(
        createSampleHeightGrid(40, 40),
        {
          fileName: null,
          levels,
          thresholdBias: 0,
          invertRelief,
          sizeMm: 30,
          resolution: 40,
          reliefHeightMm: 1.6,
          baseColorHex: '#000000',
          layerColors: ['#111111', '#222222', '#333333', '#444444'],
        },
        DEFAULT_TOLERANCES,
        DEFAULT_KEYRING,
      );
      expect(checkIntegrity(result.baseGeometry)).toEqual(CLEAN_MESH);
      expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
      expect(floatingColumns(result.capGeometry)).toBe(0);
    }
  });

  const figure = createSampleExternalMesh();
  const variants: Array<[string, Partial<Mesh3DConfig>]> = [
    ['oculto', {}],
    ['compacto', { switchStyle: 'compact' }],
    ['solo tapa', { convertMode: 'cap-only' }],
    ['con pedestal', { addReinforcementPedestal: true }],
  ];
  it.each(variants)('figura 3D %s con cada posición de argolla', (_name, overrides) => {
    for (const position of KEYRINGS) {
      const result = convertExternalMeshToClicker(figure, { ...MESH_CONFIG, ...overrides }, DEFAULT_TOLERANCES, {
        ...DEFAULT_KEYRING,
        position,
      });
      expect(checkIntegrity(result.baseGeometry)).toEqual(CLEAN_MESH);
      expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
    }
  });

  it('figura 3D a cualquier altura de corte y giro', () => {
    for (const switchStyle of ['hidden', 'compact'] as const) {
      for (const cutRatio of [0.3, 0.4, 0.55, 0.65]) {
        for (const rotateZDeg of [0, 37]) {
          const config = { ...MESH_CONFIG, switchStyle, cutRatio, rotateZDeg };
          const result = convertExternalMeshToClicker(figure, config, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
          expect(checkIntegrity(result.baseGeometry)).toEqual(CLEAN_MESH);
          expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
        }
      }
    }
  });
});

describe('detalles en relieve', () => {
  it.each(TEMPLATE_CATALOG.map((meta) => [meta.id, meta] as const))('%s no deja nada flotando', (_id, meta) => {
    // El texto y los brillos nacían ~0.6 mm por encima de la tapa, sin nada debajo
    const result = buildTemplateClicker(templateConfigFor(meta), DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    checkIntegrity(result.capGeometry);
    expect(floatingColumns(result.capGeometry, 0.7)).toBe(0);
  });
});

describe('operaciones booleanas', () => {
  it('unión y resta de sólidos curvos salen cerradas y con el volumen correcto', () => {
    const a = new THREE.SphereGeometry(10, 40, 28);
    const b = new THREE.CylinderGeometry(4, 4, 40, 36).rotateX(0.4);
    const union = csgUnion(a, b);
    const cut = csgSubtract(a, b);
    for (const g of [union, cut]) {
      const report = auditMeshTopology(g);
      expect(report.openEdges).toBe(0);
      expect(report.degenerateTriangles).toBe(0);
    }
    const volume = (g: THREE.BufferGeometry): number => auditMeshTopology(g).volumeMm3;
    expect(volume(union) - volume(cut)).toBeCloseTo(volume(b), 0);
  });

  it('sealTJunctions cierra una arista partida solo por un lado', () => {
    // Dos caras que comparten la arista (0,0)-(2,0); una de ellas la tiene partida en (1,0)
    const soup = Float32Array.from([
      0, 0, 0, 2, 0, 0, 1, 1, 0,
      1, 0, 0, 0, 0, 0, 1, -1, 0,
      2, 0, 0, 1, 0, 0, 1, -1, 0,
    ]);
    const border = (pos: Float32Array): number => auditMeshTopology(geometryFromPositions(pos)).openEdges;
    expect(border(soup)).toBe(7);
    expect(border(sealTJunctions(soup))).toBe(4);
  });

  it('cleanSoup quita agujas y pliegues sin abrir la malla', () => {
    // Tetraedro con una cara partida por un vértice a 1e-7 mm de la arista
    const [a, b, c, d] = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]];
    const m = [5, 1e-7, 0];
    const soup = Float32Array.from([
      ...a, ...c, ...m, ...m, ...c, ...b, ...a, ...m, ...b,
      ...a, ...b, ...d, ...b, ...c, ...d, ...c, ...a, ...d,
    ]);
    const report = auditMeshTopology(geometryFromPositions(cleanSoup(soup)));
    expect(report.openEdges).toBe(0);
    expect(report.degenerateTriangles).toBe(0);
    expect(report.volumeMm3).toBeCloseTo(1000 / 6, 2);
  });
});

describe('corte plano', () => {
  it('conserva el volumen y cierra ambas mitades, también en una malla que se cruza a sí misma', () => {
    for (const geometry of [
      new THREE.SphereGeometry(12, 48, 32),
      new THREE.TorusKnotGeometry(10, 3, 120, 16),
      new THREE.TorusKnotGeometry(8, 5, 90, 14),
      new THREE.BoxGeometry(20, 20, 20),
    ]) {
      const [shell] = splitShells(positionsOf(normalizeGeometryForCSG(geometry)));
      for (const cutZ of [0, 1.37]) {
        const { lower, upper, contour } = sliceShell(shell, cutZ);
        const halves = [
          [lower, capSection(contour!, cutZ, true)!],
          [upper, capSection(contour!, cutZ, false)!],
        ].map(([side, cap]) => {
          const joined = new Float32Array(side.length + cap.length);
          joined.set(side);
          joined.set(cap, side.length);
          return auditMeshTopology(geometryFromPositions(cleanSoup(joined)));
        });
        for (const half of halves) expect(half.openEdges).toBe(0);
        const total = halves[0].volumeMm3 + halves[1].volumeMm3;
        expect(total / shell.volumeMm3).toBeCloseTo(1, 3);
      }
    }
  });
});

describe('islas', () => {
  it('conserva las partes que se solapan sin compartir vértices y descarta las sueltas', () => {
    // El filtro anterior solo miraba vértices compartidos y borraba orejas, hocico y cola
    const body = new THREE.SphereGeometry(10, 32, 24);
    const ear = new THREE.SphereGeometry(3, 16, 12).translate(8, 0, 8);
    const tip = new THREE.SphereGeometry(1.5, 12, 8).translate(9.6, 0, 11.2);
    const crumb = new THREE.SphereGeometry(1.5, 12, 8).translate(40, 0, 0);
    const kept = removeFloatingIslands(mergeGeometriesClean([body, ear, tip, crumb]));
    expect(auditMeshTopology(kept).shellVolumesMm3).toHaveLength(3);
    expect(new THREE.Box3().setFromBufferAttribute(kept.getAttribute('position') as THREE.BufferAttribute).max.x).toBeLessThan(12);
  });
});

describe('mallas de entrada problemáticas', () => {
  it('no pierde triángulos en un GLB exportado en metros', () => {
    const metres = new THREE.SphereGeometry(0.02, 200, 140);
    const count = validateGeometry(metres).triangleCount;
    const report = validateGeometry(normalizeGeometryForCSG(metres));
    expect(report.triangleCount).toBeGreaterThan(50_000);
    expect(report.triangleCount).toBeGreaterThanOrEqual(count);
  });

  it('endereza cáscaras espejadas y rellena huecos internos', () => {
    const outer = positionsOf(normalizeGeometryForCSG(new THREE.SphereGeometry(12, 40, 28)));
    const mirrored = outer.slice();
    flipWinding(mirrored);
    expect(getFigureSource(geometryFromPositions(mirrored)).shells[0].volumeMm3).toBeGreaterThan(0);

    const cavity = positionsOf(normalizeGeometryForCSG(new THREE.SphereGeometry(8, 32, 20)));
    flipWinding(cavity);
    const hollow = new Float32Array(outer.length + cavity.length);
    hollow.set(outer);
    hollow.set(cavity, outer.length);
    const source = getFigureSource(geometryFromPositions(hollow));
    expect(source.filledCavities).toBe(1);
    expect(source.shells).toHaveLength(1);
  });
});
