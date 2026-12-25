import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  AlertTriangle,
  Archive,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  PanelLeft,
  PanelRight,
  RotateCcw,
  Scissors,
  Shapes,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DEFAULT_CLICK_GAP_MM, clampTolerances } from './cad/mxLayout';
import { TOLERANCE_TEST_MINUTES, estimateMinutesK1Max } from './cad/printMetrics';
import { ColorPauseGuide } from './components/ColorPauseGuide';
import { Sidebar } from './components/Sidebar';
import { DrawerSheet, SliderField } from './components/ui';
import { Viewport3D } from './components/Viewport3D';
import {
  createSampleHeightGrid,
  decodeImageFileToHeightGrid,
  type HeightGrid,
} from './generators/heightGrid';
import { parseUploadedMeshFile } from './generators/meshFile';
import { computeMeshTransformSummary, createSampleExternalMesh } from './generators/meshFit';
import { TEMPLATE_CATALOG } from './generators/templateCatalog';
import { loadTolerancePresets, saveTolerancePresets } from './utils/tolerancePresets';
import { CsgWorkerClient } from './workers/csgWorkerClient';
import {
  DEFAULT_BATCH_PLATE,
  DEFAULT_KEYRING,
  DEFAULT_MAGNET,
  DEFAULT_TOLERANCES,
  DEFAULT_TOLERANCE_PRESET,
  DEFAULT_WORKSHOP_COST,
  type BatchCopies,
  type BatchPlateConfig,
  type ClickerBuildResult,
  type ClickerMode,
  type ColorSlot,
  type Image25DConfig,
  type KeyringConfig,
  type MagnetConfig,
  type Mesh3DConfig,
  type SwitchTolerances,
  type TemplateConfig,
  type TemplateId,
  type TolerancePreset,
  type ViewportViewMode,
  type WorkshopCostConfig,
} from './types/clicker';

const ToleranceModal = lazy(() => import('./components/ToleranceModal'));

const WORKSHOP_COST_STORAGE_KEY = 'clickerforge_workshop_cost_v1';

const BATCH_COPIES_OPTIONS: ReadonlyArray<BatchCopies> = [1, 4, 6, 9];

const INITIAL_TEMPLATE = TEMPLATE_CATALOG[0];

const INITIAL_TEMPLATE_CONFIG: TemplateConfig = {
  templateId: INITIAL_TEMPLATE.id,
  scaleMm: INITIAL_TEMPLATE.defaultScaleMm,
  switchCount: 1,
  baseColorHex: INITIAL_TEMPLATE.defaultColors.base,
  primaryCapColorHex: INITIAL_TEMPLATE.defaultColors.primary,
  accentColorHex: INITIAL_TEMPLATE.defaultColors.accent,
  detailColorHex: INITIAL_TEMPLATE.defaultColors.detail,
  reliefHeightMm: 1.4,
  initialsText: 'MX',
  initialsShape: 'rounded',
};

const INITIAL_IMAGE_CONFIG: Image25DConfig = {
  fileName: 'patrón-demo.svg',
  levels: 3,
  thresholdBias: 0,
  invertRelief: false,
  sizeMm: 30,
  resolution: 40,
  reliefHeightMm: 1.6,
  baseColorHex: '#18181b',
  layerColors: ['#18181b', '#FF5C28', '#f4f4f5', '#a1a1aa'],
};

const INITIAL_MESH_CONFIG: Mesh3DConfig = {
  fileName: 'figura-demo.stl',
  switchStyle: 'hidden',
  clickGapMm: DEFAULT_CLICK_GAP_MM,
  autoScaleToSwitch: true,
  targetSizeMm: 36,
  convertMode: 'split',
  cutRatio: 0.48,
  flatBottomTrimMm: 0,
  selfSupportingRoof: true,
  preserveProtrusions: true,
  rotateXDeg: 0,
  rotateYDeg: 0,
  rotateZDeg: 0,
  switchOffsetXMm: 0,
  switchOffsetYMm: 0,
  addReinforcementPedestal: false,
  yUpToZUp: true,
  baseColorHex: '#27272a',
  capColorHex: '#e4e4e7',
};

const MODE_TABS: Array<{ id: ClickerMode; label: string; icon: typeof Shapes }> = [
  { id: 'template', label: 'Plantillas', icon: Shapes },
  { id: 'image25d', label: 'Imagen 2.5D', icon: ImageIcon },
  { id: 'mesh3d', label: 'Modelo 3D', icon: Box },
];

const VIEW_TABS: Array<{ id: ViewportViewMode; label: string; icon: typeof Box }> = [
  { id: 'assembled', label: 'Ensamblado', icon: Box },
  { id: 'exploded', label: 'Explotada', icon: Layers },
  { id: 'section', label: 'Corte', icon: Scissors },
  { id: 'plate', label: 'Placa K1', icon: LayoutGrid },
];

/** Ajustes del modelo 3D que cambian la geometría; el resto (nombre, colores) no recalcula. */
const MESH_SHAPE_KEYS = [
  'switchStyle',
  'clickGapMm',
  'autoScaleToSwitch',
  'targetSizeMm',
  'convertMode',
  'cutRatio',
  'flatBottomTrimMm',
  'selfSupportingRoof',
  'preserveProtrusions',
  'rotateXDeg',
  'rotateYDeg',
  'rotateZDeg',
  'switchOffsetXMm',
  'switchOffsetYMm',
  'addReinforcementPedestal',
  'yUpToZUp',
] as const satisfies ReadonlyArray<keyof Mesh3DConfig>;

function meshShapeKey(config: Mesh3DConfig): string {
  return MESH_SHAPE_KEYS.map((key) => config[key]).join('|');
}

function loadWorkshopCostConfig(): WorkshopCostConfig {
  try {
    const raw = localStorage.getItem(WORKSHOP_COST_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WORKSHOP_COST };
    const parsed = JSON.parse(raw) as Partial<WorkshopCostConfig> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_WORKSHOP_COST };
    const clampNum = (value: unknown, fallback: number, min: number, max: number): number =>
      typeof value === 'number' && Number.isFinite(value)
        ? Math.min(max, Math.max(min, value))
        : fallback;
    return {
      filamentPricePerKgQ: clampNum(
        parsed.filamentPricePerKgQ,
        DEFAULT_WORKSHOP_COST.filamentPricePerKgQ,
        0,
        2000
      ),
      switchCostQ: clampNum(parsed.switchCostQ, DEFAULT_WORKSHOP_COST.switchCostQ, 0, 200),
      keyringCostQ: clampNum(parsed.keyringCostQ, DEFAULT_WORKSHOP_COST.keyringCostQ, 0, 200),
      magnetCostQ: clampNum(parsed.magnetCostQ, DEFAULT_WORKSHOP_COST.magnetCostQ, 0, 200),
      infillFactor: clampNum(parsed.infillFactor, DEFAULT_WORKSHOP_COST.infillFactor, 0.2, 1.0),
      saleMarkupMultiplier: clampNum(
        parsed.saleMarkupMultiplier,
        DEFAULT_WORKSHOP_COST.saleMarkupMultiplier,
        1,
        20
      ),
    };
  } catch {
    return { ...DEFAULT_WORKSHOP_COST };
  }
}

