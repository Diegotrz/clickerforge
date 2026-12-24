import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {
  ClickerBuildResult,
  KeyringConfig,
  Mesh3DConfig,
  MeshTransformSummary,
  SwitchTolerances,
} from '../types/clicker';
import {
  csgIntersect,
  getGeometryTriangleCount,
  mergeGeometriesClean,
  normalizeGeometryForCSG,
  removeFloatingIslands,
  validateGeometry,
} from '../cad/csgOps';
import {
  CAP_ROOF_THICKNESS_MM,
  HIDDEN_CAP_POCKET_DEPTH_MM,
  HIDDEN_CAP_POCKET_SIZE_MM,
  SWITCH_CHAMBER_EXTRA_MM,
  attachCrownKeyringIfNeeded,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  buildMxHiddenCapFromOuterSolid,
  buildMxSolidCapFromOuterSolid,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
  getHiddenBaseHeightMm,
} from '../cad/mxGeometry';
import { estimatePrintMetrics } from '../cad/stlExporter';
import { computeColorLayers } from './templates';

const DENSE_MESH_TRIANGLE_THRESHOLD = 80_000;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function getSortedPercentile(sorted: Float32Array, p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const idx = clamp(p, 0, 1) * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(n - 1, lo + 1);
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

/**
 * Crea la matriz de orientación determinista 4×4 para una malla externa.
 * Orden: conversión opcional Y-up→Z-up (+90° en X), luego rotaciones locales X, Y, Z.
 */
export function buildMeshOrientationMatrix(
  config: Pick<Mesh3DConfig, 'yUpToZUp' | 'rotateXDeg' | 'rotateYDeg' | 'rotateZDeg'>,
): THREE.Matrix4 {
  const mat = new THREE.Matrix4();
  const step = new THREE.Matrix4();

  if (config.yUpToZUp) {
    step.makeRotationX(Math.PI / 2);
    mat.premultiply(step);
  }
  if (config.rotateXDeg) {
    step.makeRotationX(THREE.MathUtils.degToRad(config.rotateXDeg));
    mat.premultiply(step);
  }
  if (config.rotateYDeg) {
    step.makeRotationY(THREE.MathUtils.degToRad(config.rotateYDeg));
    mat.premultiply(step);
  }
  if (config.rotateZDeg) {
    step.makeRotationZ(THREE.MathUtils.degToRad(config.rotateZDeg));
    mat.premultiply(step);
  }

  return mat;
}

/**
 * Calcula en CPU (sin clonar la geometría) la escala óptima, centroide por mediana
 * de la banda de corte (±15%) y dimensiones finales en mm para vista previa GPU 60 FPS y CSG.
 */
export function computeMeshTransformSummary(
  sourceGeometry: THREE.BufferGeometry,
  config: Mesh3DConfig,
  tolerances: SwitchTolerances,
): MeshTransformSummary {
  const posAttr = sourceGeometry.getAttribute('position');
  const triangleCount = getGeometryTriangleCount(sourceGeometry);

  if (!posAttr || posAttr.count === 0) {
    return {
      scaleFactor: 1,
      widthMm: 0,
      depthMm: 0,
      heightMm: 0,
      cutZMm: 0,
      offsetMm: [0, 0, 0],
      centroidXYMm: [0, 0],
      sectionWidthMm: 0,
      sectionDepthMm: 0,
      lowerHeightMm: 0,
      upperHeightMm: 0,
      meetsSwitchRequirements: false,
      triangleCount: 0,
    };
  }

  const orientMat = buildMeshOrientationMatrix(config);
  const m = orientMat.elements;
  const m0 = m[0], m1 = m[1], m2 = m[2];
  const m4 = m[4], m5 = m[5], m6 = m[6];
  const m8 = m[8], m9 = m[9], m10 = m[10];

  const vertexCount = posAttr.count;
  const arr = posAttr.array;
  const isFastF32 =
    arr instanceof Float32Array &&
    posAttr.itemSize === 3 &&
    !(posAttr instanceof THREE.InterleavedBufferAttribute);

  // Paso 1: bounds rotados sin clonar ni asignar vectores
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  // Para mallas gigantes (>120k vértices), muestrear como máximo ~60k vértices para la mediana
  const sampleStride = Math.max(1, Math.floor(vertexCount / 60_000));

  for (let i = 0; i < vertexCount; i++) {
    let lx: number, ly: number, lz: number;
    if (isFastF32) {
      const b = i * 3;
      lx = (arr as Float32Array)[b];
      ly = (arr as Float32Array)[b + 1];
      lz = (arr as Float32Array)[b + 2];
    } else {
      lx = posAttr.getX(i);
      ly = posAttr.getY(i);
      lz = posAttr.getZ(i);
    }

    if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(lz)) continue;

    const rx = m0 * lx + m4 * ly + m8 * lz;
    const ry = m1 * lx + m5 * ly + m9 * lz;
    const rz = m2 * lx + m6 * ly + m10 * lz;

    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
    if (rz < minZ) minZ = rz;
    if (rz > maxZ) maxZ = rz;
  }

  const rawW = Math.max(1e-3, maxX - minX);
  const rawD = Math.max(1e-3, maxY - minY);
  const rawH = Math.max(1e-3, maxZ - minZ);
  const cutRatio = clamp(config.cutRatio || 0.48, 0.2, 0.8);

  const bandZMin =
    config.convertMode === 'split'
      ? minZ + rawH * cutRatio - rawH * 0.15
      : minZ;
  const bandZMax =
    config.convertMode === 'split'
      ? minZ + rawH * cutRatio + rawH * 0.15
      : minZ + rawH * 0.30;

  // Paso 2: recolectar X/Y en la banda de corte ±15%
  const bandXs: number[] = [];
  const bandYs: number[] = [];

  for (let i = 0; i < vertexCount; i += sampleStride) {
    let lx: number, ly: number, lz: number;
    if (isFastF32) {
      const b = i * 3;
      lx = (arr as Float32Array)[b];
      ly = (arr as Float32Array)[b + 1];
      lz = (arr as Float32Array)[b + 2];
    } else {
      lx = posAttr.getX(i);
      ly = posAttr.getY(i);
      lz = posAttr.getZ(i);
    }

    if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(lz)) continue;
    const rz = m2 * lx + m6 * ly + m10 * lz;
    if (rz >= bandZMin && rz <= bandZMax) {
      bandXs.push(m0 * lx + m4 * ly + m8 * lz);
      bandYs.push(m1 * lx + m5 * ly + m9 * lz);
    }
  }

  // Fallback a todos los vértices muestreados si la banda quedó muy escasa
  if (bandXs.length < 6) {
    bandXs.length = 0;
    bandYs.length = 0;
    for (let i = 0; i < vertexCount; i += sampleStride) {
      let lx: number, ly: number, lz: number;
      if (isFastF32) {
        const b = i * 3;
        lx = (arr as Float32Array)[b];
        ly = (arr as Float32Array)[b + 1];
        lz = (arr as Float32Array)[b + 2];
      } else {
        lx = posAttr.getX(i);
        ly = posAttr.getY(i);
        lz = posAttr.getZ(i);
      }
      if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(lz)) continue;
      bandXs.push(m0 * lx + m4 * ly + m8 * lz);
      bandYs.push(m1 * lx + m5 * ly + m9 * lz);
    }
  }

  const sortedX = Float32Array.from(bandXs).sort();
  const sortedY = Float32Array.from(bandYs).sort();

  const cx = getSortedPercentile(sortedX, 0.5);
  const cy = getSortedPercentile(sortedY, 0.5);

  const usePercentiles = sortedX.length >= 64;
  const loX = usePercentiles ? getSortedPercentile(sortedX, 0.02) : sortedX[0];
  const hiX = usePercentiles ? getSortedPercentile(sortedX, 0.98) : sortedX[sortedX.length - 1];
  const loY = usePercentiles ? getSortedPercentile(sortedY, 0.02) : sortedY[0];
  const hiY = usePercentiles ? getSortedPercentile(sortedY, 0.98) : sortedY[sortedY.length - 1];

  const bandSpanX = Math.max(1e-3, hiX - loX);
  const bandSpanY = Math.max(1e-3, hiY - loY);
  const rawSectionW = Math.max(bandSpanX * 0.15, 2 * Math.min(cx - loX, hiX - cx));
  const rawSectionD = Math.max(bandSpanY * 0.15, 2 * Math.min(cy - loY, hiY - cy));

  // Requisitos mínimos físicos del switch MX
  const isHiddenStyle = config.switchStyle === 'hidden';
  const minSwitchSpanMm = tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM + 4.4;
  const minCapPocketSpanMm = HIDDEN_CAP_POCKET_SIZE_MM + 3.6;
  const minLowerHeightMm = isHiddenStyle
    ? getHiddenBaseHeightMm(tolerances)
    : getBaseHeightMm(tolerances);
  const minUpperHeightMm =
    config.convertMode === 'split' && isHiddenStyle
      ? HIDDEN_CAP_POCKET_DEPTH_MM + CAP_ROOF_THICKNESS_MM
      : tolerances.stemDepthMm + 2.5;

  const measureBandSpanAtZ = (rawCenterZ: number, rawHalfBand: number): { w: number; d: number } | null => {
    const zLo = rawCenterZ - rawHalfBand;
    const zHi = rawCenterZ + rawHalfBand;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < vertexCount; i += sampleStride) {
      let lx: number, ly: number, lz: number;
      if (isFastF32) {
        const b = i * 3;
        lx = (arr as Float32Array)[b];
        ly = (arr as Float32Array)[b + 1];
        lz = (arr as Float32Array)[b + 2];
      } else {
        lx = posAttr.getX(i);
        ly = posAttr.getY(i);
        lz = posAttr.getZ(i);
      }
      if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(lz)) continue;
      const rz = m2 * lx + m6 * ly + m10 * lz;
      if (rz >= zLo && rz <= zHi) {
        xs.push(m0 * lx + m4 * ly + m8 * lz);
        ys.push(m1 * lx + m5 * ly + m9 * lz);
      }
    }
    if (xs.length < 6) return null;
    const sX = Float32Array.from(xs).sort();
    const sY = Float32Array.from(ys).sort();
    const useP = sX.length >= 64;
    const lxMin = useP ? getSortedPercentile(sX, 0.02) : sX[0];
    const lxMax = useP ? getSortedPercentile(sX, 0.98) : sX[sX.length - 1];
    const lyMin = useP ? getSortedPercentile(sY, 0.02) : sY[0];
    const lyMax = useP ? getSortedPercentile(sY, 0.98) : sY[sY.length - 1];
    const spanX = Math.max(1e-3, lxMax - lxMin);
    const spanY = Math.max(1e-3, lyMax - lyMin);
    return {
      w: Math.max(spanX * 0.15, 2 * Math.min(cx - lxMin, lxMax - cx)),
      d: Math.max(spanY * 0.15, 2 * Math.min(cy - lyMin, lyMax - cy)),
    };
  };

  let scaleFactor: number;
  if (config.autoScaleToSwitch) {
    const scaleX = minSwitchSpanMm / Math.max(rawSectionW, 1e-3);
    const scaleY = minSwitchSpanMm / Math.max(rawSectionD, 1e-3);
    if (config.convertMode === 'split') {
      const scaleLower = minLowerHeightMm / Math.max(rawH * cutRatio, 1e-3);
      const scaleUpper = minUpperHeightMm / Math.max(rawH * (1 - cutRatio), 1e-3);
      scaleFactor = Math.max(scaleX, scaleY, scaleLower, scaleUpper);

      // Iteración de 2 pasos en modo 'hidden' para asegurar pared alrededor del bolsillo superior (cutZ + 4.6 mm)
      if (isHiddenStyle) {
        const rawCutZ = minZ + rawH * cutRatio;
        for (let iter = 0; iter < 2; iter++) {
          const upperRawZ = rawCutZ + HIDDEN_CAP_POCKET_DEPTH_MM / Math.max(scaleFactor, 1e-4);
          const halfBand = Math.max(rawH * 0.05, 1.5 / Math.max(scaleFactor, 1e-4));
          const upperBand = measureBandSpanAtZ(upperRawZ, halfBand);
          if (!upperBand) break;
          const reqScale = Math.max(
            minCapPocketSpanMm / Math.max(upperBand.w, 1e-3),
            minCapPocketSpanMm / Math.max(upperBand.d, 1e-3),
          );
          if (reqScale > scaleFactor + 1e-4) {
            scaleFactor = reqScale;
          } else {
            break;
          }
        }
      }
    } else {
      scaleFactor = Math.max(scaleX, scaleY, 28 / Math.max(rawW, rawD, 1e-3));
    }
  } else {
    const targetSizeMm = clamp(config.targetSizeMm || 36, 25, 85);
    scaleFactor = targetSizeMm / Math.max(rawW, rawD, 1e-3);
  }

  let hiddenUpperFits = true;
  if (config.convertMode === 'split' && isHiddenStyle) {
    const rawCutZ = minZ + rawH * cutRatio;
    const upperRawZ = rawCutZ + HIDDEN_CAP_POCKET_DEPTH_MM / Math.max(scaleFactor, 1e-4);
    const halfBand = Math.max(rawH * 0.05, 1.5 / Math.max(scaleFactor, 1e-4));
    const upperBand = measureBandSpanAtZ(upperRawZ, halfBand);
    if (upperBand) {
      hiddenUpperFits =
        upperBand.w * scaleFactor >= minCapPocketSpanMm - 0.15 &&
        upperBand.d * scaleFactor >= minCapPocketSpanMm - 0.15;
    }
  }

  const widthMm = rawW * scaleFactor;
  const depthMm = rawD * scaleFactor;
  const heightMm = rawH * scaleFactor;
  const sectionWidthMm = rawSectionW * scaleFactor;
  const sectionDepthMm = rawSectionD * scaleFactor;

  const lowerHeightMm =
    config.convertMode === 'split' ? Math.max(0.5, heightMm * cutRatio) : minLowerHeightMm;
  const upperHeightMm =
    config.convertMode === 'split' ? Math.max(0.5, heightMm - lowerHeightMm) : heightMm;
  const cutZMm = config.convertMode === 'split' ? lowerHeightMm : minLowerHeightMm;

  const switchOffsetXMm = clamp(config.switchOffsetXMm || 0, -15, 15);
  const switchOffsetYMm = clamp(config.switchOffsetYMm || 0, -15, 15);

  const offsetMm: [number, number, number] = [
    -cx * scaleFactor - switchOffsetXMm,
    -cy * scaleFactor - switchOffsetYMm,
    -minZ * scaleFactor,
  ];

  const meetsSwitchRequirements =
    config.convertMode === 'split'
      ? sectionWidthMm >= minSwitchSpanMm - 0.15 &&
        sectionDepthMm >= minSwitchSpanMm - 0.15 &&
        lowerHeightMm >= minLowerHeightMm - 0.15 &&
        upperHeightMm >= minUpperHeightMm - 0.15 &&
        hiddenUpperFits
      : sectionWidthMm >= minSwitchSpanMm - 0.15 && sectionDepthMm >= minSwitchSpanMm - 0.15;

  return {
    scaleFactor,
    widthMm,
    depthMm,
    heightMm,
    cutZMm,
    offsetMm,
    centroidXYMm: [cx, cy],
    sectionWidthMm,
    sectionDepthMm,
    lowerHeightMm,
    upperHeightMm,
    meetsSwitchRequirements,
    triangleCount,
  };
}

