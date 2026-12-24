import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYRING,
  DEFAULT_TOLERANCES,
  type Image25DConfig,
  type KeyringConfig,
  type Mesh3DConfig,
} from '../types/clicker';
import { firstLayerAbove } from '../cad/colorLayers';
import { sampleSurfaceZAtXY } from '../cad/mxGeometry';
import { exportGeometryToBinarySTL } from '../cad/stlExporter';
import { CLEAN_MESH, MESH_CONFIG, checkIntegrity, measureAssembly, templateConfigFor } from '../test/clickerAudit';
import { buildImage25DClickerFromGrid, createSampleHeightGrid } from './image25d';
import { computeMeshTransformSummary, convertExternalMeshToClicker, parseUploadedMeshFile } from './meshConverter';
import { INITIALS_CHARSET, filterInitials } from './templateCatalog';
import { TEMPLATE_CATALOG, VECTOR_FONT, buildTemplateClicker, sanitizeInitials } from './templates';

const IMAGE_CONFIG: Image25DConfig = {
  fileName: null,
  levels: 4,
  thresholdBias: 0,
  invertRelief: false,
  sizeMm: 30,
  resolution: 40,
  reliefHeightMm: 1.6,
  baseColorHex: '#000000',
  layerColors: ['#111111', '#222222', '#333333', '#444444'],
};

function convert(
  source: THREE.BufferGeometry,
  overrides: Partial<Mesh3DConfig> = {},
  keyring: KeyringConfig = DEFAULT_KEYRING,
) {
  return convertExternalMeshToClicker(source, { ...MESH_CONFIG, ...overrides }, DEFAULT_TOLERANCES, keyring);
}

function sizeOf(geometry: THREE.BufferGeometry): THREE.Vector3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!.getSize(new THREE.Vector3());
}

describe('iniciales', () => {
  it('la lista de caracteres admitidos es exactamente la de la fuente', () => {
    expect([...INITIALS_CHARSET].sort()).toEqual(Object.keys(VECTOR_FONT).sort());
  });

  it('limpia tildes, conserva la Ñ y descarta lo que no se puede imprimir', () => {
    expect(filterInitials('áñü')).toBe('AÑU');
    expect(filterInitials('n\u0303')).toBe('Ñ'); // N + tilde combinada, como la escribe macOS
    expect(filterInitials('😀 @#')).toBe('');
    expect(sanitizeInitials('')).toBe('CF');
    expect(sanitizeInitials('   ')).toBe('CF');
    expect(sanitizeInitials('clicker')).toBe('CLI');
  });

  it.each(['', ' ', 'Ñ', 'áé!', '???', 'W&M', '😀', 'I', '8Q0'])('el texto %j da una pieza imprimible', (text) => {
    const meta = TEMPLATE_CATALOG.find((t) => t.id === 'custom-initials')!;
    const result = buildTemplateClicker(
      templateConfigFor(meta, { initialsText: text }),
      DEFAULT_TOLERANCES,
      DEFAULT_KEYRING,
    );
    expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
  });
});

describe('capas de pausa M600', () => {
  it('la pausa cae en la primera capa del color nuevo', () => {
    // OrcaSlicer pausa al PRINCIPIO de la capa: Z = 8.0 a 0.2 mm es la 41, no la 40
    expect(firstLayerAbove(8.0, 0.2)).toBe(41);
    expect(firstLayerAbove(8.8, 0.2)).toBe(45);
    expect(firstLayerAbove(0, 0.2)).toBe(1);
    expect(firstLayerAbove(2.4, 0.12)).toBe(21);
    expect(firstLayerAbove(8.4, 0.28)).toBe(31);
  });

  it.each([0.12, 0.16, 0.2, 0.28])('con capas de %f mm cada color ocupa capas completas', (layerHeightMm) => {
    const tolerances = { ...DEFAULT_TOLERANCES, layerHeightMm };
    const results = [
      ...TEMPLATE_CATALOG.map((meta) => buildTemplateClicker(templateConfigFor(meta), tolerances, DEFAULT_KEYRING)),
      ...([2, 3, 4] as const).flatMap((levels) =>
        [false, true].map((invertRelief) =>
          buildImage25DClickerFromGrid(
            createSampleHeightGrid(40, 40),
            { ...IMAGE_CONFIG, levels, invertRelief },
            tolerances,
            DEFAULT_KEYRING,
          ),
        ),
      ),
    ];
    for (const { colorLayers, capGeometry } of results) {
      expect(colorLayers.length).toBeGreaterThan(1);
      for (const layer of colorLayers.slice(1)) {
        const layers = layer.zStartMm / layerHeightMm;
        expect(layers).toBeCloseTo(Math.round(layers), 2);
        expect(layer.pauseLayerNumber).toBe(Math.round(layers) + 1);
      }
      // La última banda termina donde termina la pieza
      expect(colorLayers.at(-1)!.zEndMm).toBeCloseTo(sizeOf(capGeometry).z, 2);
    }
  });
});

