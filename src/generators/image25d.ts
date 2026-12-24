import * as THREE from 'three';
import type {
  ClickerBuildResult,
  Image25DConfig,
  KeyringConfig,
  SwitchTolerances,
} from '../types/clicker';
import {
  mergeGeometriesClean,
  validateGeometry,
} from '../cad/csgOps';
import {
  SWITCH_CHAMBER_EXTRA_MM,
  attachCrownKeyringIfNeeded,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
} from '../cad/mxGeometry';
import { estimatePrintMetrics } from '../cad/stlExporter';
import { computeColorLayers } from './templates';

export interface HeightGrid {
  width: number;
  height: number;
  /** Valores normalizados de luminancia/altura en el rango [0, 1]. */
  data: Float32Array;
}

const RELIEF_OVERLAP_MM = 0.15;

/**
 * Genera un patrón geométrico atractivo de 4 niveles para previsualización offline.
 */
export function createSampleHeightGrid(width = 48, height = 48): HeightGrid {
  const w = Math.max(8, Math.round(width));
  const h = Math.max(8, Math.round(height));
  const data = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const ny = (y / (h - 1)) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const nx = (x / (w - 1)) * 2 - 1;
      const dist = Math.hypot(nx, ny);
      const manhattan = Math.abs(nx) + Math.abs(ny);
      const maxAxis = Math.max(Math.abs(nx), Math.abs(ny));
      const angle = Math.atan2(ny, nx);

      let value = 0.08;

      // Outer rounded square badge frame (level 1)
      if (maxAxis < 0.88 && maxAxis > 0.72) {
        value = 0.42;
      }
      // Subtle diagonal star emblem (level 2)
      const starWave = 0.48 + 0.18 * Math.cos(angle * 4);
      if (dist < starWave && dist > 0.22) {
        value = Math.max(value, 0.68);
      }
      // Crisp inner diamond (level 3)
      if (manhattan < 0.34) {
        value = 0.96;
      }
      // Corner pips
      if (Math.abs(nx) > 0.56 && Math.abs(ny) > 0.56 && Math.abs(nx) < 0.68 && Math.abs(ny) < 0.68) {
        value = 0.75;
      }

      data[y * w + x] = value;
    }
  }

  return { width: w, height: h, data };
}

/**
 * Convierte un archivo PNG/JPG/SVG a un HeightGrid de luminancia vía Canvas (solo navegador).
 */
export async function decodeImageFileToHeightGrid(
  file: File,
  resolution: number
): Promise<HeightGrid> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('La decodificación de imágenes requiere un entorno de navegador con Canvas.');
  }

  const size = Math.max(12, Math.min(96, Math.round(resolution || 48)));
  const url = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () =>
        reject(new Error(`No se pudo leer la imagen "${file.name}". Usa PNG, JPG o SVG válido.`));
      element.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo inicializar el contexto Canvas 2D.');
    }

    // White background so transparent PNG/SVG icons yield clean contrast
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);

    const srcW = Math.max(1, img.naturalWidth || img.width || size);
    const srcH = Math.max(1, img.naturalHeight || img.height || size);
    const fitScale = Math.min((size * 0.92) / srcW, (size * 0.92) / srcH);
    const drawW = srcW * fitScale;
    const drawH = srcH * fitScale;
    const drawX = (size - drawW) / 2;
    const drawY = (size - drawH) / 2;

    ctx.drawImage(img, drawX, drawY, drawW, drawH);
    const imageData = ctx.getImageData(0, 0, size, size).data;
    const data = new Float32Array(size * size);

    for (let i = 0; i < size * size; i++) {
      const r = imageData[i * 4] / 255;
      const g = imageData[i * 4 + 1] / 255;
      const b = imageData[i * 4 + 2] / 255;
      const a = imageData[i * 4 + 3] / 255;

      // Blend over white background using alpha
      const rf = r * a + (1 - a);
      const gf = g * a + (1 - a);
      const bf = b * a + (1 - a);
      const lum = 0.2126 * rf + 0.7152 * gf + 0.0722 * bf;

      // By default darker strokes/logos pop upward as raised relief
      data[i] = Math.max(0, Math.min(1, 1 - lum));
    }

    return { width: size, height: size, data };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Cuantiza un HeightGrid a niveles enteros 0..levels-1.
 */
export function quantizeHeightGrid(
  grid: HeightGrid,
  levels: 2 | 3 | 4,
  thresholdBias: number,
  invertRelief: boolean
): Uint8Array {
  const safeLevels = Math.max(2, Math.min(4, levels)) as 2 | 3 | 4;
  const total = grid.width * grid.height;
  const out = new Uint8Array(total);
  const bias = Math.max(-0.5, Math.min(0.5, thresholdBias || 0));

  for (let i = 0; i < total; i++) {
    let v = Math.max(0, Math.min(1, grid.data[i] ?? 0));
    if (invertRelief) v = 1 - v;
    v = Math.max(0, Math.min(1, v + bias));
    const bucket = v >= 1 ? safeLevels - 1 : Math.floor(v * safeLevels);
    out[i] = Math.max(0, Math.min(safeLevels - 1, bucket));
  }

  return out;
}