/**
 * Crea una figurita sencilla de prueba offline (osito/muñequito Y-up) para demostrar el conversor.
 */
export function createSampleExternalMesh(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Body (chunky rounded torso resting on Y = 0)
  const body = new THREE.CylinderGeometry(9.5, 11.5, 15, 24);
  body.translate(0, 7.5, 0);
  parts.push(body);

  // Belly base cap so body reads plump and solid
  const bottomCap = new THREE.SphereGeometry(
    11.5,
    20,
    12,
    0,
    Math.PI * 2,
    Math.PI * 0.5,
    Math.PI * 0.5,
  );
  bottomCap.scale(1, 0.25, 1);
  bottomCap.translate(0, 2.8, 0);
  parts.push(bottomCap);

  // Head
  const head = new THREE.SphereGeometry(8.8, 24, 18);
  head.scale(1.06, 0.96, 1.0);
  head.translate(0, 20.5, 0);
  parts.push(head);

  // Ears
  const earL = new THREE.SphereGeometry(3.2, 16, 12);
  earL.translate(-6.8, 27.6, 0);
  const earR = new THREE.SphereGeometry(3.2, 16, 12);
  earR.translate(6.8, 27.6, 0);
  parts.push(earL, earR);

  // Snout
  const snout = new THREE.SphereGeometry(3.3, 16, 12);
  snout.scale(1.15, 0.85, 0.78);
  snout.translate(0, 19.2, 8.2);
  parts.push(snout);

  const merged = mergeGeometriesClean(parts);
  for (const p of parts) p.dispose();

  // Align bottom cleanly to Y = 0
  merged.computeBoundingBox();
  if (merged.boundingBox) {
    merged.translate(0, -merged.boundingBox.min.y, 0);
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Carga un archivo .STL, .GLB o .GLTF y devuelve una sola BufferGeometry normalizada.
 */
export async function parseUploadedMeshFile(file: File): Promise<THREE.BufferGeometry> {
  const lower = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();

  if (lower.endsWith('.stl')) {
    const loader = new STLLoader();
    const raw = loader.parse(buffer);
    const normalized = normalizeGeometryForCSG(raw);
    raw.dispose();
    if (!validateGeometry(normalized).valid) {
      normalized.dispose();
      throw new Error(`El archivo STL "${file.name}" no contiene triángulos válidos.`);
    }
    return normalized;
  }

  if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(
        buffer,
        '',
        (result) => resolve(result),
        (error) =>
          reject(
            new Error(
              `No se pudo leer "${file.name}": ${error instanceof Error ? error.message : String(error)}`,
            ),
          ),
      );
    });

    gltf.scene.updateMatrixWorld(true);
    const meshes: THREE.BufferGeometry[] = [];
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        const cloned = obj.geometry.clone();
        cloned.applyMatrix4(obj.matrixWorld);
        meshes.push(cloned);
      }
    });

    if (meshes.length === 0) {
      throw new Error(`El archivo "${file.name}" no contiene ninguna malla 3D utilizable.`);
    }

    const merged =
      meshes.length === 1 ? normalizeGeometryForCSG(meshes[0]) : mergeGeometriesClean(meshes);
    for (const g of meshes) g.dispose();
    if (!validateGeometry(merged).valid) {
      merged.dispose();
      throw new Error(`Las mallas en "${file.name}" no generaron geometría válida.`);
    }
    return merged;
  }

  throw new Error(`Formato no soportado para "${file.name}". Usa archivos .STL, .GLB o .GLTF.`);
}