describe('imagen 2.5D', () => {
  it('cada nivel tiene su banda y su color, también invertida', () => {
    for (const levels of [2, 3, 4] as const) {
      for (const invertRelief of [false, true]) {
        const { colorLayers } = buildImage25DClickerFromGrid(
          createSampleHeightGrid(40, 40),
          { ...IMAGE_CONFIG, levels, invertRelief },
          DEFAULT_TOLERANCES,
          DEFAULT_KEYRING,
        );
        expect(colorLayers.map((l) => l.slot)).toEqual(
          Array.from({ length: levels }, (_, i) => `level-${i}`),
        );
        expect(colorLayers.map((l) => l.colorHex)).toEqual(IMAGE_CONFIG.layerColors.slice(0, levels));
      }
    }
  });

  it('una imagen de un solo tono avisa en vez de fallar', () => {
    for (const value of [0, 1]) {
      const data = new Float32Array(24 * 24).fill(value);
      const result = buildImage25DClickerFromGrid(
        { width: 24, height: 24, data },
        IMAGE_CONFIG,
        DEFAULT_TOLERANCES,
        DEFAULT_KEYRING,
      );
      expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
    }
  });

  it('no revienta con la imagen más ruidosa a la resolución máxima', () => {
    let seed = 7;
    const data = new Float32Array(96 * 96).map(() => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    });
    const result = buildImage25DClickerFromGrid(
      { width: 96, height: 96, data },
      { ...IMAGE_CONFIG, resolution: 96 },
      DEFAULT_TOLERANCES,
      DEFAULT_KEYRING,
    );
    expect(checkIntegrity(result.baseGeometry)).toEqual(CLEAN_MESH);
    const cap = checkIntegrity(result.capGeometry);
    expect({ ...cap, openEdges: 0 }).toEqual(CLEAN_MESH);
    expect(cap.openEdges).toBe(0);
  });
});

describe('modelos externos fuera de lo común', () => {
  const body = (scale = 1): THREE.BufferGeometry => new THREE.SphereGeometry(15 * scale, 48, 32);

  it.each([
    ['diminuto (0.03 mm)', 0.001],
    ['en metros', 0.0015],
    ['pequeño (3 mm)', 0.1],
    ['enorme (6 m)', 200],
  ])('un modelo %s se ajusta al switch', (_name, scale) => {
    const result = convert(body(scale));
    expect(checkIntegrity(result.baseGeometry)).toEqual(CLEAN_MESH);
    expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
    const size = sizeOf(result.baseGeometry);
    expect(Math.max(size.x, size.y)).toBeGreaterThan(20);
    expect(Math.max(size.x, size.y)).toBeLessThan(80);
    expect(result.warnings).toEqual([]);
  });

  it('una figura asimétrica con cola pone el switch en el torso, no en el centro de la caja', () => {
    const torso = new THREE.SphereGeometry(16, 40, 28).toNonIndexed();
    const tail = new THREE.CylinderGeometry(2, 3, 46, 16).rotateZ(Math.PI / 2).translate(34, 0, -8).toNonIndexed();
    const pos = [torso, tail].map((g) => g.getAttribute('position').array as Float32Array);
    const joined = new THREE.BufferGeometry();
    joined.setAttribute('position', new THREE.BufferAttribute(Float32Array.from([...pos[0], ...pos[1]]), 3));
    const result = convert(joined, { yUpToZUp: false });
    expect(result.warnings).toEqual([]);
    const report = measureAssembly(result);
    expect(report.travelVsBaseMm).toBeGreaterThan(4);
    expect(report.baseWallMm).toBeGreaterThanOrEqual(0.85);
    result.baseGeometry.computeBoundingBox();
    const { min, max } = result.baseGeometry.boundingBox!;
    expect(max.x + min.x).toBeGreaterThan(10); // la cola queda a un lado
  });

  it('Y-up y tumbado: el conmutador endereza el modelo', () => {
    // Prisma de 30 (X) × 50 (Y, su alto) × 26 (Z)
    const standing = new THREE.BoxGeometry(30, 50, 26, 4, 4, 4);
    const upright = computeMeshTransformSummary(standing, { ...MESH_CONFIG, yUpToZUp: true }, DEFAULT_TOLERANCES);
    const lying = computeMeshTransformSummary(standing, { ...MESH_CONFIG, yUpToZUp: false }, DEFAULT_TOLERANCES);
    expect(upright.heightMm / upright.scaleFactor).toBeCloseTo(50, 1);
    expect(lying.heightMm / lying.scaleFactor).toBeCloseTo(26, 1);
  });

  it('la argolla crown queda fundida a la superficie con cualquier desplazamiento', () => {
    for (const [offsetXMm, offsetYMm, offsetZMm] of [[0, 0, 0], [6, 0, 0], [-5, 4, 1], [0, -6, -1]]) {
      const keyring: KeyringConfig = { ...DEFAULT_KEYRING, position: 'crown', offsetXMm, offsetYMm, offsetZMm };
      const plain = convert(body(), {}, { ...DEFAULT_KEYRING, enabled: false });
      const result = convert(body(), {}, keyring);
      expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
      const surface = sampleSurfaceZAtXY(plain.capGeometry, offsetXMm, offsetYMm);
      const top = sizeOf(result.capGeometry).z;
      const ringOuter = keyring.innerDiameterMm + 2 * keyring.wallThicknessMm;
      // Asoma casi entero, pero hundido lo justo para soldarse
      expect(top).toBeGreaterThan(surface + ringOuter * 0.5);
      expect(top).toBeLessThan(surface + ringOuter + offsetZMm);
    }
  });

  it('una figura que no puede alojar el switch lo dice', () => {
    const flat = new THREE.BoxGeometry(30, 12, 60); // una tabla: 8.8 mm de fondo a 22 mm de ancho
    const result = convert(flat, { autoScaleToSwitch: false, targetSizeMm: 22, yUpToZUp: false });
    expect(result.warnings.join(' ')).toMatch(/no cabe/);
  });
});

