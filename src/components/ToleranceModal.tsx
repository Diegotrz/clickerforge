import { useEffect, useState } from 'react';
import {
  Download,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_TOLERANCES,
  DEFAULT_TOLERANCE_PRESET,
  type SwitchTolerances,
  type TolerancePreset,
} from '../types/clicker';

export const TOLERANCE_PRESETS_STORAGE_KEY = 'clickerforge_tolerance_presets_v1';

export function loadTolerancePresets(): TolerancePreset[] {
  try {
    const raw = localStorage.getItem(TOLERANCE_PRESETS_STORAGE_KEY);
    if (!raw) return [{ ...DEFAULT_TOLERANCE_PRESET, tolerances: { ...DEFAULT_TOLERANCES } }];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [{ ...DEFAULT_TOLERANCE_PRESET, tolerances: { ...DEFAULT_TOLERANCES } }];
    }
    const custom = parsed.filter(
      (item): item is TolerancePreset =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as TolerancePreset).id === 'string' &&
        typeof (item as TolerancePreset).name === 'string' &&
        Boolean((item as TolerancePreset).tolerances) &&
        (item as TolerancePreset).id !== DEFAULT_TOLERANCE_PRESET.id
    );
    return [
      { ...DEFAULT_TOLERANCE_PRESET, tolerances: { ...DEFAULT_TOLERANCES } },
      ...custom.map((preset) => ({
        ...preset,
        isBuiltin: false,
        tolerances: { ...DEFAULT_TOLERANCES, ...preset.tolerances },
      })),
    ];
  } catch {
    return [{ ...DEFAULT_TOLERANCE_PRESET, tolerances: { ...DEFAULT_TOLERANCES } }];
  }
}

