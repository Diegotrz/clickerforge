export interface HeightGrid {
  width: number;
  height: number;
  /** Valores normalizados de luminancia/altura en el rango [0, 1]. */
  data: Float32Array;
}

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