describe('lectura de archivos', () => {
  const file = (data: BlobPart, name: string): File => new File([data], name);

  it('lee STL binario y ASCII', async () => {
    const box = new THREE.BoxGeometry(10, 20, 30);
    const binary = await parseUploadedMeshFile(file(exportGeometryToBinarySTL(box), 'caja.stl'));
    expect(sizeOf(binary).toArray()).toEqual([10, 20, 30]);

    const ascii = [
      'solid t',
      ...[[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]].map((face) => {
        const v = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]];
        return `facet normal 0 0 0\nouter loop\n${face.map((i) => `vertex ${v[i].join(' ')}`).join('\n')}\nendloop\nendfacet`;
      }),
      'endsolid t',
    ].join('\n');
    expect(sizeOf(await parseUploadedMeshFile(file(ascii, 'T.STL'))).toArray()).toEqual([10, 10, 10]);
  });

  /** GLB mínimo con una esfera, en metros, dentro de un nodo con la escala indicada. */
  function glb(scale: [number, number, number]): ArrayBuffer {
    const sphere = new THREE.SphereGeometry(0.02, 24, 16).toNonIndexed();
    const pos = sphere.getAttribute('position').array as Float32Array;
    const json = JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, scale }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      buffers: [{ byteLength: pos.byteLength }],
      bufferViews: [{ buffer: 0, byteLength: pos.byteLength }],
      accessors: [{
        bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3',
        min: [-0.02, -0.02, -0.02], max: [0.02, 0.02, 0.02],
      }],
    });
    const text = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4));
    const out = new ArrayBuffer(12 + 8 + text.length + 8 + pos.byteLength);
    const view = new DataView(out);
    [0x46546c67, 2, out.byteLength, text.length, 0x4e4f534a].forEach((n, i) => view.setUint32(i * 4, n, true));
    new Uint8Array(out, 20).set(text);
    view.setUint32(20 + text.length, pos.byteLength, true);
    view.setUint32(24 + text.length, 0x004e4942, true);
    new Uint8Array(out, 28 + text.length).set(new Uint8Array(pos.buffer, pos.byteOffset, pos.byteLength));
    return out;
  }

  it.each([[[1, 1, 1]], [[-1, 1, 1]]] as Array<[[number, number, number]]>)(
    'un GLB en metros con escala %j da un clicker cerrado y con normales hacia fuera',
    async (scale) => {
      const mesh = await parseUploadedMeshFile(file(glb(scale), 'figura.glb'));
      expect(checkIntegrity(mesh)).toMatchObject({ openEdges: 0, invertedShells: 0 });
      const result = convert(mesh);
      expect(checkIntegrity(result.baseGeometry)).toEqual(CLEAN_MESH);
      expect(checkIntegrity(result.capGeometry)).toEqual(CLEAN_MESH);
    },
  );

  it('explica qué falla en un archivo vacío o de otro formato', async () => {
    await expect(parseUploadedMeshFile(file('hola', 'x.obj'))).rejects.toThrow(/Formato no soportado/);
    await expect(parseUploadedMeshFile(file(new ArrayBuffer(84), 'vacio.stl'))).rejects.toThrow(/vacio\.stl/);
    await expect(parseUploadedMeshFile(file('no es glb', 'roto.glb'))).rejects.toThrow(/roto\.glb.*dañado/);
  });
});
