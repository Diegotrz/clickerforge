import type * as THREE from 'three';
import { computeMeshVolumeMm3 } from './geometryOps';

/** Duración estimada del test de tolerancia; las pruebas la comparan con su volumen real. */
export const TOLERANCE_TEST_MINUTES = 12;

const PLA_DENSITY_G_PER_CM3 = 1.24;

/** Tiempo aproximado en Creality K1 Max: ~5 min de calentamiento y malla + ~2.4 min/cm³. */
export function estimateMinutesK1Max(volumeCm3: number, infillFactor = 0.45): number {
  const infill = Math.max(0.1, Math.min(1.0, infillFactor));
  return Math.max(6, Math.round(5 + volumeCm3 * 2.4 * (0.65 + infill * 0.55)));
}

/** Volumen total (cm³), gramos de PLA (1.24 g/cm³ × relleno) y minutos en Creality K1 Max. */
export function estimatePrintMetrics(
  baseGeometry: THREE.BufferGeometry,
  capGeometry: THREE.BufferGeometry,
  infillFactor = 0.45,
): { volumeCm3: number; gramsPLA: number; estimatedMinutesK1Max: number } {
  const infill = Math.max(0.1, Math.min(1.0, infillFactor));
  const volumeMm3 = Math.abs(computeMeshVolumeMm3(baseGeometry)) + Math.abs(computeMeshVolumeMm3(capGeometry));
  const volumeCm3 = Number((volumeMm3 / 1000).toFixed(2));
  return {
    volumeCm3,
    gramsPLA: Number((volumeCm3 * PLA_DENSITY_G_PER_CM3 * infill).toFixed(2)),
    estimatedMinutesK1Max: estimateMinutesK1Max(volumeCm3, infill),
  };
}
