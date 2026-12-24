import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYRING,
  DEFAULT_TOLERANCES,
  type ClickerBuildResult,
  type ColorLayerSpec,
} from '../types/clicker';
import {
  computeMeshVolumeMm3,
  csgIntersect,
  csgSubtract,
  csgUnion,
  mergeGeometriesClean,
  normalizeGeometryForCSG,
  removeFloatingIslands,
  validateGeometry,
} from './csgOps';
import {
  BASE_FLOOR_THICKNESS_MM,
  CAP_ROOF_THICKNESS_MM,
  HIDDEN_BASE_FLOOR_MM,
  HIDDEN_CAP_POCKET_DEPTH_MM,
  HIDDEN_CAP_POCKET_SIZE_MM,
  HIDDEN_CAP_STEM_BOTTOM_CLEARANCE_MM,
  HIDDEN_SWITCH_POCKET_DEPTH_MM,
  attachCrownKeyringIfNeeded,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  buildMxHiddenCapFromOuterSolid,
  buildMxSolidCapFromOuterSolid,
  computeCrownKeyringTransform,
  createCrownKeyringGeometry,
  createKeyringGeometry,
  createMxHiddenSocketCutoutGeometry,
  createMxSocketCutoutGeometry,
  createMxStemPostGeometry,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
  getHiddenBaseHeightMm,
  sampleSurfaceZAtXY,
} from './mxGeometry';
import {
  estimatePrintMetrics,
  exportClickerZipPack,
  exportGeometryToBinarySTL,
  generateOrcaSlicerInstructions,
} from './stlExporter';
import { buildToleranceTestPack } from './toleranceTest';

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
});

