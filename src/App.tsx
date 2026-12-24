import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import {
  exportClickerZipPack,
  exportGeometryToBinarySTL,
  triggerBrowserDownload,
} from './cad/stlExporter';
import { buildToleranceTestPack } from './cad/toleranceTest';
import { ColorPauseGuide } from './components/ColorPauseGuide';
import { Sidebar } from './components/Sidebar';
import {
  ToleranceModal,
  loadTolerancePresets,
  saveTolerancePresets,
} from './components/ToleranceModal';
import { Viewport3D } from './components/Viewport3D';
import {
  createSampleHeightGrid,
  decodeImageFileToHeightGrid,
  type HeightGrid,
} from './generators/image25d';
import {
  computeMeshTransformSummary,
  createSampleExternalMesh,
  parseUploadedMeshFile,
} from './generators/meshConverter';
import { TEMPLATE_CATALOG } from './generators/templates';
import { CsgWorkerClient } from './workers/csgWorkerClient';
import {
  DEFAULT_KEYRING,
  DEFAULT_TOLERANCES,
  DEFAULT_TOLERANCE_PRESET,
  DEFAULT_WORKSHOP_COST,
  type ClickerBuildResult,
  type ClickerMode,
  type Image25DConfig,
  type KeyringConfig,
  type Mesh3DConfig,
  type SwitchTolerances,
  type TemplateConfig,
  type TemplateId,
  type TolerancePreset,
  type ViewportViewMode,
  type WorkshopCostConfig,
} from './types/clicker';

const INITIAL_TEMPLATE = TEMPLATE_CATALOG[0];

