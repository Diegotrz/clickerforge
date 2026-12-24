import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {
  ClickerBuildResult,
  KeyringConfig,
  Mesh3DConfig,
  SwitchTolerances,
} from '../types/clicker';
import {
  csgIntersect,
  mergeGeometriesClean,
  normalizeGeometryForCSG,
  validateGeometry,
} from '../cad/csgOps';
import {
  SWITCH_CHAMBER_EXTRA_MM,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
} from '../cad/mxGeometry';
import { estimatePrintMetrics } from '../cad/stlExporter';
import { computeColorLayers } from './templates';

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
  const bottomCap = new THREE.SphereGeometry(11.5, 20, 12, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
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
              `No se pudo leer "${file.name}": ${error instanceof Error ? error.message : String(error)}`
            )
          )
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

    const merged = meshes.length === 1 ? normalizeGeometryForCSG(meshes[0]) : mergeGeometriesClean(meshes);
    for (const g of meshes) g.dispose();
    if (!validateGeometry(merged).valid) {
      merged.dispose();
      throw new Error(`Las mallas en "${file.name}" no generaron geometría válida.`);
    }
    return merged;
  }

  throw new Error(
    `Formato no soportado para "${file.name}". Usa archivos .STL, .GLB o .GLTF.`
  );
}

function createSliceBox(
  spanXY: number,
  zMin: number,
  zMax: number
): THREE.BufferGeometry {
  const height = Math.max(0.1, zMax - zMin);
  const box = new THREE.BoxGeometry(spanXY, spanXY, height);
  box.translate(0, 0, zMin + height / 2);
  const clean = normalizeGeometryForCSG(box);
  box.dispose();
  return clean;
}

/**
 * Convierte cualquier BufferGeometry externa en un clicker MX listo para imprimir.
 */
