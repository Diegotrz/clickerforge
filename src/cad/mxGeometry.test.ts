import JSZip from 'jszip';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BATCH_PLATE,
  DEFAULT_KEYRING,
  DEFAULT_MAGNET,
  DEFAULT_TOLERANCES,
  computeSwitchPositionsX,
  type ClickerBuildResult,
  type ColorLayerSpec,
} from '../types/clicker';
import { CLEAN_MESH, checkIntegrity, measureAssembly } from '../test/clickerAudit';
import { buildBatchPlateGeometry, computeBatchPlateLayout } from './batchPlate';
import {
  computeMeshVolumeMm3,
  csgIntersect,
  csgSubtract,
  csgUnion,
  geometryFromPositions,
  mergeGeometriesClean,
  normalizeGeometryForCSG,
  removeFloatingIslands,
  splitConnectedComponents,
  validateGeometry,
} from './csgOps';
import { SolidProbe } from './meshAudit';
import {
  BASE_FLOOR_THICKNESS_MM,
  CAP_ROOF_THICKNESS_MM,
  HIDDEN_BASE_FLOOR_MM,
  applyMagnetPocketToBase,
  attachCrownKeyringIfNeeded,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  buildMxFigureCapFromOuterSolid,
  computeCrownKeyringTransform,
  createCrownKeyringGeometry,
  createKeyringGeometry,
  createBaseCavity,
  createMxStemPostGeometry,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
  getHiddenBaseHeightMm,
  getHiddenPocketDepthMm,
  getHiddenPocketSizeMm,
  sampleSurfaceZAtXY,
  type KeyringAnchors,
} from './mxGeometry';
import {
  estimatePrintMetrics,
  exportBatchPartSTL,
  exportClickerZipPack,
  exportGeometryToBinarySTL,
  generateOrcaSlicerInstructions,
} from './stlExporter';
import { buildToleranceTestPack } from './toleranceTest';

const BOX_ANCHORS: KeyringAnchors = {
  right: { inner: 12, outer: 12 },
  corner: { inner: 15.3, outer: 15.3 },
  top: { inner: 12, outer: 12 },
  left: { inner: 12, outer: 12 },
};

function getBounds(geometry: THREE.BufferGeometry) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const size = new THREE.Vector3();
  box.getSize(size);
  return { min: box.min, max: box.max, size };
}

describe('csgOps', () => {
  it('normaliza atributos con Float32Array, elimina extras/NaN y marca cache __csgNormalized', () => {
    const raw = new THREE.BoxGeometry(10, 10, 10);
    raw.setAttribute('color', new THREE.BufferAttribute(new Float32Array(raw.getAttribute('position').count * 3), 3));
    const norm = normalizeGeometryForCSG(raw);

    expect(norm.index).toBeNull();
    expect(Object.keys(norm.attributes).sort()).toEqual(['normal', 'position', 'uv']);
    expect(norm.getAttribute('position').array).toBeInstanceOf(Float32Array);
    expect(norm.getAttribute('normal').array).toBeInstanceOf(Float32Array);
    expect(norm.getAttribute('uv').array).toBeInstanceOf(Float32Array);
    expect(norm.userData.__csgNormalized).toBe(true);

    const check = validateGeometry(norm);
    expect(check.valid).toBe(true);
    expect(check.hasNaN).toBe(false);
    expect(check.triangleCount).toBe(12);

    // Fast-path cache returns independent cloned Float32Array buffers
    const normCached = normalizeGeometryForCSG(norm);
    expect(normCached.userData.__csgNormalized).toBe(true);
    expect(normCached.getAttribute('position').array).not.toBe(norm.getAttribute('position').array);
    expect(validateGeometry(normCached).triangleCount).toBe(12);

    // Filtrado de triángulos con NaN y degenerados
    const dirty = norm.clone();
    const dirtyPos = dirty.getAttribute('position').array as Float32Array;
    dirtyPos[0] = Number.NaN; // primer triángulo inválido
    // segundo triángulo degenerado (colineal)
    dirtyPos[9] = 0; dirtyPos[10] = 0; dirtyPos[11] = 0;
    dirtyPos[12] = 0; dirtyPos[13] = 0; dirtyPos[14] = 0;
    dirtyPos[15] = 0; dirtyPos[16] = 0; dirtyPos[17] = 0;
    dirty.userData.__csgNormalized = false;
    const cleaned = normalizeGeometryForCSG(dirty);
    expect(cleaned.userData.__csgNormalized).toBe(true);
    expect(validateGeometry(cleaned).hasNaN).toBe(false);
    expect(validateGeometry(cleaned).triangleCount).toBe(10);

    raw.dispose();
    norm.dispose();
    normCached.dispose();
    dirty.dispose();
    cleaned.dispose();
  });

  it('ejecuta unión, sustracción, intersección y merge limpio con volumen correcto', () => {
    const a = new THREE.BoxGeometry(10, 10, 10);
    const b = new THREE.BoxGeometry(10, 10, 10);
    b.translate(5, 0, 0);

    const u = csgUnion(a, b);
    const s = csgSubtract(a, b);
    const inter = csgIntersect(a, b);
    const merged = mergeGeometriesClean([a, b]);

    expect(computeMeshVolumeMm3(u)).toBeCloseTo(1500, 0);
    expect(computeMeshVolumeMm3(s)).toBeCloseTo(500, 0);
    expect(computeMeshVolumeMm3(inter)).toBeCloseTo(500, 0);
    expect(validateGeometry(merged).triangleCount).toBe(24);

    a.dispose();
    b.dispose();
    u.dispose();
    s.dispose();
    inter.dispose();
    merged.dispose();
  });

  it('removeFloatingIslands conserva únicamente el sólido principal y descarta fragmentos sueltos', () => {
    const main = new THREE.BoxGeometry(20, 20, 20);
    const speck1 = new THREE.BoxGeometry(2, 2, 2);
    speck1.translate(30, 0, 0);
    const speck2 = new THREE.BoxGeometry(1.5, 1.5, 1.5);
    speck2.translate(-28, 12, 5);

    const combined = mergeGeometriesClean([main, speck1, speck2]);
    expect(validateGeometry(combined).triangleCount).toBe(36);

    const cleaned = removeFloatingIslands(combined);
    expect(validateGeometry(cleaned).valid).toBe(true);
    expect(validateGeometry(cleaned).triangleCount).toBe(12);
    expect(computeMeshVolumeMm3(cleaned)).toBeCloseTo(8000, 0);

    main.dispose();
    speck1.dispose();
    speck2.dispose();
    combined.dispose();
    cleaned.dispose();
  });

  it('splitConnectedComponents separa islas y las ordena de mayor a menor volumen', () => {
    const medium = new THREE.BoxGeometry(8, 8, 8);
    medium.translate(20, 0, 0);
    const large = new THREE.BoxGeometry(12, 12, 12);
    const small = new THREE.BoxGeometry(4, 4, 4);
    small.translate(-20, 0, 0);

    const combined = mergeGeometriesClean([small, large, medium]);
    const parts = splitConnectedComponents(combined);

    expect(parts).toHaveLength(3);
    expect(computeMeshVolumeMm3(parts[0])).toBeCloseTo(1728, 0);
    expect(computeMeshVolumeMm3(parts[1])).toBeCloseTo(512, 0);
    expect(computeMeshVolumeMm3(parts[2])).toBeCloseTo(64, 0);

    medium.dispose();
    large.dispose();
    small.dispose();
    combined.dispose();
    parts.forEach((p) => p.dispose());
  });
});