export function saveTolerancePresets(presets: TolerancePreset[]): void {
  try {
    const customOnly = presets.filter((p) => !p.isBuiltin && p.id !== DEFAULT_TOLERANCE_PRESET.id);
    localStorage.setItem(TOLERANCE_PRESETS_STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

function sliderPctStyle(value: number, min: number, max: number): React.CSSProperties {
  const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return { '--slider-pct': `${pct.toFixed(1)}%` } as React.CSSProperties;
}

interface ToleranceFieldDef {
  key: keyof SwitchTolerances;
  label: string;
  description: string;
  min: number;
  max: number;
  step: number;
  group: 'socket' | 'stem' | 'print';
}

const TOLERANCE_FIELDS: ToleranceFieldDef[] = [
  {
    key: 'socketSizeMm',
    label: 'Lado socket MX',
    description: 'Encaje del switch en la base (13.90–14.60 mm).',
    min: 13.9,
    max: 14.6,
    step: 0.01,
    group: 'socket',
  },
  {
    key: 'plateThicknessMm',
    label: 'Grosor labio MX',
    description: 'Espesor donde traban las pestañas laterales.',
    min: 1.1,
    max: 2.0,
    step: 0.05,
    group: 'socket',
  },
  {
    key: 'innerCavityDepthMm',
    label: 'Cámara inferior',
    description: 'Profundidad libre para cuerpo y pines.',
    min: 7.0,
    max: 12.5,
    step: 0.1,
    group: 'socket',
  },
  {
    key: 'stemCrossLengthMm',
    label: 'Largo cruz (+)',
    description: 'Longitud de cada brazo de la cavidad.',
    min: 3.85,
    max: 4.5,
    step: 0.01,
    group: 'stem',
  },
  {
    key: 'stemCrossWidthMm',
    label: 'Ancho cruz (+)',
    description: 'Firmeza de agarre sobre el vástago MX.',
    min: 1.1,
    max: 1.65,
    step: 0.01,
    group: 'stem',
  },
  {
    key: 'stemOuterDiameterMm',
    label: 'Ø exterior vástago',
    description: 'Cilindro protector alrededor de la cruz (+).',
    min: 5.0,
    max: 6.4,
    step: 0.05,
    group: 'stem',
  },
  {
    key: 'stemDepthMm',
    label: 'Profundidad vástago',
    description: 'Largo interno de la ranura en cruz (+).',
    min: 3.2,
    max: 4.8,
    step: 0.05,
    group: 'stem',
  },
  {
    key: 'capTravelClearanceMm',
    label: 'Holgura recorrido',
    description: 'Margen vertical para click limpio.',
    min: 0.8,
    max: 3.5,
    step: 0.05,
    group: 'print',
  },
  {
    key: 'layerHeightMm',
    label: 'Altura capa OrcaSlicer',
    description: 'Calcula el número exacto de cada pausa M600.',
    min: 0.08,
    max: 0.32,
    step: 0.04,
    group: 'print',
  },
];

export interface ToleranceModalProps {
  open: boolean;
  onClose: () => void;
  tolerances: SwitchTolerances;
  presets: TolerancePreset[];
  activePresetId: string;
  onSelectPreset: (preset: TolerancePreset) => void;
  onTolerancesChange: (next: SwitchTolerances) => void;
  onSaveNewPreset: (name: string, description: string, tolerances: SwitchTolerances) => void;
  onDeletePreset: (id: string) => void;
  onExportToleranceTest: () => void;
}

export function ToleranceModal({
  open,
  onClose,
  tolerances,
  presets,
  activePresetId,
  onSelectPreset,
  onTolerancesChange,
  onSaveNewPreset,
  onDeletePreset,
  onExportToleranceTest,
}: ToleranceModalProps) {
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetDesc, setNewPresetDesc] = useState('');
  const [showSaveForm, setShowSaveForm] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const activePreset = presets.find((p) => p.id === activePresetId);
  const baseHeightMm = 1.6 + tolerances.innerCavityDepthMm + tolerances.plateThicknessMm;
  const capHeightMm = tolerances.stemDepthMm + tolerances.capTravelClearanceMm + 2.2;

  const updateField = (key: keyof SwitchTolerances, value: number) => {
    if (!Number.isFinite(value)) return;
    onTolerancesChange({
      ...tolerances,
      [key]: Number(value.toFixed(3)),
    });
  };

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    onSaveNewPreset(
      trimmed,
      newPresetDesc.trim() || 'Preset personalizado de taller K1 Max.',
      tolerances
    );
    setNewPresetName('');
    setNewPresetDesc('');
    setShowSaveForm(false);
  };

  const renderGroup = (group: ToleranceFieldDef['group'], title: string) => (
    <div className="space-y-3 border-t border-white/[0.06] pt-4">
      <h3 className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
        {title}
      </h3>
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        {TOLERANCE_FIELDS.filter((f) => f.group === group).map((field) => (
          <div key={field.key} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`tol-${field.key}`}
                className="text-xs font-medium text-[#F4F4F5]"
              >
                {field.label}
              </label>
              <div className="flex items-center gap-1">
                <input
                  id={`tol-${field.key}`}
                  type="number"
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  value={tolerances[field.key]}
                  onChange={(e) => updateField(field.key, parseFloat(e.target.value))}
                  className="w-16 rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-right font-mono text-[11px] text-[#F4F4F5] focus:border-[#FF5C28] focus:outline-none tabular-nums"
                />
                <span className="font-mono text-[10px] text-zinc-500">mm</span>
              </div>
            </div>
            <input
              type="range"
              className="cf-slider"
              style={sliderPctStyle(tolerances[field.key], field.min, field.max)}
              min={field.min}
              max={field.max}
              step={field.step}
              value={tolerances[field.key]}
              onChange={(e) => updateField(field.key, parseFloat(e.target.value))}
            />
            <p className="text-[10px] leading-snug text-zinc-500">
              {field.description}
            </p>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0D10]/75 p-3 backdrop-blur-md sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tolerance-modal-title"
      data-testid="tolerance-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#141519]/96 shadow-2xl shadow-black/70">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF5C28]/15 text-[#FF5C28]">
              <Sliders className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="tolerance-modal-title"
                className="text-sm font-semibold text-[#F4F4F5]"
              >
                Tolerancias MX · Presets K1 Max
              </h2>
              <p className="font-mono text-[11px] text-zinc-500 tabular-nums">
                Base {baseHeightMm.toFixed(2)} mm · Tapa {capHeightMm.toFixed(2)} mm
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-[#F4F4F5] cursor-pointer"
            aria-label="Cerrar modal de tolerancias"
            data-testid="close-tolerance-modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Presets */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                Presets guardados
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onTolerancesChange({ ...DEFAULT_TOLERANCES })}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-[#F4F4F5] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Defaults
                </button>
                <button
                  type="button"
                  onClick={() => setShowSaveForm((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#FF5C28]/40 bg-[#FF5C28]/12 px-2.5 py-1 text-[11px] font-medium text-[#FF5C28] transition-colors hover:bg-[#FF5C28]/20 cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  Nuevo preset
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => {
                const isActive = preset.id === activePresetId;
                return (
                  <div
                    key={preset.id}
                    className={`flex items-center rounded-lg border transition-colors ${
                      isActive
                        ? 'border-[#FF5C28]/60 bg-[#FF5C28]/12 text-[#F4F4F5]'
                        : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPreset(preset)}
                      className="px-2.5 py-1.5 text-left text-[11px] font-medium cursor-pointer"
                      title={preset.description}
                    >
                      <span>{preset.name}</span>
                      <span className="ml-2 font-mono text-[10px] text-zinc-400 tabular-nums">
                        {preset.tolerances.socketSizeMm.toFixed(2)}/{preset.tolerances.stemCrossWidthMm.toFixed(2)}
                      </span>
                    </button>
                    {!preset.isBuiltin && (
                      <button
                        type="button"
                        onClick={() => onDeletePreset(preset.id)}
                        className="border-l border-white/[0.08] px-2 py-1.5 text-zinc-500 transition-colors hover:text-rose-400 cursor-pointer"
                        title={`Eliminar preset "${preset.name}"`}
                        aria-label={`Eliminar preset ${preset.name}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {activePreset && (
              <p className="text-[11px] text-zinc-500">{activePreset.description}</p>
            )}

            {showSaveForm && (
              <form
                onSubmit={handleSavePreset}
                className="grid grid-cols-1 gap-2 border-t border-white/[0.06] pt-3 sm:grid-cols-[1fr_1fr_auto]"
              >
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Nombre (ej. PLA Silk · Lote B)"
                  maxLength={48}
                  required
                  className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs text-[#F4F4F5] placeholder:text-zinc-500 focus:border-[#FF5C28] focus:outline-none"
                />
                <input
                  type="text"
                  value={newPresetDesc}
                  onChange={(e) => setNewPresetDesc(e.target.value)}
                  placeholder="Nota opcional"
                  maxLength={80}
                  className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs text-[#F4F4F5] placeholder:text-zinc-500 focus:border-[#FF5C28] focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FF5C28] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#FF6F42] cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  Guardar
                </button>
              </form>
            )}
          </div>

          {renderGroup('socket', 'Socket MX (Base)')}
          {renderGroup('stem', 'Vástago en Cruz (+) (Tapa)')}
          {renderGroup('print', 'Recorrido e Impresión OrcaSlicer')}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-3.5">
          <button
            type="button"
            data-testid="modal-export-tolerance-test"
            onClick={onExportToleranceTest}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-white/[0.08] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#FF5C28]" />
            Exportar Test de Tolerancia (8 min)
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#FF5C28] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#FF6F42] cursor-pointer"
          >
            Aplicar y cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

export default ToleranceModal;
