import * as THREE from 'three';
import type { BatchPlateConfig, ClickerBuildResult, SwitchTolerances } from '../types/clicker';
import { buildBatchPlateGeometry, type BatchPlatePartMode } from './batchPlate';
import { getChamberDepthMm } from './mxLayout';
import { estimatePrintMetrics } from './printMetrics';

export { estimatePrintMetrics } from './printMetrics';

function sanitizeAsciiHeader(text: string): string {
  return text.replace(/[^\x20-\x7E]/g, ' ').slice(0, 80).padEnd(80, ' ');
}

function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'clickerforge';
}

/**
 * Exporta un BufferGeometry a STL binario estándar (84 + 50 * triCount bytes, little-endian).
 * Calcula normales unitarias por triángulo y genera header ASCII válido de 80 bytes.
 */
export function exportGeometryToBinarySTL(
  geometry: THREE.BufferGeometry,
  headerText = 'ClickerForge 3D - Creality K1 Max - Units: mm (+Z up)',
): ArrayBuffer {
  const posAttr = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const triCount = posAttr ? Math.floor((index ? index.count : posAttr.count) / 3) : 0;

  const byteLength = 84 + 50 * triCount;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  const header = sanitizeAsciiHeader(headerText);
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, header.charCodeAt(i));
  }

  view.setUint32(80, triCount, true);

  if (!posAttr || triCount === 0) {
    return buffer;
  }

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const normal = new THREE.Vector3();

  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    v0.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0));
    v1.set(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1));
    v2.set(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2));

    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    normal.crossVectors(e1, e2);

    const len = normal.length();
    if (Number.isFinite(len) && len > 1e-12) {
      normal.divideScalar(len);
    } else {
      normal.set(0, 0, 1);
    }

    // Normal unitaria
    view.setFloat32(offset, normal.x, true); offset += 4;
    view.setFloat32(offset, normal.y, true); offset += 4;
    view.setFloat32(offset, normal.z, true); offset += 4;

    // Vértice 0
    view.setFloat32(offset, v0.x, true); offset += 4;
    view.setFloat32(offset, v0.y, true); offset += 4;
    view.setFloat32(offset, v0.z, true); offset += 4;

    // Vértice 1
    view.setFloat32(offset, v1.x, true); offset += 4;
    view.setFloat32(offset, v1.y, true); offset += 4;
    view.setFloat32(offset, v1.z, true); offset += 4;

    // Vértice 2
    view.setFloat32(offset, v2.x, true); offset += 4;
    view.setFloat32(offset, v2.y, true); offset += 4;
    view.setFloat32(offset, v2.z, true); offset += 4;

    // Attribute byte count
    view.setUint16(offset, 0, true); offset += 2;
  }

  return buffer;
}

function formatDimensionsMm(geometry: THREE.BufferGeometry): string {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return 'N/D';
  const size = new THREE.Vector3();
  box.getSize(size);
  return `${size.x.toFixed(1)} x ${size.y.toFixed(1)} x ${size.z.toFixed(1)} mm`;
}

interface BatchInstructionInfo {
  copies: number;
  bedSizeMm: number;
  totalWidthMm: number;
  totalDepthMm: number;
  fitsBed: boolean;
  warnings: string[];
}

/**
 * Exporta un archivo STL binario de lote para placa K1 Max (parejas, solo bases o solo tapas).
 */
export function exportBatchPartSTL(
  baseGeometry: THREE.BufferGeometry,
  capGeometry: THREE.BufferGeometry,
  batchConfig: BatchPlateConfig,
  partMode: BatchPlatePartMode,
  headerText?: string,
): { buffer: ArrayBuffer; warnings: string[]; fitsBed: boolean } {
  const built = buildBatchPlateGeometry(baseGeometry, capGeometry, batchConfig, partMode);
  const label = partMode === 'pairs' ? 'PLACA' : partMode === 'bases' ? 'BASES' : 'TAPAS';
  const buffer = exportGeometryToBinarySTL(
    built.geometry,
    headerText ?? `ClickerForge 3D - LOTE ${label} x${batchConfig.copies} (mm, +Z up)`,
  );
  built.geometry.dispose();
  return {
    buffer,
    warnings: built.warnings,
    fitsBed: built.fitsBed,
  };
}

/**
 * Genera guía de laminado e impresión en español para OrcaSlicer / Creality K1 Max,
 * incluyendo perfil recomendado, orientación sin soportes y lista exacta de pausas M600.
 */