function createSliceBoxFromBounds(
  box: THREE.Box3,
  zMin: number,
  zMax: number,
): THREE.BufferGeometry {
  const pad = 4;
  const spanX = Math.max(10, box.max.x - box.min.x + pad * 2);
  const spanY = Math.max(10, box.max.y - box.min.y + pad * 2);
  const centerX = (box.min.x + box.max.x) / 2;
  const centerY = (box.min.y + box.max.y) / 2;
  const height = Math.max(0.1, zMax - zMin);

  const slice = new THREE.BoxGeometry(spanX, spanY, height);
  slice.translate(centerX, centerY, zMin + height / 2);
  const clean = normalizeGeometryForCSG(slice);
  slice.dispose();
  return clean;
}

/**
 * Convierte cualquier BufferGeometry externa en un clicker MX listo para imprimir.
 * - Centra en el centroide por mediana de la banda ±15% del corte (inmune a colas/orejas).
 * - Auto-escala para cubrir el socket MX si `config.autoScaleToSwitch === true`.
 * - NO añade bloques de refuerzo feos salvo que `config.addReinforcementPedestal === true`.
 */
export function convertExternalMeshToClicker(
  sourceGeometry: THREE.BufferGeometry,
  config: Mesh3DConfig,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  infillFactor = 0.45,
): ClickerBuildResult {
  const warnings: string[] = [];
  const summary = computeMeshTransformSummary(sourceGeometry, config, tolerances);

  if (summary.triangleCount === 0) {
    throw new Error('La geometría externa está vacía o tiene dimensiones inválidas.');
  }

  if (summary.triangleCount > DENSE_MESH_TRIANGLE_THRESHOLD) {
    warnings.push(
      `Malla densa (${summary.triangleCount.toLocaleString('es-GT')} triángulos). El corte se ejecuta en segundo plano.`,
    );
  }

  const working = normalizeGeometryForCSG(sourceGeometry);
  const orientMat = buildMeshOrientationMatrix(config);
  working.applyMatrix4(orientMat);
  working.scale(summary.scaleFactor, summary.scaleFactor, summary.scaleFactor);
  working.translate(summary.offsetMm[0], summary.offsetMm[1], summary.offsetMm[2]);
  working.computeBoundingBox();
  working.computeBoundingSphere();

  const workingBox = working.boundingBox!;
  const isHiddenStyle = config.switchStyle === 'hidden';
  const baseHeightMm = isHiddenStyle
    ? getHiddenBaseHeightMm(tolerances)
    : getBaseHeightMm(tolerances);
  const standardBaseHeightMm = getBaseHeightMm(tolerances);
  const capBaseHeightMm = getCapBaseHeightMm(tolerances);
  const minSwitchSpanMm = tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM + 4.4;
  const minUpperHeightMm =
    config.convertMode === 'split' && isHiddenStyle
      ? HIDDEN_CAP_POCKET_DEPTH_MM + CAP_ROOF_THICKNESS_MM
      : tolerances.stemDepthMm + 2.5;

  let baseGeometry: THREE.BufferGeometry;
  let capGeometry: THREE.BufferGeometry;
  let bandSpecs: Array<{ label: string; colorHex: string; heightMm: number }> = [];

  if (config.convertMode === 'split') {
    const cutZ = summary.cutZMm;
    const lowerSliceBox = createSliceBoxFromBounds(workingBox, -2, cutZ);
    const upperSliceBox = createSliceBoxFromBounds(workingBox, cutZ, workingBox.max.z + 2);

    let lowerHalf: THREE.BufferGeometry;
    let upperHalf: THREE.BufferGeometry;
    try {
      lowerHalf = csgIntersect(working, lowerSliceBox);
      upperHalf = csgIntersect(working, upperSliceBox);
    } finally {
      lowerSliceBox.dispose();
      upperSliceBox.dispose();
      working.dispose();
    }

    lowerHalf.computeBoundingBox();
    upperHalf.computeBoundingBox();

    const lowerBox = lowerHalf.boundingBox;
    const upperBox = upperHalf.boundingBox;

    const lowerValid = Boolean(lowerBox && !lowerBox.isEmpty() && validateGeometry(lowerHalf).valid);
    const upperValid = Boolean(upperBox && !upperBox.isEmpty() && validateGeometry(upperHalf).valid);

    const lowerH = lowerBox ? lowerBox.max.z - lowerBox.min.z : 0;
    const lowerNeedsPad =
      lowerH < baseHeightMm ||
      summary.sectionWidthMm < minSwitchSpanMm ||
      summary.sectionDepthMm < minSwitchSpanMm;

    let outerBaseSolid: THREE.BufferGeometry;
    if (!lowerValid) {
      warnings.push('La mitad inferior quedó vacía tras el corte; se generó un zócalo de respaldo.');
      const padShape = createRoundedRectShape(minSwitchSpanMm, minSwitchSpanMm, 5);
      outerBaseSolid = extrudeShapeZ(padShape, baseHeightMm, 0);
      lowerHalf.dispose();
    } else if (config.addReinforcementPedestal) {
      const padW = Math.max(minSwitchSpanMm, summary.sectionWidthMm + 2.0);
      const padD = Math.max(minSwitchSpanMm, summary.sectionDepthMm + 2.0);
      const padH = lowerNeedsPad ? Math.max(2.0, baseHeightMm - lowerH + 0.15) : 2.2;
      const padShape = createRoundedRectShape(padW, padD, Math.min(6, Math.min(padW, padD) * 0.22));
      const pad = extrudeShapeZ(padShape, padH, 0, {
        enabled: true,
        thickness: 0.35,
        size: 0.3,
        segments: 1,
      });
      const raisedLower = lowerHalf.clone();
      raisedLower.translate(0, 0, Math.max(0, lowerNeedsPad ? baseHeightMm - lowerH : padH - 0.3));
      outerBaseSolid = mergeGeometriesClean([pad, raisedLower]);
      pad.dispose();
      raisedLower.dispose();
      lowerHalf.dispose();
    } else {
      // Sin pedestal de refuerzo: respetar exactamente la silueta original del personaje
      if (lowerNeedsPad) {
        warnings.push(
          `La mitad inferior (${lowerH.toFixed(1)} mm) o la sección (${summary.sectionWidthMm.toFixed(1)}×${summary.sectionDepthMm.toFixed(1)} mm) es ajustada para el socket MX (${minSwitchSpanMm.toFixed(1)} mm). Activa "Auto-ajustar tamaño" o el pedestal opcional si deseas refuerzo.`,
        );
      }
      outerBaseSolid = lowerHalf;
    }

    baseGeometry = buildMxBaseFromOuterSolid(outerBaseSolid, tolerances, keyring, {
      switchStyle: config.switchStyle,
    });
    outerBaseSolid.dispose();

    // Tapa superior 100% sólida (sin vaciado hueco grande de 16×16 mm) con cruceta (+) directa
    let upperSolid: THREE.BufferGeometry;
    if (!upperValid) {
      warnings.push('La mitad superior quedó vacía tras el corte; se creó una tapa MX de respaldo.');
      const fallbackShape = createRoundedRectShape(minSwitchSpanMm, minSwitchSpanMm, 5);
      upperSolid = extrudeShapeZ(fallbackShape, capBaseHeightMm, 0);
      upperHalf.dispose();
    } else {
      upperHalf.translate(0, 0, -upperBox!.min.z);
      upperHalf.computeBoundingBox();
      const uH = upperHalf.boundingBox!.max.z - upperHalf.boundingBox!.min.z;
      const uW = upperHalf.boundingBox!.max.x - upperHalf.boundingBox!.min.x;
      const uD = upperHalf.boundingBox!.max.y - upperHalf.boundingBox!.min.y;
      const upperNeedsPad =
        uH < minUpperHeightMm ||
        summary.sectionWidthMm < minSwitchSpanMm ||
        summary.sectionDepthMm < minSwitchSpanMm;

      if (config.addReinforcementPedestal) {
        const capW = Math.max(minSwitchSpanMm, Math.min(uW, summary.sectionWidthMm + 1.5));
        const capD = Math.max(minSwitchSpanMm, Math.min(uD, summary.sectionDepthMm + 1.5));
        const capPadShape = createRoundedRectShape(
          capW,
          capD,
          Math.min(5.5, Math.min(capW, capD) * 0.22),
        );
        const capPad = extrudeShapeZ(capPadShape, Math.max(2.0, tolerances.stemDepthMm + 1.2), 0);
        const padH = Math.max(2.0, tolerances.stemDepthMm + 1.2);
        const upperTop = upperHalf.clone();
        upperTop.translate(0, 0, padH - 0.15);
        upperSolid = mergeGeometriesClean([capPad, upperTop]);
        capPad.dispose();
        upperTop.dispose();
        upperHalf.dispose();
      } else {
        if (upperNeedsPad) {
          warnings.push(
            `La mitad superior (${uH.toFixed(1)} mm) es compacta para el vástago MX (${minUpperHeightMm.toFixed(1)} mm mín.).`,
          );
        }
        upperSolid = upperHalf;
      }
    }

    capGeometry =
      config.switchStyle === 'hidden'
        ? buildMxHiddenCapFromOuterSolid(upperSolid, tolerances)
        : buildMxSolidCapFromOuterSolid(upperSolid, tolerances);
    upperSolid.dispose();

    // Limpiar islas flotantes de la figura antes de unir la argolla en la coronilla
    const cleanedCapPreRing = removeFloatingIslands(capGeometry);
    if (cleanedCapPreRing !== capGeometry) {
      capGeometry.dispose();
      capGeometry = cleanedCapPreRing;
    }
    capGeometry = attachCrownKeyringIfNeeded(capGeometry, keyring);

    capGeometry.computeBoundingBox();
    const totalCapH = capGeometry.boundingBox ? capGeometry.boundingBox.max.z : capBaseHeightMm;

    if (config.addReinforcementPedestal) {
      const padH = Math.max(2.0, tolerances.stemDepthMm + 1.2);
      const upperFeatureH = Math.max(0, totalCapH - padH);
      bandSpecs = [
        { label: 'Pedestal Tapa MX', colorHex: config.baseColorHex, heightMm: Math.min(padH, totalCapH) },
        ...(upperFeatureH > 0.2
          ? [{ label: 'Figura Superior', colorHex: config.capColorHex, heightMm: upperFeatureH }]
          : []),
      ];
    } else {
      bandSpecs = [
        { label: 'Tapa Figura 3D', colorHex: config.capColorHex, heightMm: totalCapH },
      ];
    }
  } else {
    // 'cap-only': figura completa montada encima de tapa y base MX
    const padW = config.addReinforcementPedestal
      ? Math.max(minSwitchSpanMm, summary.widthMm + 2.0)
      : Math.max(minSwitchSpanMm, Math.min(summary.sectionWidthMm + 2.0, summary.widthMm + 1.0));
    const padD = config.addReinforcementPedestal
      ? Math.max(minSwitchSpanMm, summary.depthMm + 2.0)
      : Math.max(minSwitchSpanMm, Math.min(summary.sectionDepthMm + 2.0, summary.depthMm + 1.0));
    const radius = Math.min(6.0, Math.min(padW, padD) * 0.2);

    const baseShape = createRoundedRectShape(padW, padD, radius);
    const outerBaseSolid = extrudeShapeZ(baseShape, standardBaseHeightMm, 0, {
      enabled: true,
      thickness: 0.45,
      size: 0.4,
      segments: 2,
    });
    baseGeometry = buildMxBaseFromOuterSolid(outerBaseSolid, tolerances, keyring, {
      switchStyle: 'compact',
    });
    outerBaseSolid.dispose();

    const capShape = createRoundedRectShape(padW * 0.96, padD * 0.96, radius * 0.9);
    const outerCapSolid = extrudeShapeZ(capShape, capBaseHeightMm, 0, {
      enabled: true,
      thickness: 0.35,
      size: 0.3,
      segments: 2,
    });
    const capBody = buildMxCapFromOuterSolid(outerCapSolid, tolerances);
    outerCapSolid.dispose();

    // Seat model cleanly 0.15 mm into the cap roof
    working.translate(0, 0, capBaseHeightMm - 0.15);
    const mergedCap = mergeGeometriesClean([capBody, working]);
    capBody.dispose();
    working.dispose();
    const cleanedCapPreRing = removeFloatingIslands(mergedCap);
    if (cleanedCapPreRing !== mergedCap) {
      mergedCap.dispose();
    }
    capGeometry = attachCrownKeyringIfNeeded(cleanedCapPreRing, keyring);

    bandSpecs = [
      { label: 'Base de Tapa', colorHex: config.baseColorHex, heightMm: capBaseHeightMm },
      { label: 'Figura 3D', colorHex: config.capColorHex, heightMm: Math.max(0.2, summary.heightMm - 0.15) },
    ];
  }

  // Limpieza automática de fragmentos o púas flotantes en la base (la tapa ya se limpió antes de la argolla)
  const cleanedBase = removeFloatingIslands(baseGeometry);
  if (cleanedBase !== baseGeometry) {
    baseGeometry.dispose();
    baseGeometry = cleanedBase;
  }

  const baseCheck = validateGeometry(baseGeometry);
  const capCheck = validateGeometry(capGeometry);
  warnings.push(...baseCheck.warnings, ...capCheck.warnings);

  const colorLayers = computeColorLayers(bandSpecs, tolerances.layerHeightMm, 0);
  const metrics = estimatePrintMetrics(baseGeometry, capGeometry, infillFactor);

  return {
    baseGeometry,
    capGeometry,
    colorLayers,
    estimatedVolumeCm3: metrics.volumeCm3,
    estimatedGramsPLA: metrics.gramsPLA,
    warnings,
  };
}
