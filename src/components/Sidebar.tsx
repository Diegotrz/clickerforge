import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  ChevronDown,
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
  Mesh3DConfig,
  MeshTransformSummary,
  SwitchTolerances,
  TemplateConfig,
  TemplateId,
} from '../types/clicker';

function sliderPctStyle(value: number, min: number, max: number): React.CSSProperties {
  const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return { '--slider-pct': `${pct.toFixed(1)}%` } as React.CSSProperties;
}

function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      data-checked={checked}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className="cf-toggle"
    >
      <span className="cf-toggle-thumb" />
    </button>
  );
}

function TemplateThumb({
  id,
  colors,
}: {
  id: TemplateId;
  colors: { primary: string; accent: string; detail: string };
}) {
  switch (id) {
    case 'kawaii-paw':
      return (
        <svg viewBox="0 0 48 48" className="h-7 w-7 shrink-0">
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
        <svg viewBox="0 0 48 48" className="h-7 w-7 shrink-0">
          <rect x="4" y="13" width="40" height="22" rx="9" fill={colors.primary} />
          <path d="M13 19h4v4h4v4h-4v4h-4v-4H9v-4h4z" fill={colors.accent} />
          <circle cx="31" cy="27" r="3" fill={colors.detail} />
          <circle cx="36.5" cy="21.5" r="3" fill={colors.accent} />
        </svg>
      );
    case 'soft-heart':
      return (
        <svg viewBox="0 0 48 48" className="h-7 w-7 shrink-0">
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
        <svg viewBox="0 0 48 48" className="h-7 w-7 shrink-0">
          <circle cx="24" cy="24" r="17" fill={colors.primary} />
          <path d="M7 24a17 17 0 0 1 34 0z" fill={colors.accent} />
          <rect x="6" y="21.5" width="36" height="5" fill="#141519" />
          <circle cx="24" cy="24" r="6" fill="#141519" />
          <circle cx="24" cy="24" r="3.4" fill={colors.detail} />
        </svg>
      );
    case 'mushroom':
      return (
        <svg viewBox="0 0 48 48" className="h-7 w-7 shrink-0">
          <rect x="17" y="26" width="14" height="14" rx="4" fill={colors.detail} />
          <path d="M7 27C7 15 14.5 9 24 9s17 6 17 18H7z" fill={colors.primary} />
          <circle cx="17" cy="19" r="3.4" fill={colors.accent} />
          <circle cx="29" cy="17" r="3.8" fill={colors.accent} />
          <circle cx="24" cy="24" r="2.2" fill={colors.accent} />
        </svg>
      );
    case 'custom-initials':
      return (
        <svg viewBox="0 0 48 48" className="h-7 w-7 shrink-0">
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
        <svg viewBox="0 0 48 48" className="h-7 w-7 shrink-0">
          <circle cx="24" cy="24" r="17" fill={colors.detail} />
          <circle cx="24" cy="24" r="13.5" fill={colors.primary} />
          <circle cx="24" cy="24" r="5.5" fill="#141519" />
          <rect x="14" y="14" width="5" height="2.2" rx="1" transform="rotate(-25 14 14)" fill={colors.accent} />
          <rect x="30" y="16" width="5" height="2.2" rx="1" transform="rotate(30 30 16)" fill="#fde047" />
          <rect x="29" y="31" width="5" height="2.2" rx="1" transform="rotate(-35 29 31)" fill="#f4f4f5" />
          <rect x="14" y="30" width="5" height="2.2" rx="1" transform="rotate(20 14 30)" fill={colors.accent} />
        </svg>
      );
    case 'classic-keycap':
    default:
      return (
        <svg viewBox="0 0 48 48" className="h-7 w-7 shrink-0">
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
}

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
  tolerances: SwitchTolerances;
  activePresetName: string;
  onOpenToleranceModal: () => void;
  onExportToleranceTest: () => void;
}

const KEYRING_POSITIONS: Array<{ id: KeyringPosition; label: string }> = [
  { id: 'crown', label: 'Cabeza ↑Z' },
  { id: 'top', label: 'Atrás' },
  { id: 'left', label: 'Izq.' },
  { id: 'right', label: 'Der.' },
  { id: 'corner', label: 'Esquina' },
];

type AccordionKey = 'model' | 'align' | 'keyring' | 'finish';

export function Sidebar({
  mode,
  onModeChange,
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
  tolerances,
  activePresetName,
  onOpenToleranceModal,
  onExportToleranceTest,
}: SidebarProps) {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const meshInputRef = useRef<HTMLInputElement | null>(null);
  const [imageDragActive, setImageDragActive] = useState(false);
  const [meshDragActive, setMeshDragActive] = useState(false);

  // Solo la primera sección abierta por defecto
  const [openSections, setOpenSections] = useState<Record<AccordionKey, boolean>>({
    model: true,
    align: false,
    keyring: false,
    finish: false,
  });

  const toggleSection = (key: AccordionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleImageDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setImageDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadImageFile(file);
  };

  const handleMeshDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setMeshDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadMeshFile(file);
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
    <aside
      data-testid="left-sidebar"
      className="flex h-full w-full flex-col overflow-hidden text-[#F4F4F5]"
    >
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
        {/* 1. Modelo y Corte (abierta por defecto) */}
        <section>
          <button
            type="button"
            data-testid="accordion-model"
            aria-expanded={openSections.model}
            onClick={() => toggleSection('model')}
            className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-white/[0.02] cursor-pointer"
          >
            <span className="text-[11px] font-semibold tracking-wider text-[#F4F4F5] uppercase">
              Modelo y Corte
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-200 ${
                openSections.model ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openSections.model && (
            <div className="space-y-4 px-4 pb-4">
              {/* Modo: Plantillas */}
              {mode === 'template' && (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    {TEMPLATE_CATALOG.map((item) => {
                      const selected = templateConfig.templateId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`template-${item.id}`}
                          onClick={() => onSelectTemplate(item.id)}
                          className={`flex items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#FF5C28]/12 ring-1 ring-[#FF5C28]/60 text-[#F4F4F5]'
                              : 'bg-white/[0.025] ring-1 ring-white/[0.06] text-zinc-300 hover:bg-white/[0.05]'
                          }`}
                          title={item.description}
                        >
                          <TemplateThumb id={item.id} colors={item.defaultColors} />
                          <span className="min-w-0 truncate text-[11px] font-medium leading-tight">
                            {item.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {templateConfig.templateId === 'custom-initials' && (
                    <div className="space-y-2 border-t border-white/[0.06] pt-3">
                      <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                        <div>
                          <label
                            htmlFor="initials-input"
                            className="mb-1 block text-[10px] font-medium text-zinc-400"
                          >
                            Iniciales (máx. 3)
                          </label>
                          <input
                            id="initials-input"
                            type="text"
                            maxLength={3}
                            value={templateConfig.initialsText}
                            onChange={(e) => {
                              onTemplateConfigChange({
                                ...templateConfig,
                                initialsText: filterInitials(e.target.value),
                              });
                            }}
                            placeholder="MX"
                            className="w-full rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 font-mono text-xs font-semibold tracking-widest text-[#F4F4F5] focus:border-[#FF5C28] focus:outline-none"
                          />
                        </div>
                        <div className="flex rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]">
                          {[
                            { id: 'rounded' as const, label: 'Red.' },
                            { id: 'shield' as const, label: 'Esc.' },
                          ].map((shape) => (
                            <button
                              key={shape.id}
                              type="button"
                              onClick={() =>
                                onTemplateConfigChange({
                                  ...templateConfig,
                                  initialsShape: shape.id,
                                })
                              }
                              className={`rounded-md px-2 py-1 text-[10px] font-medium transition-colors cursor-pointer ${
                                templateConfig.initialsShape === shape.id
                                  ? 'bg-[#F4F4F5] text-[#0C0D10]'
                                  : 'text-zinc-400 hover:text-[#F4F4F5]'
                              }`}
                            >
                              {shape.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-3 border-t border-white/[0.06] pt-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">Escala exterior</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {templateConfig.scaleMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(templateConfig.scaleMm, 22, 48)}
                        min={22}
                        max={48}
                        step={0.5}
                        value={templateConfig.scaleMm}
                        onChange={(e) =>
                          onTemplateConfigChange({
                            ...templateConfig,
                            scaleMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">Altura de relieve</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {templateConfig.reliefHeightMm.toFixed(2)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(templateConfig.reliefHeightMm, 0.6, 3.0)}
                        min={0.6}
                        max={3.0}
                        step={0.2}
                        value={templateConfig.reliefHeightMm}
                        onChange={(e) =>
                          onTemplateConfigChange({
                            ...templateConfig,
                            reliefHeightMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>
                </>
              )}

              {/* Modo: Imagen 2.5D */}
              {mode === 'image25d' && (
                <>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setImageDragActive(true);
                    }}
                    onDragLeave={() => setImageDragActive(false)}
                    onDrop={handleImageDrop}
                    className={`rounded-xl border border-dashed px-3 py-3 text-center transition-colors ${
                      imageDragActive
                        ? 'border-[#FF5C28] bg-[#FF5C28]/[0.06]'
                        : 'border-white/[0.12] bg-white/[0.02] hover:border-white/[0.2]'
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
                          className="h-10 w-10 shrink-0 rounded-lg border border-white/[0.1] bg-[#0C0D10] object-contain"
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-zinc-300">
                          <Upload className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-medium text-[#F4F4F5]">
                          {isDecodingImage
                            ? 'Procesando imagen…'
                            : imageConfig.fileName ?? 'PNG, JPG o SVG'}
                        </p>
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => imageInputRef.current?.click()}
                            className="rounded-md bg-[#F4F4F5] px-2 py-0.5 text-[10px] font-semibold text-[#0C0D10] transition-opacity hover:opacity-90 cursor-pointer"
                          >
                            Subir
                          </button>
                          <button
                            type="button"
                            onClick={onUseSampleImage}
                            className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10px] font-medium text-zinc-300 transition-colors hover:bg-white/[0.07] cursor-pointer"
                          >
                            <Sparkles className="h-2.5 w-2.5 text-[#FF5C28]" />
                            Demo
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-zinc-400">Niveles M600</span>
                      <div className="flex rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]">
                        {([2, 3, 4] as const).map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() => onImageConfigChange({ ...imageConfig, levels: lvl })}
                            className={`rounded-md px-2.5 py-1 font-mono text-[10px] font-medium transition-colors cursor-pointer ${
                              imageConfig.levels === lvl
                                ? 'bg-[#F4F4F5] text-[#0C0D10]'
                                : 'text-zinc-400 hover:text-[#F4F4F5]'
                            }`}
                          >
                            {lvl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">Umbral</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {imageConfig.thresholdBias >= 0 ? '+' : ''}
                          {imageConfig.thresholdBias.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(imageConfig.thresholdBias, -0.35, 0.35)}
                        min={-0.35}
                        max={0.35}
                        step={0.02}
                        value={imageConfig.thresholdBias}
                        onChange={(e) =>
                          onImageConfigChange({
                            ...imageConfig,
                            thresholdBias: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-300">Invertir relieve</span>
                      <ToggleSwitch
                        checked={imageConfig.invertRelief}
                        onChange={(checked) =>
                          onImageConfigChange({ ...imageConfig, invertRelief: checked })
                        }
                        ariaLabel="Invertir relieve"
                      />
                    </div>

                    <div className="space-y-1.5 border-t border-white/[0.06] pt-3">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">Tamaño</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {imageConfig.sizeMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(imageConfig.sizeMm, 22, 48)}
                        min={22}
                        max={48}
                        step={0.5}
                        value={imageConfig.sizeMm}
                        onChange={(e) =>
                          onImageConfigChange({
                            ...imageConfig,
                            sizeMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">Relieve</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {imageConfig.reliefHeightMm.toFixed(2)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(imageConfig.reliefHeightMm, 0.6, 3.2)}
                        min={0.6}
                        max={3.2}
                        step={0.2}
                        value={imageConfig.reliefHeightMm}
                        onChange={(e) =>
                          onImageConfigChange({
                            ...imageConfig,
                            reliefHeightMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>
                </>
              )}

              {/* Modo: Modelo 3D */}
              {mode === 'mesh3d' && (
                <>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setMeshDragActive(true);
                    }}
                    onDragLeave={() => setMeshDragActive(false)}
                    onDrop={handleMeshDrop}
                    className={`rounded-xl border border-dashed px-3 py-3 transition-colors ${
                      meshDragActive
                        ? 'border-[#FF5C28] bg-[#FF5C28]/[0.06]'
                        : 'border-white/[0.12] bg-white/[0.02] hover:border-white/[0.2]'
                    }`}
                  >
                    <input
                      ref={meshInputRef}
                      type="file"
                      accept=".stl,.glb,.gltf"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onUploadMeshFile(file);
                        e.target.value = '';
                      }}
                    />
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-zinc-300">
                        <Box className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-medium text-[#F4F4F5]">
                          {isLoadingMesh
                            ? 'Cargando malla…'
                            : meshConfig.fileName ?? 'STL, GLB o GLTF'}
                        </p>
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => meshInputRef.current?.click()}
                            className="rounded-md bg-[#F4F4F5] px-2 py-0.5 text-[10px] font-semibold text-[#0C0D10] transition-opacity hover:opacity-90 cursor-pointer"
                          >
                            Subir 3D
                          </button>
                          <button
                            type="button"
                            onClick={onUseSampleMesh}
                            className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10px] font-medium text-zinc-300 transition-colors hover:bg-white/[0.07] cursor-pointer"
                          >
                            <Sparkles className="h-2.5 w-2.5 text-[#FF5C28]" />
                            Demo
                          </button>
                        </div>
                      </div>
                    </div>

                    {meshSummary && (
                      <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.06] pt-2 font-mono text-[10px] text-zinc-400 tabular-nums">
                        <span>{meshSummary.triangleCount.toLocaleString('es-GT')} tris</span>
                        <span>
                          {meshSummary.widthMm.toFixed(0)}×{meshSummary.depthMm.toFixed(0)}×
                          {meshSummary.heightMm.toFixed(0)} mm
                        </span>
                      </div>
                    )}
                  </div>

                  {meshSummary && meshSummary.triangleCount > 80_000 && (
                    <p className="flex items-center gap-1.5 text-[10px] text-[#FF5C28]">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span className="truncate">
                        Malla densa (&gt;80k tris) · preview GPU 60 FPS
                      </span>
                    </p>
                  )}

                  {/* Modo de corte */}
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]">
                    <button
                      type="button"
                      onClick={() =>
                        onMeshConfigCommitImmediate({ ...meshConfig, convertMode: 'split' })
                      }
                      className={`rounded-md py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        meshConfig.convertMode === 'split'
                          ? 'bg-[#F4F4F5] text-[#0C0D10]'
                          : 'text-zinc-400 hover:text-[#F4F4F5]'
                      }`}
                    >
                      Base + Tapa
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onMeshConfigCommitImmediate({ ...meshConfig, convertMode: 'cap-only' })
                      }
                      className={`rounded-md py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        meshConfig.convertMode === 'cap-only'
                          ? 'bg-[#F4F4F5] text-[#0C0D10]'
                          : 'text-zinc-400 hover:text-[#F4F4F5]'
                      }`}
                    >
                      Solo Tapa
                    </button>
                  </div>

                  {meshConfig.convertMode === 'split' && (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <span className="block text-[10px] font-medium text-zinc-400">
                          Encaje del switch MX
                        </span>
                        <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]">
                          <button
                            type="button"
                            data-testid="switch-style-hidden"
                            onClick={() =>
                              onMeshConfigCommitImmediate({ ...meshConfig, switchStyle: 'hidden' })
                            }
                            className={`rounded-md py-1.5 text-[10px] font-semibold transition-colors cursor-pointer ${
                              meshConfig.switchStyle === 'hidden'
                                ? 'bg-[#FF5C28] text-white'
                                : 'text-zinc-400 hover:text-[#F4F4F5]'
                            }`}
                          >
                            Oculto (al ras)
                          </button>
                          <button
                            type="button"
                            data-testid="switch-style-compact"
                            onClick={() =>
                              onMeshConfigCommitImmediate({ ...meshConfig, switchStyle: 'compact' })
                            }
                            className={`rounded-md py-1.5 text-[10px] font-semibold transition-colors cursor-pointer ${
                              meshConfig.switchStyle === 'compact'
                                ? 'bg-[#FF5C28] text-white'
                                : 'text-zinc-400 hover:text-[#F4F4F5]'
                            }`}
                          >
                            Compacto
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-zinc-400">Plano de corte</span>
                          <span className="font-mono text-[#F4F4F5] tabular-nums">
                            {Math.round(meshConfig.cutRatio * 100)}%
                            {meshSummary ? ` · ${meshSummary.cutZMm.toFixed(1)} mm` : ''}
                          </span>
                        </div>
                        <input
                          type="range"
                          className="cf-slider"
                          style={sliderPctStyle(meshConfig.cutRatio, 0.2, 0.8)}
                          min={0.2}
                          max={0.8}
                          step={0.01}
                          value={meshConfig.cutRatio}
                          onPointerDown={onMeshSliderStart}
                          onTouchStart={onMeshSliderStart}
                          onPointerUp={onMeshSliderCommit}
                          onTouchEnd={onMeshSliderCommit}
                          onKeyUp={onMeshSliderCommit}
                          onChange={(e) =>
                            onMeshConfigChange({
                              ...meshConfig,
                              cutRatio: parseFloat(e.target.value),
                            })
                          }
                        />
                      </div>

                      {/* En modo compacto la separación es fija: la carcasa del switch queda a la vista */}
                      {meshConfig.switchStyle === 'hidden' && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400">Gap en reposo</span>
                            <span className="font-mono text-[#F4F4F5] tabular-nums">
                              {meshConfig.clickGapMm.toFixed(1)} mm
                            </span>
                          </div>
                          <input
                            type="range"
                            className="cf-slider"
                            data-testid="click-gap-slider"
                            style={sliderPctStyle(
                              meshConfig.clickGapMm,
                              MIN_CLICK_GAP_MM,
                              MAX_CLICK_GAP_MM
                            )}
                            min={MIN_CLICK_GAP_MM}
                            max={MAX_CLICK_GAP_MM}
                            step={0.1}
                            value={meshConfig.clickGapMm}
                            onPointerDown={onMeshSliderStart}
                            onTouchStart={onMeshSliderStart}
                            onPointerUp={onMeshSliderCommit}
                            onTouchEnd={onMeshSliderCommit}
                            onKeyUp={onMeshSliderCommit}
                            onChange={(e) =>
                              onMeshConfigChange({
                                ...meshConfig,
                                clickGapMm: parseFloat(e.target.value),
                              })
                            }
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Auto-ajustar + escala manual */}
                  <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-300">Auto-ajustar tamaño</span>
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

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-zinc-400">
                          {meshConfig.autoScaleToSwitch ? 'Tamaño auto' : 'Escala manual'}
                        </span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {meshSummary
                            ? `${Math.max(meshSummary.widthMm, meshSummary.depthMm).toFixed(1)} mm`
                            : `${meshConfig.targetSizeMm.toFixed(0)} mm`}
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(manualScaleValue, 25, 85)}
                        min={25}
                        max={85}
                        step={1}
                        value={manualScaleValue}
                        onPointerDown={onMeshSliderStart}
                        onTouchStart={onMeshSliderStart}
                        onPointerUp={onMeshSliderCommit}
                        onTouchEnd={onMeshSliderCommit}
                        onKeyUp={onMeshSliderCommit}
                        onChange={(e) =>
                          onMeshConfigChange({
                            ...meshConfig,
                            autoScaleToSwitch: false,
                            targetSizeMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>

                    {meshSummary && (
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-mono text-zinc-500 tabular-nums">
                          Sección {meshSummary.sectionWidthMm.toFixed(1)}×
                          {meshSummary.sectionDepthMm.toFixed(1)} mm
                        </span>
                        <span
                          className={
                            meshSummary.meetsSwitchRequirements
                              ? 'text-emerald-400'
                              : 'text-[#FF5C28]'
                          }
                        >
                          {meshSummary.meetsSwitchRequirements
                            ? '✓ Cubre MX'
                            : `⚠ Pared ${meshSummary.minWallMm.toFixed(1)} mm`}
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        {/* 2. Alineación y Orientación (colapsada por defecto) */}
        <section>
          <button
            type="button"
            data-testid="accordion-align"
            aria-expanded={openSections.align}
            onClick={() => toggleSection('align')}
            className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-white/[0.02] cursor-pointer"
          >
            <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
              Alineación y Orientación
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-200 ${
                openSections.align ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openSections.align && (
            <div className="space-y-3.5 px-4 pb-4">
              {mode !== 'mesh3d' ? (
                <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                  <span>Controles disponibles para figuras externas.</span>
                  <button
                    type="button"
                    onClick={() => onModeChange('mesh3d')}
                    className="shrink-0 font-medium text-[#FF5C28] hover:underline cursor-pointer"
                  >
                    Modelo 3D
                  </button>
                </div>
              ) : (
                <>
                  {/* Offset X/Y del switch */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-medium text-zinc-400 uppercase tracking-wide">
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
                        className="text-[10px] text-zinc-400 hover:text-[#F4F4F5] cursor-pointer"
                      >
                        Centrar
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px]">
                          <span className="text-zinc-500">X</span>
                          <span className="font-mono text-[#F4F4F5] tabular-nums">
                            {meshConfig.switchOffsetXMm >= 0 ? '+' : ''}
                            {meshConfig.switchOffsetXMm.toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          className="cf-slider"
                          style={sliderPctStyle(meshConfig.switchOffsetXMm, -15, 15)}
                          min={-15}
                          max={15}
                          step={0.5}
                          value={meshConfig.switchOffsetXMm}
                          onPointerDown={onMeshSliderStart}
                          onTouchStart={onMeshSliderStart}
                          onPointerUp={onMeshSliderCommit}
                          onTouchEnd={onMeshSliderCommit}
                          onKeyUp={onMeshSliderCommit}
                          onChange={(e) =>
                            onMeshConfigChange({
                              ...meshConfig,
                              switchOffsetXMm: parseFloat(e.target.value),
                            })
                          }
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px]">
                          <span className="text-zinc-500">Y</span>
                          <span className="font-mono text-[#F4F4F5] tabular-nums">
                            {meshConfig.switchOffsetYMm >= 0 ? '+' : ''}
                            {meshConfig.switchOffsetYMm.toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          className="cf-slider"
                          style={sliderPctStyle(meshConfig.switchOffsetYMm, -15, 15)}
                          min={-15}
                          max={15}
                          step={0.5}
                          value={meshConfig.switchOffsetYMm}
                          onPointerDown={onMeshSliderStart}
                          onTouchStart={onMeshSliderStart}
                          onPointerUp={onMeshSliderCommit}
                          onTouchEnd={onMeshSliderCommit}
                          onKeyUp={onMeshSliderCommit}
                          onChange={(e) =>
                            onMeshConfigChange({
                              ...meshConfig,
                              switchOffsetYMm: parseFloat(e.target.value),
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>

                  {/* Rotación rápida +90° X/Y/Z */}
                  <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1 text-[10px] font-medium text-zinc-400 uppercase tracking-wide">
                        <RotateCw className="h-3 w-3" />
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
                        className="text-[10px] text-zinc-400 hover:text-[#F4F4F5] cursor-pointer"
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
                        className="rounded-lg border border-white/[0.08] bg-white/[0.03] py-1.5 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.08] cursor-pointer tabular-nums"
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
                        className="rounded-lg border border-white/[0.08] bg-white/[0.03] py-1.5 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.08] cursor-pointer tabular-nums"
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
                        className="rounded-lg border border-white/[0.08] bg-white/[0.03] py-1.5 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.08] cursor-pointer tabular-nums"
                      >
                        +90° Z {meshConfig.rotateZDeg}°
                      </button>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span className="text-zinc-500">Rotación Z fina</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {meshConfig.rotateZDeg}°
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(meshConfig.rotateZDeg, 0, 360)}
                        min={0}
                        max={360}
                        step={5}
                        value={meshConfig.rotateZDeg}
                        onPointerDown={onMeshSliderStart}
                        onTouchStart={onMeshSliderStart}
                        onPointerUp={onMeshSliderCommit}
                        onTouchEnd={onMeshSliderCommit}
                        onKeyUp={onMeshSliderCommit}
                        onChange={(e) =>
                          onMeshConfigChange({
                            ...meshConfig,
                            rotateZDeg: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>

                  {/* Toggles */}
                  <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-300">Y-up → Z-up</span>
                      <ToggleSwitch
                        checked={meshConfig.yUpToZUp}
                        onChange={(checked) =>
                          onMeshConfigCommitImmediate({ ...meshConfig, yUpToZUp: checked })
                        }
                        ariaLabel="Convertir eje Y-up a Z-up"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-zinc-300">Pedestal de refuerzo</span>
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
                </>
              )}
            </div>
          )}
        </section>

        {/* 3. Argolla de Llavero (colapsada por defecto, toggle ON/OFF en encabezado) */}
        <section>
          <div className="flex items-center justify-between pr-4 transition-colors hover:bg-white/[0.02]">
            <button
              type="button"
              data-testid="accordion-keyring"
              aria-expanded={openSections.keyring}
              onClick={() => toggleSection('keyring')}
              className="flex flex-1 items-center gap-2 px-4 py-3 text-left cursor-pointer"
            >
              <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
                Argolla de Llavero
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-200 ${
                  openSections.keyring ? 'rotate-180' : ''
                }`}
              />
            </button>
            <ToggleSwitch
              checked={keyring.enabled}
              onChange={(checked) =>
                onKeyringCommitImmediate({ ...keyring, enabled: checked })
              }
              ariaLabel="Activar o desactivar argolla de llavero"
              testId="toggle-keyring-enabled"
            />
          </div>

          {openSections.keyring && (
            <div className="space-y-3.5 px-4 pb-4">
              {!keyring.enabled ? (
                <p className="text-[11px] text-zinc-500">
                  Argolla desactivada. Enciende el interruptor para agregar un aro al modelo.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-5 gap-1">
                    {KEYRING_POSITIONS.map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        data-testid={`keyring-pos-${pos.id}`}
                        onClick={() =>
                          onKeyringCommitImmediate({ ...keyring, position: pos.id })
                        }
                        className={`rounded-md py-1.5 text-[9.5px] font-medium transition-colors cursor-pointer ${
                          keyring.position === pos.id
                            ? 'bg-[#FF5C28] text-white'
                            : 'bg-white/[0.03] text-zinc-400 ring-1 ring-white/[0.06] hover:text-[#F4F4F5]'
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>

                  {keyring.position === 'crown' && (
                    <p className="text-[10px] leading-snug text-zinc-400">
                      Aro en coronilla · usa una gota de pegamento en la cruz (+).
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium text-zinc-400 uppercase tracking-wide">
                      Giro del aro
                    </span>
                    <div className="flex items-center gap-2">
                      <div className="flex rounded-md bg-white/[0.04] p-0.5 ring-1 ring-white/[0.06]">
                        {[0, 90].map((deg) => {
                          const active = (Math.round(keyring.rotateZDeg) % 180) === deg;
                          return (
                            <button
                              key={deg}
                              type="button"
                              onClick={() =>
                                onKeyringCommitImmediate({ ...keyring, rotateZDeg: deg })
                              }
                              className={`rounded px-2 py-0.5 font-mono text-[10px] font-medium transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#F4F4F5] text-[#0C0D10]'
                                  : 'text-zinc-400 hover:text-[#F4F4F5]'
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
                        className="text-[10px] text-zinc-400 hover:text-[#F4F4F5] cursor-pointer"
                      >
                        Centrar
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span className="text-zinc-400">Ø interior</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {keyring.innerDiameterMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(keyring.innerDiameterMm, 2.5, 7.5)}
                        min={2.5}
                        max={7.5}
                        step={0.1}
                        value={keyring.innerDiameterMm}
                        onPointerDown={onKeyringSliderStart}
                        onTouchStart={onKeyringSliderStart}
                        onPointerUp={onKeyringSliderCommit}
                        onTouchEnd={onKeyringSliderCommit}
                        onKeyUp={onKeyringSliderCommit}
                        onChange={(e) =>
                          onKeyringChange({
                            ...keyring,
                            innerDiameterMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span className="text-zinc-400">Grosor</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {keyring.wallThicknessMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(keyring.wallThicknessMm, 1.6, 4.0)}
                        min={1.6}
                        max={4.0}
                        step={0.1}
                        value={keyring.wallThicknessMm}
                        onPointerDown={onKeyringSliderStart}
                        onTouchStart={onKeyringSliderStart}
                        onPointerUp={onKeyringSliderCommit}
                        onTouchEnd={onKeyringSliderCommit}
                        onKeyUp={onKeyringSliderCommit}
                        onChange={(e) =>
                          onKeyringChange({
                            ...keyring,
                            wallThicknessMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px]">
                          <span className="text-zinc-500">Offset X</span>
                          <span className="font-mono text-[#F4F4F5] tabular-nums">
                            {keyring.offsetXMm >= 0 ? '+' : ''}
                            {keyring.offsetXMm.toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          className="cf-slider"
                          style={sliderPctStyle(keyring.offsetXMm, -20, 20)}
                          min={-20}
                          max={20}
                          step={0.5}
                          value={keyring.offsetXMm}
                          onPointerDown={onKeyringSliderStart}
                          onTouchStart={onKeyringSliderStart}
                          onPointerUp={onKeyringSliderCommit}
                          onTouchEnd={onKeyringSliderCommit}
                          onKeyUp={onKeyringSliderCommit}
                          onChange={(e) =>
                            onKeyringChange({
                              ...keyring,
                              offsetXMm: parseFloat(e.target.value),
                            })
                          }
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px]">
                          <span className="text-zinc-500">Offset Y</span>
                          <span className="font-mono text-[#F4F4F5] tabular-nums">
                            {keyring.offsetYMm >= 0 ? '+' : ''}
                            {keyring.offsetYMm.toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          className="cf-slider"
                          style={sliderPctStyle(keyring.offsetYMm, -20, 20)}
                          min={-20}
                          max={20}
                          step={0.5}
                          value={keyring.offsetYMm}
                          onPointerDown={onKeyringSliderStart}
                          onTouchStart={onKeyringSliderStart}
                          onPointerUp={onKeyringSliderCommit}
                          onTouchEnd={onKeyringSliderCommit}
                          onKeyUp={onKeyringSliderCommit}
                          onChange={(e) =>
                            onKeyringChange({
                              ...keyring,
                              offsetYMm: parseFloat(e.target.value),
                            })
                          }
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span className="text-zinc-500">Offset Z</span>
                        <span className="font-mono text-[#F4F4F5] tabular-nums">
                          {keyring.offsetZMm >= 0 ? '+' : ''}
                          {keyring.offsetZMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        style={sliderPctStyle(keyring.offsetZMm, -15, 10)}
                        min={-15}
                        max={10}
                        step={0.5}
                        value={keyring.offsetZMm}
                        onPointerDown={onKeyringSliderStart}
                        onTouchStart={onKeyringSliderStart}
                        onPointerUp={onKeyringSliderCommit}
                        onTouchEnd={onKeyringSliderCommit}
                        onKeyUp={onKeyringSliderCommit}
                        onChange={(e) =>
                          onKeyringChange({
                            ...keyring,
                            offsetZMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        {/* 4. Acabado y Tolerancias (colapsada por defecto) */}
        <section>
          <button
            type="button"
            data-testid="accordion-finish"
            aria-expanded={openSections.finish}
            onClick={() => toggleSection('finish')}
            className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-white/[0.02] cursor-pointer"
          >
            <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
              Acabado y Tolerancias
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-200 ${
                openSections.finish ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openSections.finish && (
            <div className="space-y-3.5 px-4 pb-4">
              {/* Swatches circulares según modo activo */}
              <div className="space-y-2">
                <span className="block text-[10px] font-medium text-zinc-500 uppercase tracking-wide">
                  Colores PLA
                </span>

                {mode === 'template' && (
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { key: 'baseColorHex' as const, label: 'Base' },
                      { key: 'primaryCapColorHex' as const, label: 'Tapa' },
                      { key: 'accentColorHex' as const, label: 'Acento' },
                      { key: 'detailColorHex' as const, label: 'Detalle' },
                    ].map((c) => (
                      <label
                        key={c.key}
                        className="flex items-center gap-2 py-0.5 cursor-pointer"
                      >
                        <input
                          type="color"
                          className="cf-color h-5 w-5 shrink-0"
                          value={templateConfig[c.key]}
                          onChange={(e) =>
                            onTemplateConfigChange({
                              ...templateConfig,
                              [c.key]: e.target.value,
                            })
                          }
                        />
                        <div className="min-w-0 leading-tight">
                          <span className="block text-[11px] text-zinc-200">{c.label}</span>
                          <span className="font-mono text-[9.5px] text-zinc-500 uppercase">
                            {templateConfig[c.key]}
                          </span>
                        </div>
                      </label>
                    ))}
                  </div>
                )}

                {mode === 'image25d' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="col-span-2 flex items-center gap-2 py-0.5 cursor-pointer">
                      <input
                        type="color"
                        className="cf-color h-5 w-5 shrink-0"
                        value={imageConfig.baseColorHex}
                        onChange={(e) =>
                          onImageConfigChange({ ...imageConfig, baseColorHex: e.target.value })
                        }
                      />
                      <span className="text-[11px] text-zinc-200">Base</span>
                      <span className="ml-auto font-mono text-[9.5px] text-zinc-500 uppercase">
                        {imageConfig.baseColorHex}
                      </span>
                    </label>
                    {Array.from({ length: imageConfig.levels }).map((_, idx) => (
                      <label key={idx} className="flex items-center gap-2 py-0.5 cursor-pointer">
                        <input
                          type="color"
                          className="cf-color h-5 w-5 shrink-0"
                          value={imageConfig.layerColors[idx]}
                          onChange={(e) => updateLayerColor(idx, e.target.value)}
                        />
                        <div className="min-w-0 leading-tight">
                          <span className="block text-[11px] text-zinc-200">Nivel {idx + 1}</span>
                          <span className="font-mono text-[9.5px] text-zinc-500 uppercase">
                            {imageConfig.layerColors[idx]}
                          </span>
                        </div>
                      </label>
                    ))}
                  </div>
                )}

                {mode === 'mesh3d' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 py-0.5 cursor-pointer">
                      <input
                        type="color"
                        className="cf-color h-5 w-5 shrink-0"
                        value={meshConfig.baseColorHex}
                        onChange={(e) =>
                          onMeshConfigChange({ ...meshConfig, baseColorHex: e.target.value })
                        }
                      />
                      <div className="min-w-0 leading-tight">
                        <span className="block text-[11px] text-zinc-200">Base</span>
                        <span className="font-mono text-[9.5px] text-zinc-500 uppercase">
                          {meshConfig.baseColorHex}
                        </span>
                      </div>
                    </label>
                    <label className="flex items-center gap-2 py-0.5 cursor-pointer">
                      <input
                        type="color"
                        className="cf-color h-5 w-5 shrink-0"
                        value={meshConfig.capColorHex}
                        onChange={(e) =>
                          onMeshConfigChange({ ...meshConfig, capColorHex: e.target.value })
                        }
                      />
                      <div className="min-w-0 leading-tight">
                        <span className="block text-[11px] text-zinc-200">Tapa</span>
                        <span className="font-mono text-[9.5px] text-zinc-500 uppercase">
                          {meshConfig.capColorHex}
                        </span>
                      </div>
                    </label>
                  </div>
                )}
              </div>

              {/* Preset K1 Max y tolerancias */}
              <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block text-[10px] font-medium text-zinc-500 uppercase tracking-wide">
                      Preset K1 Max
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] font-medium text-[#F4F4F5]">
                      {activePresetName}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                      Socket {tolerances.socketSizeMm.toFixed(2)} · Cruz {tolerances.stemCrossWidthMm.toFixed(2)} mm
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="open-tolerances-btn"
                    onClick={onOpenToleranceModal}
                    className="shrink-0 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2 py-1 text-[10px] font-medium text-[#F4F4F5] transition-colors hover:bg-white/[0.09] cursor-pointer"
                  >
                    Ajustar / Presets
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="sidebar-export-tolerance-test"
                  onClick={onExportToleranceTest}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-[#F4F4F5] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-[#FF5C28]" />
                  Test de Tolerancia (~{TOLERANCE_TEST_MINUTES} min)
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}

export default Sidebar;