describe('mxGeometry', () => {
  it('calcula alturas nominales MX exactas por defecto (estándar y oculto)', () => {
    expect(BASE_FLOOR_THICKNESS_MM).toBe(1.6);
    expect(CAP_ROOF_THICKNESS_MM).toBe(2.2);
    expect(HIDDEN_BASE_FLOOR_MM).toBe(1.4);
    expect(getHiddenPocketDepthMm()).toBeCloseTo(2.2, 6);
    // La brida real del switch mide 15.6 mm: el pozo anterior de 14.95 no la dejaba bajar
    expect(getHiddenPocketSizeMm(DEFAULT_TOLERANCES)).toBeCloseTo(16.1, 6);
    expect(getBaseHeightMm(DEFAULT_TOLERANCES)).toBeCloseTo(12.6, 4);
    expect(getCapBaseHeightMm(DEFAULT_TOLERANCES)).toBeCloseTo(8.0, 4);
    expect(getHiddenBaseHeightMm(DEFAULT_TOLERANCES)).toBeCloseTo(14.6, 4);
  });

  const cavityGeometry = (topZ: number, pocketDepthMm = 0): THREE.BufferGeometry =>
    geometryFromPositions(createBaseCavity(DEFAULT_TOLERANCES, topZ, pocketDepthMm).closed);

  it('la cavidad oculta deja piso de 1.4 mm y un pozo que aloja la brida', () => {
    const cutout = cavityGeometry(getHiddenBaseHeightMm(DEFAULT_TOLERANCES), getHiddenPocketDepthMm());
    const bounds = getBounds(cutout);
    expect(bounds.min.z).toBeCloseTo(HIDDEN_BASE_FLOOR_MM, 3);
    expect(bounds.max.z).toBeCloseTo(getHiddenBaseHeightMm(DEFAULT_TOLERANCES) + 2.0, 2);
    expect(bounds.size.x).toBeCloseTo(getHiddenPocketSizeMm(DEFAULT_TOLERANCES), 2);
    expect(validateGeometry(cutout).valid).toBe(true);
    cutout.dispose();
  });

  it('la tapa de figura lleva bolsillo, poste a ras de Z = 0 y argolla crown fundida', () => {
    const outerSolid = extrudeShapeZ(createRoundedRectShape(24, 24, 4), 12, 0);
    const cap = buildMxFigureCapFromOuterSolid(outerSolid, DEFAULT_TOLERANCES);
    const bounds = getBounds(cap);
    expect(validateGeometry(cap).valid).toBe(true);
    expect(bounds.min.z).toBeCloseTo(0, 3);
    expect(bounds.max.z).toBeCloseTo(12, 2);
    // Bolsillo de 14 × 14 × 5 mm menos el poste; una tapa maciza chocaba con la carcasa del switch
    const removed = computeMeshVolumeMm3(outerSolid) - computeMeshVolumeMm3(cap);
    expect(removed).toBeGreaterThan(600);
    expect(removed).toBeLessThan(900);

    // Argolla en coronilla: createKeyringGeometry devuelve null para la base
    const crownCfg = { ...DEFAULT_KEYRING, enabled: true, position: 'crown' as const };
    expect(createKeyringGeometry(crownCfg, BOX_ANCHORS, 19)).toBeNull();

    const withCrown = attachCrownKeyringIfNeeded(cap.clone(), crownCfg);
    expect(validateGeometry(withCrown).valid).toBe(true);
    expect(getBounds(withCrown).max.z).toBeGreaterThan(bounds.max.z + 4.0);

    outerSolid.dispose();
    cap.dispose();
    withCrown.dispose();
  });

  it('sampleSurfaceZAtXY ignora orejas altas y createCrownKeyringGeometry genera aro toroidal con offsets X/Y/Z y rotación 90°', () => {
    // Cabeza central de radio 9 mm centrada en Z=9 (altura real en (0,0) = 18 mm)
    // + 2 orejas altas en x = ±7 llegando a Z = 27 mm
    const head = new THREE.SphereGeometry(9, 24, 18);
    head.translate(0, 0, 9);
    const earL = new THREE.SphereGeometry(3.2, 16, 12);
    earL.translate(-7, 0, 23.8);
    const earR = new THREE.SphereGeometry(3.2, 16, 12);
    earR.translate(7, 0, 23.8);

    const headWithEars = mergeGeometriesClean([head, earL, earR]);
    head.dispose();
    earL.dispose();
    earR.dispose();

    const surfaceZCenter = sampleSurfaceZAtXY(headWithEars, 0, 0);
    expect(surfaceZCenter).toBeCloseTo(18.0, 0);
    expect(surfaceZCenter).toBeLessThan(21.0); // No se eleva a la punta de las orejas (27 mm)

    const crownBase = {
      ...DEFAULT_KEYRING,
      enabled: true,
      position: 'crown' as const,
      innerDiameterMm: 3.8,
      wallThicknessMm: 2.4,
      offsetXMm: 0,
      offsetYMm: 0,
      offsetZMm: 0,
      rotateZDeg: 0,
    };

    const basePose = computeCrownKeyringTransform(crownBase, headWithEars)!;
    expect(basePose.surfaceZ).toBeCloseTo(18.0, 0);
    // Centro del aro hundido ~38% de su radio exterior dentro de la cabeza (no flotando arriba)
    expect(basePose.position[2] - basePose.outerRadius).toBeLessThan(basePose.surfaceZ);

    const torus0 = createCrownKeyringGeometry(crownBase, headWithEars)!;
    const b0 = getBounds(torus0);
    expect(validateGeometry(torus0).valid).toBe(true);
    // A 0° (vertical en plano XZ), extensión X > extensión Y
    expect(b0.size.x).toBeGreaterThan(b0.size.y * 2);

    // Con offsets manuales X/Y/Z y rotación 90° (perfil en plano YZ)
    const crownMoved = {
      ...crownBase,
      offsetXMm: 3.0,
      offsetYMm: -2.0,
      offsetZMm: -1.5,
      rotateZDeg: 90,
    };
    const poseMoved = computeCrownKeyringTransform(crownMoved, headWithEars)!;
    const torus90 = createCrownKeyringGeometry(crownMoved, headWithEars)!;
    const b90 = getBounds(torus90);
    const centerMoved = new THREE.Vector3();
    torus90.boundingBox!.getCenter(centerMoved);

    expect(poseMoved.position[0] - basePose.position[0]).toBeCloseTo(3.0, 2);
    expect(poseMoved.position[1] - basePose.position[1]).toBeCloseTo(-2.0, 2);
    expect(centerMoved.x).toBeCloseTo(poseMoved.position[0], 2);
    expect(centerMoved.y).toBeCloseTo(poseMoved.position[1], 2);
    expect(centerMoved.z).toBeCloseTo(poseMoved.position[2], 2);
    // A 90° (perfil), extensión Y > extensión X
    expect(b90.size.y).toBeGreaterThan(b90.size.x * 2);

    headWithEars.dispose();
    torus0.dispose();
    torus90.dispose();
  });

  it('genera base MX válida apoyada en Z=0 con socket recortado y argolla', () => {
    const baseHeight = getBaseHeightMm(DEFAULT_TOLERANCES);
    const outerShape = createRoundedRectShape(24, 24, 4);
    const outerSolid = extrudeShapeZ(outerShape, baseHeight, 0, {
      enabled: true,
      thickness: 0.4,
      size: 0.4,
      segments: 2,
    });

    const baseGeo = buildMxBaseFromOuterSolid(outerSolid, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    const validation = validateGeometry(baseGeo);
    const bounds = getBounds(baseGeo);
    const volume = computeMeshVolumeMm3(baseGeo);

    expect(validation.valid).toBe(true);
    expect(validation.hasNaN).toBe(false);
    expect(validation.triangleCount).toBeGreaterThan(200);
    expect(bounds.min.z).toBeCloseTo(0, 3);
    expect(bounds.max.z).toBeCloseTo(12.6, 2);
    // La argolla 'top' debe extender Y más allá de +12 mm
    expect(bounds.max.y).toBeGreaterThan(15);
    expect(volume).toBeGreaterThan(2500);
    expect(volume).toBeLessThan(8000);

    outerSolid.dispose();
    baseGeo.dispose();
  });

  it('createKeyringGeometry devuelve null cuando está deshabilitada y genera malla para cada posición', () => {
    expect(
      createKeyringGeometry({ ...DEFAULT_KEYRING, enabled: false }, BOX_ANCHORS, 12.6),
    ).toBeNull();

    for (const pos of ['top', 'left', 'right', 'corner'] as const) {
      const ring = createKeyringGeometry({ ...DEFAULT_KEYRING, position: pos }, BOX_ANCHORS, 12.6);
      expect(ring).not.toBeNull();
      const bounds = getBounds(ring!);
      expect(bounds.min.z).toBeCloseTo(0, 3);
      expect(bounds.max.z).toBeCloseTo(6.4, 2);
      expect(validateGeometry(ring!).valid).toBe(true);
      ring!.dispose();
    }
  });

  it('la cavidad estándar deja piso cerrado de 1.6 mm y soporta bases más altas', () => {
    const cutout = cavityGeometry(getBaseHeightMm(DEFAULT_TOLERANCES));
    const bounds = getBounds(cutout);
    expect(bounds.min.z).toBeCloseTo(1.6, 3);
    expect(bounds.max.z).toBeGreaterThan(14.0);
    expect(bounds.size.x).toBeCloseTo(DEFAULT_TOLERANCES.socketSizeMm + 0.8, 2);
    expect(validateGeometry(cutout).valid).toBe(true);
    cutout.dispose();

    // Base dividida más alta (20 mm): el labio superior debe alinearse arriba en Z = 20 mm
    const tallCutout = cavityGeometry(20);
    const tallBounds = getBounds(tallCutout);
    expect(tallBounds.min.z).toBeCloseTo(20 - DEFAULT_TOLERANCES.plateThicknessMm - DEFAULT_TOLERANCES.innerCavityDepthMm, 3);
    expect(tallBounds.max.z).toBeCloseTo(22.0, 2);
    expect(validateGeometry(tallCutout).valid).toBe(true);
    tallCutout.dispose();
  });

  it('genera tapa MX y vástago (+) válidos apoyados en Z=0 sin soportes', () => {
    const capHeight = getCapBaseHeightMm(DEFAULT_TOLERANCES);
    const outerShape = createRoundedRectShape(24, 24, 4);
    const outerCap = extrudeShapeZ(outerShape, capHeight, 0, {
      enabled: true,
      thickness: 0.4,
      size: 0.4,
      segments: 2,
    });

    const stem = createMxStemPostGeometry(DEFAULT_TOLERANCES);
    const stemBounds = getBounds(stem);
    expect(stemBounds.min.z).toBeCloseTo(0, 3);
    expect(validateGeometry(stem).valid).toBe(true);
    expect(computeMeshVolumeMm3(stem)).toBeGreaterThan(50);

    const capGeo = buildMxCapFromOuterSolid(outerCap, DEFAULT_TOLERANCES);
    const validation = validateGeometry(capGeo);
    const bounds = getBounds(capGeo);
    const volume = computeMeshVolumeMm3(capGeo);

    expect(validation.valid).toBe(true);
    expect(validation.hasNaN).toBe(false);
    expect(validation.triangleCount).toBeGreaterThan(200);
    expect(bounds.min.z).toBeCloseTo(0, 3);
    expect(bounds.max.z).toBeCloseTo(8.0, 2);
    expect(volume).toBeGreaterThan(1000);
    expect(volume).toBeLessThan(6000);

    outerCap.dispose();
    stem.dispose();
    capGeo.dispose();
  });
});

describe('toleranceTest', () => {
  it('genera placa de calibración con 3 sockets MX y 4 crucetas (+) válidas en Z=0', () => {
    const pack = buildToleranceTestPack(DEFAULT_TOLERANCES);

    const baseVal = validateGeometry(pack.baseTestGeometry);
    const stemVal = validateGeometry(pack.stemTestGeometry);
    const combVal = validateGeometry(pack.combinedGeometry);

    expect(baseVal.valid).toBe(true);
    expect(stemVal.valid).toBe(true);
    expect(combVal.valid).toBe(true);
    expect(baseVal.hasNaN).toBe(false);
    expect(stemVal.hasNaN).toBe(false);
    expect(combVal.hasNaN).toBe(false);

    const baseBounds = getBounds(pack.baseTestGeometry);
    const stemBounds = getBounds(pack.stemTestGeometry);
    const combBounds = getBounds(pack.combinedGeometry);

    expect(baseBounds.min.z).toBeCloseTo(0, 3);
    expect(stemBounds.min.z).toBeCloseTo(0, 3);
    expect(combBounds.min.z).toBeCloseTo(0, 3);
    expect(baseBounds.size.x).toBeGreaterThan(55);
    expect(stemBounds.size.x).toBeGreaterThan(40);
    expect(combBounds.size.y).toBeGreaterThan(baseBounds.size.y);

    expect(computeMeshVolumeMm3(pack.baseTestGeometry)).toBeGreaterThan(1000);
    expect(computeMeshVolumeMm3(pack.stemTestGeometry)).toBeGreaterThan(500);
    expect(pack.summary).toContain('14.00');
    expect(pack.summary).toContain('14.15');
    expect(pack.summary).toContain('14.30');
    expect(pack.summary).toContain('1.25');
    expect(pack.summary).toContain('1.35');
    expect(pack.summary).toContain('1.45');

    pack.baseTestGeometry.dispose();
    pack.stemTestGeometry.dispose();
    pack.combinedGeometry.dispose();
  });
});

describe('stlExporter', () => {
  it('exporta STL binario con tamaño exacto 84 + 50 * triCount bytes y header ASCII válido', () => {
    const box = new THREE.BoxGeometry(20, 20, 10);
    const val = validateGeometry(box);
    const headerMsg = 'ClickerForge Test Header - mm';
    const buffer = exportGeometryToBinarySTL(box, headerMsg);

    expect(buffer.byteLength).toBe(84 + 50 * val.triangleCount);

    const view = new DataView(buffer);
    const headerBytes = new Uint8Array(buffer, 0, 80);
    const headerText = String.fromCharCode(...headerBytes);
    expect(headerText.startsWith(headerMsg)).toBe(true);
    for (const byte of headerBytes) {
      expect(byte).toBeGreaterThanOrEqual(0x20);
      expect(byte).toBeLessThanOrEqual(0x7e);
    }

    const triCount = view.getUint32(80, true);
    expect(triCount).toBe(val.triangleCount);

    // Verificar primera normal unitaria
    const nx = view.getFloat32(84, true);
    const ny = view.getFloat32(88, true);
    const nz = view.getFloat32(92, true);
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1.0, 5);

    box.dispose();
  });

  it('estima métricas PLA, genera instrucciones con M600 y empaqueta ZIP', async () => {
    const baseShape = createRoundedRectShape(24, 24, 4);
    const outerBase = extrudeShapeZ(baseShape, getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const outerCap = extrudeShapeZ(baseShape, getCapBaseHeightMm(DEFAULT_TOLERANCES), 0);

    const baseGeometry = buildMxBaseFromOuterSolid(outerBase, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    const capGeometry = buildMxCapFromOuterSolid(outerCap, DEFAULT_TOLERANCES);

    const metrics = estimatePrintMetrics(baseGeometry, capGeometry, 0.45);
    expect(metrics.volumeCm3).toBeGreaterThan(2);
    expect(metrics.gramsPLA).toBeCloseTo(metrics.volumeCm3 * 1.24 * 0.45, 1);
    expect(metrics.estimatedMinutesK1Max).toBeGreaterThan(5);

    const colorLayers: ColorLayerSpec[] = [
      { layerIndex: 0, label: 'Base tapa', colorHex: '#f8fafc', zStartMm: 0, zEndMm: 8.0, pauseLayerNumber: 1 },
      { layerIndex: 1, label: 'Relieve rosa', colorHex: '#f472b6', zStartMm: 8.0, zEndMm: 9.2, pauseLayerNumber: 41 },
      { layerIndex: 2, label: 'Detalles', colorHex: '#0ea5e9', zStartMm: 9.2, zEndMm: 10.0, pauseLayerNumber: 47 },
    ];

    const buildResult: ClickerBuildResult = {
      baseGeometry,
      capGeometry,
      colorLayers,
      estimatedVolumeCm3: metrics.volumeCm3,
      estimatedGramsPLA: metrics.gramsPLA,
      warnings: [],
    };

    const instructions = generateOrcaSlicerInstructions('Patita Kawaii', buildResult, DEFAULT_TOLERANCES);
    expect(instructions).toContain('M600');
    expect(instructions).toContain('Capa 41');
    expect(instructions).toContain('Capa 47');
    expect(instructions).toContain('Z = 8.00 mm');
    expect(instructions).toContain('Z = 9.20 mm');
    expect(instructions).toContain('Creality K1 Max');
    expect(instructions).toContain('DESACTIVADOS');

    const zipBlob = await exportClickerZipPack('Patita Kawaii', buildResult, DEFAULT_TOLERANCES);
    expect(zipBlob.size).toBeGreaterThan(1000);

    outerBase.dispose();
    outerCap.dispose();
    baseGeometry.dispose();
    capGeometry.dispose();
  });

  it('exporta lote K1 Max ×4 con STL individuales y resumen en instrucciones_orcaslicer.txt', async () => {
    const baseShape = createRoundedRectShape(24, 24, 4);
    const outerBase = extrudeShapeZ(baseShape, getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const outerCap = extrudeShapeZ(baseShape, getCapBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const baseGeometry = buildMxBaseFromOuterSolid(outerBase, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    const capGeometry = buildMxCapFromOuterSolid(outerCap, DEFAULT_TOLERANCES);

    const buildResult: ClickerBuildResult = {
      baseGeometry,
      capGeometry,
      colorLayers: [],
      estimatedVolumeCm3: 5,
      estimatedGramsPLA: 3,
      warnings: [],
    };

    const batch4 = { ...DEFAULT_BATCH_PLATE, copies: 4 as const };
    const zipBlob = await exportClickerZipPack('Lote Prueba', buildResult, DEFAULT_TOLERANCES, batch4);
    const pack = await JSZip.loadAsync(await zipBlob.arrayBuffer());
    expect(Object.keys(pack.files).sort()).toEqual([
      'base.stl',
      'instrucciones_orcaslicer.txt',
      'lote_bases_x4.stl',
      'lote_placa_k1_x4.stl',
      'lote_tapas_x4.stl',
      'tapa.stl',
    ]);
    const instructions = await pack.file('instrucciones_orcaslicer.txt')!.async('string');
    expect(instructions).toContain('LOTE DE IMPRESIÓN K1 MAX');
    expect(instructions).toContain('×4');

    const batchSingle = await exportClickerZipPack('Lote 1', buildResult, DEFAULT_TOLERANCES, {
      ...DEFAULT_BATCH_PLATE,
      copies: 1,
    });
    const singlePack = await JSZip.loadAsync(await batchSingle.arrayBuffer());
    expect(Object.keys(singlePack.files).sort()).toEqual([
      'base.stl',
      'instrucciones_orcaslicer.txt',
      'tapa.stl',
    ]);

    const part = exportBatchPartSTL(baseGeometry, capGeometry, batch4, 'caps');
    expect(part.fitsBed).toBe(true);
    expect(part.warnings).toEqual([]);
    expect(part.buffer.byteLength).toBeGreaterThan(84);

    outerBase.dispose();
    outerCap.dispose();
    baseGeometry.dispose();
    capGeometry.dispose();
  });
});

describe('techo auto-portante 45°', () => {
  it('tapa con techo 45° vs plano: cerrada, minZ=0, recorrido > 4.0 mm y perfil inclinado distinto', () => {
    const outerBase = extrudeShapeZ(createRoundedRectShape(24, 24, 4), getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const baseGeometry = buildMxBaseFromOuterSolid(outerBase, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    const outerCap = extrudeShapeZ(createRoundedRectShape(24, 24, 4), getCapBaseHeightMm(DEFAULT_TOLERANCES), 0);

    const slopedCap = buildMxCapFromOuterSolid(outerCap, DEFAULT_TOLERANCES, { selfSupportingRoof: true });
    const flatCap = buildMxCapFromOuterSolid(outerCap, DEFAULT_TOLERANCES, { selfSupportingRoof: false });

    expect(checkIntegrity(slopedCap)).toEqual(CLEAN_MESH);
    expect(checkIntegrity(flatCap)).toEqual(CLEAN_MESH);

    const slopedReport = measureAssembly({ baseGeometry, capGeometry: slopedCap }, DEFAULT_TOLERANCES);
    const flatReport = measureAssembly({ baseGeometry, capGeometry: flatCap }, DEFAULT_TOLERANCES);
    expect(slopedReport.travelVsHousingMm).toBeGreaterThan(4.0);
    expect(flatReport.travelVsHousingMm).toBeGreaterThan(4.0);

    // El perfil del techo inclinado sube continuamente hacia el centro (de 3.6 a 6.4 mm), mientras el plano es constante (5.8 mm)
    const slopedProbe = new SolidProbe(slopedCap);
    const flatProbe = new SolidProbe(flatCap);
    const slopedOuterRoof = slopedProbe.column(5.5, 0)[0]?.[0] ?? NaN;
    const slopedInnerRoof = slopedProbe.column(3.8, 0)[0]?.[0] ?? NaN;
    const flatOuterRoof = flatProbe.column(5.5, 0)[0]?.[0] ?? NaN;
    const flatInnerRoof = flatProbe.column(3.8, 0)[0]?.[0] ?? NaN;

    expect(slopedInnerRoof).toBeGreaterThan(slopedOuterRoof + 1.2);
    expect(Math.abs(flatInnerRoof - flatOuterRoof)).toBeLessThan(0.05);
    expect(slopedInnerRoof).toBeGreaterThan(flatInnerRoof);

    // También en tapa de figura (bolsillo de 5.0 mm)
    const figOuter = extrudeShapeZ(createRoundedRectShape(24, 24, 4), 12, 0);
    const figSloped = buildMxFigureCapFromOuterSolid(figOuter, DEFAULT_TOLERANCES, { selfSupportingRoof: true });
    const figFlat = buildMxFigureCapFromOuterSolid(figOuter, DEFAULT_TOLERANCES, { selfSupportingRoof: false });
    expect(checkIntegrity(figSloped)).toEqual(CLEAN_MESH);
    expect(checkIntegrity(figFlat)).toEqual(CLEAN_MESH);
    expect(computeMeshVolumeMm3(figSloped)).not.toBeCloseTo(computeMeshVolumeMm3(figFlat), 0);

    outerBase.dispose();
    baseGeometry.dispose();
    outerCap.dispose();
    slopedCap.dispose();
    flatCap.dispose();
    figOuter.dispose();
    figSloped.dispose();
    figFlat.dispose();
  });
});

describe('bolsillo de imán de neodimio y bases Multi-Switch', () => {
  it('es no-op cuando magnet.enabled es false', () => {
    const outerBase = extrudeShapeZ(createRoundedRectShape(24, 24, 4), getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const base = buildMxBaseFromOuterSolid(outerBase, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    const res = applyMagnetPocketToBase(base, DEFAULT_TOLERANCES, DEFAULT_MAGNET);
    expect(res.geometry).toBe(base);
    expect(res.warnings).toEqual([]);
    outerBase.dispose();
    base.dispose();
  });

  it.each([
    [6, 2],
    [8, 2],
  ] as const)('imán %i×%i mm en base alta (pared >= 0.8 mm): sin advertencia y volumen exacto π r² h', (diameterMm, depthMm) => {
    const magnet = { enabled: true, diameterMm, depthMm, clearanceMm: 0.25 };
    const tallH = getBaseHeightMm(DEFAULT_TOLERANCES) + 3.4; // pinFloorZ = 5.0 mm -> 2.8 mm restantes
    const outerBase = extrudeShapeZ(createRoundedRectShape(24, 24, 4), tallH, 0);
    const baseNoMagnet = buildMxBaseFromOuterSolid(outerBase, DEFAULT_TOLERANCES, {
      ...DEFAULT_KEYRING,
      enabled: false,
    });
    const warnings: string[] = [];
    const baseWithMagnet = buildMxBaseFromOuterSolid(
      outerBase,
      DEFAULT_TOLERANCES,
      { ...DEFAULT_KEYRING, enabled: false },
      { magnet, onWarnings: (w) => warnings.push(...w) },
    );

    expect(warnings).toEqual([]);
    expect(checkIntegrity(baseWithMagnet)).toEqual(CLEAN_MESH);

    const r = (diameterMm + magnet.clearanceMm) / 2;
    const h = depthMm + 0.2;
    const expectedVol = Math.PI * r * r * h;
    const removed = computeMeshVolumeMm3(baseNoMagnet) - computeMeshVolumeMm3(baseWithMagnet);
    expect(removed).toBeCloseTo(expectedVol, -1); // tolera discretización del cilindro de 36 segmentos
    expect(Math.abs(removed - expectedVol) / expectedVol).toBeLessThan(0.02);

    outerBase.dispose();
    baseNoMagnet.dispose();
    baseWithMagnet.dispose();
  });

  it('base compacta 24×24 con imán 6×2 emite advertencia por pared < 0.8 mm y base amplia 32×32 lo desplaza sin advertencia', () => {
    const magnet = { enabled: true, diameterMm: 6, depthMm: 2, clearanceMm: 0.25 };
    const r = (6 + 0.25) / 2;
    const h = 2.2;
    const expectedVol = Math.PI * r * r * h;

    // 24×24: no cabe fuera de la cámara de pines -> cae al centro con advertencia
    const compactOuter = extrudeShapeZ(createRoundedRectShape(24, 24, 4), getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const compactWarnings: string[] = [];
    const compactBase = buildMxBaseFromOuterSolid(
      compactOuter,
      DEFAULT_TOLERANCES,
      { ...DEFAULT_KEYRING, enabled: false },
      { magnet, onWarnings: (w) => compactWarnings.push(...w) },
    );
    expect(checkIntegrity(compactBase)).toEqual(CLEAN_MESH);
    expect(compactWarnings.length).toBeGreaterThan(0);
    expect(compactWarnings[0]).toContain('imán');

    // 32×32: cabe desplazado en -Y fuera de la cámara de pines -> sin advertencia y volumen exacto
    const wideOuter = extrudeShapeZ(createRoundedRectShape(32, 32, 4), getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const wideNoMagnet = buildMxBaseFromOuterSolid(wideOuter, DEFAULT_TOLERANCES, {
      ...DEFAULT_KEYRING,
      enabled: false,
    });
    const wideWarnings: string[] = [];
    const wideBase = buildMxBaseFromOuterSolid(
      wideOuter,
      DEFAULT_TOLERANCES,
      { ...DEFAULT_KEYRING, enabled: false },
      { magnet, onWarnings: (w) => wideWarnings.push(...w) },
    );
    expect(wideWarnings).toEqual([]);
    expect(checkIntegrity(wideBase)).toEqual(CLEAN_MESH);
    const removed = computeMeshVolumeMm3(wideNoMagnet) - computeMeshVolumeMm3(wideBase);
    expect(Math.abs(removed - expectedVol) / expectedVol).toBeLessThan(0.02);

    compactOuter.dispose();
    compactBase.dispose();
    wideOuter.dispose();
    wideNoMagnet.dispose();
    wideBase.dispose();
  });

  it('base Multi-Switch 2×1 coloca 2 imanes simétricos cerrada y apoyada en Z = 0', () => {
    const positions = computeSwitchPositionsX(2);
    expect(positions).toEqual([-9.525, 9.525]);
    const magnet6 = { enabled: true, diameterMm: 6, depthMm: 2, clearanceMm: 0.25 };
    const magnet8 = { enabled: true, diameterMm: 8, depthMm: 2, clearanceMm: 0.25 };
    const r6 = (6 + 0.25) / 2;
    const h = 2.2;

    // Base estándar 2×1 (42.05 × 23 × 12.6): 2 imanes bajo switches exteriores con advertencia
    const baseOuter = extrudeShapeZ(createRoundedRectShape(42.05, 23, 4.5), getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const warnings: string[] = [];
    const baseMulti = buildMxBaseFromOuterSolid(
      baseOuter,
      DEFAULT_TOLERANCES,
      DEFAULT_KEYRING,
      { magnet: magnet6, switchPositionsX: positions, onWarnings: (w) => warnings.push(...w) },
    );
    expect(checkIntegrity(baseMulti)).toEqual(CLEAN_MESH);
    expect(warnings.length).toBeGreaterThan(0);

    // Base Multi-Switch ancha (56 × 26 × 12.6): 2 imanes en márgenes laterales sin advertencia y volumen 2 * π r² h
    const wideOuter = extrudeShapeZ(createRoundedRectShape(56, 26, 4.5), getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const wideNoMagnet = buildMxBaseFromOuterSolid(wideOuter, DEFAULT_TOLERANCES, DEFAULT_KEYRING, {
      switchPositionsX: positions,
    });
    const wideWarnings: string[] = [];
    const wideMulti6 = buildMxBaseFromOuterSolid(wideOuter, DEFAULT_TOLERANCES, DEFAULT_KEYRING, {
      magnet: magnet6,
      switchPositionsX: positions,
      onWarnings: (w) => wideWarnings.push(...w),
    });
    expect(wideWarnings).toEqual([]);
    expect(checkIntegrity(wideMulti6)).toEqual(CLEAN_MESH);
    const removed6 = computeMeshVolumeMm3(wideNoMagnet) - computeMeshVolumeMm3(wideMulti6);
    expect(Math.abs(removed6 - 2 * Math.PI * r6 * r6 * h) / (2 * Math.PI * r6 * r6 * h)).toBeLessThan(0.02);

    const wideMulti8 = buildMxBaseFromOuterSolid(wideOuter, DEFAULT_TOLERANCES, DEFAULT_KEYRING, {
      magnet: magnet8,
      switchPositionsX: positions,
    });
    expect(checkIntegrity(wideMulti8)).toEqual(CLEAN_MESH);

    baseOuter.dispose();
    baseMulti.dispose();
    wideOuter.dispose();
    wideNoMagnet.dispose();
    wideMulti6.dispose();
    wideMulti8.dispose();
  });
});

describe('batchPlate K1 Max', () => {
  it('organiza ×4 y ×9 dentro de 300×300 mm en Z = 0 y avisa cuando excede la cama', () => {
    const baseOuter = extrudeShapeZ(createRoundedRectShape(26, 26, 4), getBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const capOuter = extrudeShapeZ(createRoundedRectShape(24, 24, 4), getCapBaseHeightMm(DEFAULT_TOLERANCES), 0);
    const baseGeo = buildMxBaseFromOuterSolid(baseOuter, DEFAULT_TOLERANCES, DEFAULT_KEYRING);
    const capGeo = buildMxCapFromOuterSolid(capOuter, DEFAULT_TOLERANCES);

    for (const copies of [4, 9] as const) {
      const cfg = { ...DEFAULT_BATCH_PLATE, copies };
      const layout = computeBatchPlateLayout(baseGeo, capGeo, cfg, 'pairs');
      expect(layout.slots).toHaveLength(copies);
      expect(layout.fitsBed).toBe(true);
      expect(layout.warnings).toEqual([]);
      expect(layout.totalWidthMm).toBeLessThanOrEqual(300);
      expect(layout.totalDepthMm).toBeLessThanOrEqual(300);

      const built = buildBatchPlateGeometry(baseGeo, capGeo, cfg, 'pairs');
      expect(built.fitsBed).toBe(true);
      const bounds = getBounds(built.geometry);
      expect(bounds.min.z).toBeCloseTo(0, 3);
      expect(bounds.size.x).toBeCloseTo(layout.totalWidthMm, 1);
      expect(bounds.size.y).toBeCloseTo(layout.totalDepthMm, 1);
      built.geometry.dispose();
    }

    // Caso sobredimensionado: cama pequeña de 100 mm con ×9
    const oversized = computeBatchPlateLayout(baseGeo, capGeo, { copies: 9, spacingMm: 5, bedSizeMm: 100 }, 'pairs');
    expect(oversized.fitsBed).toBe(false);
    expect(oversized.warnings.length).toBeGreaterThan(0);
    expect(oversized.warnings[0]).toContain('excede la cama');

    baseOuter.dispose();
    capOuter.dispose();
    baseGeo.dispose();
    capGeo.dispose();
  });
});
