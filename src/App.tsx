import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  AlertTriangle,
  Archive,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Download,
  Keyboard,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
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
  baseColorHex: '#1e293b',
  layerColors: ['#0f172a', '#38bdf8', '#f8fafc', '#fbbf24'],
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
  baseColorHex: '#334155',
  capColorHex: '#38bdf8',
};

interface BuiltColorMeta {
  mode: ClickerMode;
  primary: string;
  accent: string;
  detail: string;
  base: string;
  cap: string;
  layerColors: [string, string, string, string];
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

  // Responsive panel toggles (ambos abiertos en desktop >= 1024px)
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [rightOpen, setRightOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  // Datos de entrada para modos Imagen 2.5D y STL/GLB
  const [heightGrid, setHeightGrid] = useState<HeightGrid>(() => createSampleHeightGrid(40, 40));
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [isDecodingImage, setIsDecodingImage] = useState(false);

  const [sourceMesh, setSourceMesh] = useState<THREE.BufferGeometry>(() =>
    createSampleExternalMesh()
  );
  const [meshKey, setMeshKey] = useState<string>('sample-demo-0');
  const [isLoadingMesh, setIsLoadingMesh] = useState(false);

  // Resultado CSG crudo del Web Worker + snapshot de colores con que se construyó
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
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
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
        setErrorMessage(`Error al construir el modelo 3D: ${msg}`);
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
    return match ? match.name : 'Ajuste personalizado';
  }, [presets, activePresetId]);

  // Resumen de transformación 60 FPS en CPU (sin clonar geometría ni ejecutar CSG)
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

  // ¿El usuario está modificando parámetros 3D pendientes de confirmar en el worker?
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

  // Reconstrucción CSG en Web Worker (sin depender de colores ni infillFactor)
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
    // Template geometric deps ONLY (NO colors!)
    templateConfig.templateId,
    templateConfig.scaleMm,
    templateConfig.reliefHeightMm,
    templateConfig.initialsText,
    templateConfig.initialsShape,
    // Image 2.5D geometric deps ONLY (NO colors!)
    imageConfig.levels,
    imageConfig.thresholdBias,
    imageConfig.invertRelief,
    imageConfig.sizeMm,
    imageConfig.resolution,
    imageConfig.reliefHeightMm,
    heightGrid,
    // Mesh 3D COMMITTED geometric deps ONLY (NO colors, NO clickGapMm!)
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
    // Mechanical tolerances & committed keyring
    tolerances,
    committedKeyring,
  ]);

  // Overlay instantáneo de colores e infill sobre la geometría en memoria (<0.1 ms, cero CSG)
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

  // Métricas de impresión & costo en Quetzales (Q) — instantáneo sin re-escanear triángulos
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
        setErrorMessage(`Error al leer la imagen "${file.name}": ${msg}`);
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

  // Handlers de STL/GLB: live 60 FPS GPU preview + commit CSG al soltar o tras 350 ms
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

    if (!geomChanged) return; // Solo cambió color: cero CSG!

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

  // Handlers de argolla: preview instantáneo GPU 60 FPS + commit CSG al soltar o tras 350 ms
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
        showToast(`Malla 3D cargada: ${file.name}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Archivo STL/GLB inválido.';
        setErrorMessage(`Error al importar "${file.name}": ${msg}`);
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
      showToast(`Preset aplicado: ${preset.name}`);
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
      showToast(`Pack ZIP descargado: ${slug}-pack-k1max.zip`);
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
      showToast('STL de Test de Tolerancia (8 min) descargado');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al generar el test.';
      setErrorMessage(`Error en Test de Tolerancia: ${msg}`);
      showToast(msg, 'error');
    }
  }, [tolerances, showToast]);

  const warningsKey = buildResult?.warnings.join('|') ?? '';
  const showWarnings =
    Boolean(buildResult && buildResult.warnings.length > 0) &&
    warningsKey !== dismissedWarningsKey;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0b1120] text-slate-100">
      {/* Header compacto de taller */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-slate-800/90 bg-[#0d1424]/95 px-3 backdrop-blur-md sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setLeftOpen((v) => !v)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 transition-colors hover:border-sky-400/50 hover:text-sky-300 cursor-pointer"
            title={leftOpen ? 'Ocultar panel de diseño' : 'Mostrar panel de diseño'}
            aria-label="Alternar panel izquierdo"
          >
            {leftOpen ? (
              <PanelLeftClose className="h-4 w-4" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" />
            )}
          </button>

          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-cyan-600 text-slate-950 shadow-lg shadow-sky-500/20">
            <Keyboard className="h-4.5 w-4.5" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-bold tracking-tight text-white">
                ClickerForge <span className="text-sky-400">3D</span>
              </h1>
              <span className="hidden rounded-full border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 sm:inline-block">
                MX Clicker Studio
              </span>
            </div>
            <p className="truncate text-[10px] text-slate-400">
              Fábrica MX · Creality K1 Max · OrcaSlicer
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-[11px] sm:flex">
            {isBuilding ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
                <span className="text-sky-300">
                  {mode === 'mesh3d' ? 'Calculando corte 3D…' : 'Construyendo CSG…'}
                </span>
              </>
            ) : errorMessage ? (
              <>
                <AlertTriangle className="h-3 w-3 text-rose-400" />
                <span className="text-rose-300">Revisar error</span>
              </>
            ) : (
              <>
                <Cpu className="h-3 w-3 text-emerald-400" />
                <span className="text-slate-300">Listo · +Z arriba</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 transition-colors hover:border-sky-400/50 hover:text-sky-300 cursor-pointer"
            title={rightOpen ? 'Ocultar panel de taller' : 'Mostrar panel de taller'}
            aria-label="Alternar panel derecho"
          >
            {rightOpen ? (
              <PanelRightClose className="h-4 w-4" />
            ) : (
              <PanelRightOpen className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      {/* Workspace principal */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Panel izquierdo: Sidebar */}
        {leftOpen && (
          <div className="h-[44vh] shrink-0 overflow-hidden border-b border-slate-800/80 lg:h-full lg:border-b-0">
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

        {/* Centro: Visor 3D */}
        <main className="relative min-h-[280px] min-w-0 flex-1 overflow-hidden bg-[#0b1120]">
          <Viewport3D
            buildResult={buildResult}
            tolerances={tolerances}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            isBuilding={isBuilding}
            buildingLabel={mode === 'mesh3d' ? 'Calculando corte 3D…' : 'Construyendo…'}
            baseColorHex={activeBaseColorHex}
            meshLivePreview={meshLivePreview}
            keyringLivePreview={keyringLivePreview}
            assemblyConfig={
              mode === 'mesh3d' && meshConfig.convertMode === 'split'
                ? {
                    switchStyle: meshConfig.switchStyle,
                    clickGapMm: meshConfig.clickGapMm,
                  }
                : null
            }
          />

          {/* Banner de errores o advertencias */}
          {(errorMessage || showWarnings) && (
            <div className="pointer-events-none absolute right-3 bottom-14 left-3 z-20 flex flex-col gap-2 sm:left-auto sm:max-w-md">
              {errorMessage && (
                <div className="pointer-events-auto flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/90 px-3 py-2 text-xs text-rose-100 shadow-lg backdrop-blur-md">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <p className="flex-1 leading-snug">{errorMessage}</p>
                  <button
                    type="button"
                    onClick={() => setErrorMessage(null)}
                    className="rounded p-0.5 text-rose-300 hover:bg-rose-900/60 cursor-pointer"
                    aria-label="Cerrar error"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {showWarnings && buildResult && (
                <div className="pointer-events-auto flex items-start gap-2 rounded-xl border border-amber-400/35 bg-slate-950/88 px-3 py-2 text-xs text-amber-100 shadow-lg backdrop-blur-md">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <ul className="flex-1 space-y-0.5 text-[11px] leading-snug">
                    {buildResult.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => setDismissedWarningsKey(warningsKey)}
                    className="rounded p-0.5 text-amber-300 hover:bg-slate-800 cursor-pointer"
                    aria-label="Ocultar advertencias"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </main>

        {/* Panel derecho: Pausas M600, Calculadora Quetzales y Exportación */}
        {rightOpen && (
          <aside className="cf-panel flex h-[38vh] w-full shrink-0 flex-col border-t lg:h-full lg:w-[320px] lg:border-t-0 lg:border-l">
            <div className="flex-1 space-y-3.5 overflow-y-auto p-3.5">
              {/* Guía de pausas M600 */}
              <ColorPauseGuide
                colorLayers={buildResult?.colorLayers ?? []}
                layerHeightMm={tolerances.layerHeightMm}
              />

              {/* Calculadora rápida en Quetzales (Q) */}
              <section className="cf-card rounded-xl p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30">
                      <Calculator className="h-3.5 w-3.5" />
                    </div>
                    <div>
                      <h2 className="text-xs font-semibold tracking-wide text-slate-100 uppercase">
                        Costo Estimado (Taller 3D)
                      </h2>
                      <p className="text-[10px] text-slate-400">Referencia rápida en Quetzales (Q)</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-slate-950/75 px-2.5 py-2 ring-1 ring-slate-800/80">
                    <span className="block text-[10px] text-slate-400">Filamento PLA</span>
                    <span className="font-mono text-sm font-semibold text-sky-300 tabular-nums">
                      {workshopEstimate.gramsPLA.toFixed(1)} g
                    </span>
                  </div>
                  <div className="rounded-lg bg-slate-950/75 px-2.5 py-2 ring-1 ring-slate-800/80">
                    <span className="flex items-center gap-1 text-[10px] text-slate-400">
                      <Clock className="h-2.5 w-2.5" />
                      Tiempo K1 Max
                    </span>
                    <span className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                      ~{formatDuration(workshopEstimate.estimatedMinutesK1Max)}
                    </span>
                  </div>
                </div>

                <div className="mt-2.5 space-y-1.5 border-y border-slate-800/80 py-2 text-[11px]">
                  <div className="flex justify-between text-slate-300">
                    <span>Filamento PLA ({Math.round(costConfig.infillFactor * 100)}% rell.)</span>
                    <span className="font-mono tabular-nums">
                      Q {workshopEstimate.filamentCostQ.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Switch MX azul</span>
                    <span className="font-mono tabular-nums">
                      Q {workshopEstimate.switchCostQ.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span>Argolla metálica</span>
                    <span className="font-mono tabular-nums">
                      Q {workshopEstimate.keyringCostQ.toFixed(2)}
                    </span>
                  </div>
                </div>

                <div className="mt-2.5 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-slate-300">Costo Total</span>
                  <span className="font-mono text-base font-bold text-white tabular-nums">
                    Q {workshopEstimate.totalCostQ.toFixed(2)}
                  </span>
                </div>

                <div className="mt-1.5 flex items-center justify-between rounded-lg bg-emerald-500/12 px-2.5 py-2 ring-1 ring-emerald-400/30">
                  <span className="text-[11px] font-semibold text-emerald-200">
                    Precio Sugerido (×{costConfig.saleMarkupMultiplier.toFixed(1)})
                  </span>
                  <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                    Q {workshopEstimate.suggestedPriceQ.toFixed(2)}
                  </span>
                </div>

                {/* Ajustes rápidos colapsables */}
                <button
                  type="button"
                  onClick={() => setCostExpanded((v) => !v)}
                  className="mt-2.5 flex w-full items-center justify-between rounded-lg bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-400 transition-colors hover:text-slate-200 cursor-pointer"
                >
                  <span>Ajustar precios e infill</span>
                  {costExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>

                {costExpanded && (
                  <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                    <label className="space-y-1">
                      <span className="text-slate-400">PLA / kg (Q)</span>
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
                        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100 focus:border-sky-400 focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-400">Switch (Q)</span>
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
                        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100 focus:border-sky-400 focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-400">Argolla (Q)</span>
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
                        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100 focus:border-sky-400 focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-400">Multiplicador</span>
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
                        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100 focus:border-sky-400 focus:outline-none"
                      />
                    </label>
                    <label className="col-span-2 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-400">Factor relleno (infill)</span>
                        <span className="font-mono text-sky-300 tabular-nums">
                          {Math.round(costConfig.infillFactor * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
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
                    </label>
                  </div>
                )}
              </section>
            </div>

            {/* Botones de exportación fijos al pie */}
            <div className="shrink-0 space-y-2 border-t border-slate-800/90 bg-slate-950/85 p-3.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleExportBaseSTL}
                  disabled={!buildResult || isBuilding}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-2.5 py-2 text-[11px] font-semibold text-slate-100 transition-colors hover:border-sky-400/50 hover:text-sky-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-sky-400" />
                  Descargar Base (.STL)
                </button>
                <button
                  type="button"
                  onClick={handleExportCapSTL}
                  disabled={!buildResult || isBuilding}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-2.5 py-2 text-[11px] font-semibold text-slate-100 transition-colors hover:border-sky-400/50 hover:text-sky-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-cyan-400" />
                  Descargar Tapa (.STL)
                </button>
              </div>

              <button
                type="button"
                onClick={handleExportZip}
                disabled={!buildResult || isBuilding || isExportingZip}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-4 py-2.5 text-xs font-bold text-slate-950 shadow-lg shadow-sky-500/20 transition-all hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                {isExportingZip ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Archive className="h-4 w-4" />
                )}
                Descargar Pack Completo (.ZIP)
              </button>
            </div>
          </aside>
        )}
      </div>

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

      {/* Toast discreto */}
      {toast && (
        <div
          className={`cf-toast-in fixed top-16 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium shadow-2xl backdrop-blur-md ${
            toast.tone === 'success'
              ? 'border-emerald-400/40 bg-emerald-950/90 text-emerald-100'
              : 'border-rose-400/40 bg-rose-950/90 text-rose-100'
          }`}
          role="status"
          aria-live="polite"
        >
          {toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-400" />
          )}
          {toast.text}
        </div>
      )}
    </div>
  );
}

export default App;