export function convertExternalMeshToClicker(
  sourceGeometry: THREE.BufferGeometry,
  config: Mesh3DConfig,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  infillFactor = 0.45
): ClickerBuildResult {
  const warnings: string[] = [];
  const working = normalizeGeometryForCSG(sourceGeometry);

  if (config.yUpToZUp) {
    working.rotateX(Math.PI / 2);
  }
  if (config.rotateZDeg) {
    working.rotateZ(THREE.MathUtils.degToRad(config.rotateZDeg));
  }

  working.computeBoundingBox();
  if (!working.boundingBox || working.boundingBox.isEmpty()) {
    working.dispose();
    throw new Error('La geometría externa está vacía o tiene dimensiones inválidas.');
  }

  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  working.boundingBox.getSize(rawSize);
  working.boundingBox.getCenter(rawCenter);

  // Center on XY and sit flat on Z = 0
  working.translate(-rawCenter.x, -rawCenter.y, -working.boundingBox.min.z);

  const footprintMax = Math.max(rawSize.x, rawSize.y, 1e-3);
  const minSafeFootprint = tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM + 4.4;
  const targetSizeMm = Math.max(18, config.targetSizeMm || 36);
  const scaleFactor = targetSizeMm / footprintMax;

  working.scale(scaleFactor, scaleFactor, scaleFactor);
  working.computeBoundingBox();
  working.computeBoundingSphere();

  const scaledSize = new THREE.Vector3();
  working.boundingBox!.getSize(scaledSize);

  const baseHeightMm = getBaseHeightMm(tolerances);
  const capBaseHeightMm = getCapBaseHeightMm(tolerances);

  if (scaledSize.x < minSafeFootprint || scaledSize.y < minSafeFootprint) {
    warnings.push(
      `El modelo (${scaledSize.x.toFixed(1)}×${scaledSize.y.toFixed(1)} mm) es estrecho para el socket MX; se añadió una base de refuerzo redondeada.`
    );
  }

  let baseGeometry: THREE.BufferGeometry;
  let capGeometry: THREE.BufferGeometry;
  let bandSpecs: Array<{ label: string; colorHex: string; heightMm: number }> = [];

  if (config.convertMode === 'split') {
    const cutRatio = Math.max(0.2, Math.min(0.8, config.cutRatio || 0.45));
    const cutZ = Math.max(0.5, scaledSize.z * cutRatio);
    const sliceSpan = Math.max(scaledSize.x, scaledSize.y) + 8;

    const lowerSliceBox = createSliceBox(sliceSpan, -2, cutZ);
    const upperSliceBox = createSliceBox(sliceSpan, cutZ, scaledSize.z + 2);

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

    // Validate slices; fallback warnings if model was too thin
    lowerHalf.computeBoundingBox();
    upperHalf.computeBoundingBox();

    const lowerBox = lowerHalf.boundingBox;
    const upperBox = upperHalf.boundingBox;

    // Pad lower half so it always houses the full MX socket height & walls safely
    const lowerW = Math.max(
      minSafeFootprint,
      lowerBox ? lowerBox.max.x - lowerBox.min.x : minSafeFootprint
    );
    const lowerD = Math.max(
      minSafeFootprint,
      lowerBox ? lowerBox.max.y - lowerBox.min.y : minSafeFootprint
    );
    const lowerH = lowerBox ? lowerBox.max.z - lowerBox.min.z : 0;

    if (lowerH < baseHeightMm) {
      warnings.push(
        `La mitad inferior mide ${lowerH.toFixed(1)} mm (< ${baseHeightMm.toFixed(1)} mm requeridos por el socket MX); se agregó un zócalo inferior de soporte.`
      );
    }

    let outerBaseSolid: THREE.BufferGeometry;
    if (!lowerBox || lowerBox.isEmpty() || !validateGeometry(lowerHalf).valid) {
      const padShape = createRoundedRectShape(lowerW, lowerD, Math.min(6, lowerW * 0.2));
      outerBaseSolid = extrudeShapeZ(padShape, baseHeightMm, 0);
      lowerHalf.dispose();
    } else if (
      lowerH < baseHeightMm ||
      lowerBox.max.x - lowerBox.min.x < minSafeFootprint ||
      lowerBox.max.y - lowerBox.min.y < minSafeFootprint
    ) {
      const padH = Math.max(0.1, baseHeightMm - lowerH);
      const padShape = createRoundedRectShape(lowerW, lowerD, Math.min(6, Math.min(lowerW, lowerD) * 0.22));
      const pad = extrudeShapeZ(padShape, Math.max(padH + 0.15, 2.0), 0);
      const raisedLower = lowerHalf.clone();
      raisedLower.translate(0, 0, Math.max(0, baseHeightMm - lowerH));
      outerBaseSolid = mergeGeometriesClean([pad, raisedLower]);
      pad.dispose();
      raisedLower.dispose();
      lowerHalf.dispose();
    } else {
      outerBaseSolid = lowerHalf;
    }

    baseGeometry = buildMxBaseFromOuterSolid(outerBaseSolid, tolerances, keyring);
    outerBaseSolid.dispose();

    // Prepare upper half as cap resting flat on Z = 0
    let upperSolid: THREE.BufferGeometry;
    if (!upperBox || upperBox.isEmpty() || !validateGeometry(upperHalf).valid) {
      warnings.push('La mitad superior quedó demasiado delgada; se creó una tapa MX de respaldo.');
      const fallbackShape = createRoundedRectShape(
        Math.max(minSafeFootprint, scaledSize.x),
        Math.max(minSafeFootprint, scaledSize.y),
        Math.min(5, scaledSize.x * 0.2)
      );
      upperSolid = extrudeShapeZ(fallbackShape, capBaseHeightMm, 0);
      upperHalf.dispose();
    } else {
      upperHalf.translate(0, 0, -upperBox.min.z);
      upperHalf.computeBoundingBox();
      const uH = upperHalf.boundingBox!.max.z - upperHalf.boundingBox!.min.z;
      const uW = upperHalf.boundingBox!.max.x - upperHalf.boundingBox!.min.x;
      const uD = upperHalf.boundingBox!.max.y - upperHalf.boundingBox!.min.y;

      if (uH < capBaseHeightMm || uW < minSafeFootprint || uD < minSafeFootprint) {
        warnings.push(
          `La mitad superior (${uH.toFixed(1)} mm) se reforzó con una base de tapa MX de ${capBaseHeightMm.toFixed(1)} mm para alojar la cruceta.`
        );
        const capW = Math.max(minSafeFootprint, uW);
        const capD = Math.max(minSafeFootprint, uD);
        const capPadShape = createRoundedRectShape(capW, capD, Math.min(5.5, Math.min(capW, capD) * 0.22));
        const capPad = extrudeShapeZ(capPadShape, capBaseHeightMm, 0);
        const upperTop = upperHalf.clone();
        upperTop.translate(0, 0, capBaseHeightMm - 0.15);
        upperSolid = mergeGeometriesClean([capPad, upperTop]);
        capPad.dispose();
        upperTop.dispose();
        upperHalf.dispose();
      } else {
        upperSolid = upperHalf;
      }
    }

    capGeometry = buildMxCapFromOuterSolid(upperSolid, tolerances);
    upperSolid.dispose();

    capGeometry.computeBoundingBox();
    const totalCapH = capGeometry.boundingBox ? capGeometry.boundingBox.max.z : capBaseHeightMm;
    const upperFeatureH = Math.max(0, totalCapH - capBaseHeightMm);

    bandSpecs = [
      { label: 'Base Tapa MX', colorHex: config.baseColorHex, heightMm: Math.min(capBaseHeightMm, totalCapH) },
      ...(upperFeatureH > 0.2
        ? [{ label: 'Figura Superior', colorHex: config.capColorHex, heightMm: upperFeatureH }]
        : []),
    ];
  } else {
    // 'cap-only': keep full model resting on top of a standard rounded MX cap
    const padW = Math.max(minSafeFootprint, scaledSize.x + 2.0);
    const padD = Math.max(minSafeFootprint, scaledSize.y + 2.0);
    const radius = Math.min(6.0, Math.min(padW, padD) * 0.2);

    const baseShape = createRoundedRectShape(padW, padD, radius);
    const outerBaseSolid = extrudeShapeZ(baseShape, baseHeightMm, 0, {
      enabled: true,
      thickness: 0.45,
      size: 0.4,
      segments: 2,
    });
    baseGeometry = buildMxBaseFromOuterSolid(outerBaseSolid, tolerances, keyring);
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
    capGeometry = mergeGeometriesClean([capBody, working]);
    capBody.dispose();
    working.dispose();

    bandSpecs = [
      { label: 'Base de Tapa', colorHex: config.baseColorHex, heightMm: capBaseHeightMm },
      { label: 'Figura 3D', colorHex: config.capColorHex, heightMm: scaledSize.z - 0.15 },
    ];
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
