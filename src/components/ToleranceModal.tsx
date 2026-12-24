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
    description: 'Ajusta el encaje del switch en la base (recomendado 13.90–14.60 mm).',
    min: 13.9,
    max: 14.6,
    step: 0.01,
    group: 'socket',
  },
  {
    key: 'plateThicknessMm',
    label: 'Grosor del labio MX',
    description: 'Espesor donde traban las pestañas laterales del switch azul.',
    min: 1.1,
    max: 2.0,
    step: 0.05,
    group: 'socket',
  },
  {
    key: 'innerCavityDepthMm',
    label: 'Cámara inferior',
    description: 'Profundidad libre para cuerpo y pines metálicos del switch.',
    min: 7.0,
    max: 12.5,
    step: 0.1,
    group: 'socket',
  },
  {
    key: 'stemCrossLengthMm',
    label: 'Largo cruz (+)',
    description: 'Longitud de cada brazo de la cavidad del vástago en la tapa.',
    min: 3.85,
    max: 4.5,
    step: 0.01,
    group: 'stem',
  },
  {
    key: 'stemCrossWidthMm',
    label: 'Ancho cruz (+)',
    description: 'Ajusta qué tan firme abraza la tapa el vástago del switch.',
    min: 1.1,
    max: 1.65,
    step: 0.01,
    group: 'stem',
  },
  {
    key: 'stemOuterDiameterMm',
    label: 'Diámetro exterior vástago',
    description: 'Grosor del cilindro protector alrededor de la cruz (+).',
    min: 5.0,
    max: 6.4,
    step: 0.05,
    group: 'stem',
  },
  {
    key: 'stemDepthMm',
    label: 'Profundidad vástago',
    description: 'Largo interno de la ranura en cruz (+) dentro de la tapa.',
    min: 3.2,
    max: 4.8,
    step: 0.05,
    group: 'stem',
  },
  {
    key: 'capTravelClearanceMm',
    label: 'Holgura de recorrido',
    description: 'Margen vertical para un click limpio sin rozar el cuerpo.',
    min: 0.8,
    max: 3.5,
    step: 0.05,
    group: 'print',
  },
  {
    key: 'layerHeightMm',
    label: 'Altura de capa OrcaSlicer',
    description: 'Usada para calcular el número exacto de cada pausa M600.',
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
    <div className="space-y-2.5">
      <h3 className="text-[11px] font-semibold tracking-wider text-sky-300 uppercase">
        {title}
      </h3>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {TOLERANCE_FIELDS.filter((f) => f.group === group).map((field) => (
          <div
            key={field.key}
            className="rounded-lg border border-slate-800 bg-slate-900/75 p-2.5"
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <label
                htmlFor={`tol-${field.key}`}
                className="text-xs font-medium text-slate-200"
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
                  className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-right font-mono text-xs text-sky-300 focus:border-sky-400 focus:outline-none tabular-nums"
                />
                <span className="text-[10px] text-slate-500">mm</span>
              </div>
            </div>
            <input
              type="range"
              className="cf-slider"
              min={field.min}
              max={field.max}
              step={field.step}
              value={tolerances[field.key]}
              onChange={(e) => updateField(field.key, parseFloat(e.target.value))}
            />
            <p className="mt-1 text-[10px] leading-snug text-slate-400">
              {field.description}
            </p>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tolerance-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0d1424] shadow-2xl shadow-black/70">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/30">
              <Sliders className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2
                id="tolerance-modal-title"
                className="text-sm font-semibold text-slate-100 sm:text-base"
              >
                Tolerancias MX & Presets Creality K1 Max
              </h2>
              <p className="text-xs text-slate-400">
                Base estimada: <span className="font-mono text-slate-200">{baseHeightMm.toFixed(2)} mm</span> ·
                Tapa base: <span className="font-mono text-slate-200">{capHeightMm.toFixed(2)} mm</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            aria-label="Cerrar modal de tolerancias"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Presets bar */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Presets guardados en este navegador
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onTolerancesChange({ ...DEFAULT_TOLERANCES })}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-500 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restaurar defaults
                </button>
                <button
                  type="button"
                  onClick={() => setShowSaveForm((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-500/25 cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  Guardar preset
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {presets.map((preset) => {
                const isActive = preset.id === activePresetId;
                return (
                  <div
                    key={preset.id}
                    className={`group flex items-center rounded-lg border transition-colors ${
                      isActive
                        ? 'border-sky-400/70 bg-sky-500/15 text-sky-200'
                        : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPreset(preset)}
                      className="px-3 py-1.5 text-left text-xs font-medium cursor-pointer"
                      title={preset.description}
                    >
                      <span>{preset.name}</span>
                      <span className="ml-2 font-mono text-[10px] opacity-70 tabular-nums">
                        {preset.tolerances.socketSizeMm.toFixed(2)}/{preset.tolerances.stemCrossWidthMm.toFixed(2)}
                      </span>
                    </button>
                    {!preset.isBuiltin && (
                      <button
                        type="button"
                        onClick={() => onDeletePreset(preset.id)}
                        className="border-l border-slate-700/70 px-2 py-1.5 text-slate-400 transition-colors hover:text-rose-400 cursor-pointer"
                        title={`Eliminar preset "${preset.name}"`}
                        aria-label={`Eliminar preset ${preset.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {activePreset && (
              <p className="mt-2 text-[11px] text-slate-400">{activePreset.description}</p>
            )}

            {showSaveForm && (
              <form
                onSubmit={handleSavePreset}
                className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-sky-500/30 bg-slate-950/80 p-3 sm:grid-cols-[1fr_1fr_auto]"
              >
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Nombre (ej. PLA Silk · Temu Lote B)"
                  maxLength={48}
                  required
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
                <input
                  type="text"
                  value={newPresetDesc}
                  onChange={(e) => setNewPresetDesc(e.target.value)}
                  placeholder="Nota breve opcional"
                  maxLength={80}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer"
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/70 px-5 py-3.5">
          <button
            type="button"
            onClick={onExportToleranceTest}
            className="inline-flex items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-400/15 px-4 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-400/25 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Exportar Test de Tolerancia (8 min)
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-sky-500 px-5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer"
          >
            Aplicar y cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

export default ToleranceModal;
