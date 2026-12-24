import type { ColorLayerSpec, ColorSlot } from '../types/clicker';

export interface ColorBand {
  label: string;
  colorHex: string;
  heightMm: number;
  slot?: ColorSlot;
}

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function safeLayerHeightMm(layerHeightMm: number): number {
  return Math.max(0.05, layerHeightMm || 0.2);
}

/** Redondea una altura a capas completas (al menos `minLayers`) para que el cambio caiga exacto. */
export function snapToLayers(heightMm: number, layerHeightMm: number, minLayers = 1): number {
  const h = safeLayerHeightMm(layerHeightMm);
  return roundMm(Math.max(minLayers, Math.round(heightMm / h)) * h);
}

export function snapUpToLayers(heightMm: number, layerHeightMm: number): number {
  const h = safeLayerHeightMm(layerHeightMm);
  return roundMm(Math.ceil(heightMm / h - 1e-6) * h);
}

/**
 * Primera capa (numeración de OrcaSlicer, desde 1) que ya se imprime por encima de `zMm`.
 *
 * El laminador corta cada capa por su mitad, y la pausa se ejecuta al PRINCIPIO de la capa
 * marcada («Insert a pause command at the beginning of this layer»). Por eso un color que
 * empieza en Z = 8.0 con capas de 0.2 se pausa en la capa 41, no en la 40.
 */
export function firstLayerAbove(zMm: number, layerHeightMm: number): number {
  return Math.floor(zMm / safeLayerHeightMm(layerHeightMm) + 0.5 + 1e-6) + 1;
}

/** Bandas de color y la capa exacta donde insertar cada pausa M600 en OrcaSlicer. */
export function computeColorLayers(bands: ColorBand[], layerHeightMm: number, startZ = 0): ColorLayerSpec[] {
  let cursorZ = roundMm(startZ);
  const layers: ColorLayerSpec[] = [];

  for (const band of bands) {
    if (band.heightMm <= 0.0005) continue;
    const zStartMm = roundMm(cursorZ);
    const zEndMm = roundMm(cursorZ + band.heightMm);
    layers.push({
      layerIndex: layers.length,
      label: band.label,
      colorHex: band.colorHex,
      zStartMm,
      zEndMm,
      pauseLayerNumber: firstLayerAbove(zStartMm, layerHeightMm),
      slot: band.slot,
    });
    cursorZ = zEndMm;
  }

  return layers;
}