const INITIAL_TEMPLATE_CONFIG: TemplateConfig = {
  templateId: INITIAL_TEMPLATE.id,
  scaleMm: INITIAL_TEMPLATE.defaultScaleMm,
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
  clickGapMm: 4.2,
  autoScaleToSwitch: true,
  targetSizeMm: 36,
  convertMode: 'split',
  cutRatio: 0.48,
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

interface BuiltColorMeta {
  mode: ClickerMode;
  primary: string;
  accent: string;
  detail: string;
  base: string;
  cap: string;
  layerColors: [string, string, string, string];
}

function sliderPctStyle(value: number, min: number, max: number): React.CSSProperties {
  const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return { '--slider-pct': `${pct.toFixed(1)}%` } as React.CSSProperties;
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

function disposeResult(result: ClickerBuildResult | null) {
  if (!result) return;
  try {
    result.baseGeometry?.dispose();
    result.capGeometry?.dispose();
  } catch {
    // Ignore already disposed geometry
  }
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

  const [presets, setPresets] = useState<TolerancePreset[]>(() => loadTolerancePresets());
  const [activePresetId, setActivePresetId] = useState<string>(DEFAULT_TOLERANCE_PRESET.id);
  const [tolerances, setTolerances] = useState<SwitchTolerances>({ ...DEFAULT_TOLERANCES });
  const [toleranceModalOpen, setToleranceModalOpen] = useState(false);

  const [costConfig, setCostConfig] = useState<WorkshopCostConfig>(DEFAULT_WORKSHOP_COST);
  const [costExpanded, setCostExpanded] = useState(false);

  // Paneles flotantes (abiertos en desktop >= 1024px)
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [rightOpen, setRightOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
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
  const [builtColorMeta, setBuiltColorMeta] = useState<BuiltColorMeta | null>(null);
  const [isBuilding, setIsBuilding] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dismissedWarningsKey, setDismissedWarningsKey] = useState<string>('');
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const currentResultRef = useRef<ClickerBuildResult | null>(null);
  const workerClientRef = useRef<CsgWorkerClient | null>(null);
  const pendingColorMetaRef = useRef<BuiltColorMeta | null>(null);
  const meshCommitTimerRef = useRef<number | null>(null);
  const keyringCommitTimerRef = useRef<number | null>(null);
  const meshConfigRef = useRef<Mesh3DConfig>(meshConfig);
  const keyringRef = useRef<KeyringConfig>(keyring);
  const sourceMeshRef = useRef<THREE.BufferGeometry | null>(sourceMesh);
  const imagePreviewRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const meshCounterRef = useRef<number>(1);
  meshConfigRef.current = meshConfig;
  keyringRef.current = keyring;

  const liveColorMetaRef = useRef<BuiltColorMeta>({
    mode,
    primary: templateConfig.primaryCapColorHex,
    accent: templateConfig.accentColorHex,
    detail: templateConfig.detailColorHex,
    base: meshConfig.baseColorHex,
    cap: meshConfig.capColorHex,
    layerColors: imageConfig.layerColors,
  });
  liveColorMetaRef.current = {
    mode,
    primary: templateConfig.primaryCapColorHex,
    accent: templateConfig.accentColorHex,
    detail: templateConfig.detailColorHex,
    base: meshConfig.baseColorHex,
    cap: meshConfig.capColorHex,
    layerColors: imageConfig.layerColors,
  };

  const liveInfillRef = useRef<number>(costConfig.infillFactor);
  liveInfillRef.current = costConfig.infillFactor;

  const showToast = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    setToast({ text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  // Toggle responsivo: en pantallas estrechas evitar solapar los dos paneles
  const handleToggleLeft = useCallback(() => {
    setLeftOpen((prev) => {
      const next = !prev;
      if (next && typeof window !== 'undefined' && window.innerWidth < 1024) {
        setRightOpen(false);
      }
      return next;
    });
  }, []);

  const handleToggleRight = useCallback(() => {
    setRightOpen((prev) => {
      const next = !prev;
      if (next && typeof window !== 'undefined' && window.innerWidth < 1024) {
        setLeftOpen(false);
      }
      return next;
    });
  }, []);

  // Instanciar Web Worker CSG y limpiar al desmontar
  useEffect(() => {
    const client = new CsgWorkerClient({
      onResult: (nextResult) => {
        const prevResult = currentResultRef.current;
        currentResultRef.current = nextResult;
        setRawBuildResult(nextResult);
        setBuiltColorMeta(pendingColorMetaRef.current);
        setErrorMessage(null);
        setIsBuilding(false);
        window.setTimeout(() => disposeResult(prevResult), 0);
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
      disposeResult(currentResultRef.current);
      currentResultRef.current = null;
      sourceMeshRef.current?.dispose();
      sourceMeshRef.current = null;
      if (imagePreviewRef.current) {
        URL.revokeObjectURL(imagePreviewRef.current);
        imagePreviewRef.current = null;
      }
      if (meshCommitTimerRef.current) window.clearTimeout(meshCommitTimerRef.current);
      if (keyringCommitTimerRef.current) window.clearTimeout(keyringCommitTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Persistir presets personalizados
  useEffect(() => {
    saveTolerancePresets(presets);
  }, [presets]);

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

  // Resumen de transformación 60 FPS en CPU
  const meshTransformSummary = useMemo(() => {
    if (mode !== 'mesh3d') return null;
    return computeMeshTransformSummary(sourceMesh, meshConfig, tolerances);
  }, [
    mode,
    sourceMesh,
    meshConfig.switchStyle,
    meshConfig.autoScaleToSwitch,
    meshConfig.targetSizeMm,
    meshConfig.convertMode,
    meshConfig.cutRatio,
    meshConfig.rotateXDeg,
    meshConfig.rotateYDeg,
    meshConfig.rotateZDeg,
    meshConfig.switchOffsetXMm,
    meshConfig.switchOffsetYMm,
    meshConfig.yUpToZUp,
    tolerances,
  ]);

  const hasPendingMeshCommit =
    mode === 'mesh3d' &&
    (meshConfig.switchStyle !== committedMeshConfig.switchStyle ||
      meshConfig.autoScaleToSwitch !== committedMeshConfig.autoScaleToSwitch ||
      meshConfig.targetSizeMm !== committedMeshConfig.targetSizeMm ||
      meshConfig.convertMode !== committedMeshConfig.convertMode ||
      meshConfig.cutRatio !== committedMeshConfig.cutRatio ||
      meshConfig.rotateXDeg !== committedMeshConfig.rotateXDeg ||
      meshConfig.rotateYDeg !== committedMeshConfig.rotateYDeg ||
      meshConfig.rotateZDeg !== committedMeshConfig.rotateZDeg ||
      meshConfig.switchOffsetXMm !== committedMeshConfig.switchOffsetXMm ||
      meshConfig.switchOffsetYMm !== committedMeshConfig.switchOffsetYMm ||
      meshConfig.addReinforcementPedestal !== committedMeshConfig.addReinforcementPedestal ||
      meshConfig.yUpToZUp !== committedMeshConfig.yUpToZUp);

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
      committedKeyring,
    }),
    [isKeyringDragging, hasPendingKeyringCommit, keyring, committedKeyring]
  );

  // Reconstrucción CSG en Web Worker
  useEffect(() => {
    const client = workerClientRef.current;
    if (!client) return;

    let cancelled = false;
    const debounceMs = mode === 'mesh3d' ? 80 : 120;

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const colorMeta = { ...liveColorMetaRef.current };
      pendingColorMetaRef.current = colorMeta;
      setIsBuilding(true);

      if (mode === 'template') {
        client.submit({
          mode: 'template',
          tolerances,
          keyring: committedKeyring,
          infillFactor: liveInfillRef.current,
          templateConfig: {
            templateId: templateConfig.templateId,
            scaleMm: templateConfig.scaleMm,
            reliefHeightMm: templateConfig.reliefHeightMm,
            initialsText: templateConfig.initialsText,
            initialsShape: templateConfig.initialsShape,
            baseColorHex: colorMeta.base,
            primaryCapColorHex: colorMeta.primary,
            accentColorHex: colorMeta.accent,
            detailColorHex: colorMeta.detail,
          },
        });
      } else if (mode === 'image25d') {
        client.submit({
          mode: 'image25d',
          tolerances,
          keyring: committedKeyring,
          infillFactor: liveInfillRef.current,
          heightGrid,
          imageConfig: {
            fileName: imageConfig.fileName,
            levels: imageConfig.levels,
            thresholdBias: imageConfig.thresholdBias,
            invertRelief: imageConfig.invertRelief,
            sizeMm: imageConfig.sizeMm,
            resolution: imageConfig.resolution,
            reliefHeightMm: imageConfig.reliefHeightMm,
            baseColorHex: colorMeta.base,
            layerColors: colorMeta.layerColors,
          },
        });
      } else {
        client.submit({
          mode: 'mesh3d',
          tolerances,
          keyring: committedKeyring,
          infillFactor: liveInfillRef.current,
          meshKey,
          sourceGeometry: sourceMesh,
          meshConfig: {
            ...committedMeshConfig,
            baseColorHex: colorMeta.base,
            capColorHex: colorMeta.cap,
          },
        });
      }
    }, debounceMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    mode,
    templateConfig.templateId,
    templateConfig.scaleMm,
    templateConfig.reliefHeightMm,
    templateConfig.initialsText,
    templateConfig.initialsShape,
    imageConfig.levels,
    imageConfig.thresholdBias,
    imageConfig.invertRelief,
    imageConfig.sizeMm,
    imageConfig.resolution,
    imageConfig.reliefHeightMm,
    heightGrid,
    meshKey,
    sourceMesh,
    committedMeshConfig.switchStyle,
    committedMeshConfig.autoScaleToSwitch,
    committedMeshConfig.targetSizeMm,
    committedMeshConfig.convertMode,
    committedMeshConfig.cutRatio,
    committedMeshConfig.rotateXDeg,
    committedMeshConfig.rotateYDeg,
    committedMeshConfig.rotateZDeg,
    committedMeshConfig.switchOffsetXMm,
    committedMeshConfig.switchOffsetYMm,
    committedMeshConfig.addReinforcementPedestal,
    committedMeshConfig.yUpToZUp,
    tolerances,
    committedKeyring,
  ]);

  // Overlay instantáneo de colores e infill
  const buildResult = useMemo<ClickerBuildResult | null>(() => {
    if (!rawBuildResult) return null;

    const gramsPLA = rawBuildResult.estimatedVolumeCm3 * 1.24 * costConfig.infillFactor;

    const colorLayers = rawBuildResult.colorLayers.map((layer, idx) => {
      let nextHex = layer.colorHex;
      if (mode === 'image25d') {
        nextHex = imageConfig.layerColors[idx] ?? layer.colorHex;
      } else if (mode === 'mesh3d') {
        if (rawBuildResult.colorLayers.length === 1) {
          nextHex = meshConfig.capColorHex;
        } else {
          nextHex = idx === 0 ? meshConfig.baseColorHex : meshConfig.capColorHex;
        }
      } else if (builtColorMeta && builtColorMeta.mode === 'template') {
        const lower = layer.colorHex.toLowerCase();
        if (lower === builtColorMeta.primary.toLowerCase()) {
          nextHex = templateConfig.primaryCapColorHex;
        } else if (lower === builtColorMeta.accent.toLowerCase()) {
          nextHex = templateConfig.accentColorHex;
        } else if (lower === builtColorMeta.detail.toLowerCase()) {
          nextHex = templateConfig.detailColorHex;
        }
      }
      return nextHex === layer.colorHex ? layer : { ...layer, colorHex: nextHex };
    });

    return {
      ...rawBuildResult,
      colorLayers,
      estimatedGramsPLA: gramsPLA,
    };
  }, [
    rawBuildResult,
    builtColorMeta,
    mode,
    templateConfig.primaryCapColorHex,
    templateConfig.accentColorHex,
    templateConfig.detailColorHex,
    imageConfig.layerColors,
    meshConfig.baseColorHex,
    meshConfig.capColorHex,
    costConfig.infillFactor,
  ]);

  // Métricas Taller 3D (Q)
  const workshopEstimate = useMemo(() => {
    if (!buildResult) {
      return {
        volumeCm3: 0,
        gramsPLA: 0,
        estimatedMinutesK1Max: 0,
        filamentCostQ: 0,
        switchCostQ: costConfig.switchCostQ,
        keyringCostQ: keyring.enabled ? costConfig.keyringCostQ : 0,
        totalCostQ: 0,
        suggestedPriceQ: 0,
      };
    }

    const volumeCm3 = buildResult.estimatedVolumeCm3;
    const gramsPLA = volumeCm3 * 1.24 * costConfig.infillFactor;
    const estimatedMinutesK1Max = Math.max(8, Math.round(gramsPLA * 3.8 + 5));
    const filamentCostQ = (gramsPLA / 1000) * costConfig.filamentPricePerKgQ;
    const keyringCostQ = keyring.enabled ? costConfig.keyringCostQ : 0;
    const totalCostQ = filamentCostQ + costConfig.switchCostQ + keyringCostQ;
    const suggestedPriceQ = totalCostQ * costConfig.saleMarkupMultiplier;

    return {
      volumeCm3,
      gramsPLA,
      estimatedMinutesK1Max,
      filamentCostQ,
      switchCostQ: costConfig.switchCostQ,
      keyringCostQ,
      totalCostQ,
      suggestedPriceQ,
    };
  }, [buildResult, costConfig, keyring.enabled]);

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
    const geomChanged =
      next.switchStyle !== prev.switchStyle ||
      next.autoScaleToSwitch !== prev.autoScaleToSwitch ||
      next.targetSizeMm !== prev.targetSizeMm ||
      next.convertMode !== prev.convertMode ||
      next.cutRatio !== prev.cutRatio ||
      next.rotateXDeg !== prev.rotateXDeg ||
      next.rotateYDeg !== prev.rotateYDeg ||
      next.rotateZDeg !== prev.rotateZDeg ||
      next.switchOffsetXMm !== prev.switchOffsetXMm ||
      next.switchOffsetYMm !== prev.switchOffsetYMm ||
      next.addReinforcementPedestal !== prev.addReinforcementPedestal ||
      next.yUpToZUp !== prev.yUpToZUp;

    if (!geomChanged) return;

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
        const prev = sourceMeshRef.current;
        sourceMeshRef.current = geo;
        const nextKey = `upload-${meshCounterRef.current++}-${file.name}`;
        setSourceMesh(geo);
        setMeshKey(nextKey);
        setMeshConfig((c) => {
          const updated = { ...c, fileName: file.name };
          setCommittedMeshConfig(updated);
          return updated;
        });
        if (prev && prev !== geo) {
          window.setTimeout(() => prev.dispose(), 0);
        }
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
    const prev = sourceMeshRef.current;
    sourceMeshRef.current = geo;
    const nextKey = `sample-${meshCounterRef.current++}`;
    setSourceMesh(geo);
    setMeshKey(nextKey);
    setMeshConfig((c) => {
      const updated = { ...c, fileName: 'figura-demo.stl', yUpToZUp: true };
      setCommittedMeshConfig(updated);
      return updated;
    });
    if (prev && prev !== geo) {
      window.setTimeout(() => prev.dispose(), 0);
    }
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

  const handleTolerancesChange = useCallback((next: SwitchTolerances) => {
    setTolerances(next);
    setActivePresetId('custom-unsaved');
  }, []);

  const handleSaveNewPreset = useCallback(
    (name: string, description: string, tol: SwitchTolerances) => {
      const id = `custom-${Date.now()}`;
      const created: TolerancePreset = {
        id,
        name,
        description,
        tolerances: { ...tol },
        isBuiltin: false,
      };
      setPresets((prev) => [...prev, created]);
      setActivePresetId(id);
      showToast(`Preset guardado: ${name}`);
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

  // Exportaciones STL / ZIP / Test de Tolerancia
  const handleExportBaseSTL = useCallback(() => {
    if (!buildResult) return;
    try {
      const slug = sanitizeSlug(projectName);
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
  }, [buildResult, projectName, showToast]);

  const handleExportCapSTL = useCallback(() => {
    if (!buildResult) return;
    try {
      const slug = sanitizeSlug(projectName);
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
  }, [buildResult, projectName, showToast]);

  const handleExportZip = useCallback(async () => {
    if (!buildResult || isExportingZip) return;
    setIsExportingZip(true);
    try {
      const slug = sanitizeSlug(projectName);
      const blob = await exportClickerZipPack(slug, buildResult, tolerances);
      triggerBrowserDownload(blob, `${slug}-pack-k1max.zip`, 'application/zip');
      showToast(`Pack ZIP descargado`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al empaquetar ZIP.';
      showToast(msg, 'error');
    } finally {
      setIsExportingZip(false);
    }
  }, [buildResult, isExportingZip, projectName, tolerances, showToast]);

  const handleExportToleranceTest = useCallback(() => {
    try {
      const pack = buildToleranceTestPack(tolerances);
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
      showToast('Test de Tolerancia (8 min) descargado');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al generar el test.';
      setErrorMessage(`Test: ${msg}`);
      showToast(msg, 'error');
    }
  }, [tolerances, showToast]);

  const warningsKey = buildResult?.warnings.join('|') ?? '';
  const showWarnings =
    Boolean(buildResult && buildResult.warnings.length > 0) &&
    warningsKey !== dismissedWarningsKey;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#0C0D10] text-[#F4F4F5]">
      {/* Visor 3D a pantalla completa (Viewport-First) */}
      <main className="fixed inset-0 z-0 bg-[#0C0D10]">
        <Viewport3D
          buildResult={buildResult}
          tolerances={tolerances}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          isBuilding={isBuilding}
          buildingLabel={mode === 'mesh3d' ? 'Calculando corte…' : 'Construyendo…'}
          baseColorHex={activeBaseColorHex}
          meshLivePreview={meshLivePreview}
          keyringLivePreview={keyringLivePreview}
          hideTopToolbar={true}
          soundEnabled={soundEnabled}
          onSoundEnabledChange={setSoundEnabled}
          resetCameraSignal={resetCameraSignal}
          assemblyConfig={
            mode === 'mesh3d' && meshConfig.convertMode === 'split'
              ? {
                  switchStyle: meshConfig.switchStyle,
                  clickGapMm: meshConfig.clickGapMm,
                }
              : null
          }
        />
      </main>

      {/* Barra superior flotante de 48px */}
      <header
        data-testid="top-bar"
        className="cf-glass fixed top-3 right-3 left-3 z-30 flex h-12 items-center justify-between gap-2 rounded-2xl px-2.5 sm:px-3"
      >
        {/* Izquierda: Marca + pill segmentado de modo */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-2">
            <span
              className="flex h-6 w-6 items-center justify-center rounded-md bg-[#FF5C28] text-white shadow-sm"
              aria-hidden="true"
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none">
                <rect x="2.5" y="2.5" width="11" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
                <path d="M8 5.4v5.2M5.4 8h5.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </span>
            <span className="hidden text-[13px] font-semibold tracking-tight text-[#F4F4F5] md:inline">
              ClickerForge
            </span>
          </div>

          <div
            className="flex items-center gap-0.5 rounded-xl bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]"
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
                  data-testid={`mode-tab-${tab.id}`}
                  onClick={() => setMode(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#F4F4F5] text-[#0C0D10]'
                      : 'text-zinc-400 hover:text-[#F4F4F5]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Centro: Pill segmentado de vistas */}
        <div
          className="hidden items-center gap-0.5 rounded-xl bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06] xl:flex"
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
                data-testid={`view-tab-${tab.id}`}
                onClick={() => setViewMode(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#FF5C28] text-white'
                    : 'text-zinc-400 hover:text-[#F4F4F5]'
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
                <Loader2 className="h-3 w-3 animate-spin text-[#FF5C28]" />
                <span className="text-zinc-300">Procesando</span>
              </>
            ) : errorMessage ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                <span className="text-rose-300">Error</span>
              </>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="text-zinc-400">Listo</span>
              </>
            )}
          </div>

          <button
            type="button"
            data-testid="toggle-sound-btn"
            onClick={() => setSoundEnabled((v) => !v)}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              soundEnabled
                ? 'text-[#F4F4F5] hover:bg-white/[0.08]'
                : 'text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-300'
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
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-[#F4F4F5] cursor-pointer"
            title="Restablecer cámara"
            aria-label="Restablecer cámara"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="topbar-tolerances-btn"
            onClick={() => setToleranceModalOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-[#F4F4F5] cursor-pointer"
            title="Tolerancias MX y presets K1 Max"
            aria-label="Abrir tolerancias MX"
          >
            <Sliders className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-white/[0.08]" aria-hidden="true" />

          <button
            type="button"
            data-testid="toggle-left-panel-btn"
            onClick={handleToggleLeft}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              leftOpen
                ? 'bg-white/[0.08] text-[#F4F4F5]'
                : 'text-zinc-500 hover:bg-white/[0.06] hover:text-[#F4F4F5]'
            }`}
            title={leftOpen ? 'Ocultar inspector' : 'Mostrar inspector'}
            aria-label="Alternar panel izquierdo"
          >
            <PanelLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            data-testid="toggle-right-panel-btn"
            onClick={handleToggleRight}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              rightOpen
                ? 'bg-white/[0.08] text-[#F4F4F5]'
                : 'text-zinc-500 hover:bg-white/[0.06] hover:text-[#F4F4F5]'
            }`}
            title={rightOpen ? 'Ocultar resumen y exportación' : 'Mostrar resumen y exportación'}
            aria-label="Alternar panel derecho"
          >
            <PanelRight className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Selector compacto de vista en pantallas < xl (centrado bajo topbar) */}
      <div className="cf-glass fixed top-[68px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-xl p-0.5 xl:hidden">
        {VIEW_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = viewMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={`inline-flex items-center gap-1 rounded-[10px] px-2 py-1 text-[10px] font-medium transition-colors cursor-pointer ${
                active ? 'bg-[#FF5C28] text-white' : 'text-zinc-400 hover:text-[#F4F4F5]'
              }`}
              title={tab.label}
              aria-label={tab.label}
            >
              <Icon className="h-3 w-3 shrink-0" />
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Micro-etiquetas de 1 línea para toast / error / warning */}
      {(toast || errorMessage || showWarnings) && (
        <div className="pointer-events-none fixed top-[72px] left-1/2 z-40 flex max-w-[min(460px,calc(100vw-24px))] -translate-x-1/2 flex-col items-center gap-1.5">
          {toast && (
            <div
              className="cf-glass pointer-events-auto flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] font-medium text-[#F4F4F5]"
              role="status"
              aria-live="polite"
            >
              {toast.tone === 'success' ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
              )}
              <span className="truncate">{toast.text}</span>
            </div>
          )}

          {errorMessage && (
            <div className="cf-glass pointer-events-auto flex items-center gap-2 rounded-full border-rose-500/40 px-3 py-1 text-[11px] text-rose-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span className="truncate">{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="rounded-full p-0.5 text-rose-300 hover:bg-white/[0.08] cursor-pointer"
                aria-label="Cerrar error"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {showWarnings && buildResult && !errorMessage && !toast && (
            <div className="cf-glass pointer-events-auto flex items-center gap-2 rounded-full px-3 py-1 text-[11px] text-zinc-200">
              <AlertTriangle className="h-3 w-3 shrink-0 text-[#FF5C28]" />
              <span className="truncate">{buildResult.warnings[0]}</span>
              {buildResult.warnings.length > 1 && (
                <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                  +{buildResult.warnings.length - 1}
                </span>
              )}
              <button
                type="button"
                onClick={() => setDismissedWarningsKey(warningsKey)}
                className="rounded-full p-0.5 text-zinc-400 hover:bg-white/[0.08] hover:text-[#F4F4F5] cursor-pointer"
                aria-label="Ocultar aviso"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Panel izquierdo flotante (Inspector) */}
      {leftOpen && (
        <div className="cf-glass fixed top-[72px] bottom-3 left-3 z-20 w-[min(308px,calc(100vw-24px))] overflow-hidden rounded-2xl">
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
            tolerances={tolerances}
            activePresetName={activePresetName}
            onOpenToleranceModal={() => setToleranceModalOpen(true)}
            onExportToleranceTest={handleExportToleranceTest}
          />
        </div>
      )}

      {/* Panel derecho flotante (Resumen, Pausas M600 y Exportación) */}
      {rightOpen && (
        <aside
          data-testid="right-dock"
          className="cf-glass fixed top-[72px] right-3 bottom-3 z-20 flex w-[min(280px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl"
        >
          <div className="flex-1 overflow-y-auto px-4 py-3.5 divide-y divide-white/[0.06]">
            {/* Resumen Taller 3D */}
            <section className="space-y-3 pb-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                  Taller 3D
                </h2>
                <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                  {Math.round(costConfig.infillFactor * 100)}% rell.
                </span>
              </div>

              {/* Grilla compacta de 3 métricas con divisores hairline */}
              <div className="grid grid-cols-3 divide-x divide-white/[0.06]">
                <div className="pr-2">
                  <span className="block text-[10px] text-zinc-500">PLA</span>
                  <span className="font-mono text-[13px] font-semibold text-[#F4F4F5] tabular-nums">
                    {workshopEstimate.gramsPLA.toFixed(1)}
                    <span className="ml-0.5 text-[10px] font-normal text-zinc-500">g</span>
                  </span>
                </div>
                <div className="px-2">
                  <span className="block text-[10px] text-zinc-500">K1 Max</span>
                  <span className="font-mono text-[13px] font-semibold text-[#F4F4F5] tabular-nums">
                    {formatDuration(workshopEstimate.estimatedMinutesK1Max)}
                  </span>
                </div>
                <div className="pl-2">
                  <span className="block text-[10px] text-zinc-500">Costo</span>
                  <span className="font-mono text-[13px] font-semibold text-[#F4F4F5] tabular-nums">
                    Q{workshopEstimate.totalCostQ.toFixed(0)}
                  </span>
                </div>
              </div>

              {/* Fila destacada Precio sugerido */}
              <div className="flex items-baseline justify-between border-t border-white/[0.06] pt-2.5">
                <span className="text-[11px] text-zinc-400">
                  Precio sugerido{' '}
                  <span className="font-mono text-[10px] text-zinc-500">
                    ×{costConfig.saleMarkupMultiplier.toFixed(1)}
                  </span>
                </span>
                <span className="font-mono text-base font-semibold text-[#F4F4F5] tabular-nums">
                  Q {workshopEstimate.suggestedPriceQ.toFixed(2)}
                </span>
              </div>

              {/* Botón colapsable Editar costos */}
              <button
                type="button"
                data-testid="toggle-cost-editor"
                onClick={() => setCostExpanded((v) => !v)}
                className="flex w-full items-center justify-between pt-1 text-[11px] font-medium text-zinc-400 transition-colors hover:text-[#F4F4F5] cursor-pointer"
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
                  <div className="space-y-1 text-[10px] text-zinc-400">
                    <div className="flex justify-between">
                      <span>Filamento PLA</span>
                      <span className="font-mono text-zinc-200 tabular-nums">
                        Q {workshopEstimate.filamentCostQ.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Switch MX azul</span>
                      <span className="font-mono text-zinc-200 tabular-nums">
                        Q {workshopEstimate.switchCostQ.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Argolla metálica</span>
                      <span className="font-mono text-zinc-200 tabular-nums">
                        Q {workshopEstimate.keyringCostQ.toFixed(2)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[10px] text-zinc-500">PLA/kg (Q)</span>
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
                        className="w-full rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-[#F4F4F5] focus:border-[#FF5C28] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[10px] text-zinc-500">Switch (Q)</span>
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
                        className="w-full rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-[#F4F4F5] focus:border-[#FF5C28] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[10px] text-zinc-500">Argolla (Q)</span>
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
                        className="w-full rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-[#F4F4F5] focus:border-[#FF5C28] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[10px] text-zinc-500">Margen (×)</span>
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
                        className="w-full rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-1 font-mono text-[11px] text-[#F4F4F5] focus:border-[#FF5C28] focus:outline-none"
                      />
                    </label>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px]">
                      <span className="text-zinc-500">Relleno (infill)</span>
                      <span className="font-mono text-[#F4F4F5] tabular-nums">
                        {Math.round(costConfig.infillFactor * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      className="cf-slider"
                      style={sliderPctStyle(costConfig.infillFactor, 0.2, 1.0)}
                      min={0.2}
                      max={1.0}
                      step={0.05}
                      value={costConfig.infillFactor}
                      onChange={(e) =>
                        setCostConfig((c) => ({
                          ...c,
                          infillFactor: parseFloat(e.target.value),
                        }))
                      }
                    />
                  </div>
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

          {/* Exportación fija abajo */}
          <div className="shrink-0 space-y-2 border-t border-white/[0.06] p-3">
            <button
              type="button"
              data-testid="export-zip-btn"
              onClick={handleExportZip}
              disabled={!buildResult || isBuilding || isExportingZip}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#FF5C28] px-3 py-2.5 text-xs font-semibold text-white shadow-lg shadow-[#FF5C28]/15 transition-colors hover:bg-[#FF6F42] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              {isExportingZip ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
              Descargar Pack (.ZIP)
            </button>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="export-base-stl-btn"
                onClick={handleExportBaseSTL}
                disabled={!buildResult || isBuilding}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 py-1.5 text-[11px] font-medium text-[#F4F4F5] transition-colors hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <Download className="h-3 w-3 text-zinc-400" />
                Base .STL
              </button>
              <button
                type="button"
                data-testid="export-cap-stl-btn"
                onClick={handleExportCapSTL}
                disabled={!buildResult || isBuilding}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 py-1.5 text-[11px] font-medium text-[#F4F4F5] transition-colors hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <Download className="h-3 w-3 text-zinc-400" />
                Tapa .STL
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Modal de Tolerancias MX & Presets */}
      <ToleranceModal
        open={toleranceModalOpen}
        onClose={() => setToleranceModalOpen(false)}
        tolerances={tolerances}
        presets={presets}
        activePresetId={activePresetId}
        onSelectPreset={handleSelectPreset}
        onTolerancesChange={handleTolerancesChange}
        onSaveNewPreset={handleSaveNewPreset}
        onDeletePreset={handleDeletePreset}
        onExportToleranceTest={handleExportToleranceTest}
      />
    </div>
  );
}

export default App;
