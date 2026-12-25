import type * as THREE from 'three';

/**
 * Contrato de tipos congelado para clickerforge-3d.
 * Todos los valores dimensionales están en milímetros (mm).
 * Convención de coordenadas: 1 unidad Three.js = 1 mm, eje +Z arriba (listo para OrcaSlicer).
 * NO modificar este archivo desde los agentes trabajadores.
 */

export interface SwitchTolerances {
  /** Lado del recorte superior del socket MX (rango recomendado 13.90–14.60 mm). */
  socketSizeMm: number;
  /** Grosor del labio/placa de anclaje donde enganchan las pestañas del switch MX. */
  plateThicknessMm: number;
  /** Profundidad libre de la cámara inferior para cuerpo y pines metálicos del switch. */
  innerCavityDepthMm: number;
  /** Longitud total de cada brazo de la cruz (+) del vástago MX. */
  stemCrossLengthMm: number;
  /** Ancho de cada ranura de la cruz (+) del vástago MX. */
  stemCrossWidthMm: number;
  /** Diámetro exterior del cilindro que forma el vástago en la tapa. */
  stemOuterDiameterMm: number;
  /** Profundidad de la cavidad en cruz (+) dentro del vástago. */
  stemDepthMm: number;
  /** Holgura vertical adicional para garantizar recorrido limpio de click. */
  capTravelClearanceMm: number;
  /** Altura de capa de impresión en OrcaSlicer (usada para calcular pausas M600). */
  layerHeightMm: number;
}

export const DEFAULT_TOLERANCES: SwitchTolerances = {
  socketSizeMm: 14.15,
  plateThicknessMm: 1.5,
  innerCavityDepthMm: 9.5,
  stemCrossLengthMm: 4.15,
  stemCrossWidthMm: 1.35,
  stemOuterDiameterMm: 5.6,
  stemDepthMm: 4.0,
  capTravelClearanceMm: 1.8,
  layerHeightMm: 0.2,
};

export interface TolerancePreset {
  id: string;
  name: string;
  description: string;
  tolerances: SwitchTolerances;
  isBuiltin?: boolean;
}

export const DEFAULT_TOLERANCE_PRESET: TolerancePreset = {
  id: 'k1max-pla-04',
  name: 'K1 Max · Boquilla 0.4mm · PLA',
  description: 'Calibración base para switches azules MX estándar en Creality K1 Max.',
  tolerances: { ...DEFAULT_TOLERANCES },
  isBuiltin: true,
};

export type KeyringPosition = 'top' | 'left' | 'right' | 'corner' | 'crown';

export interface KeyringConfig {
  enabled: boolean;
  position: KeyringPosition;
  innerDiameterMm: number;
  wallThicknessMm: number;
  offsetXMm: number;
  offsetYMm: number;
  offsetZMm: number;
  rotateZDeg: number;
}

export const DEFAULT_KEYRING: KeyringConfig = {
  enabled: true,
  position: 'top',
  innerDiameterMm: 3.8,
  wallThicknessMm: 2.4,
  offsetXMm: 0,
  offsetYMm: 0,
  offsetZMm: 0,
  rotateZDeg: 0,
};

/** Configuración del bolsillo inferior (Z = 0) para imán de neodimio en la base. */
export interface MagnetConfig {
  enabled: boolean;
  diameterMm: number;
  depthMm: number;
  clearanceMm: number;
}

export const DEFAULT_MAGNET: MagnetConfig = {
  enabled: false,
  diameterMm: 6,
  depthMm: 2,
  clearanceMm: 0.25,
};

/** Cantidad de switches MX en fila (1×1, 2×1, 3×1, 4×1). */
export type SwitchCount = 1 | 2 | 3 | 4;

/** Paso estándar entre centros de teclas mecánicas MX (0.75 in = 19.05 mm). */
export const MX_SWITCH_PITCH_MM = 19.05;

/** Calcula los centros X simétricos (mm) para `count` switches MX en fila. */
export function computeSwitchPositionsX(count: SwitchCount | number): number[] {
  const n = Math.max(1, Math.min(4, Math.round(count || 1)));
  if (n === 1) return [0];
  const start = -((n - 1) * MX_SWITCH_PITCH_MM) / 2;
  return Array.from({ length: n }, (_, i) => Number((start + i * MX_SWITCH_PITCH_MM).toFixed(4)));
}

/** Copias en lote para impresión en placa Creality K1 Max. */
export type BatchCopies = 1 | 4 | 6 | 9;

export interface BatchPlateConfig {
  copies: BatchCopies;
  spacingMm: number;
  bedSizeMm: number;
}

export const DEFAULT_BATCH_PLATE: BatchPlateConfig = {
  copies: 1,
  spacingMm: 5,
  bedSizeMm: 300,
};

export type ClickerMode = 'template' | 'image25d' | 'mesh3d';

