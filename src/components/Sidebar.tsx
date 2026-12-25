import { memo, useCallback, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Download,
  RotateCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { MAX_CLICK_GAP_MM, MIN_CLICK_GAP_MM } from '../cad/mxLayout';
import { TOLERANCE_TEST_MINUTES } from '../cad/printMetrics';
import { TEMPLATE_CATALOG, filterInitials } from '../generators/templateCatalog';
import type {
  ClickerMode,
  Image25DConfig,
  KeyringConfig,
  KeyringPosition,
  MagnetConfig,
  Mesh3DConfig,
  MeshTransformSummary,
  SwitchCount,
  SwitchTolerances,
  TemplateConfig,
  TemplateId,
} from '../types/clicker';
import {
  AccordionSection,
  ColorSwatchField,
  SliderField,
  ToggleSwitch,
} from './ui';

const TemplateThumb = memo(function TemplateThumb({
  id,
  colors,
}: {
  id: TemplateId;
  colors: { primary: string; accent: string; detail: string };
}) {
  switch (id) {
    case 'kawaii-paw':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9 shrink-0" aria-hidden="true">
          <rect x="6" y="7" width="36" height="34" rx="10" fill={colors.primary} opacity="0.92" />
          <ellipse cx="24" cy="29" rx="8.5" ry="6.5" fill={colors.accent} />
          <circle cx="14.5" cy="19.5" r="3.6" fill={colors.detail} />
          <circle cx="21" cy="14.5" r="3.4" fill={colors.detail} />
          <circle cx="27" cy="14.5" r="3.4" fill={colors.detail} />
          <circle cx="33.5" cy="19.5" r="3.6" fill={colors.detail} />
        </svg>
      );
    case 'retro-controller':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9 shrink-0" aria-hidden="true">
          <rect x="4" y="13" width="40" height="22" rx="9" fill={colors.primary} />
          <path d="M13 19h4v4h4v4h-4v4h-4v-4H9v-4h4z" fill={colors.accent} />
          <circle cx="31" cy="27" r="3" fill={colors.detail} />
          <circle cx="36.5" cy="21.5" r="3" fill={colors.accent} />
        </svg>
      );
    case 'soft-heart':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9 shrink-0" aria-hidden="true">
          <path
            d="M24 40S8 29.8 8 18.5C8 12.7 12.6 8.5 18 8.5c3.2 0 5.1 1.6 6 3.1.9-1.5 2.8-3.1 6-3.1 5.4 0 10 4.2 10 10C40 29.8 24 40 24 40z"
            fill={colors.primary}
          />
          <path
            d="M24 34.5S13 27 13 19c0-3.2 2.4-5.5 5.4-5.5 2.2 0 4.2 1.3 5.6 3.3 1.4-2 3.4-3.3 5.6-3.3 3 0 5.4 2.3 5.4 5.5 0 8-11 15.5-11 15.5z"
            fill="none"
            stroke={colors.accent}
            strokeWidth="2.5"
          />
        </svg>
      );
    case 'bicolor-capsule':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9 shrink-0" aria-hidden="true">
          <circle cx="24" cy="24" r="17" fill={colors.primary} />
          <path d="M7 24a17 17 0 0 1 34 0z" fill={colors.accent} />
          <rect x="6" y="21.5" width="36" height="5" fill="#14161B" />
          <circle cx="24" cy="24" r="6" fill="#14161B" />
          <circle cx="24" cy="24" r="3.4" fill={colors.detail} />
        </svg>
      );
    case 'mushroom':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9 shrink-0" aria-hidden="true">
          <rect x="17" y="26" width="14" height="14" rx="4" fill={colors.detail} />
          <path d="M7 27C7 15 14.5 9 24 9s17 6 17 18H7z" fill={colors.primary} />
          <circle cx="17" cy="19" r="3.4" fill={colors.accent} />
          <circle cx="29" cy="17" r="3.8" fill={colors.accent} />
          <circle cx="24" cy="24" r="2.2" fill={colors.accent} />
        </svg>
      );
    case 'custom-initials':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9 shrink-0" aria-hidden="true">
          <rect x="7" y="7" width="34" height="34" rx="9" fill={colors.primary} />
          <rect
            x="10.5"
            y="10.5"
            width="27"
            height="27"
            rx="6.5"
            fill="none"
            stroke={colors.accent}
            strokeWidth="2.2"
          />
          <text
            x="24"
            y="29"
            textAnchor="middle"
            fontSize="14"
            fontWeight="800"
            fill={colors.detail}
            fontFamily="JetBrains Mono, monospace"
          >
            MX
          </text>
        </svg>
      );
    case 'frosted-donut':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9 shrink-0" aria-hidden="true">
          <circle cx="24" cy="24" r="17" fill={colors.detail} />
          <circle cx="24" cy="24" r="13.5" fill={colors.primary} />
          <circle cx="24" cy="24" r="5.5" fill="#14161B" />
          <rect x="14" y="14" width="5" height="2.2" rx="1" transform="rotate(-25 14 14)" fill={colors.accent} />
          <rect x="30" y="16" width="5" height="2.2" rx="1" transform="rotate(30 30 16)" fill="#fde047" />
          <rect x="29" y="31" width="5" height="2.2" rx="1" transform="rotate(-35 29 31)" fill="#f4f4f5" />
          <rect x="14" y="30" width="5" height="2.2" rx="1" transform="rotate(20 14 30)" fill={colors.accent} />
        </svg>
      );
    case 'classic-keycap':
    default:
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9 shrink-0" aria-hidden="true">
          <rect x="6" y="7" width="36" height="34" rx="7" fill={colors.primary} />
          <rect
            x="11"
            y="11"
            width="26"
            height="22"
            rx="4.5"
            fill={colors.accent}
            opacity="0.28"
            stroke={colors.detail}
            strokeWidth="2"
          />
          <line x1="17" y1="22" x2="31" y2="22" stroke={colors.detail} strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
  }
});

