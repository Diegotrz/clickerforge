import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Crosshair,
  Download,
  Image as ImageIcon,
  Link2,
  RotateCw,
  Shapes,
  Sliders,
  Sparkles,
  Upload,
} from 'lucide-react';
import { TEMPLATE_CATALOG } from '../generators/templates';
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

function TemplateThumb({ id, colors }: { id: TemplateId; colors: { primary: string; accent: string; detail: string } }) {
  switch (id) {
    case 'kawaii-paw':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9">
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
        <svg viewBox="0 0 48 48" className="h-9 w-9">
          <rect x="4" y="13" width="40" height="22" rx="9" fill={colors.primary} />
          <path d="M13 19h4v4h4v4h-4v4h-4v-4H9v-4h4z" fill={colors.accent} />
          <circle cx="31" cy="27" r="3" fill={colors.detail} />
          <circle cx="36.5" cy="21.5" r="3" fill={colors.accent} />
        </svg>
      );
    case 'soft-heart':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9">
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
        <svg viewBox="0 0 48 48" className="h-9 w-9">
          <circle cx="24" cy="24" r="17" fill={colors.primary} />
          <path d="M7 24a17 17 0 0 1 34 0z" fill={colors.accent} />
          <rect x="6" y="21.5" width="36" height="5" fill="#0f172a" />
          <circle cx="24" cy="24" r="6" fill="#0f172a" />
          <circle cx="24" cy="24" r="3.4" fill={colors.detail} />
        </svg>
      );
    case 'mushroom':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9">
          <rect x="17" y="26" width="14" height="14" rx="4" fill={colors.detail} />
          <path d="M7 27C7 15 14.5 9 24 9s17 6 17 18H7z" fill={colors.primary} />
          <circle cx="17" cy="19" r="3.4" fill={colors.accent} />
          <circle cx="29" cy="17" r="3.8" fill={colors.accent} />
          <circle cx="24" cy="24" r="2.2" fill={colors.accent} />
        </svg>
      );
    case 'custom-initials':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9">
          <rect x="7" y="7" width="34" height="34" rx="9" fill={colors.primary} />
          <rect x="10.5" y="10.5" width="27" height="27" rx="6.5" fill="none" stroke={colors.accent} strokeWidth="2.2" />
          <text
            x="24"
            y="29"
            textAnchor="middle"
            fontSize="14"
            fontWeight="800"
            fill={colors.detail}
            fontFamily="ui-monospace, monospace"
          >
            MX
          </text>
        </svg>
      );
    case 'frosted-donut':
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9">
          <circle cx="24" cy="24" r="17" fill={colors.detail} />
          <circle cx="24" cy="24" r="13.5" fill={colors.primary} />
          <circle cx="24" cy="24" r="5.5" fill="#0f172a" />
          <rect x="14" y="14" width="5" height="2.2" rx="1" transform="rotate(-25 14 14)" fill={colors.accent} />
          <rect x="30" y="16" width="5" height="2.2" rx="1" transform="rotate(30 30 16)" fill="#fde047" />
          <rect x="29" y="31" width="5" height="2.2" rx="1" transform="rotate(-35 29 31)" fill="#7dd3fc" />
          <rect x="14" y="30" width="5" height="2.2" rx="1" transform="rotate(20 14 30)" fill={colors.accent} />
        </svg>
      );
    case 'classic-keycap':
    default:
      return (
        <svg viewBox="0 0 48 48" className="h-9 w-9">
          <rect x="6" y="7" width="36" height="34" rx="7" fill={colors.primary} />
          <rect x="11" y="11" width="26" height="22" rx="4.5" fill={colors.accent} opacity="0.28" stroke={colors.detail} strokeWidth="2" />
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
  { id: 'top', label: 'Arriba' },
  { id: 'left', label: 'Izq.' },
  { id: 'right', label: 'Der.' },
  { id: 'corner', label: 'Esquina' },
  { id: 'crown', label: 'Cabeza ↑Z' },
];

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

  return (
    <aside className="cf-panel flex h-full w-full flex-col border-r lg:w-[356px] lg:shrink-0">
      {/* Selector de 3 modos */}
      <div className="shrink-0 border-b border-slate-800/80 p-3">
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-950/90 p-1 ring-1 ring-slate-800/90">
          {[
            { id: 'template' as const, label: 'Plantillas', icon: Shapes },
            { id: 'image25d' as const, label: 'Imagen 2.5D', icon: ImageIcon },
            { id: 'mesh3d' as const, label: 'STL / GLB', icon: Box },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onModeChange(tab.id)}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/45 shadow-sm'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Contenido scrollable */}
      <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
        {mode === 'template' && (
          <div className="space-y-4">
            {/* Galería de 8 plantillas */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  Catálogo de Plantillas
                </h2>
                <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                  {TEMPLATE_CATALOG.length} diseños
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {TEMPLATE_CATALOG.map((item) => {
                  const selected = templateConfig.templateId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTemplate(item.id)}
                      className={`group flex flex-col items-start gap-1.5 rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                        selected
                          ? 'border-sky-400/70 bg-sky-500/12 shadow-[0_0_0_1px_rgba(56,189,248,0.2)]'
                          : 'border-slate-800 bg-slate-900/60 hover:border-slate-600/80 hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between">
                        <TemplateThumb id={item.id} colors={item.defaultColors} />
                        {selected && (
                          <span className="h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]" />
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-semibold leading-tight text-slate-100">
                          {item.name}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-slate-400">
                          {item.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Opciones específicas de iniciales */}
            {templateConfig.templateId === 'custom-initials' && (
              <div className="cf-card space-y-2.5 rounded-xl p-3">
                <h3 className="text-[11px] font-semibold tracking-wider text-sky-300 uppercase">
                  Iniciales Personalizadas
                </h3>
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <div>
                    <label
                      htmlFor="initials-input"
                      className="mb-1 block text-[11px] text-slate-400"
                    >
                      Texto (máx. 3 caracteres)
                    </label>
                    <input
                      id="initials-input"
                      type="text"
                      maxLength={3}
                      value={templateConfig.initialsText}
                      onChange={(e) => {
                        const sanitized = e.target.value
                          .toUpperCase()
                          .replace(/[^A-Z0-9]/g, '')
                          .slice(0, 3);
                        onTemplateConfigChange({
                          ...templateConfig,
                          initialsText: sanitized,
                        });
                      }}
                      placeholder="MX"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-sm font-bold tracking-widest text-slate-100 focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <span className="mb-1 block text-[11px] text-slate-400">Forma</span>
                    <div className="flex gap-1 rounded-lg bg-slate-950 p-1 ring-1 ring-slate-800">
                      {[
                        { id: 'rounded' as const, label: 'Redonda' },
                        { id: 'shield' as const, label: 'Escudo' },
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
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                            templateConfig.initialsShape === shape.id
                              ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {shape.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Dimensiones */}
            <div className="cf-card space-y-3 rounded-xl p-3">
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Tamaño exterior</span>
                  <span className="font-mono text-sky-300 tabular-nums">
                    {templateConfig.scaleMm.toFixed(1)} mm
                  </span>
                </div>
                <input
                  type="range"
                  className="cf-slider"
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

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Altura de relieve</span>
                  <span className="font-mono text-sky-300 tabular-nums">
                    {templateConfig.reliefHeightMm.toFixed(2)} mm
                  </span>
                </div>
                <input
                  type="range"
                  className="cf-slider"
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

            {/* Colores de filamento */}
            <div className="cf-card rounded-xl p-3">
              <h3 className="mb-2.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                Colores de Filamento PLA
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { key: 'baseColorHex' as const, label: 'Base' },
                  { key: 'primaryCapColorHex' as const, label: 'Tapa' },
                  { key: 'accentColorHex' as const, label: 'Acento' },
                  { key: 'detailColorHex' as const, label: 'Detalle' },
                ].map((c) => (
                  <label
                    key={c.key}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 cursor-pointer hover:border-slate-700"
                  >
                    <div className="min-w-0">
                      <span className="block text-[11px] font-medium text-slate-200">
                        {c.label}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 uppercase">
                        {templateConfig[c.key]}
                      </span>
                    </div>
                    <input
                      type="color"
                      className="cf-color h-6 w-7 shrink-0"
                      value={templateConfig[c.key]}
                      onChange={(e) =>
                        onTemplateConfigChange({
                          ...templateConfig,
                          [c.key]: e.target.value,
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {mode === 'image25d' && (
          <div className="space-y-4">
            {/* Zona de carga PNG/JPG/SVG */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setImageDragActive(true);
              }}
              onDragLeave={() => setImageDragActive(false)}
              onDrop={handleImageDrop}
              className={`rounded-xl border border-dashed p-3.5 text-center transition-colors ${
                imageDragActive
                  ? 'border-sky-400 bg-sky-500/10'
                  : 'border-slate-700 bg-slate-900/50 hover:border-slate-500'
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

              {imagePreviewUrl ? (
                <div className="mb-2.5 flex items-center justify-center">
                  <img
                    src={imagePreviewUrl}
                    alt="Vista previa de imagen cargada"
                    className="h-20 w-20 rounded-lg border border-slate-700 bg-slate-950 object-contain"
                  />
                </div>
              ) : (
                <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300">
                  <Upload className="h-5 w-5" />
                </div>
              )}

              <p className="text-xs font-medium text-slate-200">
                {isDecodingImage
                  ? 'Procesando imagen…'
                  : imageConfig.fileName
                  ? imageConfig.fileName
                  : 'Arrastra PNG, JPG o SVG'}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Convierte luminosidad a relieve multicolor listo para M600
              </p>

              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/20 px-3 py-1.5 text-[11px] font-semibold text-sky-200 ring-1 ring-sky-400/40 transition-colors hover:bg-sky-500/30 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Subir imagen
                </button>
                <button
                  type="button"
                  onClick={onUseSampleImage}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-500 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  Usar patrón demo
                </button>
              </div>
            </div>

            {/* Niveles y umbral */}
            <div className="cf-card space-y-3 rounded-xl p-3">
              <div>
                <span className="mb-1.5 block text-xs text-slate-300">
                  Niveles de color (capas M600)
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {([2, 3, 4] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => onImageConfigChange({ ...imageConfig, levels: lvl })}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        imageConfig.levels === lvl
                          ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/50'
                          : 'bg-slate-950/70 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {lvl} colores
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Umbral de contraste</span>
                  <span className="font-mono text-sky-300 tabular-nums">
                    {imageConfig.thresholdBias >= 0 ? '+' : ''}
                    {imageConfig.thresholdBias.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  className="cf-slider"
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

              <label className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2 cursor-pointer">
                <span className="text-xs text-slate-200">Invertir relieve</span>
                <input
                  type="checkbox"
                  checked={imageConfig.invertRelief}
                  onChange={(e) =>
                    onImageConfigChange({
                      ...imageConfig,
                      invertRelief: e.target.checked,
                    })
                  }
                  className="h-4 w-4 rounded accent-sky-400"
                />
              </label>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Tamaño de tecla</span>
                  <span className="font-mono text-sky-300 tabular-nums">
                    {imageConfig.sizeMm.toFixed(1)} mm
                  </span>
                </div>
                <input
                  type="range"
                  className="cf-slider"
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

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-slate-300">Altura de relieve</span>
                  <span className="font-mono text-sky-300 tabular-nums">
                    {imageConfig.reliefHeightMm.toFixed(2)} mm
                  </span>
                </div>
                <input
                  type="range"
                  className="cf-slider"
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

            {/* Colores por nivel */}
            <div className="cf-card rounded-xl p-3">
              <h3 className="mb-2.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                Colores por Nivel
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <label className="col-span-2 flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 cursor-pointer">
                  <span className="text-[11px] font-medium text-slate-200">Base del socket</span>
                  <input
                    type="color"
                    className="cf-color h-6 w-7"
                    value={imageConfig.baseColorHex}
                    onChange={(e) =>
                      onImageConfigChange({ ...imageConfig, baseColorHex: e.target.value })
                    }
                  />
                </label>
                {Array.from({ length: imageConfig.levels }).map((_, idx) => (
                  <label
                    key={idx}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <span className="block text-[11px] font-medium text-slate-200">
                        Nivel {idx + 1}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 uppercase">
                        {imageConfig.layerColors[idx]}
                      </span>
                    </div>
                    <input
                      type="color"
                      className="cf-color h-6 w-7 shrink-0"
                      value={imageConfig.layerColors[idx]}
                      onChange={(e) => updateLayerColor(idx, e.target.value)}
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {mode === 'mesh3d' && (
          <div className="space-y-4">
            {/* Carga STL/GLB */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setMeshDragActive(true);
              }}
              onDragLeave={() => setMeshDragActive(false)}
              onDrop={handleMeshDrop}
              className={`rounded-xl border border-dashed p-3.5 text-center transition-colors ${
                meshDragActive
                  ? 'border-sky-400 bg-sky-500/10'
                  : 'border-slate-700 bg-slate-900/50 hover:border-slate-500'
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

              <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-300">
                <Box className="h-5 w-5" />
              </div>

              <p className="text-xs font-medium text-slate-200">
                {isLoadingMesh
                  ? 'Cargando malla 3D…'
                  : meshConfig.fileName
                  ? meshConfig.fileName
                  : 'Arrastra .STL, .GLB o .GLTF'}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Adapta figuras externas a socket y vástago MX
              </p>

              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => meshInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/20 px-3 py-1.5 text-[11px] font-semibold text-sky-200 ring-1 ring-sky-400/40 transition-colors hover:bg-sky-500/30 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Subir 3D
                </button>
                <button
                  type="button"
                  onClick={onUseSampleMesh}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-500 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  Usar figura demo
                </button>
              </div>

              {meshSummary && (
                <div className="mt-2.5 flex items-center justify-center gap-2 text-[10px] text-slate-400">
                  <span className="rounded-md bg-slate-950/80 px-2 py-0.5 font-mono text-slate-300 ring-1 ring-slate-800">
                    {meshSummary.triangleCount.toLocaleString('es-GT')} triángulos
                  </span>
                  <span className="rounded-md bg-slate-950/80 px-2 py-0.5 font-mono text-sky-300 ring-1 ring-slate-800">
                    {meshSummary.widthMm.toFixed(1)}×{meshSummary.depthMm.toFixed(1)}×{meshSummary.heightMm.toFixed(1)} mm
                  </span>
                </div>
              )}

              {meshSummary && meshSummary.triangleCount > 80_000 && (
                <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-400/35 bg-amber-400/10 px-2.5 py-1.5 text-left text-[10px] text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span>
                    Malla densa (&gt;80k triángulos, ej. Hunyuan3D). La vista previa corre a 60 FPS en GPU y el corte CSG se procesa en Web Worker al soltar sliders.
                  </span>
                </div>
              )}
            </div>

            {/* Modo de conversión */}
            <div className="cf-card space-y-3 rounded-xl p-3">
              <div>
                <span className="mb-1.5 block text-xs text-slate-300">
                  Modo de adaptación MX
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onMeshConfigCommitImmediate({ ...meshConfig, convertMode: 'split' })
                    }
                    className={`rounded-lg px-2 py-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                      meshConfig.convertMode === 'split'
                        ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/50'
                        : 'bg-slate-950/70 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                    }`}
                  >
                    Cortar en Base + Tapa
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onMeshConfigCommitImmediate({ ...meshConfig, convertMode: 'cap-only' })
                    }
                    className={`rounded-lg px-2 py-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                      meshConfig.convertMode === 'cap-only'
                        ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/50'
                        : 'bg-slate-950/70 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                    }`}
                  >
                    Solo Tapa sobre Base
                  </button>
                </div>
              </div>

              {meshConfig.convertMode === 'split' && (
                <>
                  {/* Selector de estilo de encaje del switch MX */}
                  <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
                    <span className="block text-[11px] font-medium text-slate-200">
                      Estilo de encaje del switch MX
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onMeshConfigCommitImmediate({ ...meshConfig, switchStyle: 'hidden' })
                        }
                        className={`rounded-lg px-2 py-1.5 text-[10px] font-semibold transition-colors cursor-pointer ${
                          meshConfig.switchStyle === 'hidden'
                            ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50'
                            : 'bg-slate-900 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                        }`}
                      >
                        Oculto (al ras)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onMeshConfigCommitImmediate({ ...meshConfig, switchStyle: 'compact' })
                        }
                        className={`rounded-lg px-2 py-1.5 text-[10px] font-semibold transition-colors cursor-pointer ${
                          meshConfig.switchStyle === 'compact'
                            ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/50'
                            : 'bg-slate-900 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                        }`}
                      >
                        Compacto (visible)
                      </button>
                    </div>

                    <div>
                      <div className="mb-0.5 flex items-center justify-between text-[10px]">
                        <span className="text-slate-400">Separación de clic (gap en reposo)</span>
                        <span className="font-mono text-sky-300 tabular-nums">
                          {meshConfig.clickGapMm.toFixed(1)} mm
                        </span>
                      </div>
                      <input
                        type="range"
                        className="cf-slider"
                        min={2.5}
                        max={5.0}
                        step={0.1}
                        value={meshConfig.clickGapMm}
                        onChange={(e) =>
                          onMeshConfigChange({
                            ...meshConfig,
                            clickGapMm: parseFloat(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-300">Plano de corte</span>
                      <span className="font-mono text-amber-300 tabular-nums">
                        {Math.round(meshConfig.cutRatio * 100)}%
                        {meshSummary ? ` · Z ${meshSummary.cutZMm.toFixed(1)} mm` : ''}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="cf-slider cf-slider-amber"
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
                </>
              )}

              {/* Auto-escala al Switch MX + escala manual 25-85 mm */}
              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-xs font-medium text-slate-200">
                    Auto-ajustar tamaño al Switch MX
                  </span>
                  <input
                    type="checkbox"
                    checked={meshConfig.autoScaleToSwitch}
                    onChange={(e) =>
                      onMeshConfigCommitImmediate({
                        ...meshConfig,
                        autoScaleToSwitch: e.target.checked,
                      })
                    }
                    className="h-4 w-4 rounded accent-sky-400"
                  />
                </label>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">
                      {meshConfig.autoScaleToSwitch ? 'Tamaño auto (arrastra para manual)' : 'Escala manual'}
                    </span>
                    <span className="font-mono text-sky-300 tabular-nums">
                      {meshSummary
                        ? `${Math.max(meshSummary.widthMm, meshSummary.depthMm).toFixed(1)} mm`
                        : `${meshConfig.targetSizeMm.toFixed(0)} mm`}
                    </span>
                  </div>
                  <input
                    type="range"
                    className="cf-slider"
                    min={25}
                    max={85}
                    step={1}
                    value={Math.min(
                      85,
                      Math.max(
                        25,
                        Math.round(
                          meshConfig.autoScaleToSwitch && meshSummary
                            ? Math.max(meshSummary.widthMm, meshSummary.depthMm)
                            : meshConfig.targetSizeMm,
                        ),
                      ),
                    )}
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
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>
                      Sección:{' '}
                      <span className="font-mono text-slate-200">
                        {meshSummary.sectionWidthMm.toFixed(1)}×{meshSummary.sectionDepthMm.toFixed(1)} mm
                      </span>
                    </span>
                    <span
                      className={
                        meshSummary.meetsSwitchRequirements
                          ? 'text-emerald-400 font-medium'
                          : 'text-amber-300 font-medium'
                      }
                    >
                      {meshSummary.meetsSwitchRequirements ? '✓ Cubre MX' : '⚠ Ajustado'}
                    </span>
                  </div>
                )}
              </div>

              {/* Desplazamiento fino del switch X/Y */}
              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-slate-200">
                    <Crosshair className="h-3 w-3 text-sky-400" />
                    Desplazamiento Switch X / Y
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
                    className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 ring-1 ring-slate-700 hover:text-sky-300 cursor-pointer"
                  >
                    Centrar
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10px]">
                      <span className="text-slate-400">Eje X</span>
                      <span className="font-mono text-sky-300 tabular-nums">
                        {meshConfig.switchOffsetXMm >= 0 ? '+' : ''}
                        {meshConfig.switchOffsetXMm.toFixed(1)} mm
                      </span>
                    </div>
                    <input
                      type="range"
                      className="cf-slider"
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
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10px]">
                      <span className="text-slate-400">Eje Y</span>
                      <span className="font-mono text-sky-300 tabular-nums">
                        {meshConfig.switchOffsetYMm >= 0 ? '+' : ''}
                        {meshConfig.switchOffsetYMm.toFixed(1)} mm
                      </span>
                    </div>
                    <input
                      type="range"
                      className="cf-slider"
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

              {/* Rotación rápida 90° en X / Y / Z + slider fino Z */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1 text-slate-300">
                    <RotateCw className="h-3 w-3 text-slate-400" />
                    Orientación 3D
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
                    className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 ring-1 ring-slate-700 hover:text-sky-300 cursor-pointer"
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
                    className="rounded-lg border border-slate-700 bg-slate-900 py-1.5 text-[10px] font-semibold text-slate-200 hover:border-sky-400/50 hover:text-sky-200 cursor-pointer"
                  >
                    +90° X ({meshConfig.rotateXDeg}°)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onMeshConfigCommitImmediate({
                        ...meshConfig,
                        rotateYDeg: (meshConfig.rotateYDeg + 90) % 360,
                      })
                    }
                    className="rounded-lg border border-slate-700 bg-slate-900 py-1.5 text-[10px] font-semibold text-slate-200 hover:border-sky-400/50 hover:text-sky-200 cursor-pointer"
                  >
                    +90° Y ({meshConfig.rotateYDeg}°)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onMeshConfigCommitImmediate({
                        ...meshConfig,
                        rotateZDeg: (meshConfig.rotateZDeg + 90) % 360,
                      })
                    }
                    className="rounded-lg border border-slate-700 bg-slate-900 py-1.5 text-[10px] font-semibold text-slate-200 hover:border-sky-400/50 hover:text-sky-200 cursor-pointer"
                  >
                    +90° Z ({meshConfig.rotateZDeg}°)
                  </button>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[10px]">
                    <span className="text-slate-400">Rotación Z fina</span>
                    <span className="font-mono text-sky-300 tabular-nums">
                      {meshConfig.rotateZDeg}°
                    </span>
                  </div>
                  <input
                    type="range"
                    className="cf-slider"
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

              <label className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2 cursor-pointer">
                <span className="text-xs text-slate-200">Convertir Y-up → Z-up</span>
                <input
                  type="checkbox"
                  checked={meshConfig.yUpToZUp}
                  onChange={(e) =>
                    onMeshConfigCommitImmediate({
                      ...meshConfig,
                      yUpToZUp: e.target.checked,
                    })
                  }
                  className="h-4 w-4 rounded accent-sky-400"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2 cursor-pointer">
                <div>
                  <span className="block text-xs text-slate-200">Agregar pedestal de refuerzo</span>
                  <span className="block text-[10px] text-slate-500">
                    Desactivado = conserva silueta original
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={meshConfig.addReinforcementPedestal}
                  onChange={(e) =>
                    onMeshConfigCommitImmediate({
                      ...meshConfig,
                      addReinforcementPedestal: e.target.checked,
                    })
                  }
                  className="h-4 w-4 rounded accent-sky-400"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 cursor-pointer">
                  <span className="text-[11px] font-medium text-slate-200">Base</span>
                  <input
                    type="color"
                    className="cf-color h-6 w-7"
                    value={meshConfig.baseColorHex}
                    onChange={(e) =>
                      onMeshConfigChange({ ...meshConfig, baseColorHex: e.target.value })
                    }
                  />
                </label>
                <label className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 cursor-pointer">
                  <span className="text-[11px] font-medium text-slate-200">Tapa</span>
                  <input
                    type="color"
                    className="cf-color h-6 w-7"
                    value={meshConfig.capColorHex}
                    onChange={(e) =>
                      onMeshConfigChange({ ...meshConfig, capColorHex: e.target.value })
                    }
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* Sección fija: Argolla de Llavero */}
        <section className="cf-card space-y-2.5 rounded-xl p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Link2 className="h-3.5 w-3.5 text-sky-400" />
              <h3 className="text-xs font-semibold text-slate-100">Argolla de Llavero</h3>
            </div>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={keyring.enabled}
                onChange={(e) => onKeyringCommitImmediate({ ...keyring, enabled: e.target.checked })}
                className="h-3.5 w-3.5 rounded accent-sky-400"
              />
              {keyring.enabled ? 'Activa' : 'Oculta'}
            </label>
          </div>

          {keyring.enabled && (
            <div className="space-y-2.5 pt-1">
              <div className="grid grid-cols-5 gap-1">
                {KEYRING_POSITIONS.map((pos) => (
                  <button
                    key={pos.id}
                    type="button"
                    onClick={() => onKeyringCommitImmediate({ ...keyring, position: pos.id })}
                    className={`rounded-md py-1 text-[9.5px] font-semibold transition-colors cursor-pointer ${
                      keyring.position === pos.id
                        ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/45'
                        : 'bg-slate-950/70 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>

              {keyring.position === 'crown' && (
                <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-[10px] leading-snug text-amber-200">
                  Aro toroidal fundido en la coronilla. Sugerencia: aplica una gota de pegamento en la cruceta (+) al colgar de la cabeza.
                </p>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="mb-1 flex justify-between text-[10px]">
                    <span className="text-slate-400">Ø interior</span>
                    <span className="font-mono text-sky-300 tabular-nums">
                      {keyring.innerDiameterMm.toFixed(1)} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    className="cf-slider"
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
                <div>
                  <div className="mb-1 flex justify-between text-[10px]">
                    <span className="text-slate-400">
                      {keyring.position === 'crown' ? 'Grosor tubo' : 'Grosor pared'}
                    </span>
                    <span className="font-mono text-sky-300 tabular-nums">
                      {keyring.wallThicknessMm.toFixed(1)} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    className="cf-slider"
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

              {/* Ajuste fino de posición y orientación del aro (GPU 60 FPS) */}
              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-medium text-slate-300">
                    Ajuste manual del aro
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        onKeyringCommitImmediate({
                          ...keyring,
                          rotateZDeg: Math.round(keyring.rotateZDeg) % 180 === 0 ? 90 : 0,
                        })
                      }
                      className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 ring-1 ring-sky-400/40 hover:bg-sky-500/15 cursor-pointer"
                      title="Alternar orientación del aro (frente 0° / perfil 90°)"
                    >
                      {Math.round(keyring.rotateZDeg) % 180 === 0 ? '0° Frente' : '90° Perfil'}
                    </button>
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
                      className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 ring-1 ring-slate-700 hover:text-sky-300 cursor-pointer"
                    >
                      Centrar
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10px]">
                      <span className="text-slate-400">Offset X</span>
                      <span className="font-mono text-sky-300 tabular-nums">
                        {keyring.offsetXMm >= 0 ? '+' : ''}
                        {keyring.offsetXMm.toFixed(1)} mm
                      </span>
                    </div>
                    <input
                      type="range"
                      className="cf-slider"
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
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10px]">
                      <span className="text-slate-400">Offset Y</span>
                      <span className="font-mono text-sky-300 tabular-nums">
                        {keyring.offsetYMm >= 0 ? '+' : ''}
                        {keyring.offsetYMm.toFixed(1)} mm
                      </span>
                    </div>
                    <input
                      type="range"
                      className="cf-slider"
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

                <div>
                  <div className="mb-0.5 flex justify-between text-[10px]">
                    <span className="text-slate-400">Altura Z (hundir / subir)</span>
                    <span className="font-mono text-amber-300 tabular-nums">
                      {keyring.offsetZMm >= 0 ? '+' : ''}
                      {keyring.offsetZMm.toFixed(1)} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    className="cf-slider cf-slider-amber"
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
            </div>
          )}
        </section>

        {/* Tarjeta compacta: Tolerancias MX */}
        <section className="cf-card rounded-xl border-sky-400/20 bg-gradient-to-br from-sky-500/[0.06] to-slate-900/75 p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5 text-sky-400" />
                <h3 className="text-xs font-semibold text-slate-100">Tolerancias MX</h3>
              </div>
              <p className="mt-0.5 text-[10px] text-slate-400 line-clamp-1">
                {activePresetName}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenToleranceModal}
              className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-2 py-1 text-[10px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/25 cursor-pointer"
            >
              Ajustar / Presets
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            <div className="rounded-lg bg-slate-950/70 px-2 py-1.5 ring-1 ring-slate-800/80">
              <span className="block text-[10px] text-slate-500">Socket MX</span>
              <span className="font-mono text-xs font-semibold text-sky-300 tabular-nums">
                {tolerances.socketSizeMm.toFixed(2)} mm
              </span>
            </div>
            <div className="rounded-lg bg-slate-950/70 px-2 py-1.5 ring-1 ring-slate-800/80">
              <span className="block text-[10px] text-slate-500">Cruz (+) ancho</span>
              <span className="font-mono text-xs font-semibold text-sky-300 tabular-nums">
                {tolerances.stemCrossWidthMm.toFixed(2)} mm
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onExportToleranceTest}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/12 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-400/20 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Test de Tolerancia (8 min)
          </button>
        </section>
      </div>
    </aside>
  );
}

export default Sidebar;