export interface ColorLayerSpec {
  layerIndex: number;
  label: string;
  colorHex: string;
  zStartMm: number;
  zEndMm: number;
  pauseLayerNumber: number;
  /** Control de color que manda en la banda; permite repintar sin recalcular la malla. */
  slot?: ColorSlot;
}

export type ColorSlot =
  | 'primary'
  | 'accent'
  | 'detail'
  | 'mesh-base'
  | 'mesh-cap'
  | 'level-0'
  | 'level-1'
  | 'level-2'
  | 'level-3';

/**
 * Pared medida en cada dirección de argolla, desde el eje del switch: `outer` es donde acaba el
 * cuerpo y `inner` hasta dónde hay que entrar para tocarlo en todo el alto de la argolla.
 */
export type KeyringAnchors = Record<Exclude<KeyringPosition, 'crown'>, { inner: number; outer: number }>;

export interface ClickerBuildResult {
  baseGeometry: THREE.BufferGeometry;
  capGeometry: THREE.BufferGeometry;
  colorLayers: ColorLayerSpec[];
  keyringAnchors?: KeyringAnchors;
  /** Hundimiento de la placa del switch bajo la cara superior de la base (0 = al ras). */
  plateDepthMm?: number;
  /** Vértices de la tapa sin la argolla de coronilla, que va al final del buffer. */
  capBodyVertexCount?: number;
  /** Centros X (mm) de cada switch MX (longitud 1 a 4 para renderizado Multi-Switch en 3D). */
  switchPositionsX?: number[];
  estimatedVolumeCm3: number;
  estimatedGramsPLA: number;
  warnings: string[];
}

export type TemplateId =
  | 'kawaii-paw'
  | 'retro-controller'
  | 'soft-heart'
  | 'bicolor-capsule'
  | 'mushroom'
  | 'custom-initials'
  | 'frosted-donut'
  | 'classic-keycap';

export type InitialsBadgeShape = 'rounded' | 'shield';

export interface TemplateConfig {
  templateId: TemplateId;
  scaleMm: number;
  /** Número de switches MX en fila (1×1, 2×1, 3×1, 4×1). */
  switchCount: SwitchCount;
  baseColorHex: string;
  primaryCapColorHex: string;
  accentColorHex: string;
  detailColorHex: string;
  reliefHeightMm: number;
  initialsText: string;
  initialsShape: InitialsBadgeShape;
}

export interface Image25DConfig {
  fileName: string | null;
  levels: 2 | 3 | 4;
  thresholdBias: number;
  invertRelief: boolean;
  sizeMm: number;
  resolution: number;
  reliefHeightMm: number;
  baseColorHex: string;
  layerColors: [string, string, string, string];
}

export type MeshConvertMode = 'split' | 'cap-only';
export type MeshSwitchStyle = 'hidden' | 'compact';

export interface Mesh3DConfig {
  fileName: string | null;
  switchStyle: MeshSwitchStyle;
  clickGapMm: number;
  autoScaleToSwitch: boolean;
  targetSizeMm: number;
  convertMode: MeshConvertMode;
  cutRatio: number;
  /** Recorte inferior para aplanar figuras con base redondeada en Z = 0 (rango 0 a 3.0 mm). */
  flatBottomTrimMm: number;
  /** Techo interior progresivo a 45° en el bolsillo de la tapa para imprimir sin soportes. */
  selfSupportingRoof: boolean;
  /** Conserva colas, alas y apéndices completos reasignándolos entre base y tapa tras el corte. */
  preserveProtrusions: boolean;
  rotateXDeg: number;
  rotateYDeg: number;
  rotateZDeg: number;
  switchOffsetXMm: number;
  switchOffsetYMm: number;
  addReinforcementPedestal: boolean;
  yUpToZUp: boolean;
  baseColorHex: string;
  capColorHex: string;
}

export interface MeshTransformSummary {
  scaleFactor: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  cutZMm: number;
  /** Traslación final aplicada a la malla rotada y escalada para centrar la sección en (0,0) y apoyar minZ=0 (o -flatBottomTrimMm). */
  offsetMm: [number, number, number];
  centroidXYMm: [number, number];
  sectionWidthMm: number;
  sectionDepthMm: number;
  lowerHeightMm: number;
  upperHeightMm: number;
  /** Pared más fina (mm) entre las cavidades del switch y el exterior de la figura. */
  minWallMm: number;
  meetsSwitchRequirements: boolean;
  triangleCount: number;
}

export type ViewportViewMode = 'assembled' | 'exploded' | 'section' | 'plate';

export interface WorkshopCostConfig {
  filamentPricePerKgQ: number;
  switchCostQ: number;
  keyringCostQ: number;
  magnetCostQ: number;
  infillFactor: number;
  saleMarkupMultiplier: number;
}

export const DEFAULT_WORKSHOP_COST: WorkshopCostConfig = {
  filamentPricePerKgQ: 180,
  switchCostQ: 2.5,
  keyringCostQ: 1.0,
  magnetCostQ: 1.5,
  infillFactor: 0.45,
  saleMarkupMultiplier: 3.0,
};