export interface SidebarProps {
  mode: ClickerMode;
  onModeChange: (mode: ClickerMode) => void;
  templateConfig: TemplateConfig;
  onTemplateConfigChange: (next: TemplateConfig) => void;
  onSelectTemplate: (templateId: TemplateId) => void;
  imageConfig: Image25DConfig;
  onImageConfigChange: (next: Image25DConfig) => void;
  imagePreviewUrl: string | null;
  onUploadImageFile: (file: File) => void;
  onUseSampleImage: () => void;
  isDecodingImage: boolean;
  meshConfig: Mesh3DConfig;
  meshSummary: MeshTransformSummary | null;
  onMeshConfigChange: (next: Mesh3DConfig) => void;
  onMeshConfigCommitImmediate: (next: Mesh3DConfig) => void;
  onMeshSliderStart: () => void;
  onMeshSliderCommit: () => void;
  onUploadMeshFile: (file: File) => void;
  onUseSampleMesh: () => void;
  isLoadingMesh: boolean;
  keyring: KeyringConfig;
  onKeyringChange: (next: KeyringConfig) => void;
  onKeyringCommitImmediate: (next: KeyringConfig) => void;
  onKeyringSliderStart: () => void;
  onKeyringSliderCommit: () => void;
  magnet: MagnetConfig;
  onMagnetChange: (next: MagnetConfig) => void;
  tolerances: SwitchTolerances;
  activePresetName: string;
  onOpenToleranceModal: () => void;
  onExportToleranceTest: () => void;
}

/** 3 + 2 grid layout inside a 6-column grid so labels never wrap onto 2 lines. */
const KEYRING_POSITIONS: ReadonlyArray<{
  id: KeyringPosition;
  label: string;
  colSpanClass: string;
}> = [
  { id: 'crown', label: 'Cabeza ↑Z', colSpanClass: 'col-span-2' },
  { id: 'top', label: 'Atrás', colSpanClass: 'col-span-2' },
  { id: 'corner', label: 'Esquina', colSpanClass: 'col-span-2' },
  { id: 'left', label: 'Izq.', colSpanClass: 'col-span-3' },
  { id: 'right', label: 'Der.', colSpanClass: 'col-span-3' },
];

const SWITCH_COUNTS: ReadonlyArray<SwitchCount> = [1, 2, 3, 4];

const MAGNET_PRESETS = [
  { id: '6x2', label: '6×2 mm', diameterMm: 6, depthMm: 2 },
  { id: '8x2', label: '8×2 mm', diameterMm: 8, depthMm: 2 },
] as const;

const INITIALS_SHAPES = [
  { id: 'rounded', label: 'Red.' },
  { id: 'shield', label: 'Esc.' },
] as const;

const IMAGE_LEVELS = [2, 3, 4] as const;

const KEYRING_ROTATION_ANGLES = [0, 90] as const;

const TEMPLATE_COLOR_FIELDS = [
  { key: 'baseColorHex', label: 'Base' },
  { key: 'primaryCapColorHex', label: 'Tapa' },
  { key: 'accentColorHex', label: 'Acento' },
  { key: 'detailColorHex', label: 'Detalle' },
] as const;

const SUPPORTED_MESH_EXT_RE = /\.(stl|glb|gltf)$/i;

type AccordionKey = 'model' | 'align' | 'keyring' | 'magnet' | 'finish';