function saveWorkshopCostConfig(config: WorkshopCostConfig): void {
  try {
    localStorage.setItem(WORKSHOP_COST_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

function getGeometryTriangleCount(geometry: THREE.BufferGeometry | undefined): number {
  if (!geometry) return 0;
  const index = geometry.getIndex();
  if (index) return Math.floor(index.count / 3);
  const pos = geometry.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

function formatTriangleCount(count: number): string {
  if (count >= 10000) return `${(count / 1000).toFixed(1)}k`;
  return count.toLocaleString('en-US');
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'clicker-mx'
  );
}

function formatDuration(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
}

export function App() {
  const [mode, setMode] = useState<ClickerMode>('template');
  const [viewMode, setViewMode] = useState<ViewportViewMode>('assembled');

  // Controles de estudio conectados con Viewport3D
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [resetCameraSignal, setResetCameraSignal] = useState(0);

  const [templateConfig, setTemplateConfig] = useState<TemplateConfig>(INITIAL_TEMPLATE_CONFIG);
  const [imageConfig, setImageConfig] = useState<Image25DConfig>(INITIAL_IMAGE_CONFIG);
  const [meshConfig, setMeshConfig] = useState<Mesh3DConfig>(INITIAL_MESH_CONFIG);
  const [committedMeshConfig, setCommittedMeshConfig] = useState<Mesh3DConfig>(INITIAL_MESH_CONFIG);
  const [isMeshDragging, setIsMeshDragging] = useState(false);
  const [keyring, setKeyring] = useState<KeyringConfig>(DEFAULT_KEYRING);
  const [committedKeyring, setCommittedKeyring] = useState<KeyringConfig>(DEFAULT_KEYRING);
  const [isKeyringDragging, setIsKeyringDragging] = useState(false);
  const [magnet, setMagnet] = useState<MagnetConfig>(DEFAULT_MAGNET);
  const [batchConfig, setBatchConfig] = useState<BatchPlateConfig>(DEFAULT_BATCH_PLATE);

  const [presets, setPresets] = useState<TolerancePreset[]>(() => loadTolerancePresets());
  const [activePresetId, setActivePresetId] = useState<string>(DEFAULT_TOLERANCE_PRESET.id);
  // Lo que se escribe en el modal; la geometría usa siempre `tolerances`, ya acotadas
  const [toleranceInput, setTolerances] = useState<SwitchTolerances>({ ...DEFAULT_TOLERANCES });
  const tolerances = useMemo(() => clampTolerances(toleranceInput), [toleranceInput]);
  const [toleranceModalOpen, setToleranceModalOpen] = useState(false);

  const [costConfig, setCostConfig] = useState<WorkshopCostConfig>(() => loadWorkshopCostConfig());
  const [costExpanded, setCostExpanded] = useState(false);

  // Paneles flotantes responsivos: <1024 ambos cerrados, 1024–1359 solo izquierdo, >=1360 dual
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [rightOpen, setRightOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1360 : true
  );

  // Datos de entrada para modos Imagen 2.5D y Modelo 3D
  const [heightGrid, setHeightGrid] = useState<HeightGrid>(() => createSampleHeightGrid(40, 40));
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [isDecodingImage, setIsDecodingImage] = useState(false);

  const [sourceMesh, setSourceMesh] = useState<THREE.BufferGeometry>(() =>
    createSampleExternalMesh()
  );
  const [meshKey, setMeshKey] = useState<string>('sample-demo-0');
  const [isLoadingMesh, setIsLoadingMesh] = useState(false);

  // Resultado CSG del Web Worker + snapshot de colores
  const [rawBuildResult, setRawBuildResult] = useState<ClickerBuildResult | null>(null);
  const [isBuilding, setIsBuilding] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dismissedWarningsKey, setDismissedWarningsKey] = useState<string>('');
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const workerClientRef = useRef<CsgWorkerClient | null>(null);
  const meshCommitTimerRef = useRef<number | null>(null);
  const keyringCommitTimerRef = useRef<number | null>(null);
  const meshConfigRef = useRef<Mesh3DConfig>(meshConfig);
  const keyringRef = useRef<KeyringConfig>(keyring);
  const leftOpenRef = useRef<boolean>(leftOpen);
  const rightOpenRef = useRef<boolean>(rightOpen);
  const imagePreviewRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const meshCounterRef = useRef<number>(1);
  meshConfigRef.current = meshConfig;
  keyringRef.current = keyring;
  leftOpenRef.current = leftOpen;
  rightOpenRef.current = rightOpen;

  // Los colores se leen al enviar el trabajo: cambiarlos no recalcula la malla
  const liveConfigsRef = useRef({ templateConfig, imageConfig, meshConfig });
  liveConfigsRef.current = { templateConfig, imageConfig, meshConfig };

  // Un modelo o modo nuevo se encuadra al llegar su malla; ajustar controles no mueve la cámara
  const subjectRef = useRef('');
  subjectRef.current =
    mode === 'mesh3d'
      ? `mesh3d|${meshKey}`
      : mode === 'template'
        ? `template|${templateConfig.switchCount}`
        : mode;
  const framedSubjectRef = useRef(subjectRef.current);

  const liveInfillRef = useRef<number>(costConfig.infillFactor);
  liveInfillRef.current = costConfig.infillFactor;

  const showToast = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    setToast({ text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  // Exclusión mutua en < 1360px para que los dos docks no compriman el visor 3D
  const handleToggleLeft = useCallback(() => {
    const next = !leftOpenRef.current;
    setLeftOpen(next);
    if (next && typeof window !== 'undefined' && window.innerWidth < 1360) {
      setRightOpen(false);
    }
  }, []);

  const handleToggleRight = useCallback(() => {
    const next = !rightOpenRef.current;
    setRightOpen(next);
    if (next && typeof window !== 'undefined' && window.innerWidth < 1360) {
      setLeftOpen(false);
    }
  }, []);

  const handleCloseLeft = useCallback(() => setLeftOpen(false), []);
  const handleCloseRight = useCallback(() => setRightOpen(false), []);
  const handleOpenToleranceModal = useCallback(() => setToleranceModalOpen(true), []);
  const handleCloseToleranceModal = useCallback(() => setToleranceModalOpen(false), []);

  // Evitar ambos docks abiertos si la ventana se estrecha por debajo de 1360px
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 1360 && leftOpenRef.current && rightOpenRef.current) {
        setRightOpen(false);
      }
    };
    window.addEventListener('resize', handleResize, { passive: true });
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Instanciar Web Worker CSG y limpiar al desmontar
  useEffect(() => {
    const client = new CsgWorkerClient({
      onResult: (nextResult) => {
        setRawBuildResult(nextResult);
        if (framedSubjectRef.current !== subjectRef.current) {
          framedSubjectRef.current = subjectRef.current;
          setResetCameraSignal((n) => n + 1);
        }
        setErrorMessage(null);
        setIsBuilding(false);
      },
      onError: (msg) => {
        setErrorMessage(`Error CSG: ${msg}`);
        setIsBuilding(false);
      },
    });
    workerClientRef.current = client;

    return () => {
      client.dispose();
      workerClientRef.current = null;
      if (imagePreviewRef.current) {
        URL.revokeObjectURL(imagePreviewRef.current);
        imagePreviewRef.current = null;
      }
      if (meshCommitTimerRef.current) window.clearTimeout(meshCommitTimerRef.current);
      if (keyringCommitTimerRef.current) window.clearTimeout(keyringCommitTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Cada geometría se libera cuando React ya montó la siguiente, nunca mientras se dibuja
  useEffect(
    () => () => {
      rawBuildResult?.baseGeometry.dispose();
      rawBuildResult?.capGeometry.dispose();
    },
    [rawBuildResult]
  );
  useEffect(() => () => sourceMesh.dispose(), [sourceMesh]);

  // Persistir presets personalizados y costos de taller
  useEffect(() => {
    saveTolerancePresets(presets);
  }, [presets]);

  useEffect(() => {
    saveWorkshopCostConfig(costConfig);
  }, [costConfig]);

  // Nombre de proyecto actual para exportaciones
  const projectName = useMemo(() => {
    if (mode === 'template') {
      const meta = TEMPLATE_CATALOG.find((t) => t.id === templateConfig.templateId);
      const baseName = meta ? meta.name : 'Plantilla MX';
      return templateConfig.templateId === 'custom-initials' && templateConfig.initialsText
        ? `${baseName} ${templateConfig.initialsText}`
        : baseName;
    }
    if (mode === 'image25d') {
      return `Relieve 2.5D ${imageConfig.fileName ?? 'demo'}`;
    }
    return `Clicker 3D ${meshConfig.fileName ?? 'demo'}`;
  }, [mode, templateConfig.templateId, templateConfig.initialsText, imageConfig.fileName, meshConfig.fileName]);

  const activeBaseColorHex =
    mode === 'template'
      ? templateConfig.baseColorHex
      : mode === 'image25d'
      ? imageConfig.baseColorHex
      : meshConfig.baseColorHex;

  const activePresetName = useMemo(() => {
    const match = presets.find((p) => p.id === activePresetId);
    return match ? match.name : 'Personalizado';
  }, [presets, activePresetId]);

  const liveMeshShapeKey = meshShapeKey(meshConfig);
  const committedMeshShapeKey = meshShapeKey(committedMeshConfig);

  // Resumen de transformación en CPU: solo depende de la forma, no de colores ni nombre
  const meshTransformSummary = useMemo(() => {
    if (mode !== 'mesh3d') return null;
    return computeMeshTransformSummary(sourceMesh, meshConfig, tolerances);
  }, [mode, sourceMesh, liveMeshShapeKey, tolerances]);

  const hasPendingMeshCommit = mode === 'mesh3d' && liveMeshShapeKey !== committedMeshShapeKey;

  const meshLivePreview = useMemo(() => {
    if (mode !== 'mesh3d' || !meshTransformSummary) return null;
    return {
      active: isMeshDragging || hasPendingMeshCommit,
      sourceGeometry: sourceMesh,
      config: meshConfig,
      summary: meshTransformSummary,
    };
  }, [mode, isMeshDragging, hasPendingMeshCommit, sourceMesh, meshConfig, meshTransformSummary]);

  const hasPendingKeyringCommit =
    keyring.enabled !== committedKeyring.enabled ||
    keyring.position !== committedKeyring.position ||
    keyring.innerDiameterMm !== committedKeyring.innerDiameterMm ||
    keyring.wallThicknessMm !== committedKeyring.wallThicknessMm ||
    keyring.offsetXMm !== committedKeyring.offsetXMm ||
    keyring.offsetYMm !== committedKeyring.offsetYMm ||
    keyring.offsetZMm !== committedKeyring.offsetZMm ||
    keyring.rotateZDeg !== committedKeyring.rotateZDeg;

  const keyringLivePreview = useMemo(
    () => ({
      active: isKeyringDragging || hasPendingKeyringCommit,
      keyring,
    }),
    [isKeyringDragging, hasPendingKeyringCommit, keyring]
  );

  // Reconstrucción CSG en Web Worker (una clave por modo: tocar un modo no recalcula otro)
  const shapeKey =
    mode === 'template'
      ? [
          templateConfig.templateId,
          templateConfig.scaleMm,
          templateConfig.switchCount,
          templateConfig.reliefHeightMm,
          // El texto solo cambia la malla de la placa de iniciales
          templateConfig.templateId === 'custom-initials'
            ? `${templateConfig.initialsText}|${templateConfig.initialsShape}`
            : '',
        ].join('|')
      : mode === 'image25d'
      ? [
          imageConfig.levels,
          imageConfig.thresholdBias,
          imageConfig.invertRelief,
          imageConfig.sizeMm,
          imageConfig.resolution,
          imageConfig.reliefHeightMm,
        ].join('|')
      : committedMeshShapeKey;
  const shapeSource = mode === 'image25d' ? heightGrid : mode === 'mesh3d' ? sourceMesh : null;

  useEffect(() => {
    const client = workerClientRef.current;
    if (!client) return;

    const timer = window.setTimeout(
      () => {
        const live = liveConfigsRef.current;
        const common = {
          tolerances,
          keyring: committedKeyring,
          magnet,
          infillFactor: liveInfillRef.current,
        };
        setIsBuilding(true);

        if (mode === 'template') {
          client.submit({ ...common, mode, templateConfig: live.templateConfig });
        } else if (mode === 'image25d') {
          client.submit({ ...common, mode, heightGrid, imageConfig: live.imageConfig });
        } else {
          client.submit({
            ...common,
            mode,
            meshKey,
            sourceGeometry: sourceMesh,
            meshConfig: {
              ...committedMeshConfig,
              baseColorHex: live.meshConfig.baseColorHex,
              capColorHex: live.meshConfig.capColorHex,
            },
          });
        }
      },
      mode === 'mesh3d' ? 80 : 120
    );
    return () => window.clearTimeout(timer);
  }, [mode, shapeKey, shapeSource, tolerances, committedKeyring, magnet]);

  // Colores e infill en vivo, sin recalcular la malla
  const buildResult = useMemo<ClickerBuildResult | null>(() => {
    if (!rawBuildResult) return null;
    const palette: Record<ColorSlot, string | undefined> = {
      primary: templateConfig.primaryCapColorHex,
      accent: templateConfig.accentColorHex,
      detail: templateConfig.detailColorHex,
      'mesh-base': meshConfig.baseColorHex,
      'mesh-cap': meshConfig.capColorHex,
      'level-0': imageConfig.layerColors[0],
      'level-1': imageConfig.layerColors[1],
      'level-2': imageConfig.layerColors[2],
      'level-3': imageConfig.layerColors[3],
    };
    return {
      ...rawBuildResult,
      colorLayers: rawBuildResult.colorLayers.map((layer) => {
        const colorHex = (layer.slot && palette[layer.slot]) ?? layer.colorHex;
        return colorHex === layer.colorHex ? layer : { ...layer, colorHex };
      }),
    };
  }, [
    rawBuildResult,
    templateConfig.primaryCapColorHex,
    templateConfig.accentColorHex,
    templateConfig.detailColorHex,
    imageConfig.layerColors,
    meshConfig.baseColorHex,
    meshConfig.capColorHex,
  ]);

  // Métricas Taller 3D (Q) multiplicadas por lote K1 Max, switches e imanes
  const workshopEstimate = useMemo(() => {
    const copies = batchConfig.copies;
    const switchesPerUnit = mode === 'template' ? templateConfig.switchCount : 1;
    const magnetsPerUnit = magnet.enabled ? (switchesPerUnit > 1 ? 2 : 1) : 0;

    if (!buildResult) {
      return {
        copies,
        switchesPerUnit,
        magnetsPerUnit,
        volumeCm3: 0,
        gramsPLA: 0,
        estimatedMinutesK1Max: 0,
        filamentCostQ: 0,
        switchCostQ: copies * switchesPerUnit * costConfig.switchCostQ,
        keyringCostQ: keyring.enabled ? copies * costConfig.keyringCostQ : 0,
        magnetCostQ: copies * magnetsPerUnit * costConfig.magnetCostQ,
        totalCostQ: 0,
        suggestedPriceQ: 0,
      };
    }

    const volumeCm3 = buildResult.estimatedVolumeCm3;
    const singleGrams = volumeCm3 * 1.24 * costConfig.infillFactor;
    const gramsPLA = singleGrams * copies;
    const estimatedMinutesK1Max = estimateMinutesK1Max(volumeCm3 * copies, costConfig.infillFactor);
    const singleFilamentCostQ = (singleGrams / 1000) * costConfig.filamentPricePerKgQ;
    const filamentCostQ = copies * singleFilamentCostQ;
    const singleKeyringCostQ = keyring.enabled ? costConfig.keyringCostQ : 0;
    const keyringCostQ = copies * singleKeyringCostQ;
    const switchCostQ = copies * switchesPerUnit * costConfig.switchCostQ;
    const magnetCostQ = copies * magnetsPerUnit * costConfig.magnetCostQ;
    const totalCostQ =
      copies *
      (singleFilamentCostQ +
        switchesPerUnit * costConfig.switchCostQ +
        singleKeyringCostQ +
        magnetsPerUnit * costConfig.magnetCostQ);
    const suggestedPriceQ = totalCostQ * costConfig.saleMarkupMultiplier;

    return {
      copies,
      switchesPerUnit,
      magnetsPerUnit,
      volumeCm3,
      gramsPLA,
      estimatedMinutesK1Max,
      filamentCostQ,
      switchCostQ,
      keyringCostQ,
      magnetCostQ,
      totalCostQ,
      suggestedPriceQ,
    };
  }, [
    buildResult,
    costConfig,
    keyring.enabled,
    batchConfig.copies,
    mode,
    templateConfig.switchCount,
    magnet.enabled,
  ]);

  // Handlers de plantillas
  const handleSelectTemplate = useCallback((templateId: TemplateId) => {
    const meta = TEMPLATE_CATALOG.find((t) => t.id === templateId);
    if (!meta) return;
    setTemplateConfig((prev) => ({
      ...prev,
      templateId,
      scaleMm: meta.defaultScaleMm,
      baseColorHex: meta.defaultColors.base,
      primaryCapColorHex: meta.defaultColors.primary,
      accentColorHex: meta.defaultColors.accent,
      detailColorHex: meta.defaultColors.detail,
    }));
  }, []);

  // Handlers de Imagen 2.5D
  const handleUploadImageFile = useCallback(
    async (file: File) => {
      setIsDecodingImage(true);
      setErrorMessage(null);
      try {
        const grid = await decodeImageFileToHeightGrid(file, imageConfig.resolution);
        if (imagePreviewRef.current) URL.revokeObjectURL(imagePreviewRef.current);
        const previewUrl = URL.createObjectURL(file);
        imagePreviewRef.current = previewUrl;
        setImagePreviewUrl(previewUrl);
        setHeightGrid(grid);
        setImageConfig((prev) => ({ ...prev, fileName: file.name }));
        showToast(`Imagen cargada: ${file.name}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Formato no compatible.';
        setErrorMessage(`Imagen inválida: ${msg}`);
        showToast('No se pudo leer la imagen', 'error');
      } finally {
        setIsDecodingImage(false);
      }
    },
    [imageConfig.resolution, showToast]
  );

  const handleUseSampleImage = useCallback(() => {
    if (imagePreviewRef.current) {
      URL.revokeObjectURL(imagePreviewRef.current);
      imagePreviewRef.current = null;
    }
    setImagePreviewUrl(null);
    setHeightGrid(createSampleHeightGrid(40, 40));
    setImageConfig((prev) => ({ ...prev, fileName: 'patrón-demo.svg' }));
    showToast('Patrón demo 2.5D cargado');
  }, [showToast]);

  // Handlers de Modelo 3D: live 60 FPS GPU preview + commit CSG
  const handleMeshConfigChange = useCallback((next: Mesh3DConfig) => {
    setMeshConfig(next);
    const prev = meshConfigRef.current;
    if (meshShapeKey(next) === meshShapeKey(prev)) return;

    if (meshCommitTimerRef.current) window.clearTimeout(meshCommitTimerRef.current);
    meshCommitTimerRef.current = window.setTimeout(() => {
      setIsMeshDragging(false);
      setCommittedMeshConfig(meshConfigRef.current);
    }, 350);
  }, []);

  const handleMeshConfigCommitImmediate = useCallback((next: Mesh3DConfig) => {
    if (meshCommitTimerRef.current) {
      window.clearTimeout(meshCommitTimerRef.current);
      meshCommitTimerRef.current = null;
    }
    setIsMeshDragging(false);
    setMeshConfig(next);
    setCommittedMeshConfig(next);
  }, []);

  const handleMeshSliderStart = useCallback(() => {
    if (meshCommitTimerRef.current) {
      window.clearTimeout(meshCommitTimerRef.current);
      meshCommitTimerRef.current = null;
    }
    setIsMeshDragging(true);
  }, []);

  const handleMeshSliderCommit = useCallback(() => {
    if (meshCommitTimerRef.current) {
      window.clearTimeout(meshCommitTimerRef.current);
      meshCommitTimerRef.current = null;
    }
    setIsMeshDragging(false);
    setCommittedMeshConfig(meshConfigRef.current);
  }, []);

  // Handlers de argolla
  const handleKeyringChange = useCallback((next: KeyringConfig) => {
    setKeyring(next);
    if (keyringCommitTimerRef.current) window.clearTimeout(keyringCommitTimerRef.current);
    keyringCommitTimerRef.current = window.setTimeout(() => {
      setIsKeyringDragging(false);
      setCommittedKeyring(keyringRef.current);
    }, 350);
  }, []);

  const handleKeyringCommitImmediate = useCallback((next: KeyringConfig) => {
    if (keyringCommitTimerRef.current) {
      window.clearTimeout(keyringCommitTimerRef.current);
      keyringCommitTimerRef.current = null;
    }
    setIsKeyringDragging(false);
    setKeyring(next);
    setCommittedKeyring(next);
  }, []);

  const handleKeyringSliderStart = useCallback(() => {
    if (keyringCommitTimerRef.current) {
      window.clearTimeout(keyringCommitTimerRef.current);
      keyringCommitTimerRef.current = null;
    }
    setIsKeyringDragging(true);
  }, []);

  const handleKeyringSliderCommit = useCallback(() => {
    if (keyringCommitTimerRef.current) {
      window.clearTimeout(keyringCommitTimerRef.current);
      keyringCommitTimerRef.current = null;
    }
    setIsKeyringDragging(false);
    setCommittedKeyring(keyringRef.current);
  }, []);

  const handleUploadMeshFile = useCallback(
    async (file: File) => {
      setIsLoadingMesh(true);
      setErrorMessage(null);
      try {
        const geo = await parseUploadedMeshFile(file);
        const nextKey = `upload-${meshCounterRef.current++}-${file.name}`;
        setSourceMesh(geo);
        setMeshKey(nextKey);
        const updated = { ...meshConfigRef.current, fileName: file.name };
        setMeshConfig(updated);
        setCommittedMeshConfig(updated);
        showToast(`Malla cargada: ${file.name}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Archivo STL/GLB inválido.';
        setErrorMessage(`Error 3D: ${msg}`);
        showToast('No se pudo cargar el modelo 3D', 'error');
      } finally {
        setIsLoadingMesh(false);
      }
    },
    [showToast]
  );

  const handleUseSampleMesh = useCallback(() => {
    const geo = createSampleExternalMesh();
    const nextKey = `sample-${meshCounterRef.current++}`;
    setSourceMesh(geo);
    setMeshKey(nextKey);
    const updated = { ...meshConfigRef.current, fileName: 'figura-demo.stl', yUpToZUp: true };
    setMeshConfig(updated);
    setCommittedMeshConfig(updated);
    showToast('Figura demo 3D cargada');
  }, [showToast]);

  // Handlers de tolerancias y presets
  const handleSelectPreset = useCallback(
    (preset: TolerancePreset) => {
      setActivePresetId(preset.id);
      setTolerances({ ...preset.tolerances });
      showToast(`Preset: ${preset.name}`);
    },
    [showToast]
  );

  const handleTolerancesChange = useCallback(
    (next: SwitchTolerances) => {
      setTolerances(next);
      setActivePresetId('custom-unsaved');
      showToast('Tolerancias aplicadas');
    },
    [showToast]
  );

  const handleSaveNewPreset = useCallback(
    (name: string, description: string, tol: SwitchTolerances): string => {
      const id = `custom-${Date.now()}`;
      const created: TolerancePreset = {
        id,
        name,
        description,
        tolerances: { ...tol },
        isBuiltin: false,
      };
      setPresets((prev) => [...prev, created]);
      showToast(`Preset guardado: ${name}`);
      return id;
    },
    [showToast]
  );

  const handleDeletePreset = useCallback(
    (id: string) => {
      setPresets((prev) => prev.filter((p) => p.id !== id));
      if (activePresetId === id) {
        setActivePresetId(DEFAULT_TOLERANCE_PRESET.id);
        setTolerances({ ...DEFAULT_TOLERANCES });
      }
      showToast('Preset eliminado');
    },
    [activePresetId, showToast]
  );

  // Exportaciones STL / ZIP / Test de Tolerancia (carga bajo demanda de stlExporter + jszip)
  const handleExportBaseSTL = useCallback(async () => {
    if (!buildResult) return;
    try {
      const slug = sanitizeSlug(projectName);
      if (batchConfig.copies > 1) {
        const { exportBatchPartSTL, triggerBrowserDownload } = await import('./cad/stlExporter');
        const { buffer, warnings, fitsBed } = exportBatchPartSTL(
          buildResult.baseGeometry,
          buildResult.capGeometry,
          batchConfig,
          'bases',
          `ClickerForge 3D BASES x${batchConfig.copies} - ${slug}`
        );
        const filename = `${slug}-lote-bases-x${batchConfig.copies}.stl`;
        triggerBrowserDownload(buffer, filename, 'application/octet-stream');
        if (!fitsBed) {
          showToast(
            warnings[0] || `Lote de bases ×${batchConfig.copies} excede la cama K1 Max`,
            'error'
          );
        } else {
          showToast(`Bases ×${batchConfig.copies} descargadas: ${filename}`);
        }
        return;
      }
      const { exportGeometryToBinarySTL, triggerBrowserDownload } = await import(
        './cad/stlExporter'
      );
      const buffer = exportGeometryToBinarySTL(
        buildResult.baseGeometry,
        `ClickerForge 3D BASE - ${slug}`
      );
      triggerBrowserDownload(buffer, `${slug}-base.stl`, 'application/octet-stream');
      showToast(`Base descargada: ${slug}-base.stl`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al exportar STL.';
      showToast(msg, 'error');
    }
  }, [buildResult, projectName, batchConfig, showToast]);

  const handleExportCapSTL = useCallback(async () => {
    if (!buildResult) return;
    try {
      const slug = sanitizeSlug(projectName);
      if (batchConfig.copies > 1) {
        const { exportBatchPartSTL, triggerBrowserDownload } = await import('./cad/stlExporter');
        const { buffer, warnings, fitsBed } = exportBatchPartSTL(
          buildResult.baseGeometry,
          buildResult.capGeometry,
          batchConfig,
          'caps',
          `ClickerForge 3D TAPAS x${batchConfig.copies} - ${slug}`
        );
        const filename = `${slug}-lote-tapas-x${batchConfig.copies}.stl`;
        triggerBrowserDownload(buffer, filename, 'application/octet-stream');
        if (!fitsBed) {
          showToast(
            warnings[0] || `Lote de tapas ×${batchConfig.copies} excede la cama K1 Max`,
            'error'
          );
        } else {
          showToast(`Tapas ×${batchConfig.copies} descargadas: ${filename}`);
        }
        return;
      }
      const { exportGeometryToBinarySTL, triggerBrowserDownload } = await import(
        './cad/stlExporter'
      );
      const buffer = exportGeometryToBinarySTL(
        buildResult.capGeometry,
        `ClickerForge 3D TAPA - ${slug}`
      );
      triggerBrowserDownload(buffer, `${slug}-tapa.stl`, 'application/octet-stream');
      showToast(`Tapa descargada: ${slug}-tapa.stl`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al exportar STL.';
      showToast(msg, 'error');
    }
  }, [buildResult, projectName, batchConfig, showToast]);

  const handleExportZip = useCallback(async () => {
    if (!buildResult || isExportingZip) return;
    setIsExportingZip(true);
    try {
      const { exportClickerZipPack, triggerBrowserDownload } = await import('./cad/stlExporter');
      const slug = sanitizeSlug(projectName);
      const blob = await exportClickerZipPack(slug, buildResult, tolerances, batchConfig);
      const filename =
        batchConfig.copies > 1
          ? `${slug}-lote-x${batchConfig.copies}-pack-k1max.zip`
          : `${slug}-pack-k1max.zip`;
      triggerBrowserDownload(blob, filename, 'application/zip');
      showToast(
        batchConfig.copies > 1
          ? `Pack Lote ×${batchConfig.copies} descargado`
          : 'Pack ZIP descargado'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al empaquetar ZIP.';
      showToast(msg, 'error');
    } finally {
      setIsExportingZip(false);
    }
  }, [buildResult, isExportingZip, projectName, tolerances, batchConfig, showToast]);

  const handleExportToleranceTest = useCallback(
    async (overrideTolerances?: SwitchTolerances) => {
      try {
        const activeTol =
          overrideTolerances && 'socketSizeMm' in overrideTolerances
            ? clampTolerances(overrideTolerances)
            : tolerances;
        // El motor CSG y el exportador STL se cargan en paralelo solo cuando se pide el test
        const [{ buildToleranceTestPack }, { exportGeometryToBinarySTL, triggerBrowserDownload }] =
          await Promise.all([import('./cad/toleranceTest'), import('./cad/stlExporter')]);
        const pack = buildToleranceTestPack(activeTol);
        const buffer = exportGeometryToBinarySTL(
          pack.combinedGeometry,
          'ClickerForge 3D - Test Tolerancia MX K1 Max'
        );
        triggerBrowserDownload(
          buffer,
          'clickerforge-test-tolerancia-mx-k1max.stl',
          'application/octet-stream'
        );
        pack.baseTestGeometry.dispose();
        pack.stemTestGeometry.dispose();
        pack.combinedGeometry.dispose();
        showToast(`Test de Tolerancia (~${TOLERANCE_TEST_MINUTES} min) descargado`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error al generar el test.';
        setErrorMessage(`Test: ${msg}`);
        showToast(msg, 'error');
      }
    },
    [tolerances, showToast]
  );

  const handleExportToleranceTestDefault = useCallback(() => {
    void handleExportToleranceTest();
  }, [handleExportToleranceTest]);

  // Salud CAD en vivo para el dock derecho
  const meshHealth = useMemo(() => {
    if (!buildResult) {
      return { triangles: 0, volumeCm3: 0, warningCount: 0, ready: false };
    }
    const triangles =
      getGeometryTriangleCount(buildResult.baseGeometry) +
      getGeometryTriangleCount(buildResult.capGeometry);
    return {
      triangles,
      volumeCm3: buildResult.estimatedVolumeCm3,
      warningCount: buildResult.warnings.length,
      ready: triangles > 0,
    };
  }, [buildResult]);

  const warningsKey = buildResult?.warnings.join('|') ?? '';
  const showWarnings =
    Boolean(buildResult && buildResult.warnings.length > 0) &&
    warningsKey !== dismissedWarningsKey;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-canvas text-ink">
      {/* Visor 3D a pantalla completa (Viewport-First) */}
      <main className="fixed inset-0 z-0 bg-canvas">
        <Viewport3D
          buildResult={buildResult}
          tolerances={tolerances}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          isBuilding={isBuilding}
          buildingLabel={mode === 'mesh3d' ? 'Calculando corte…' : 'Construyendo…'}
          baseColorHex={activeBaseColorHex}
          batchConfig={batchConfig}
          meshLivePreview={meshLivePreview}
          keyringLivePreview={keyringLivePreview}
          leftOpen={leftOpen}
          rightOpen={rightOpen}
          soundEnabled={soundEnabled}
          onSoundEnabledChange={setSoundEnabled}
          resetCameraSignal={resetCameraSignal}
        />
      </main>

      {/* Barra superior flotante de 48px */}
      <header
        data-testid="top-bar"
        className="cf-glass-shell fixed top-3 right-3 left-3 z-30 flex h-12 items-center justify-between gap-2 rounded-2xl px-2.5 sm:px-3"
      >
        {/* Izquierda: Marca + pill segmentado de modo */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-2">
            <span
              className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-accent-ink shadow-sm"
              aria-hidden="true"
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none">
                <rect
                  x="2.5"
                  y="2.5"
                  width="11"
                  height="11"
                  rx="2.5"
                  stroke="currentColor"
                  strokeWidth="1.8"
                />
                <path
                  d="M8 5.4v5.2M5.4 8h5.2"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className="hidden text-[13px] font-semibold tracking-tight text-ink md:inline">
              ClickerForge
            </span>
          </div>

          <div
            className="flex items-center gap-0.5 rounded-xl bg-white/[0.04] p-0.5 ring-1 ring-white/[0.07]"
            role="tablist"
            aria-label="Modo de diseño"
          >
            {MODE_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={tab.label}
                  title={tab.label}
                  data-testid={`mode-tab-${tab.id}`}
                  onClick={() => setMode(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                    active
                      ? 'cf-glass-pill-active font-semibold text-ink'
                      : 'font-medium text-ink-secondary hover:text-ink'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Centro: Pill segmentado de vistas (xl+) */}
        <div
          className="hidden items-center gap-0.5 rounded-xl bg-white/[0.04] p-0.5 ring-1 ring-white/[0.07] xl:flex"
          role="tablist"
          aria-label="Modo de vista 3D"
        >
          {VIEW_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = viewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={tab.label}
                title={tab.label}
                data-testid={`view-tab-${tab.id}`}
                onClick={() => setViewMode(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                  active
                    ? 'bg-accent font-semibold text-accent-ink'
                    : 'font-medium text-ink-secondary hover:text-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Derecha: Estado + Audio MX + Reset cámara + Tolerancias + Toggles paneles */}
        <div className="flex shrink-0 items-center gap-1">
          <div
            data-testid="status-indicator"
            className="mr-1 hidden items-center gap-1.5 px-2 text-[11px] lg:flex"
          >
            {isBuilding ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin text-accent" />
                <span className="text-ink">Procesando</span>
              </>
            ) : errorMessage ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                <span className="text-rose-300">Error</span>
              </>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="text-ink-secondary">Listo</span>
              </>
            )}
          </div>

          <button
            type="button"
            data-testid="toggle-sound-btn"
            aria-pressed={soundEnabled}
            onClick={() => setSoundEnabled((v) => !v)}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              soundEnabled
                ? 'text-ink hover:bg-white/[0.08]'
                : 'text-ink-secondary hover:bg-white/[0.06] hover:text-ink'
            }`}
            title={soundEnabled ? 'Silenciar audio MX' : 'Activar audio MX'}
            aria-label={soundEnabled ? 'Silenciar audio MX' : 'Activar audio MX'}
          >
            {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>

          <button
            type="button"
            data-testid="reset-camera-btn"
            onClick={() => setResetCameraSignal((n) => n + 1)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-white/[0.08] hover:text-ink cursor-pointer"
            title="Restablecer cámara (R)"
            aria-label="Restablecer cámara"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="topbar-tolerances-btn"
            onClick={handleOpenToleranceModal}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-white/[0.08] hover:text-ink cursor-pointer"
            title="Tolerancias MX y presets K1 Max"
            aria-label="Abrir tolerancias MX"
          >
            <Sliders className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-white/[0.08]" aria-hidden="true" />

          <button
            type="button"
            data-testid="toggle-left-panel-btn"
            aria-pressed={leftOpen}
            onClick={handleToggleLeft}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              leftOpen
                ? 'cf-glass-pill-active text-ink'
                : 'text-ink-secondary hover:bg-white/[0.06] hover:text-ink'
            }`}
            title={leftOpen ? 'Ocultar inspector' : 'Mostrar inspector'}
            aria-label="Alternar panel izquierdo"
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            data-testid="toggle-right-panel-btn"
            aria-pressed={rightOpen}
            onClick={handleToggleRight}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              rightOpen
                ? 'cf-glass-pill-active text-ink'
                : 'text-ink-secondary hover:bg-white/[0.06] hover:text-ink'
            }`}
            title={rightOpen ? 'Ocultar resumen y exportación' : 'Mostrar resumen y exportación'}
            aria-label="Alternar panel derecho"
          >
            <PanelRight className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Selector compacto de vista en pantallas < xl (centrado bajo topbar) */}
      <div
        role="tablist"
        aria-label="Modo de vista 3D"
        className="cf-glass-shell fixed top-[68px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-xl p-0.5 xl:hidden"
      >
        {VIEW_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = viewMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setViewMode(tab.id)}
              className={`inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                active
                  ? 'bg-accent font-semibold text-accent-ink'
                  : 'font-medium text-ink-secondary hover:text-ink'
              }`}
              title={tab.label}
              aria-label={tab.label}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Avisos / toasts con salto de línea limpio en móvil (libres de colisión con barra < xl) */}
      {(toast || errorMessage || showWarnings) && (
        <div className="pointer-events-none fixed top-[112px] left-1/2 z-40 flex w-max max-w-[calc(100vw-24px)] sm:max-w-[min(460px,calc(100vw-24px))] -translate-x-1/2 flex-col items-center gap-1.5 xl:top-[72px]">
          {toast && (
            <div
              className="cf-glass-shell cf-pill-in pointer-events-auto flex w-max max-w-full items-start gap-2 rounded-2xl px-3 py-1.5 text-[11px] font-medium leading-snug text-ink"
              role="status"
              aria-live="polite"
            >
              {toast.tone === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              )}
              <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                {toast.text}
              </span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-white/[0.08] hover:text-ink cursor-pointer"
                aria-label="Cerrar notificación"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="cf-glass-shell cf-pill-in pointer-events-auto flex w-max max-w-full items-start gap-2 rounded-2xl border-rose-500/40 px-3 py-1.5 text-[11px] leading-snug text-rose-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                {errorMessage}
              </span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-rose-200 hover:bg-white/[0.08] cursor-pointer"
                aria-label="Cerrar error"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {showWarnings && buildResult && !errorMessage && !toast && (
            <div className="cf-glass-shell cf-pill-in pointer-events-auto flex w-max max-w-full items-start gap-2 rounded-2xl px-3 py-1.5 text-[11px] leading-snug text-ink">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
                {buildResult.warnings[0]}
              </span>
              {buildResult.warnings.length > 1 && (
                <span className="mt-0.5 shrink-0 font-mono text-[11px] text-ink-secondary">
                  +{buildResult.warnings.length - 1}
                </span>
              )}
              <button
                type="button"
                onClick={() => setDismissedWarningsKey(warningsKey)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-white/[0.08] hover:text-ink cursor-pointer"
                aria-label="Ocultar aviso"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Panel izquierdo flotante / Bottom Sheet en móvil (Inspector) */}
      <DrawerSheet
        open={leftOpen}
        onClose={handleCloseLeft}
        side="left"
        title="Inspector"
        desktopWidthClass="md:w-[320px]"
        testId="left-drawer"
      >
        <Sidebar
          mode={mode}
          onModeChange={setMode}
          templateConfig={templateConfig}
          onTemplateConfigChange={setTemplateConfig}
          onSelectTemplate={handleSelectTemplate}
          imageConfig={imageConfig}
          onImageConfigChange={setImageConfig}
          imagePreviewUrl={imagePreviewUrl}
          onUploadImageFile={handleUploadImageFile}
          onUseSampleImage={handleUseSampleImage}
          isDecodingImage={isDecodingImage}
          meshConfig={meshConfig}
          meshSummary={meshTransformSummary}
          onMeshConfigChange={handleMeshConfigChange}
          onMeshConfigCommitImmediate={handleMeshConfigCommitImmediate}
          onMeshSliderStart={handleMeshSliderStart}
          onMeshSliderCommit={handleMeshSliderCommit}
          onUploadMeshFile={handleUploadMeshFile}
          onUseSampleMesh={handleUseSampleMesh}
          isLoadingMesh={isLoadingMesh}
          keyring={keyring}
          onKeyringChange={handleKeyringChange}
          onKeyringCommitImmediate={handleKeyringCommitImmediate}
          onKeyringSliderStart={handleKeyringSliderStart}
          onKeyringSliderCommit={handleKeyringSliderCommit}
          magnet={magnet}
          onMagnetChange={setMagnet}
          tolerances={tolerances}
          activePresetName={activePresetName}
          onOpenToleranceModal={handleOpenToleranceModal}
          onExportToleranceTest={handleExportToleranceTestDefault}
        />
      </DrawerSheet>

      {/* Panel derecho flotante de altura adaptativa / Bottom Sheet en móvil (Taller y Exportación) */}
      <DrawerSheet
        open={rightOpen}
        onClose={handleCloseRight}
        side="right"
        title="Taller y Exportación"
        desktopWidthClass="md:w-[292px]"
        adaptiveDesktopHeight={true}
        testId="right-dock"
      >
        <div className="cf-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3.5 divide-y divide-white/[0.06]">
          {/* Resumen Taller 3D */}
          <section className="space-y-3 pb-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold tracking-wider text-ink uppercase">
                Taller 3D
              </h2>
              <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                {Math.round(costConfig.infillFactor * 100)}% rell.
              </span>
            </div>

            {(workshopEstimate.copies > 1 || workshopEstimate.switchesPerUnit > 1) && (
              <p
                data-testid="batch-metrics-hint"
                className="font-mono text-[11px] text-accent tabular-nums"
              >
                {[
                  workshopEstimate.copies > 1 ? `×${workshopEstimate.copies} uds` : null,
                  workshopEstimate.switchesPerUnit > 1
                    ? `${workshopEstimate.copies * workshopEstimate.switchesPerUnit} switches`
                    : workshopEstimate.copies > 1
                      ? `${workshopEstimate.copies} switches`
                      : null,
                  workshopEstimate.magnetsPerUnit > 0
                    ? `${workshopEstimate.copies * workshopEstimate.magnetsPerUnit} imanes`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}

            {/* Grilla compacta de 3 métricas con divisores hairline */}
            <div className="grid grid-cols-3 divide-x divide-white/[0.06]">
              <div className="pr-2">
                <span className="block text-[11px] text-ink-secondary">PLA</span>
                <span className="font-mono text-[13px] font-semibold text-ink tabular-nums whitespace-nowrap">
                  {workshopEstimate.gramsPLA.toFixed(1)}
                  <span className="ml-0.5 text-[11px] font-normal text-ink-secondary">g</span>
                </span>
              </div>
              <div className="px-2">
                <span className="block text-[11px] text-ink-secondary">K1 Max</span>
                <span className="font-mono text-[13px] font-semibold text-ink tabular-nums whitespace-nowrap">
                  {formatDuration(workshopEstimate.estimatedMinutesK1Max)}
                </span>
              </div>
              <div className="pl-2">
                <span className="block text-[11px] text-ink-secondary">Costo</span>
                <span className="font-mono text-[13px] font-semibold text-ink tabular-nums whitespace-nowrap">
                  Q {workshopEstimate.totalCostQ.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Fila destacada Precio sugerido */}
            <div className="flex items-baseline justify-between border-t border-white/[0.06] pt-2.5">
              <span className="text-[11px] text-ink-secondary">
                Precio sugerido{' '}
                <span className="font-mono text-[11px] text-ink-secondary">
                  ×{costConfig.saleMarkupMultiplier.toFixed(1)}
                </span>
              </span>
              <span className="font-mono text-base font-semibold text-ink tabular-nums whitespace-nowrap">
                Q {workshopEstimate.suggestedPriceQ.toFixed(2)}
              </span>
            </div>

            {/* Botón colapsable Editar costos */}
            <button
              type="button"
              data-testid="toggle-cost-editor"
              aria-expanded={costExpanded}
              onClick={() => setCostExpanded((v) => !v)}
              className="flex w-full items-center justify-between pt-1 text-[11px] font-medium text-ink-secondary transition-colors hover:text-ink cursor-pointer"
            >
              <span>Editar costos</span>
              {costExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            {costExpanded && (
              <div className="space-y-3 border-t border-white/[0.06] pt-2.5 text-[11px]">
                <div className="space-y-1 text-[11px] text-ink-secondary">
                  <div className="flex justify-between">
                    <span>Filamento PLA</span>
                    <span className="font-mono text-ink tabular-nums">
                      Q {workshopEstimate.filamentCostQ.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>
                      Switch MX azul
                      {workshopEstimate.copies * workshopEstimate.switchesPerUnit > 1
                        ? ` ×${workshopEstimate.copies * workshopEstimate.switchesPerUnit}`
                        : ''}
                    </span>
                    <span className="font-mono text-ink tabular-nums">
                      Q {workshopEstimate.switchCostQ.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Argolla metálica</span>
                    <span className="font-mono text-ink tabular-nums">
                      Q {workshopEstimate.keyringCostQ.toFixed(2)}
                    </span>
                  </div>
                  {magnet.enabled && (
                    <div className="flex justify-between">
                      <span>
                        Imán neodimio
                        {workshopEstimate.copies * workshopEstimate.magnetsPerUnit > 1
                          ? ` ×${workshopEstimate.copies * workshopEstimate.magnetsPerUnit}`
                          : ''}
                      </span>
                      <span className="font-mono text-ink tabular-nums">
                        Q {workshopEstimate.magnetCostQ.toFixed(2)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1.5">
                    <label className="space-y-1">
                      <span className="block truncate text-[11px] text-ink-secondary">Switch (Q)</span>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        step={0.25}
                        value={costConfig.switchCostQ}
                        onChange={(e) =>
                          setCostConfig((c) => ({
                            ...c,
                            switchCostQ: Math.max(0, parseFloat(e.target.value) || 0),
                          }))
                        }
                        className="w-full rounded-md border border-white/[0.12] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-ink focus:border-accent"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block truncate text-[11px] text-ink-secondary">Argolla (Q)</span>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        step={0.25}
                        value={costConfig.keyringCostQ}
                        onChange={(e) =>
                          setCostConfig((c) => ({
                            ...c,
                            keyringCostQ: Math.max(0, parseFloat(e.target.value) || 0),
                          }))
                        }
                        className="w-full rounded-md border border-white/[0.12] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-ink focus:border-accent"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block truncate text-[11px] text-ink-secondary">Imán (Q)</span>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        step={0.25}
                        data-testid="magnet-cost-input"
                        value={costConfig.magnetCostQ}
                        onChange={(e) =>
                          setCostConfig((c) => ({
                            ...c,
                            magnetCostQ: Math.max(0, parseFloat(e.target.value) || 0),
                          }))
                        }
                        className="w-full rounded-md border border-white/[0.12] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-ink focus:border-accent"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[11px] text-ink-secondary">PLA/kg (Q)</span>
                      <input
                        type="number"
                        min={50}
                        max={800}
                        step={5}
                        value={costConfig.filamentPricePerKgQ}
                        onChange={(e) =>
                          setCostConfig((c) => ({
                            ...c,
                            filamentPricePerKgQ: Math.max(0, parseFloat(e.target.value) || 0),
                          }))
                        }
                        className="w-full rounded-md border border-white/[0.12] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-ink focus:border-accent"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-ink-secondary">Margen (×)</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        step={0.25}
                        value={costConfig.saleMarkupMultiplier}
                        onChange={(e) =>
                          setCostConfig((c) => ({
                            ...c,
                            saleMarkupMultiplier: Math.max(1, parseFloat(e.target.value) || 1),
                          }))
                        }
                        className="w-full rounded-md border border-white/[0.12] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-ink focus:border-accent"
                      />
                    </label>
                  </div>
                </div>

                <SliderField
                  label="Relleno (infill)"
                  valueDisplay={`${Math.round(costConfig.infillFactor * 100)}%`}
                  min={0.2}
                  max={1.0}
                  step={0.05}
                  value={costConfig.infillFactor}
                  compact
                  testId="infill-slider"
                  onChange={(val) =>
                    setCostConfig((c) => ({
                      ...c,
                      infillFactor: val,
                    }))
                  }
                />
              </div>
            )}
          </section>

          {/* Guía de Pausas M600 */}
          <div className="pt-3.5">
            <ColorPauseGuide
              colorLayers={buildResult?.colorLayers ?? []}
              layerHeightMm={tolerances.layerHeightMm}
            />
          </div>
        </div>

        {/* Estado CAD + Lote K1 Max + Exportación fija abajo */}
        <div className="shrink-0 space-y-2 border-t border-white/[0.08] p-3">
          {/* Mesh Status micro-row */}
          <div
            data-testid="mesh-status-row"
            className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2.5 py-1.5 ring-1 ring-white/[0.06]"
          >
            <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-ink-secondary tabular-nums">
              <span className="truncate text-ink">
                {meshHealth.ready ? `${formatTriangleCount(meshHealth.triangles)} tris` : '— tris'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0">{meshHealth.volumeCm3.toFixed(1)} cm³</span>
            </div>

            {isBuilding ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-ink-secondary">
                <Loader2 className="h-3 w-3 animate-spin text-accent" />
                CSG
              </span>
            ) : meshHealth.warningCount > 0 ? (
              <button
                type="button"
                onClick={() => setDismissedWarningsKey('')}
                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-accent/15 px-1.5 py-0.5 text-[11px] font-medium text-accent ring-1 ring-accent/30 transition-colors hover:bg-accent/25 cursor-pointer"
                title={buildResult?.warnings.join(' · ')}
              >
                <AlertTriangle className="h-3 w-3" />
                {meshHealth.warningCount}{' '}
                {meshHealth.warningCount === 1 ? 'aviso' : 'avisos'}
              </button>
            ) : meshHealth.ready ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/25">
                <CheckCircle2 className="h-3 w-3" />
                Válida
              </span>
            ) : (
              <span className="shrink-0 text-[11px] text-ink-secondary">Sin malla</span>
            )}
          </div>

          {/* Selector compacto de lote para Creality K1 Max */}
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-ink-secondary">
              Lote K1 Max
            </span>
            <div
              className="grid grid-cols-4 gap-1 rounded-xl bg-white/[0.04] p-0.5 ring-1 ring-white/[0.08]"
              role="group"
              aria-label="Cantidad de copias en lote K1 Max"
            >
              {BATCH_COPIES_OPTIONS.map((copies) => {
                const active = batchConfig.copies === copies;
                return (
                  <button
                    key={copies}
                    type="button"
                    data-testid={`batch-copies-${copies}`}
                    aria-pressed={active}
                    onClick={() =>
                      setBatchConfig((prev) => ({
                        ...prev,
                        copies,
                      }))
                    }
                    className={`min-h-[26px] rounded-lg py-0.5 font-mono text-[11px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-accent font-semibold text-accent-ink shadow-sm'
                        : 'font-medium text-ink-secondary hover:text-ink'
                    }`}
                  >
                    ×{copies}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            data-testid="export-zip-btn"
            onClick={handleExportZip}
            disabled={!buildResult || isBuilding || isExportingZip}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 py-2.5 text-xs font-semibold text-accent-ink shadow-lg shadow-accent/15 transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            {isExportingZip ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Archive className="h-3.5 w-3.5" />
            )}
            {batchConfig.copies > 1
              ? `Pack Lote ×${batchConfig.copies} (.ZIP)`
              : 'Descargar Pack (.ZIP)'}
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="export-base-stl-btn"
              onClick={handleExportBaseSTL}
              disabled={!buildResult || isBuilding}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1.5 text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3 w-3 text-ink-secondary" />
              {batchConfig.copies > 1 ? `Bases ×${batchConfig.copies} .STL` : 'Base .STL'}
            </button>
            <button
              type="button"
              data-testid="export-cap-stl-btn"
              onClick={handleExportCapSTL}
              disabled={!buildResult || isBuilding}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1.5 text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3 w-3 text-ink-secondary" />
              {batchConfig.copies > 1 ? `Tapas ×${batchConfig.copies} .STL` : 'Tapa .STL'}
            </button>
          </div>
        </div>
      </DrawerSheet>

      {/* Modal de Tolerancias MX & Presets (cargado bajo demanda con React.lazy) */}
      {toleranceModalOpen && (
        <Suspense fallback={null}>
          <ToleranceModal
            open={toleranceModalOpen}
            onClose={handleCloseToleranceModal}
            tolerances={toleranceInput}
            presets={presets}
            activePresetId={activePresetId}
            onSelectPreset={handleSelectPreset}
            onTolerancesChange={handleTolerancesChange}
            onSaveNewPreset={handleSaveNewPreset}
            onDeletePreset={handleDeletePreset}
            onExportToleranceTest={handleExportToleranceTest}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