describe('mxGeometry', () => {
  it('calcula alturas nominales MX exactas por defecto (estándar y oculto)', () => {
    expect(BASE_FLOOR_THICKNESS_MM).toBe(1.6);
    expect(CAP_ROOF_THICKNESS_MM).toBe(2.2);
    expect(HIDDEN_SWITCH_POCKET_DEPTH_MM).toBe(2.6);
    expect(HIDDEN_BASE_FLOOR_MM).toBe(1.4);
    expect(HIDDEN_CAP_POCKET_SIZE_MM).toBe(12.6);
    expect(HIDDEN_CAP_POCKET_DEPTH_MM).toBe(4.6);
    expect(HIDDEN_CAP_STEM_BOTTOM_CLEARANCE_MM).toBe(0.2);
    expect(getBaseHeightMm(DEFAULT_TOLERANCES)).toBeCloseTo(12.6, 4);
    expect(getCapBaseHeightMm(DEFAULT_TOLERANCES)).toBeCloseTo(8.0, 4);
    expect(getHiddenBaseHeightMm(DEFAULT_TOLERANCES)).toBeCloseTo(15.0, 4);
  });

  it('createMxHiddenSocketCutoutGeometry deja piso de 1.4 mm y pozo superior de 2.6 mm', () => {
    const cutout = createMxHiddenSocketCutoutGeometry(DEFAULT_TOLERANCES);
    const bounds = getBounds(cutout);
    expect(bounds.min.z).toBeCloseTo(HIDDEN_BASE_FLOOR_MM, 3);
    expect(bounds.max.z).toBeCloseTo(getHiddenBaseHeightMm(DEFAULT_TOLERANCES) + 2.0, 2);
    expect(bounds.size.x).toBeCloseTo(DEFAULT_TOLERANCES.socketSizeMm + 0.8, 2);
    expect(validateGeometry(cutout).valid).toBe(true);
    cutout.dispose();
  });

  it('verifica la holgura cinemática real de 4.0 mm en modo oculto al ras', () => {
    const cutZ = getHiddenBaseHeightMm(DEFAULT_TOLERANCES); // 15.0 mm
    const baseOuterShape = createRoundedRectShape(24, 24, 4);
    const baseOuter = extrudeShapeZ(baseOuterShape, cutZ, 0);
    const hiddenBase = buildMxBaseFromOuterSolid(baseOuter, DEFAULT_TOLERANCES, DEFAULT_KEYRING, {
      switchStyle: 'hidden',
    });

    const capOuterShape = createRoundedRectShape(24, 24, 4);
    const capOuter = extrudeShapeZ(capOuterShape, 10, 0);
    const hiddenCap = buildMxHiddenCapFromOuterSolid(capOuter, DEFAULT_TOLERANCES);

    expect(validateGeometry(hiddenBase).valid).toBe(true);
    expect(validateGeometry(hiddenCap).valid).toBe(true);
    expect(validateGeometry(hiddenBase).hasNaN).toBe(false);
    expect(validateGeometry(hiddenCap).hasNaN).toBe(false);

    const baseBounds = getBounds(hiddenBase);
    const capBounds = getBounds(hiddenCap);
    expect(baseBounds.min.z).toBeCloseTo(0, 3);
    expect(baseBounds.max.z).toBeCloseTo(cutZ, 2);
    expect(capBounds.min.z).toBeCloseTo(0, 3);
    expect(capBounds.max.z).toBeCloseTo(10, 2);

    // Verificar que el bolsillo interior (12.6 x 12.6 x 4.6) y el vástago (Z=0.2..4.6) están tallados
    // usando muestreo de vértices dentro del bolsillo:
    const capPos = hiddenCap.getAttribute('position');
    let stemMinZ = Infinity;
    let pocketRoofZ = -Infinity;
    for (let i = 0; i < capPos.count; i++) {
      const x = capPos.getX(i);
      const y = capPos.getY(i);
      const z = capPos.getZ(i);
      const r = Math.hypot(x, y);
      // Dentro del vástago central (r <= 3.0) y lejos del borde exterior
      if (r <= 3.0 && z > 0.05 && z < 4.5) {
        if (z < stemMinZ) stemMinZ = z;
      }
      // En el anillo abierto del bolsillo (4.0 < r < 6.0)
      if (r > 4.0 && r < 6.0 && z > 1.0 && z < 5.0) {
        if (z > pocketRoofZ) pocketRoofZ = z;
      }
    }
    expect(stemMinZ).toBeCloseTo(HIDDEN_CAP_STEM_BOTTOM_CLEARANCE_MM, 2);
    expect(pocketRoofZ).toBeCloseTo(HIDDEN_CAP_POCKET_DEPTH_MM, 2);

    // Verificar que el volumen perdido sea coherente con un bolsillo de 12.6²×4.6 (~710 mm³) menos el vástago (~75 mm³)
    const capVol = computeMeshVolumeMm3(hiddenCap);
    const solidVol = computeMeshVolumeMm3(capOuter);
    expect(solidVol - capVol).toBeGreaterThan(450);
    expect(solidVol - capVol).toBeLessThan(850);

    // Cinemática física (press = 0.0 mm en reposo vs press = 4.0 mm a fondo):
    const switchPlateZ = cutZ - HIDDEN_SWITCH_POCKET_DEPTH_MM; // 12.4 mm
    const switchHousingTopZ = switchPlateZ + 6.6; // 19.0 mm = cutZ + 4.0
    const switchStemTipRestZ = switchPlateZ + 10.6; // 23.0 mm = cutZ + 8.0

    const capBottomRestZ = cutZ + 4.2; // 19.2 mm
    const crossBottomRestZ = capBottomRestZ + HIDDEN_CAP_STEM_BOTTOM_CLEARANCE_MM; // 19.4 mm
    const crossTopRestZ = crossBottomRestZ + DEFAULT_TOLERANCES.stemDepthMm; // 23.4 mm
    // En reposo el vástago '+' (cutZ + 8.0 = 23.0) encaja dentro de la cruceta (19.4..23.4)
    expect(switchStemTipRestZ).toBeGreaterThan(crossBottomRestZ);
    expect(switchStemTipRestZ).toBeLessThanOrEqual(crossTopRestZ + 1e-4);

    // Al fondo del recorrido (press = 4.0 mm):
    const pressMm = 4.0;
    const capBottomPressedZ = capBottomRestZ - pressMm; // cutZ + 0.2 = 15.2 mm
    const capBaseClearanceMm = capBottomPressedZ - cutZ;
    const pocketCeilingPressedZ = capBottomPressedZ + HIDDEN_CAP_POCKET_DEPTH_MM; // cutZ + 4.8 = 19.8 mm
    const verticalHousingClearanceMm = pocketCeilingPressedZ - switchHousingTopZ;
    const lateralPocketClearanceMm = HIDDEN_CAP_POCKET_SIZE_MM - 11.0;

    expect(capBaseClearanceMm).toBeCloseTo(0.2, 4);
    expect(capBaseClearanceMm).toBeGreaterThan(0);
    expect(verticalHousingClearanceMm).toBeCloseTo(0.8, 4);
    expect(verticalHousingClearanceMm).toBeGreaterThan(0);
    expect(lateralPocketClearanceMm).toBeCloseTo(1.6, 4);
    expect(lateralPocketClearanceMm).toBeGreaterThan(0);

    baseOuter.dispose();
    hiddenBase.dispose();
    capOuter.dispose();
    hiddenCap.dispose();
  });

  it('buildMxSolidCapFromOuterSolid mantiene tapa maciza con cruceta (+) directa y argolla crown', () => {
    const outerShape = createRoundedRectShape(24, 24, 4);
    const outerSolid = extrudeShapeZ(outerShape, 10, 0);

    const solidCap = buildMxSolidCapFromOuterSolid(outerSolid, DEFAULT_TOLERANCES);
    const solidBounds = getBounds(solidCap);
    const solidVol = computeMeshVolumeMm3(solidCap);

    // Una tapa maciza de 24×24×10 (~5760 mm³) menos solo la cruceta (+) (~45 mm³) supera ampliamente 5000 mm³
    expect(validateGeometry(solidCap).valid).toBe(true);
    expect(solidBounds.min.z).toBeCloseTo(0, 3);
    expect(solidBounds.max.z).toBeCloseTo(10, 2);
    expect(solidVol).toBeGreaterThan(5000);

    // Argolla en coronilla: createKeyringGeometry devuelve null para la base
    const crownCfg = { ...DEFAULT_KEYRING, enabled: true, position: 'crown' as const };
    expect(createKeyringGeometry(crownCfg, { x: 12, y: 12 }, 19)).toBeNull();

    const withCrown = attachCrownKeyringIfNeeded(solidCap.clone(), crownCfg);
    const crownBounds = getBounds(withCrown);
    expect(validateGeometry(withCrown).valid).toBe(true);
    expect(crownBounds.max.z).toBeGreaterThan(solidBounds.max.z + 4.0);

    outerSolid.dispose();
    solidCap.dispose();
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
      createKeyringGeometry({ ...DEFAULT_KEYRING, enabled: false }, { x: 12, y: 12 }, 12.6),
    ).toBeNull();

    for (const pos of ['top', 'left', 'right', 'corner'] as const) {
      const ring = createKeyringGeometry({ ...DEFAULT_KEYRING, position: pos }, { x: 12, y: 12 }, 12.6);
      expect(ring).not.toBeNull();
      const bounds = getBounds(ring!);
      expect(bounds.min.z).toBeCloseTo(0, 3);
      expect(bounds.max.z).toBeCloseTo(6.4, 2);
      expect(validateGeometry(ring!).valid).toBe(true);
      ring!.dispose();
    }
  });

  it('createMxSocketCutoutGeometry deja piso cerrado de 1.6 mm y soporta bases más altas', () => {
    const cutout = createMxSocketCutoutGeometry(DEFAULT_TOLERANCES);
    const bounds = getBounds(cutout);
    expect(bounds.min.z).toBeCloseTo(1.6, 3);
    expect(bounds.max.z).toBeGreaterThan(14.0);
    expect(bounds.size.x).toBeCloseTo(DEFAULT_TOLERANCES.socketSizeMm + 0.8, 2);
    expect(validateGeometry(cutout).valid).toBe(true);
    cutout.dispose();

    // Base dividida más alta (20 mm): el labio superior debe alinearse arriba en Z = 20 mm
    const tallCutout = createMxSocketCutoutGeometry(DEFAULT_TOLERANCES, 20);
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
  it('genera placa de calibración con 3 sockets MX y 3 crucetas (+) válidas en Z=0', () => {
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
      { layerIndex: 1, label: 'Relieve rosa', colorHex: '#f472b6', zStartMm: 8.0, zEndMm: 9.2, pauseLayerNumber: 40 },
      { layerIndex: 2, label: 'Detalles', colorHex: '#0ea5e9', zStartMm: 9.2, zEndMm: 10.0, pauseLayerNumber: 46 },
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
    expect(instructions).toContain('Capa 40');
    expect(instructions).toContain('Capa 46');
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
});