interface MergedBoxRect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Convierte una máscara de píxeles en rectángulos fusionados por fila y columna
 * para reducir drásticamente el número de triángulos del relieve 2.5D.
 */
function mergeActiveCellsToRects(
  quantized: Uint8Array,
  width: number,
  height: number,
  minLevelInclusive: number
): MergedBoxRect[] {
  const activeRuns = new Map<string, MergedBoxRect>();
  const finished: MergedBoxRect[] = [];

  for (let row = 0; row < height; row++) {
    const rowRuns = new Set<string>();
    let col = 0;

    while (col < width) {
      if (quantized[row * width + col] < minLevelInclusive) {
        col++;
        continue;
      }
      const start = col;
      while (col < width && quantized[row * width + col] >= minLevelInclusive) {
        col++;
      }
      const key = `${start}:${col}`;
      rowRuns.add(key);

      const existing = activeRuns.get(key);
      if (existing) {
        existing.y1 = row + 1;
      } else {
        activeRuns.set(key, { x0: start, x1: col, y0: row, y1: row + 1 });
      }
    }

    for (const [key, rect] of activeRuns.entries()) {
      if (!rowRuns.has(key)) {
        finished.push(rect);
        activeRuns.delete(key);
      }
    }
  }

  for (const rect of activeRuns.values()) {
    finished.push(rect);
  }

  return finished;
}

/**
 * Construye una sola BufferGeometry no-indexada a partir de un conjunto de cajas axis-aligned.
 * Garantiza atributos position, normal y uv válidos sin overhead de BoxGeometry por píxel.
 */
