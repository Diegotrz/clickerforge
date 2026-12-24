import JSZip from 'jszip';
import * as THREE from 'three';
import type { ClickerBuildResult, SwitchTolerances } from '../types/clicker';
import { computeMeshVolumeMm3 } from './csgOps';
import { getBaseHeightMm } from './mxGeometry';

const PLA_DENSITY_G_PER_CM3 = 1.24;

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

/**
 * Estima volumen total (cm³), gramos de PLA y tiempo aproximado de impresión en Creality K1 Max.
 * Densidad PLA = 1.24 g/cm³ * infillFactor.
 */
export function estimatePrintMetrics(
  baseGeometry: THREE.BufferGeometry,
  capGeometry: THREE.BufferGeometry,
  infillFactor = 0.45,
): { volumeCm3: number; gramsPLA: number; estimatedMinutesK1Max: number } {
  const safeInfill = Math.max(0.1, Math.min(1.0, infillFactor));
  const baseVolMm3 = Math.abs(computeMeshVolumeMm3(baseGeometry));
  const capVolMm3 = Math.abs(computeMeshVolumeMm3(capGeometry));

  const volumeCm3 = Number(((baseVolMm3 + capVolMm3) / 1000).toFixed(2));
  const gramsPLA = Number((volumeCm3 * PLA_DENSITY_G_PER_CM3 * safeInfill).toFixed(2));
  // Creality K1 Max promedia ~2.4 min/cm³ en piezas pequeñas con cambios de perímetro + ~5 min calentamiento/malla
  const estimatedMinutesK1Max = Math.max(6, Math.round(5 + volumeCm3 * 2.4 * (0.65 + safeInfill * 0.55)));

  return {
    volumeCm3,
    gramsPLA,
    estimatedMinutesK1Max,
  };
}

function formatDimensionsMm(geometry: THREE.BufferGeometry): string {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return 'N/D';
  const size = new THREE.Vector3();
  box.getSize(size);
  return `${size.x.toFixed(1)} x ${size.y.toFixed(1)} x ${size.z.toFixed(1)} mm`;
}

/**
 * Genera guía de laminado e impresión en español para OrcaSlicer / Creality K1 Max,
 * incluyendo perfil recomendado, orientación sin soportes y lista exacta de pausas M600.
 */
export function generateOrcaSlicerInstructions(
  projectName: string,
  result: ClickerBuildResult,
  tolerances: SwitchTolerances,
): string {
  const metrics = estimatePrintMetrics(result.baseGeometry, result.capGeometry);
  const pauseLayers = result.colorLayers.slice(1);
  const layerH = tolerances.layerHeightMm;
  const baseHeight = getBaseHeightMm(tolerances);

  const lines: string[] = [
    '================================================================',
    `  CLICKERFORGE 3D — INSTRUCCIONES ORCASLICER (CREALITY K1 MAX)`,
    '================================================================',
    `Proyecto: ${projectName}`,
    `Unidades: milímetros (mm) · Eje +Z arriba (no es necesario rotar)`,
    '',
    '1. DIMENSIONES Y ESTIMACIÓN',
    `   - Base (base.stl): ${formatDimensionsMm(result.baseGeometry)} (altura nominal MX: ${baseHeight.toFixed(2)} mm)`,
    `   - Tapa (tapa.stl): ${formatDimensionsMm(result.capGeometry)}`,
    `   - Volumen total malla: ${metrics.volumeCm3.toFixed(2)} cm³`,
    `   - Filamento PLA estimado: ${result.estimatedGramsPLA.toFixed(2)} g`,
    `   - Tiempo estimado K1 Max: ~${metrics.estimatedMinutesK1Max} min`,
    '',
    '2. PERFIL RECOMENDADO (CREALITY K1 MAX)',
    '   - Impresora: Creality K1 Max (boquilla 0.4 mm)',
    '   - Material: PLA (210 °C boquilla / 60 °C cama)',
    `   - Altura de capa: ${layerH.toFixed(2)} mm`,
    '   - Perímetros / Paredes: 3 paredes (1.2 mm)',
    '   - Capas superiores/inferiores: 4 capas',
    '   - Relleno: 15% - 25% Gyroid',
    '   - Soportes: DESACTIVADOS (no requiere soportes)',
    '   - Brim: Opcional (solo si tu cama pierde adherencia)',
    '',
    '3. ORIENTACIÓN EN LA PLACA',
    '   - base.stl: Plana sobre Z = 0 (el socket MX queda hacia arriba).',
    '   - tapa.stl: Boca arriba sobre Z = 0 (falda exterior y vástago "+" apoyan en la cama).',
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
      const pauseNum = layer.pauseLayerNumber || Math.max(1, Math.round(layer.zStartMm / layerH));
      lines.push(
        `   - Pausa M600 en Capa ${pauseNum} (Z = ${layer.zStartMm.toFixed(2)} mm): cambiar a ${layer.label} (${layer.colorHex}) [hasta Z=${layer.zEndMm.toFixed(2)} mm]`,
      );
    }
    lines.push('');
    lines.push('   Cómo añadir la pausa en OrcaSlicer:');
    lines.push('   1) Lamina la pieza (Slice Plate).');
    lines.push('   2) En la barra vertical de capas derecha, arrastra hasta la Capa indicada.');
    lines.push('   3) Clic derecho en el icono "+" -> Añadir pausa (M600) o Cambio de filamento.');
    lines.push('   4) Repite para cada pausa listada arriba y vuelve a laminar.');
  }

  lines.push('');
  lines.push('5. TOLERANCIAS MX APLICADAS');
  lines.push(`   - Socket superior: ${tolerances.socketSizeMm.toFixed(2)} x ${tolerances.socketSizeMm.toFixed(2)} mm`);
  lines.push(`   - Labio de anclaje: ${tolerances.plateThicknessMm.toFixed(2)} mm`);
  lines.push(`   - Cámara inferior: ${tolerances.innerCavityDepthMm.toFixed(2)} mm`);
  lines.push(`   - Cruceta (+): ${tolerances.stemCrossLengthMm.toFixed(2)} x ${tolerances.stemCrossWidthMm.toFixed(2)} mm (prof. ${tolerances.stemDepthMm.toFixed(2)} mm)`);
  lines.push(`   - Diámetro exterior vástago: ${tolerances.stemOuterDiameterMm.toFixed(2)} mm`);
  lines.push(`   - Holgura de recorrido: ${tolerances.capTravelClearanceMm.toFixed(2)} mm`);

  if (result.warnings.length > 0) {
    lines.push('');
    lines.push('6. ADVERTENCIAS DEL GENERADOR');
    for (const w of result.warnings) {
      lines.push(`   - [!] ${w}`);
    }
  }

  lines.push('');
  lines.push('Generado por ClickerForge 3D.');
  return lines.join('\n');
}

/**
 * Empaqueta base.stl, tapa.stl e instrucciones_orcaslicer.txt en un archivo .ZIP.
 */
export async function exportClickerZipPack(
  projectName: string,
  result: ClickerBuildResult,
  tolerances: SwitchTolerances,
): Promise<Blob> {
  const safeName = sanitizeFilename(projectName);
  const zip = new JSZip();

  const baseStl = exportGeometryToBinarySTL(
    result.baseGeometry,
    `ClickerForge 3D - ${safeName} - BASE (mm, +Z up)`,
  );
  const capStl = exportGeometryToBinarySTL(
    result.capGeometry,
    `ClickerForge 3D - ${safeName} - TAPA (mm, +Z up)`,
  );
  const instructions = generateOrcaSlicerInstructions(projectName, result, tolerances);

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