export const Sidebar = memo(function Sidebar({
  mode,
  templateConfig,
  onTemplateConfigChange,
  onSelectTemplate,
  imageConfig,
  onImageConfigChange,
  imagePreviewUrl,
  onUploadImageFile,
  onUseSampleImage,
  isDecodingImage,
  meshConfig,
  meshSummary,
  onMeshConfigChange,
  onMeshConfigCommitImmediate,
  onMeshSliderStart,
  onMeshSliderCommit,
  onUploadMeshFile,
  onUseSampleMesh,
  isLoadingMesh,
  keyring,
  onKeyringChange,
  onKeyringCommitImmediate,
  onKeyringSliderStart,
  onKeyringSliderCommit,
  magnet,
  onMagnetChange,
  tolerances,
  activePresetName,
  onOpenToleranceModal,
  onExportToleranceTest,
}: SidebarProps) {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const meshInputRef = useRef<HTMLInputElement | null>(null);
  const [imageDragActive, setImageDragActive] = useState(false);
  const [meshDragActive, setMeshDragActive] = useState(false);
  const [meshFileError, setMeshFileError] = useState<string | null>(null);

  // Solo la primera sección abierta por defecto
  const [openSections, setOpenSections] = useState<Record<AccordionKey, boolean>>({
    model: true,
    align: false,
    keyring: false,
    magnet: false,
    finish: false,
  });

  const toggleModel = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, model: !prev.model }));
  }, []);

  const toggleAlign = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, align: !prev.align }));
  }, []);

  const toggleKeyring = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, keyring: !prev.keyring }));
  }, []);

  const toggleMagnet = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, magnet: !prev.magnet }));
  }, []);

  const toggleFinish = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, finish: !prev.finish }));
  }, []);

  const handleImageDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setImageDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadImageFile(file);
  };

  const handleSelectMeshFile = (file: File) => {
    if (!SUPPORTED_MESH_EXT_RE.test(file.name.trim())) {
      setMeshFileError(
        `Formato no soportado ("${file.name}"). Selecciona un archivo .STL, .GLB o .GLTF.`
      );
      return;
    }
    setMeshFileError(null);
    onUploadMeshFile(file);
  };

  const handleMeshDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setMeshDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleSelectMeshFile(file);
  };

  const updateLayerColor = (index: number, hex: string) => {
    const nextColors = [...imageConfig.layerColors] as [string, string, string, string];
    nextColors[index] = hex;
    onImageConfigChange({ ...imageConfig, layerColors: nextColors });
  };

  const manualScaleValue = Math.min(
    85,
    Math.max(
      25,
      Math.round(
        meshConfig.autoScaleToSwitch && meshSummary
          ? Math.max(meshSummary.widthMm, meshSummary.depthMm)
          : meshConfig.targetSizeMm
      )
    )
  );

  return (
    <div
      data-testid="left-sidebar"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden text-ink"
    >
      <div className="cf-scroll min-h-0 flex-1 overflow-y-auto">
        {/* 1. Modelo y Corte (abierta por defecto) */}
        <AccordionSection
          title="Modelo y Corte"
          open={openSections.model}
          onToggle={toggleModel}
          testId="accordion-model"
        >
          {/* Modo: Plantillas */}
          {mode === 'template' ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                {TEMPLATE_CATALOG.map((item) => {
                  const selected = templateConfig.templateId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`template-${item.id}`}
                      aria-pressed={selected}
                      onClick={() => onSelectTemplate(item.id)}
                      className={`flex flex-col items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-center transition-colors cursor-pointer ${
                        selected
                          ? 'cf-glass-pill-active ring-1 ring-accent/70 text-ink'
                          : 'bg-white/[0.03] ring-1 ring-white/[0.07] text-ink-secondary hover:bg-white/[0.06] hover:text-ink'
                      }`}
                      title={item.description}
                    >
                      <TemplateThumb id={item.id} colors={item.defaultColors} />
                      <span className="line-clamp-2 text-center text-[11px] font-medium leading-snug">
                        {item.name}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Multi-Switch selector (1×1 .. 4×1) */}
              <div className="space-y-1.5 border-t border-white/[0.07] pt-3">
                <span className="block text-[11px] font-medium text-ink-secondary">
                  Switches
                </span>
                <div
                  className="grid grid-cols-4 gap-1 rounded-xl bg-white/[0.04] p-1 ring-1 ring-white/[0.08]"
                  role="group"
                  aria-label="Cantidad de switches MX"
                >
                  {SWITCH_COUNTS.map((count) => {
                    const active = templateConfig.switchCount === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        data-testid={`switch-count-${count}`}
                        aria-pressed={active}
                        onClick={() =>
                          onTemplateConfigChange({
                            ...templateConfig,
                            switchCount: count,
                          })
                        }
                        className={`min-h-[30px] rounded-lg py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                          active
                            ? 'bg-accent font-semibold text-accent-ink shadow-sm'
                            : 'font-medium text-ink-secondary hover:text-ink'
                        }`}
                      >
                        {count}×1
                      </button>
                    );
                  })}
                </div>
              </div>

              {templateConfig.templateId === 'custom-initials' ? (() => {
                const maxChars = templateConfig.switchCount > 1 ? templateConfig.switchCount : 3;
                return (
                  <div className="space-y-2 border-t border-white/[0.07] pt-3">
                    <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                      <div>
                        <label
                          htmlFor="initials-input"
                          className="mb-1 block text-[11px] font-medium text-ink-secondary"
                        >
                          {templateConfig.switchCount > 1
                            ? `Texto por tecla (máx. ${templateConfig.switchCount})`
                            : 'Iniciales (máx. 3)'}
                        </label>
                        <input
                          id="initials-input"
                          type="text"
                          maxLength={maxChars}
                          value={templateConfig.initialsText.slice(0, maxChars)}
                          onChange={(e) => {
                            onTemplateConfigChange({
                              ...templateConfig,
                              initialsText: filterInitials(e.target.value, maxChars),
                            });
                          }}
                          placeholder={templateConfig.switchCount > 1 ? 'LOVE' : 'MX'}
                          className="min-h-[32px] w-full rounded-lg border border-white/[0.10] bg-white/[0.04] px-2.5 py-1.5 font-mono text-xs font-semibold tracking-widest text-ink placeholder:text-ink-secondary/60 focus:border-accent"
                        />
                      </div>
                      <div
                        className="flex rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.08]"
                        role="group"
                        aria-label="Forma de insignia"
                      >
                        {INITIALS_SHAPES.map((shape) => {
                          const active = templateConfig.initialsShape === shape.id;
                          return (
                            <button
                              key={shape.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                onTemplateConfigChange({
                                  ...templateConfig,
                                  initialsShape: shape.id,
                                })
                              }
                              className={`min-h-[28px] rounded-md px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                                active
                                  ? 'cf-glass-pill-active font-semibold text-ink'
                                  : 'font-medium text-ink-secondary hover:text-ink'
                              }`}
                            >
                              {shape.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })() : null}

              <div className="space-y-3 border-t border-white/[0.07] pt-3">
                <SliderField
                  label="Escala exterior"
                  valueDisplay={`${templateConfig.scaleMm.toFixed(1)} mm`}
                  min={22}
                  max={48}
                  step={0.5}
                  value={templateConfig.scaleMm}
                  onChange={(val) =>
                    onTemplateConfigChange({
                      ...templateConfig,
                      scaleMm: val,
                    })
                  }
                />

                <SliderField
                  label="Altura de relieve"
                  valueDisplay={`${templateConfig.reliefHeightMm.toFixed(2)} mm`}
                  min={0.6}
                  max={3.0}
                  step={0.2}
                  value={templateConfig.reliefHeightMm}
                  onChange={(val) =>
                    onTemplateConfigChange({
                      ...templateConfig,
                      reliefHeightMm: val,
                    })
                  }
                />
              </div>
            </>
          ) : null}

          {/* Modo: Imagen 2.5D */}
          {mode === 'image25d' ? (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setImageDragActive(true);
                }}
                onDragLeave={() => setImageDragActive(false)}
                onDrop={handleImageDrop}
                className={`rounded-xl border border-dashed p-3 transition-colors ${
                  imageDragActive
                    ? 'border-accent bg-accent/[0.08]'
                    : 'border-white/[0.14] bg-white/[0.02] hover:border-white/[0.24]'
                }`}
              >
                <input
                  ref={imageInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.svg,.webp,image/png,image/jpeg,image/svg+xml"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadImageFile(file);
                    e.target.value = '';
                  }}
                />

                <div className="flex items-center gap-3 text-left">
                  {imagePreviewUrl ? (
                    <img
                      src={imagePreviewUrl}
                      alt="Vista previa"
                      className="h-10 w-10 shrink-0 rounded-lg border border-white/[0.12] bg-canvas object-contain"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-ink-secondary">
                      <Upload className="h-4 w-4" aria-hidden="true" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink">
                      {isDecodingImage
                        ? 'Procesando imagen…'
                        : imageConfig.fileName ?? 'PNG, JPG o SVG'}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-ink-secondary">
                      Arrastra PNG, JPG o SVG o sube
                    </p>
                  </div>
                </div>

                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="inline-flex h-8 min-h-[32px] flex-1 items-center justify-center rounded-lg bg-ink px-3 text-[11px] font-semibold text-accent-ink transition-opacity hover:opacity-90 cursor-pointer"
                  >
                    Subir
                  </button>
                  <button
                    type="button"
                    onClick={onUseSampleImage}
                    className="inline-flex h-8 min-h-[32px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.10] bg-white/[0.04] px-3 text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.09] cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3 text-accent" aria-hidden="true" />
                    Demo
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">Niveles M600</span>
                  <div
                    className="flex rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.08]"
                    role="group"
                    aria-label="Niveles de color M600"
                  >
                    {IMAGE_LEVELS.map((lvl) => {
                      const active = imageConfig.levels === lvl;
                      return (
                        <button
                          key={lvl}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onImageConfigChange({ ...imageConfig, levels: lvl })}
                          className={`min-h-[28px] rounded-md px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                            active
                              ? 'cf-glass-pill-active font-semibold text-ink'
                              : 'font-medium text-ink-secondary hover:text-ink'
                          }`}
                        >
                          {lvl}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <SliderField
                  label="Umbral"
                  valueDisplay={`${imageConfig.thresholdBias >= 0 ? '+' : ''}${imageConfig.thresholdBias.toFixed(2)}`}
                  min={-0.35}
                  max={0.35}
                  step={0.02}
                  value={imageConfig.thresholdBias}
                  onChange={(val) =>
                    onImageConfigChange({
                      ...imageConfig,
                      thresholdBias: val,
                    })
                  }
                />

                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink">Invertir relieve</span>
                  <ToggleSwitch
                    checked={imageConfig.invertRelief}
                    onChange={(checked) =>
                      onImageConfigChange({ ...imageConfig, invertRelief: checked })
                    }
                    ariaLabel="Invertir relieve"
                  />
                </div>

                <div className="space-y-3 border-t border-white/[0.07] pt-3">
                  <SliderField
                    label="Tamaño"
                    valueDisplay={`${imageConfig.sizeMm.toFixed(1)} mm`}
                    min={22}
                    max={48}
                    step={0.5}
                    value={imageConfig.sizeMm}
                    onChange={(val) =>
                      onImageConfigChange({
                        ...imageConfig,
                        sizeMm: val,
                      })
                    }
                  />

                  <SliderField
                    label="Relieve"
                    valueDisplay={`${imageConfig.reliefHeightMm.toFixed(2)} mm`}
                    min={0.6}
                    max={3.2}
                    step={0.2}
                    value={imageConfig.reliefHeightMm}
                    onChange={(val) =>
                      onImageConfigChange({
                        ...imageConfig,
                        reliefHeightMm: val,
                      })
                    }
                  />
                </div>
              </div>
            </>
          ) : null}

          {/* Modo: Modelo 3D */}
          {mode === 'mesh3d' ? (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setMeshDragActive(true);
                }}
                onDragLeave={() => setMeshDragActive(false)}
                onDrop={handleMeshDrop}
                className={`rounded-xl border border-dashed p-3 transition-colors ${
                  meshDragActive
                    ? 'border-accent bg-accent/[0.08]'
                    : 'border-white/[0.14] bg-white/[0.02] hover:border-white/[0.24]'
                }`}
              >
                <input
                  ref={meshInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleSelectMeshFile(file);
                    e.target.value = '';
                  }}
                />
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-ink-secondary">
                    <Box className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink">
                      {isLoadingMesh
                        ? 'Cargando malla…'
                        : meshConfig.fileName ?? 'STL, GLB o GLTF'}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-ink-secondary">
                      Arrastra STL/GLB o sube
                    </p>
                  </div>
                </div>

                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => meshInputRef.current?.click()}
                    className="inline-flex h-8 min-h-[32px] flex-1 items-center justify-center rounded-lg bg-ink px-3 text-[11px] font-semibold text-accent-ink transition-opacity hover:opacity-90 cursor-pointer"
                  >
                    Subir 3D
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMeshFileError(null);
                      onUseSampleMesh();
                    }}
                    className="inline-flex h-8 min-h-[32px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.10] bg-white/[0.04] px-3 text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.09] cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3 text-accent" aria-hidden="true" />
                    Demo
                  </button>
                </div>

                {meshSummary ? (
                  <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.07] pt-2 font-mono text-[11px] text-ink-secondary tabular-nums">
                    <span>{meshSummary.triangleCount.toLocaleString('es-GT')} tris</span>
                    <span>
                      {meshSummary.widthMm.toFixed(0)}×{meshSummary.depthMm.toFixed(0)}×
                      {meshSummary.heightMm.toFixed(0)} mm
                    </span>
                  </div>
                ) : null}
              </div>

              {meshFileError ? (
                <p
                  role="alert"
                  className="flex items-start gap-1.5 text-[11px] leading-snug text-rose-300"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{meshFileError}</span>
                </p>
              ) : null}

              {meshSummary && meshSummary.triangleCount > 80_000 ? (
                <p className="flex items-center gap-1.5 text-[11px] leading-snug text-accent">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Malla densa (&gt;80k tris) · preview GPU 60 FPS</span>
                </p>
              ) : null}

              {/* Modo de corte */}
              <div
                className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1 ring-1 ring-white/[0.08]"
                role="group"
                aria-label="Modo de corte del modelo"
              >
                <button
                  type="button"
                  aria-pressed={meshConfig.convertMode === 'split'}
                  onClick={() =>
                    onMeshConfigCommitImmediate({ ...meshConfig, convertMode: 'split' })
                  }
                  className={`min-h-[30px] rounded-lg py-1.5 text-[11px] transition-colors cursor-pointer ${
                    meshConfig.convertMode === 'split'
                      ? 'cf-glass-pill-active font-semibold text-ink'
                      : 'font-medium text-ink-secondary hover:text-ink'
                  }`}
                >
                  Base + Tapa
                </button>
                <button
                  type="button"
                  aria-pressed={meshConfig.convertMode === 'cap-only'}
                  onClick={() =>
                    onMeshConfigCommitImmediate({ ...meshConfig, convertMode: 'cap-only' })
                  }
                  className={`min-h-[30px] rounded-lg py-1.5 text-[11px] transition-colors cursor-pointer ${
                    meshConfig.convertMode === 'cap-only'
                      ? 'cf-glass-pill-active font-semibold text-ink'
                      : 'font-medium text-ink-secondary hover:text-ink'
                  }`}
                >
                  Solo Tapa
                </button>
              </div>

              {meshConfig.convertMode === 'split' ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-ink-secondary">
                      Encaje del switch MX
                    </span>
                    <div
                      className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1 ring-1 ring-white/[0.08]"
                      role="group"
                      aria-label="Estilo de encaje del switch MX"
                    >
                      <button
                        type="button"
                        data-testid="switch-style-hidden"
                        aria-pressed={meshConfig.switchStyle === 'hidden'}
                        onClick={() =>
                          onMeshConfigCommitImmediate({ ...meshConfig, switchStyle: 'hidden' })
                        }
                        className={`min-h-[30px] rounded-lg px-2 py-1.5 text-[11px] transition-colors cursor-pointer ${
                          meshConfig.switchStyle === 'hidden'
                            ? 'bg-accent font-semibold text-accent-ink shadow-sm'
                            : 'font-medium text-ink-secondary hover:text-ink'
                        }`}
                      >
                        Oculto (al ras)
                      </button>
                      <button
                        type="button"
                        data-testid="switch-style-compact"
                        aria-pressed={meshConfig.switchStyle === 'compact'}
                        onClick={() =>
                          onMeshConfigCommitImmediate({ ...meshConfig, switchStyle: 'compact' })
                        }
                        className={`min-h-[30px] rounded-lg px-2 py-1.5 text-[11px] transition-colors cursor-pointer ${
                          meshConfig.switchStyle === 'compact'
                            ? 'bg-accent font-semibold text-accent-ink shadow-sm'
                            : 'font-medium text-ink-secondary hover:text-ink'
                        }`}
                      >
                        Compacto
                      </button>
                    </div>
                  </div>

                  <SliderField
                    label="Plano de corte"
                    valueDisplay={`${Math.round(meshConfig.cutRatio * 100)}%${
                      meshSummary ? ` · ${meshSummary.cutZMm.toFixed(1)} mm` : ''
                    }`}
                    min={0.2}
                    max={0.8}
                    step={0.01}
                    value={meshConfig.cutRatio}
                    onDragStart={onMeshSliderStart}
                    onCommit={onMeshSliderCommit}
                    onChange={(val) =>
                      onMeshConfigChange({
                        ...meshConfig,
                        cutRatio: val,
                      })
                    }
                  />

                  {/* En modo compacto la separación es fija: la carcasa del switch queda a la vista */}
                  {meshConfig.switchStyle === 'hidden' ? (
                    <SliderField
                      label="Gap en reposo"
                      testId="click-gap-slider"
                      valueDisplay={`${meshConfig.clickGapMm.toFixed(1)} mm`}
                      min={MIN_CLICK_GAP_MM}
                      max={MAX_CLICK_GAP_MM}
                      step={0.1}
                      value={meshConfig.clickGapMm}
                      onDragStart={onMeshSliderStart}
                      onCommit={onMeshSliderCommit}
                      onChange={(val) =>
                        onMeshConfigChange({
                          ...meshConfig,
                          clickGapMm: val,
                        })
                      }
                    />
                  ) : null}
                </div>
              ) : null}

              {/* Aplanado de base en Z=0 y techo interior sin soportes */}
              <div className="space-y-3 border-t border-white/[0.07] pt-3">
                <SliderField
                  label="Aplanar base (Z=0)"
                  min={0}
                  max={3.0}
                  step={0.1}
                  value={meshConfig.flatBottomTrimMm}
                  valueDisplay={`${meshConfig.flatBottomTrimMm.toFixed(1)} mm`}
                  onDragStart={onMeshSliderStart}
                  onCommit={onMeshSliderCommit}
                  onChange={(val) =>
                    onMeshConfigChange({
                      ...meshConfig,
                      flatBottomTrimMm: val,
                    })
                  }
                  testId="flat-bottom-trim-slider"
                  compact
                />

                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink">Techo anti-soportes 45°</span>
                  <ToggleSwitch
                    checked={meshConfig.selfSupportingRoof}
                    onChange={(checked) =>
                      onMeshConfigCommitImmediate({
                        ...meshConfig,
                        selfSupportingRoof: checked,
                      })
                    }
                    ariaLabel="Activar techo interior progresivo a 45 grados sin soportes"
                    testId="toggle-self-supporting-roof"
                  />
                </div>

                {meshConfig.convertMode === 'split' ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink">
                      Conservar colas / alas completas
                    </span>
                    <ToggleSwitch
                      checked={meshConfig.preserveProtrusions}
                      onChange={(checked) =>
                        onMeshConfigCommitImmediate({
                          ...meshConfig,
                          preserveProtrusions: checked,
                        })
                      }
                      ariaLabel="Conservar colas y alas completas"
                      testId="toggle-preserve-protrusions"
                    />
                  </div>
                ) : null}
              </div>

              {/* Auto-ajustar + escala manual */}
              <div className="space-y-3 border-t border-white/[0.07] pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink">Auto-ajustar tamaño</span>
                  <ToggleSwitch
                    checked={meshConfig.autoScaleToSwitch}
                    onChange={(checked) =>
                      onMeshConfigCommitImmediate({
                        ...meshConfig,
                        autoScaleToSwitch: checked,
                      })
                    }
                    ariaLabel="Auto-ajustar tamaño al switch MX"
                  />
                </div>

                <SliderField
                  label={meshConfig.autoScaleToSwitch ? 'Tamaño auto' : 'Escala manual'}
                  valueDisplay={
                    meshSummary
                      ? `${Math.max(meshSummary.widthMm, meshSummary.depthMm).toFixed(1)} mm`
                      : `${meshConfig.targetSizeMm.toFixed(0)} mm`
                  }
                  min={25}
                  max={85}
                  step={1}
                  value={manualScaleValue}
                  onDragStart={onMeshSliderStart}
                  onCommit={onMeshSliderCommit}
                  onChange={(val) =>
                    onMeshConfigChange({
                      ...meshConfig,
                      autoScaleToSwitch: false,
                      targetSizeMm: val,
                    })
                  }
                />

                {meshSummary ? (
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-ink-secondary tabular-nums">
                      Sección {meshSummary.sectionWidthMm.toFixed(1)}×
                      {meshSummary.sectionDepthMm.toFixed(1)} mm
                    </span>
                    <span
                      className={`font-medium ${
                        meshSummary.meetsSwitchRequirements
                          ? 'text-emerald-400'
                          : 'text-accent'
                      }`}
                    >
                      {meshSummary.meetsSwitchRequirements
                        ? '✓ Cubre MX'
                        : `⚠ Pared ${meshSummary.minWallMm.toFixed(1)} mm`}
                    </span>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </AccordionSection>

        {/* 2. Alineación y Orientación (solo visible en modo Modelo 3D) */}
        {mode === 'mesh3d' ? (
          <AccordionSection
            title="Alineación y Orientación"
            open={openSections.align}
            onToggle={toggleAlign}
            testId="accordion-align"
          >
            {/* Offset X/Y del switch */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
                  Offset Switch
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onMeshConfigCommitImmediate({
                      ...meshConfig,
                      switchOffsetXMm: 0,
                      switchOffsetYMm: 0,
                    })
                  }
                  className="rounded px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-white/[0.06] hover:text-ink cursor-pointer"
                >
                  Centrar
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <SliderField
                  label="X"
                  ariaLabel="Offset Switch X"
                  compact
                  valueDisplay={`${meshConfig.switchOffsetXMm >= 0 ? '+' : ''}${meshConfig.switchOffsetXMm.toFixed(1)}`}
                  min={-15}
                  max={15}
                  step={0.5}
                  value={meshConfig.switchOffsetXMm}
                  onDragStart={onMeshSliderStart}
                  onCommit={onMeshSliderCommit}
                  onChange={(val) =>
                    onMeshConfigChange({
                      ...meshConfig,
                      switchOffsetXMm: val,
                    })
                  }
                />

                <SliderField
                  label="Y"
                  ariaLabel="Offset Switch Y"
                  compact
                  valueDisplay={`${meshConfig.switchOffsetYMm >= 0 ? '+' : ''}${meshConfig.switchOffsetYMm.toFixed(1)}`}
                  min={-15}
                  max={15}
                  step={0.5}
                  value={meshConfig.switchOffsetYMm}
                  onDragStart={onMeshSliderStart}
                  onCommit={onMeshSliderCommit}
                  onChange={(val) =>
                    onMeshConfigChange({
                      ...meshConfig,
                      switchOffsetYMm: val,
                    })
                  }
                />
              </div>
            </div>

            {/* Rotación rápida +90° X/Y/Z */}
            <div className="space-y-2.5 border-t border-white/[0.07] pt-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
                  <RotateCw className="h-3 w-3" aria-hidden="true" />
                  Rotación
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onMeshConfigCommitImmediate({
                      ...meshConfig,
                      rotateXDeg: 0,
                      rotateYDeg: 0,
                      rotateZDeg: 0,
                    })
                  }
                  className="rounded px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-white/[0.06] hover:text-ink cursor-pointer"
                >
                  Reset 0°
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onMeshConfigCommitImmediate({
                      ...meshConfig,
                      rotateXDeg: (meshConfig.rotateXDeg + 90) % 360,
                    })
                  }
                  className="min-h-[32px] whitespace-nowrap rounded-lg border border-white/[0.10] bg-white/[0.04] px-1 py-1.5 font-mono text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.09] cursor-pointer tabular-nums"
                >
                  +90° X {meshConfig.rotateXDeg}°
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onMeshConfigCommitImmediate({
                      ...meshConfig,
                      rotateYDeg: (meshConfig.rotateYDeg + 90) % 360,
                    })
                  }
                  className="min-h-[32px] whitespace-nowrap rounded-lg border border-white/[0.10] bg-white/[0.04] px-1 py-1.5 font-mono text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.09] cursor-pointer tabular-nums"
                >
                  +90° Y {meshConfig.rotateYDeg}°
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onMeshConfigCommitImmediate({
                      ...meshConfig,
                      rotateZDeg: (meshConfig.rotateZDeg + 90) % 360,
                    })
                  }
                  className="min-h-[32px] whitespace-nowrap rounded-lg border border-white/[0.10] bg-white/[0.04] px-1 py-1.5 font-mono text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.09] cursor-pointer tabular-nums"
                >
                  +90° Z {meshConfig.rotateZDeg}°
                </button>
              </div>

              <SliderField
                label="Rotación Z fina"
                compact
                valueDisplay={`${meshConfig.rotateZDeg}°`}
                min={0}
                max={360}
                step={5}
                value={meshConfig.rotateZDeg}
                onDragStart={onMeshSliderStart}
                onCommit={onMeshSliderCommit}
                onChange={(val) =>
                  onMeshConfigChange({
                    ...meshConfig,
                    rotateZDeg: val,
                  })
                }
              />
            </div>

            {/* Toggles */}
            <div className="space-y-2.5 border-t border-white/[0.07] pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink">Y-up → Z-up</span>
                <ToggleSwitch
                  checked={meshConfig.yUpToZUp}
                  onChange={(checked) =>
                    onMeshConfigCommitImmediate({ ...meshConfig, yUpToZUp: checked })
                  }
                  ariaLabel="Convertir eje Y-up a Z-up"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink">Pedestal de refuerzo</span>
                <ToggleSwitch
                  checked={meshConfig.addReinforcementPedestal}
                  onChange={(checked) =>
                    onMeshConfigCommitImmediate({
                      ...meshConfig,
                      addReinforcementPedestal: checked,
                    })
                  }
                  ariaLabel="Agregar pedestal de refuerzo"
                />
              </div>
            </div>
          </AccordionSection>
        ) : null}

        {/* 3. Argolla de Llavero (toggle ON/OFF en headerAction, chevron a la derecha) */}
        <AccordionSection
          title="Argolla de Llavero"
          open={openSections.keyring}
          onToggle={toggleKeyring}
          testId="accordion-keyring"
          headerAction={
            <ToggleSwitch
              checked={keyring.enabled}
              onChange={(checked) =>
                onKeyringCommitImmediate({ ...keyring, enabled: checked })
              }
              ariaLabel="Activar o desactivar argolla de llavero"
              testId="toggle-keyring-enabled"
            />
          }
        >
          {!keyring.enabled ? (
            <p className="text-[11px] leading-relaxed text-ink-secondary">
              Argolla desactivada. Enciende el interruptor para agregar un aro al modelo.
            </p>
          ) : (
            <>
              <div
                className="grid grid-cols-6 gap-1.5"
                role="group"
                aria-label="Posición de la argolla"
              >
                {KEYRING_POSITIONS.map((pos) => {
                  const active = keyring.position === pos.id;
                  return (
                    <button
                      key={pos.id}
                      type="button"
                      data-testid={`keyring-pos-${pos.id}`}
                      aria-pressed={active}
                      onClick={() =>
                        onKeyringCommitImmediate({ ...keyring, position: pos.id })
                      }
                      className={`${pos.colSpanClass} min-h-[32px] whitespace-nowrap rounded-lg px-2 py-1.5 text-[11px] transition-colors cursor-pointer ${
                        active
                          ? 'bg-accent font-semibold text-accent-ink shadow-sm'
                          : 'bg-white/[0.03] font-medium text-ink-secondary ring-1 ring-white/[0.08] hover:bg-white/[0.07] hover:text-ink'
                      }`}
                    >
                      {pos.label}
                    </button>
                  );
                })}
              </div>

              {keyring.position === 'crown' ? (
                <p className="text-[11px] leading-snug text-ink-secondary">
                  Aro en coronilla · usa una gota de pegamento en la cruz (+).
                </p>
              ) : null}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
                  Giro del aro
                </span>
                <div className="flex items-center gap-2">
                  <div
                    className="flex rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.08]"
                    role="group"
                    aria-label="Rotación del aro de llavero"
                  >
                    {KEYRING_ROTATION_ANGLES.map((deg) => {
                      const active = (((Math.round(keyring.rotateZDeg) % 180) + 180) % 180) === deg;
                      return (
                        <button
                          key={deg}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            onKeyringCommitImmediate({ ...keyring, rotateZDeg: deg })
                          }
                          className={`min-h-[26px] rounded-md px-2.5 py-0.5 font-mono text-[11px] transition-colors cursor-pointer ${
                            active
                              ? 'cf-glass-pill-active font-semibold text-ink'
                              : 'font-medium text-ink-secondary hover:text-ink'
                          }`}
                        >
                          {deg}°
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onKeyringCommitImmediate({
                        ...keyring,
                        offsetXMm: 0,
                        offsetYMm: 0,
                        offsetZMm: 0,
                        rotateZDeg: 0,
                      })
                    }
                    className="rounded px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-white/[0.06] hover:text-ink cursor-pointer"
                  >
                    Centrar
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <SliderField
                  label="Ø interior"
                  ariaLabel="Diámetro interior de argolla"
                  compact
                  valueDisplay={`${keyring.innerDiameterMm.toFixed(1)} mm`}
                  min={2.5}
                  max={7.5}
                  step={0.1}
                  value={keyring.innerDiameterMm}
                  onDragStart={onKeyringSliderStart}
                  onCommit={onKeyringSliderCommit}
                  onChange={(val) =>
                    onKeyringChange({
                      ...keyring,
                      innerDiameterMm: val,
                    })
                  }
                />

                <SliderField
                  label="Grosor"
                  ariaLabel="Grosor de pared de argolla"
                  compact
                  valueDisplay={`${keyring.wallThicknessMm.toFixed(1)} mm`}
                  min={1.6}
                  max={4.0}
                  step={0.1}
                  value={keyring.wallThicknessMm}
                  onDragStart={onKeyringSliderStart}
                  onCommit={onKeyringSliderCommit}
                  onChange={(val) =>
                    onKeyringChange({
                      ...keyring,
                      wallThicknessMm: val,
                    })
                  }
                />
              </div>

              <div className="space-y-3 border-t border-white/[0.07] pt-3">
                <div className="grid grid-cols-2 gap-3">
                  <SliderField
                    label="Offset X"
                    ariaLabel="Desplazamiento X de argolla"
                    compact
                    valueDisplay={`${keyring.offsetXMm >= 0 ? '+' : ''}${keyring.offsetXMm.toFixed(1)}`}
                    min={-20}
                    max={20}
                    step={0.5}
                    value={keyring.offsetXMm}
                    onDragStart={onKeyringSliderStart}
                    onCommit={onKeyringSliderCommit}
                    onChange={(val) =>
                      onKeyringChange({
                        ...keyring,
                        offsetXMm: val,
                      })
                    }
                  />

                  <SliderField
                    label="Offset Y"
                    ariaLabel="Desplazamiento Y de argolla"
                    compact
                    valueDisplay={`${keyring.offsetYMm >= 0 ? '+' : ''}${keyring.offsetYMm.toFixed(1)}`}
                    min={-20}
                    max={20}
                    step={0.5}
                    value={keyring.offsetYMm}
                    onDragStart={onKeyringSliderStart}
                    onCommit={onKeyringSliderCommit}
                    onChange={(val) =>
                      onKeyringChange({
                        ...keyring,
                        offsetYMm: val,
                      })
                    }
                  />
                </div>

                <SliderField
                  label="Offset Z"
                  ariaLabel="Desplazamiento Z de argolla"
                  compact
                  valueDisplay={`${keyring.offsetZMm >= 0 ? '+' : ''}${keyring.offsetZMm.toFixed(1)} mm`}
                  min={-15}
                  max={10}
                  step={0.5}
                  value={keyring.offsetZMm}
                  onDragStart={onKeyringSliderStart}
                  onCommit={onKeyringSliderCommit}
                  onChange={(val) =>
                    onKeyringChange({
                      ...keyring,
                      offsetZMm: val,
                    })
                  }
                />
              </div>
            </>
          )}
        </AccordionSection>

        {/* 3b. Imán Neodimio (Base) */}
        <AccordionSection
          title="Imán Neodimio (Base)"
          open={openSections.magnet}
          onToggle={toggleMagnet}
          testId="accordion-magnet"
          headerAction={
            <ToggleSwitch
              checked={magnet.enabled}
              onChange={(enabled) => {
                onMagnetChange({ ...magnet, enabled });
                if (enabled) {
                  setOpenSections((prev) => ({ ...prev, magnet: true }));
                }
              }}
              ariaLabel="Activar o desactivar bolsillo para imán de neodimio"
              testId="toggle-magnet-enabled"
            />
          }
        >
          {!magnet.enabled ? (
            <p className="text-[11px] leading-relaxed text-ink-secondary">
              Bolsillo inferior desactivado. Enciende el interruptor para alojar un imán en Z=0.
            </p>
          ) : (
            <div className="space-y-2.5">
              <div
                className="grid grid-cols-2 gap-1.5"
                role="group"
                aria-label="Tamaño de imán de neodimio"
              >
                {MAGNET_PRESETS.map((preset) => {
                  const active =
                    Math.abs(magnet.diameterMm - preset.diameterMm) < 0.05 &&
                    Math.abs(magnet.depthMm - preset.depthMm) < 0.05;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`magnet-preset-${preset.id}`}
                      aria-pressed={active}
                      onClick={() =>
                        onMagnetChange({
                          ...magnet,
                          diameterMm: preset.diameterMm,
                          depthMm: preset.depthMm,
                        })
                      }
                      className={`min-h-[30px] rounded-lg px-2 py-1.5 font-mono text-[11px] transition-colors cursor-pointer ${
                        active
                          ? 'bg-accent font-semibold text-accent-ink shadow-sm'
                          : 'bg-white/[0.03] font-medium text-ink-secondary ring-1 ring-white/[0.08] hover:bg-white/[0.07] hover:text-ink'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] text-ink-secondary tabular-nums">
                <span>
                  Ø {magnet.diameterMm.toFixed(0)}×{magnet.depthMm.toFixed(0)} mm
                </span>
                <span>+{magnet.clearanceMm.toFixed(2)} mm holgura</span>
              </div>

              {mode === 'template' && templateConfig.switchCount > 1 ? (
                <p className="text-[11px] leading-snug text-accent">
                  2 imanes en Multi-Switch
                </p>
              ) : null}
            </div>
          )}
        </AccordionSection>

        {/* 4. Acabado y Tolerancias (colapsada por defecto) */}
        <AccordionSection
          title="Acabado y Tolerancias"
          open={openSections.finish}
          onToggle={toggleFinish}
          testId="accordion-finish"
        >
          {/* Swatches PLA con presets rápidos según modo activo */}
          <div className="space-y-2">
            <span className="block text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
              Colores PLA
            </span>

            {mode === 'template' ? (
              <div className="divide-y divide-white/[0.07]">
                {TEMPLATE_COLOR_FIELDS.map((c) => (
                  <div key={c.key} className="py-1.5 first:pt-0 last:pb-0">
                    <ColorSwatchField
                      label={c.label}
                      value={templateConfig[c.key]}
                      onChange={(hex) =>
                        onTemplateConfigChange({
                          ...templateConfig,
                          [c.key]: hex,
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            ) : null}

            {mode === 'image25d' ? (
              <div className="divide-y divide-white/[0.07]">
                <div className="py-1.5 first:pt-0 last:pb-0">
                  <ColorSwatchField
                    label="Base"
                    value={imageConfig.baseColorHex}
                    onChange={(hex) =>
                      onImageConfigChange({ ...imageConfig, baseColorHex: hex })
                    }
                  />
                </div>
                {Array.from({ length: imageConfig.levels }).map((_, idx) => (
                  <div key={idx} className="py-1.5 first:pt-0 last:pb-0">
                    <ColorSwatchField
                      label={`Nivel ${idx + 1}`}
                      value={imageConfig.layerColors[idx]}
                      onChange={(hex) => updateLayerColor(idx, hex)}
                    />
                  </div>
                ))}
              </div>
            ) : null}

            {mode === 'mesh3d' ? (
              <div className="divide-y divide-white/[0.07]">
                <div className="py-1.5 first:pt-0 last:pb-0">
                  <ColorSwatchField
                    label="Base"
                    value={meshConfig.baseColorHex}
                    onChange={(hex) =>
                      onMeshConfigChange({ ...meshConfig, baseColorHex: hex })
                    }
                  />
                </div>
                <div className="py-1.5 first:pt-0 last:pb-0">
                  <ColorSwatchField
                    label="Tapa"
                    value={meshConfig.capColorHex}
                    onChange={(hex) =>
                      onMeshConfigChange({ ...meshConfig, capColorHex: hex })
                    }
                  />
                </div>
              </div>
            ) : null}
          </div>

          {/* Preset K1 Max y tolerancias */}
          <div className="space-y-3 border-t border-white/[0.07] pt-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="block text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
                  Preset K1 Max
                </span>
                <span className="mt-0.5 block truncate text-xs font-medium text-ink">
                  {activePresetName}
                </span>
                <span className="mt-0.5 block font-mono text-[11px] text-ink-secondary tabular-nums">
                  Socket {tolerances.socketSizeMm.toFixed(2)} · Cruz {tolerances.stemCrossWidthMm.toFixed(2)} mm
                </span>
              </div>
              <button
                type="button"
                data-testid="open-tolerances-btn"
                onClick={onOpenToleranceModal}
                className="min-h-[30px] shrink-0 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.09] cursor-pointer"
              >
                Ajustar / Presets
              </button>
            </div>

            <button
              type="button"
              data-testid="sidebar-export-tolerance-test"
              onClick={onExportToleranceTest}
              className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.10] bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.08] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              Test de Tolerancia (~{TOLERANCE_TEST_MINUTES} min)
            </button>
          </div>
        </AccordionSection>
      </div>
    </div>
  );
});

export default Sidebar;