function buildBoxesBufferGeometry(
  rects: MergedBoxRect[],
  gridWidth: number,
  gridHeight: number,
  reliefSpanMm: number,
  zMinMm: number,
  zMaxMm: number
): THREE.BufferGeometry | null {
  if (rects.length === 0) return null;

  const cellW = reliefSpanMm / gridWidth;
  const cellH = reliefSpanMm / gridHeight;
  const halfSpan = reliefSpanMm / 2;

  const vertsPerBox = 36; // 6 faces * 2 triangles * 3 vertices
  const totalVerts = rects.length * vertsPerBox;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let pIdx = 0;
  let uIdx = 0;

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    nx: number, ny: number, nz: number
  ) => {
    positions[pIdx] = ax; positions[pIdx + 1] = ay; positions[pIdx + 2] = az;
    normals[pIdx] = nx; normals[pIdx + 1] = ny; normals[pIdx + 2] = nz;
    uvs[uIdx] = 0; uvs[uIdx + 1] = 0;
    pIdx += 3; uIdx += 2;

    positions[pIdx] = bx; positions[pIdx + 1] = by; positions[pIdx + 2] = bz;
    normals[pIdx] = nx; normals[pIdx + 1] = ny; normals[pIdx + 2] = nz;
    uvs[uIdx] = 1; uvs[uIdx + 1] = 0;
    pIdx += 3; uIdx += 2;

    positions[pIdx] = cx; positions[pIdx + 1] = cy; positions[pIdx + 2] = cz;
    normals[pIdx] = nx; normals[pIdx + 1] = ny; normals[pIdx + 2] = nz;
    uvs[uIdx] = 1; uvs[uIdx + 1] = 1;
    pIdx += 3; uIdx += 2;
  };

  for (const r of rects) {
    const x0 = -halfSpan + r.x0 * cellW;
    const x1 = -halfSpan + r.x1 * cellW;
    // Flip Y so image top row (row=0) faces +Y (top in Z-up view)
    const y1 = halfSpan - r.y0 * cellH;
    const y0 = halfSpan - r.y1 * cellH;

    // +Z (top)
    pushTri(x0, y0, zMaxMm, x1, y0, zMaxMm, x1, y1, zMaxMm, 0, 0, 1);
    pushTri(x0, y0, zMaxMm, x1, y1, zMaxMm, x0, y1, zMaxMm, 0, 0, 1);
    // -Z (bottom)
    pushTri(x0, y1, zMinMm, x1, y1, zMinMm, x1, y0, zMinMm, 0, 0, -1);
    pushTri(x0, y1, zMinMm, x1, y0, zMinMm, x0, y0, zMinMm, 0, 0, -1);
    // +Y (north)
    pushTri(x1, y1, zMinMm, x0, y1, zMinMm, x0, y1, zMaxMm, 0, 1, 0);
    pushTri(x1, y1, zMinMm, x0, y1, zMaxMm, x1, y1, zMaxMm, 0, 1, 0);
    // -Y (south)
    pushTri(x0, y0, zMinMm, x1, y0, zMinMm, x1, y0, zMaxMm, 0, -1, 0);
    pushTri(x0, y0, zMinMm, x1, y0, zMaxMm, x0, y0, zMaxMm, 0, -1, 0);
    // +X (east)
    pushTri(x1, y0, zMinMm, x1, y1, zMinMm, x1, y1, zMaxMm, 1, 0, 0);
    pushTri(x1, y0, zMinMm, x1, y1, zMaxMm, x1, y0, zMaxMm, 1, 0, 0);
    // -X (west)
    pushTri(x0, y1, zMinMm, x0, y0, zMinMm, x0, y0, zMaxMm, -1, 0, 0);
    pushTri(x0, y1, zMinMm, x0, y0, zMaxMm, x0, y1, zMaxMm, -1, 0, 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Construye un clicker MX 2.5D multicolor a partir de un HeightGrid puro (sin DOM).
 */
export function buildImage25DClickerFromGrid(
  grid: HeightGrid,
  config: Image25DConfig,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  infillFactor = 0.45
): ClickerBuildResult {
  const warnings: string[] = [];
  const minFootprint = tolerances.socketSizeMm + SWITCH_CHAMBER_EXTRA_MM + 4.4;
  let sizeMm = Math.max(18, config.sizeMm || 34);

  if (sizeMm < minFootprint + 2) {
    warnings.push(
      `Tamaño ajustado a ${(minFootprint + 2).toFixed(1)} mm para respetar las paredes mínimas del socket MX.`
    );
    sizeMm = minFootprint + 2;
  }

  const levels = Math.max(2, Math.min(4, config.levels)) as 2 | 3 | 4;
  const totalReliefMm = Math.max(0.4, Math.min(5.0, config.reliefHeightMm || 1.6));
  const stepHeightMm = Math.round((totalReliefMm / (levels - 1)) * 1000) / 1000;

  const baseHeightMm = getBaseHeightMm(tolerances);
  const capBaseHeightMm = getCapBaseHeightMm(tolerances);
  const cornerRadius = Math.min(6.0, sizeMm * 0.14);

  // Outer base and cap solids
  const baseShape = createRoundedRectShape(sizeMm, sizeMm, cornerRadius);
  const outerBaseSolid = extrudeShapeZ(baseShape, baseHeightMm, 0, {
    enabled: true,
    thickness: 0.45,
    size: 0.4,
    segments: 2,
  });
  const baseGeometry = buildMxBaseFromOuterSolid(outerBaseSolid, tolerances, keyring);
  outerBaseSolid.dispose();

  const capSizeMm = sizeMm * 0.96;
  const capShape = createRoundedRectShape(capSizeMm, capSizeMm, cornerRadius * 0.9);
  const outerCapSolid = extrudeShapeZ(capShape, capBaseHeightMm, 0, {
    enabled: true,
    thickness: 0.35,
    size: 0.3,
    segments: 2,
  });
  const capBody = buildMxCapFromOuterSolid(outerCapSolid, tolerances);
  outerCapSolid.dispose();

  const quantized = quantizeHeightGrid(
    grid,
    levels,
    config.thresholdBias,
    config.invertRelief
  );

  // Build stacked relief geometries per quantized level (merged run-length rects)
  const reliefSpanMm = capSizeMm * 0.86;
  const reliefGeos: THREE.BufferGeometry[] = [];
  const bandSpecs: Array<{ label: string; colorHex: string; heightMm: number }> = [
    {
      label: 'Tapa Base (Nivel 1)',
      colorHex: config.layerColors[0] ?? '#ffffff',
      heightMm: capBaseHeightMm,
    },
  ];

  let currentZ = capBaseHeightMm;
  for (let lvl = 1; lvl < levels; lvl++) {
    const rects = mergeActiveCellsToRects(quantized, grid.width, grid.height, lvl);
    if (rects.length === 0) {
      warnings.push(`El nivel ${lvl + 1} quedó vacío con el umbral actual; ajusta el sesgo de contraste.`);
      continue;
    }

    const zMin = currentZ - RELIEF_OVERLAP_MM;
    const zMax = currentZ + stepHeightMm;
    const levelGeo = buildBoxesBufferGeometry(
      rects,
      grid.width,
      grid.height,
      reliefSpanMm,
      zMin,
      zMax
    );
    if (levelGeo) {
      reliefGeos.push(levelGeo);
      bandSpecs.push({
        label: `Relieve Nivel ${lvl + 1}`,
        colorHex: config.layerColors[lvl] ?? '#0ea5e9',
        heightMm: stepHeightMm,
      });
      currentZ = zMax;
    }
  }

  const mergedCap =
    reliefGeos.length > 0 ? mergeGeometriesClean([capBody, ...reliefGeos]) : capBody;
  if (reliefGeos.length > 0) {
    capBody.dispose();
    for (const g of reliefGeos) g.dispose();
  }
  const capGeometry = attachCrownKeyringIfNeeded(mergedCap, keyring);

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