export function generateOrcaSlicerInstructions(
  projectName: string,
  result: ClickerBuildResult,
  tolerances: SwitchTolerances,
  batchInfo?: BatchInstructionInfo,
): string {
  const metrics = estimatePrintMetrics(result.baseGeometry, result.capGeometry);
  const pauseLayers = result.colorLayers.slice(1);
  const layerH = tolerances.layerHeightMm;
  const allWarnings = [...result.warnings, ...(batchInfo?.warnings ?? [])];

  const lines: string[] = [
    '================================================================',
    `  CLICKERFORGE 3D — INSTRUCCIONES ORCASLICER (CREALITY K1 MAX)`,
    '================================================================',
    `Proyecto: ${projectName}`,
    `Unidades: milímetros (mm) · Eje +Z arriba (no es necesario rotar)`,
    '',
    '1. DIMENSIONES Y ESTIMACIÓN',
    `   - Base (base.stl): ${formatDimensionsMm(result.baseGeometry)}`,
    `   - Tapa (tapa.stl): ${formatDimensionsMm(result.capGeometry)}`,
    `   - Volumen total malla: ${metrics.volumeCm3.toFixed(2)} cm³`,
    `   - Filamento PLA estimado: ${result.estimatedGramsPLA.toFixed(2)} g`,
    `   - Tiempo estimado K1 Max: ~${metrics.estimatedMinutesK1Max} min`,
    '',
    '2. PERFIL RECOMENDADO (CREALITY K1 MAX)',
    '   - Impresora: Creality K1 Max (boquilla 0.4 mm)',
    '   - Material: PLA (210 °C boquilla / 60 °C cama)',
    `   - Altura de capa: ${layerH.toFixed(2)} mm (la primera capa también a ${layerH.toFixed(2)} mm: las pausas se cuentan así)`,
    '   - Perímetros / Paredes: 3 paredes (1.2 mm), generador Arachne',
    '   - Capas superiores/inferiores: 4 capas',
    '   - Relleno: 15% - 25% Gyroid',
    '   - Soportes: DESACTIVADOS. Las cavidades MX no los necesitan; en figuras STL/GLB con voladizos',
    '     de más de 50° usa soportes de árbol "solo en la placa" (nunca dentro del hueco del switch).',
    '   - Brim: Opcional (solo si tu cama pierde adherencia)',
    '',
    '3. ORIENTACIÓN EN LA PLACA',
    '   - base.stl: Plana sobre Z = 0 (el socket MX queda hacia arriba).',
    '   - tapa.stl: Tal como se importa, sobre Z = 0 (el borde inferior y el vástago "+" apoyan en la cama).',
    '',
    '4. PAUSAS DE CAMBIO DE FILAMENTO (M600) — PARA tapa.stl',
  ];

  if (pauseLayers.length === 0) {
    lines.push('   - Este diseño es de 1 solo color (no requiere pausas M600).');
  } else {
    const first = result.colorLayers[0];
    if (first) {
      lines.push(
        `   - Inicio [Capa 1 · Z=0.00–${first.zEndMm.toFixed(2)} mm]: ${first.label} (${first.colorHex})`,
      );
    }
    for (const layer of pauseLayers) {
      lines.push(
        `   - Pausa M600 en Capa ${layer.pauseLayerNumber} (Z = ${layer.zStartMm.toFixed(2)} mm): cambiar a ${layer.label} (${layer.colorHex}) [hasta Z=${layer.zEndMm.toFixed(2)} mm]`,
      );
    }
    lines.push('');
    lines.push('   Cómo añadir la pausa en OrcaSlicer:');
    lines.push('   1) Lamina la pieza (Slice Plate).');
    lines.push('   2) En la barra vertical de capas, arrastra el control hasta la Capa indicada.');
    lines.push('   3) Clic derecho sobre el control -> "Agregar pausa" (Add Pause). OrcaSlicer pausa');
    lines.push('      ANTES de imprimir esa capa, así que es la primera del color nuevo.');
    lines.push('   4) Repite para cada pausa listada arriba y vuelve a laminar.');
  }

  lines.push('');
  lines.push('5. TOLERANCIAS MX APLICADAS');
  lines.push(`   - Socket superior: ${tolerances.socketSizeMm.toFixed(2)} x ${tolerances.socketSizeMm.toFixed(2)} mm`);
  lines.push(`   - Labio de anclaje: ${tolerances.plateThicknessMm.toFixed(2)} mm`);
  lines.push(`   - Cámara inferior: ${getChamberDepthMm(tolerances).toFixed(2)} mm (${(getChamberDepthMm(tolerances) + tolerances.plateThicknessMm).toFixed(2)} mm libres bajo la placa)`);
  lines.push(`   - Cruceta (+): ${tolerances.stemCrossLengthMm.toFixed(2)} x ${tolerances.stemCrossWidthMm.toFixed(2)} mm (prof. ${tolerances.stemDepthMm.toFixed(2)} mm)`);
  lines.push(`   - Diámetro exterior vástago: ${tolerances.stemOuterDiameterMm.toFixed(2)} mm`);
  lines.push(`   - Holgura de recorrido: ${tolerances.capTravelClearanceMm.toFixed(2)} mm`);

  if (batchInfo) {
    lines.push('');
    lines.push('6. LOTE DE IMPRESIÓN K1 MAX');
    lines.push(`   - Copias en placa: ×${batchInfo.copies}`);
    lines.push(
      `   - Área ocupada (parejas): ${batchInfo.totalWidthMm.toFixed(1)} x ${batchInfo.totalDepthMm.toFixed(1)} mm (cama ${batchInfo.bedSizeMm} x ${batchInfo.bedSizeMm} mm)`,
    );
    lines.push(`   - Estado de cama: ${batchInfo.fitsBed ? 'Cabe en la placa K1 Max' : 'EXCEDE la cama K1 Max'}`);
    lines.push(`   - Archivos incluidos:`);
    lines.push(`     · lote_placa_k1_x${batchInfo.copies}.stl (parejas base + tapa)`);
    lines.push(`     · lote_bases_x${batchInfo.copies}.stl (solo bases)`);
    lines.push(`     · lote_tapas_x${batchInfo.copies}.stl (solo tapas, para pausas M600 por color)`);
  }

  if (allWarnings.length > 0) {
    lines.push('');
    lines.push(`${batchInfo ? '7' : '6'}. ADVERTENCIAS DEL GENERADOR`);
    for (const w of allWarnings) {
      lines.push(`   - [!] ${w}`);
    }
  }

  lines.push('');
  lines.push('Generado por ClickerForge 3D.');
  return lines.join('\n');
}

