import * as THREE from 'three';
import type { BatchPlateConfig } from '../types/clicker';
import { createEmptyNormalizedGeometry, mergeGeometriesClean } from './geometryOps';

export type BatchPlatePartMode = 'pairs' | 'bases' | 'caps';

export interface BatchSlotPlacement {
  index: number;
  basePos: [number, number, number] | null;
  capPos: [number, number, number] | null;
}

export interface BatchPlateLayout {
  slots: BatchSlotPlacement[];
  totalWidthMm: number;
  totalDepthMm: number;
  fitsBed: boolean;
  warnings: string[];
  cols: number;
  rows: number;
}

export interface BatchPlateBuildResult {
  geometry: THREE.BufferGeometry;
  layout: BatchPlateLayout;
  warnings: string[];
  fitsBed: boolean;
}

function getGridDimensions(copies: number): { cols: number; rows: number } {
  if (copies <= 1) return { cols: 1, rows: 1 };
  if (copies <= 4) return { cols: 2, rows: 2 };
  if (copies <= 6) return { cols: 3, rows: 2 };
  return { cols: 3, rows: 3 };
}

function measureBounds(geometry: THREE.BufferGeometry): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  width: number;
  depth: number;
  centerX: number;
  centerY: number;
} {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box || box.isEmpty()) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, width: 0, depth: 0, centerX: 0, centerY: 0 };
  }
  return {
    minX: box.min.x,
    maxX: box.max.x,
    minY: box.min.y,
    maxY: box.max.y,
    minZ: box.min.z,
    width: Math.max(0, box.max.x - box.min.x),
    depth: Math.max(0, box.max.y - box.min.y),
    centerX: (box.min.x + box.max.x) / 2,
    centerY: (box.min.y + box.max.y) / 2,
  };
}

/**
 * Calcula las posiciones exactas (centradas en XY y apoyadas en Z = 0) para una placa de lote
 * en Creality K1 Max. Permite empaquetar parejas base+tapa, solo bases o solo tapas.
 */
export function computeBatchPlateLayout(
  baseGeometry: THREE.BufferGeometry,
  capGeometry: THREE.BufferGeometry,
  batchConfig: BatchPlateConfig,
  partMode: BatchPlatePartMode = 'pairs',
): BatchPlateLayout {
  const count = Math.max(1, Math.min(9, Math.round(batchConfig.copies || 1)));
  const spacing = Math.max(1, Number.isFinite(batchConfig.spacingMm) ? batchConfig.spacingMm : 5);
  const bedSize = Math.max(50, Number.isFinite(batchConfig.bedSizeMm) ? batchConfig.bedSizeMm : 300);

  const { cols, rows } = getGridDimensions(count);
  const baseBounds = measureBounds(baseGeometry);
  const capBounds = measureBounds(capGeometry);

  const slotW =
    partMode === 'pairs'
      ? baseBounds.width + spacing + capBounds.width
      : partMode === 'bases'
        ? baseBounds.width
        : capBounds.width;
  const slotD =
    partMode === 'pairs'
      ? Math.max(baseBounds.depth, capBounds.depth)
      : partMode === 'bases'
        ? baseBounds.depth
        : capBounds.depth;

  const totalWidthMm = cols * slotW + Math.max(0, cols - 1) * spacing;
  const totalDepthMm = rows * slotD + Math.max(0, rows - 1) * spacing;

  const slots: BatchSlotPlacement[] = [];
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const slotCx = -totalWidthMm / 2 + slotW / 2 + col * (slotW + spacing);
    const slotCy = totalDepthMm / 2 - slotD / 2 - row * (slotD + spacing);

    let basePos: [number, number, number] | null = null;
    let capPos: [number, number, number] | null = null;

    if (partMode === 'pairs') {
      basePos = [
        slotCx - slotW / 2 - baseBounds.minX,
        slotCy - baseBounds.centerY,
        -baseBounds.minZ,
      ];
      capPos = [
        slotCx + slotW / 2 - capBounds.maxX,
        slotCy - capBounds.centerY,
        -capBounds.minZ,
      ];
    } else if (partMode === 'bases') {
      basePos = [slotCx - baseBounds.centerX, slotCy - baseBounds.centerY, -baseBounds.minZ];
    } else {
      capPos = [slotCx - capBounds.centerX, slotCy - capBounds.centerY, -capBounds.minZ];
    }

    slots.push({ index: i, basePos, capPos });
  }

  const fitsBed = totalWidthMm <= bedSize + 1e-6 && totalDepthMm <= bedSize + 1e-6;
  const warnings: string[] = [];
  if (!fitsBed) {
    warnings.push(
      `El lote ×${count} (${totalWidthMm.toFixed(1)} × ${totalDepthMm.toFixed(1)} mm) excede la cama de ${bedSize} × ${bedSize} mm. Reduce la escala, el espaciado o las copias.`,
    );
  }

  return {
    slots,
    totalWidthMm,
    totalDepthMm,
    fitsBed,
    warnings,
    cols,
    rows,
  };
}

/**
 * Construye la malla combinada de la placa de lote lista para exportar como STL binario en Z = 0.
 */
export function buildBatchPlateGeometry(
  baseGeometry: THREE.BufferGeometry,
  capGeometry: THREE.BufferGeometry,
  batchConfig: BatchPlateConfig,
  partMode: BatchPlatePartMode = 'pairs',
): BatchPlateBuildResult {
  const layout = computeBatchPlateLayout(baseGeometry, capGeometry, batchConfig, partMode);
  const parts: THREE.BufferGeometry[] = [];

  for (const slot of layout.slots) {
    if (slot.basePos) {
      const clone = baseGeometry.clone();
      clone.translate(slot.basePos[0], slot.basePos[1], slot.basePos[2]);
      parts.push(clone);
    }
    if (slot.capPos) {
      const clone = capGeometry.clone();
      clone.translate(slot.capPos[0], slot.capPos[1], slot.capPos[2]);
      parts.push(clone);
    }
  }

  const geometry = parts.length > 0 ? mergeGeometriesClean(parts) : createEmptyNormalizedGeometry();
  for (const part of parts) part.dispose();
  geometry.computeBoundingBox();

  return {
    geometry,
    layout,
    warnings: layout.warnings,
    fitsBed: layout.fitsBed,
  };
}
