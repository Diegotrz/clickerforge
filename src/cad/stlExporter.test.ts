import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYRING, DEFAULT_TOLERANCES, type ClickerBuildResult } from '../types/clicker';
import { buildImage25DClickerFromGrid, createSampleHeightGrid } from '../generators/image25d';
import { convertExternalMeshToClicker, createSampleExternalMesh } from '../generators/meshConverter';
import { TEMPLATE_CATALOG, buildTemplateClicker } from '../generators/templates';
import { MESH_CONFIG, templateConfigFor } from '../test/clickerAudit';
import { computeMeshVolumeMm3, getGeometryTriangleCount } from './geometryOps';
import { TOLERANCE_TEST_MINUTES, estimateMinutesK1Max } from './printMetrics';
import { exportClickerZipPack } from './stlExporter';
import { buildToleranceTestPack } from './toleranceTest';

/** Lee un STL binario como lo haría el laminador y comprueba cada campo. */
function readStl(bytes: Uint8Array): { triangles: number; volumeMm3: number; minZ: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = String.fromCharCode(...bytes.subarray(0, 80));
  expect(header).toMatch(/^[\x20-\x7e]{80}$/);
  // Un header que empieza por "solid" hace que algunos programas lo lean como ASCII
  expect(header.toLowerCase().startsWith('solid')).toBe(false);
  const triangles = view.getUint32(80, true);
  expect(bytes.byteLength).toBe(84 + 50 * triangles);

  let volume = 0;
  let minZ = Infinity;
  let badNormals = 0;
  for (let t = 0; t < triangles; t++) {
    const f = Array.from({ length: 12 }, (_, i) => view.getFloat32(84 + t * 50 + i * 4, true));
    const [nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz] = f;
    const gx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const gy = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const gz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (!f.every(Number.isFinite) || Math.abs(Math.hypot(nx, ny, nz) - 1) > 1e-4) badNormals++;
    else if (nx * gx + ny * gy + nz * gz <= 0) badNormals++;
    volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    minZ = Math.min(minZ, az, bz, cz);
  }
  expect(badNormals).toBe(0);
  return { triangles, volumeMm3: volume, minZ };
}

const CASES: Array<[string, () => ClickerBuildResult]> = [
  ...TEMPLATE_CATALOG.map(
    (meta): [string, () => ClickerBuildResult] => [
      `plantilla ${meta.id}`,
      () => buildTemplateClicker(templateConfigFor(meta), DEFAULT_TOLERANCES, DEFAULT_KEYRING),
    ],
  ),
  [
    'imagen de 4 niveles',
    () =>
      buildImage25DClickerFromGrid(
        createSampleHeightGrid(40, 40),
        {
          fileName: null, levels: 4, thresholdBias: 0, invertRelief: true, sizeMm: 30, resolution: 40,
          reliefHeightMm: 1.6, baseColorHex: '#000000',
          layerColors: ['#111111', '#222222', '#333333', '#444444'],
        },
        DEFAULT_TOLERANCES,
        DEFAULT_KEYRING,
      ),
  ],
  [
    'figura 3D con argolla crown',
    () =>
      convertExternalMeshToClicker(createSampleExternalMesh(), MESH_CONFIG, DEFAULT_TOLERANCES, {
        ...DEFAULT_KEYRING,
        position: 'crown',
      }),
  ],
];

describe('clicker_pack.zip', () => {
  it.each(CASES)('%s: STL binarios válidos e instrucciones coherentes', async (_name, build) => {
    const result = build();
    const pack = await JSZip.loadAsync(
      await (await exportClickerZipPack('Ñandú / prueba', result, DEFAULT_TOLERANCES)).arrayBuffer(),
    );
    expect(Object.keys(pack.files).sort()).toEqual(['base.stl', 'instrucciones_orcaslicer.txt', 'tapa.stl']);

    for (const [name, geometry] of [['base.stl', result.baseGeometry], ['tapa.stl', result.capGeometry]] as const) {
      const stl = readStl(await pack.file(name)!.async('uint8array'));
      expect(stl.triangles).toBe(getGeometryTriangleCount(geometry));
      expect(stl.volumeMm3).toBeGreaterThan(0);
      expect(stl.volumeMm3).toBeCloseTo(computeMeshVolumeMm3(geometry), 0);
      expect(Math.abs(stl.minZ)).toBeLessThan(1e-3);
    }

    // Una línea de pausa por cambio de color, con la capa, la altura y el color de `colorLayers`
    const text = await pack.file('instrucciones_orcaslicer.txt')!.async('string');
    const pauses = [...text.matchAll(/Pausa M600 en Capa (\d+) \(Z = ([\d.]+) mm\): cambiar a .+ \((#\w+)\)/g)];
    expect(pauses.map(([, layer, z, color]) => [Number(layer), Number(z), color])).toEqual(
      result.colorLayers.slice(1).map((l) => [l.pauseLayerNumber, Number(l.zStartMm.toFixed(2)), l.colorHex]),
    );
  });
});

describe('test de tolerancia', () => {
  it('tarda lo que anuncia el botón y deja sitio para probar el switch', () => {
    const pack = buildToleranceTestPack(DEFAULT_TOLERANCES);
    const minutes = estimateMinutesK1Max(computeMeshVolumeMm3(pack.combinedGeometry) / 1000, 0.45);
    expect(Math.abs(minutes - TOLERANCE_TEST_MINUTES)).toBeLessThanOrEqual(1);
  });
});