/**
 * Empaqueta base.stl, tapa.stl e instrucciones_orcaslicer.txt en un archivo .ZIP.
 * Cuando `batchConfig.copies > 1`, añade también los STL de lote para placa K1 Max.
 */
export async function exportClickerZipPack(
  projectName: string,
  result: ClickerBuildResult,
  tolerances: SwitchTolerances,
  batchConfig?: BatchPlateConfig,
): Promise<Blob> {
  const safeName = sanitizeFilename(projectName);
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  const baseStl = exportGeometryToBinarySTL(
    result.baseGeometry,
    `ClickerForge 3D - ${safeName} - BASE (mm, +Z up)`,
  );
  const capStl = exportGeometryToBinarySTL(
    result.capGeometry,
    `ClickerForge 3D - ${safeName} - TAPA (mm, +Z up)`,
  );

  let batchInfo: BatchInstructionInfo | undefined;
  if (batchConfig && batchConfig.copies > 1) {
    const copies = batchConfig.copies;
    const pairs = buildBatchPlateGeometry(result.baseGeometry, result.capGeometry, batchConfig, 'pairs');
    const bases = buildBatchPlateGeometry(result.baseGeometry, result.capGeometry, batchConfig, 'bases');
    const caps = buildBatchPlateGeometry(result.baseGeometry, result.capGeometry, batchConfig, 'caps');

    zip.file(
      `lote_placa_k1_x${copies}.stl`,
      exportGeometryToBinarySTL(
        pairs.geometry,
        `ClickerForge 3D - ${safeName} - LOTE PLACA x${copies} (mm, +Z up)`,
      ),
    );
    zip.file(
      `lote_bases_x${copies}.stl`,
      exportGeometryToBinarySTL(
        bases.geometry,
        `ClickerForge 3D - ${safeName} - LOTE BASES x${copies} (mm, +Z up)`,
      ),
    );
    zip.file(
      `lote_tapas_x${copies}.stl`,
      exportGeometryToBinarySTL(
        caps.geometry,
        `ClickerForge 3D - ${safeName} - LOTE TAPAS x${copies} (mm, +Z up)`,
      ),
    );

    batchInfo = {
      copies,
      bedSizeMm: batchConfig.bedSizeMm,
      totalWidthMm: pairs.layout.totalWidthMm,
      totalDepthMm: pairs.layout.totalDepthMm,
      fitsBed: pairs.fitsBed,
      warnings: pairs.warnings,
    };

    pairs.geometry.dispose();
    bases.geometry.dispose();
    caps.geometry.dispose();
  }

  const instructions = generateOrcaSlicerInstructions(projectName, result, tolerances, batchInfo);

  zip.file('base.stl', baseStl);
  zip.file('tapa.stl', capStl);
  zip.file('instrucciones_orcaslicer.txt', instructions);

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

/**
 * Dispara la descarga en el navegador de un ArrayBuffer, Blob o texto.
 */
export function triggerBrowserDownload(
  data: ArrayBuffer | Blob | string,
  filename: string,
  mimeType = 'application/octet-stream',
): void {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}
