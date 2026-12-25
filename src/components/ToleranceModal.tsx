import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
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
import {
  TOLERANCE_LIMITS,
  clampTolerances,
  getBaseHeightMm,
  getCapBaseHeightMm,
} from '../cad/mxLayout';
import { TOLERANCE_TEST_MINUTES } from '../cad/printMetrics';
import { SliderField } from './ui';

export {
  TOLERANCE_PRESETS_STORAGE_KEY,
  loadTolerancePresets,
  saveTolerancePresets,
} from '../utils/tolerancePresets';

interface ToleranceFieldDef {
  key: keyof SwitchTolerances;
  label: string;
  description: string;
  step: number;
  group: 'socket' | 'stem' | 'print';
}

const TOLERANCE_FIELDS: ToleranceFieldDef[] = [
  {
    key: 'socketSizeMm',
    label: 'Lado socket MX',
    description: 'Encaje del switch en la base (13.90–14.60 mm).',
    step: 0.01,
    group: 'socket',
  },
  {
    key: 'plateThicknessMm',
    label: 'Grosor labio MX',
    description: 'Espesor donde traban las pestañas laterales.',
    step: 0.05,
    group: 'socket',
  },
  {
    key: 'innerCavityDepthMm',
    label: 'Cámara inferior',
    description: 'Profundidad libre para cuerpo y pines.',
    step: 0.1,
    group: 'socket',
  },
  {
    key: 'stemCrossLengthMm',
    label: 'Largo cruz (+)',
    description: 'Longitud de cada brazo de la cavidad.',
    step: 0.01,
    group: 'stem',
  },
  {
    key: 'stemCrossWidthMm',
    label: 'Ancho cruz (+)',
    description: 'Firmeza de agarre sobre el vástago MX.',
    step: 0.01,
    group: 'stem',
  },
  {
    key: 'stemOuterDiameterMm',
    label: 'Ø exterior vástago',
    description: 'Cilindro protector alrededor de la cruz (+).',
    step: 0.05,
    group: 'stem',
  },
  {
    key: 'stemDepthMm',
    label: 'Profundidad vástago',
    description: 'Largo interno de la ranura en cruz (+).',
    step: 0.05,
    group: 'stem',
  },
  {
    key: 'capTravelClearanceMm',
    label: 'Holgura recorrido',
    description: 'Margen vertical para click limpio.',
    step: 0.05,
    group: 'print',
  },
  {
    key: 'layerHeightMm',
    label: 'Altura capa OrcaSlicer',
    description: 'Calcula el número exacto de cada pausa M600.',
    step: 0.04,
    group: 'print',
  },
];

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getClientRects().length > 0
  );
}

function tolerancesEqual(a: SwitchTolerances, b: SwitchTolerances): boolean {
  return (Object.keys(TOLERANCE_LIMITS) as Array<keyof SwitchTolerances>).every(
    (key) => Math.abs(a[key] - b[key]) < 1e-6
  );
}

interface ToleranceSchematicProps {
  draft: SwitchTolerances;
  activeField: keyof SwitchTolerances | null;
  onSelectField: (key: keyof SwitchTolerances) => void;
}

const ToleranceSchematic = memo(function ToleranceSchematic({
  draft,
  activeField,
  onSelectField,
}: ToleranceSchematicProps) {
  const accent = '#FF5C28';
  const dim = '#A1A1AA';
  const dimMuted = 'rgba(255,255,255,0.28)';

  const is = (key: keyof SwitchTolerances) => activeField === key;
  const strokeOf = (key: keyof SwitchTolerances) => (is(key) ? accent : dim);
  const weightOf = (key: keyof SwitchTolerances) => (is(key) ? 1.8 : 1);

  return (
    <div
      data-testid="tolerance-schematic"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
    >
      {/* Blueprint 1: Socket MX (Base) */}
      <div className="rounded-xl border border-white/[0.08] bg-canvas/70 px-3 pt-2.5 pb-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
            Base · Socket MX (corte)
          </span>
          <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
            {draft.socketSizeMm.toFixed(2)} mm
          </span>
        </div>

        <svg
          viewBox="0 0 320 160"
          className="h-auto w-full select-none"
          role="img"
          aria-label="Esquema acotado del socket MX en la base"
        >
          {/* Base cross-section solid */}
          <path
            d="M 68 34 H 108 V 50 H 92 V 126 H 228 V 50 H 212 V 34 H 252 V 144 H 68 Z"
            fill="rgba(255,255,255,0.06)"
            stroke="rgba(244,244,245,0.45)"
            strokeWidth="1.2"
          />

          {/* Subtle Cherry MX switch ghost outline */}
          <path
            d="M 110 28 H 210 V 50 H 216 V 98 H 104 V 50 H 110 Z M 156 98 V 116 H 164 V 98"
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {/* Highlight overlays for active dimension */}
          {is('plateThicknessMm') && (
            <>
              <rect x="68" y="34" width="40" height="16" fill="rgba(255,92,40,0.26)" />
              <rect x="212" y="34" width="40" height="16" fill="rgba(255,92,40,0.26)" />
            </>
          )}
          {is('innerCavityDepthMm') && (
            <rect x="92" y="50" width="136" height="76" fill="rgba(255,92,40,0.14)" />
          )}
          {is('socketSizeMm') && (
            <>
              <line x1="108" y1="34" x2="108" y2="50" stroke={accent} strokeWidth="2.4" />
              <line x1="212" y1="34" x2="212" y2="50" stroke={accent} strokeWidth="2.4" />
            </>
          )}

          {/* Contextual slicer layer height lines */}
          {is('layerHeightMm') && (
            <g stroke={accent} strokeWidth="0.9" opacity="0.85">
              {[58, 68, 78, 88, 98, 108, 118].map((y) => (
                <line key={y} x1="70" y1={y} x2="90" y2={y} />
              ))}
              <text
                x="160"
                y="156"
                textAnchor="middle"
                fill={accent}
                fontSize="10"
                fontFamily="var(--font-mono)"
                fontWeight="600"
              >
                Capa Δz {draft.layerHeightMm.toFixed(2)} mm
              </text>
            </g>
          )}

          {/* Contextual travel clearance indicator */}
          {is('capTravelClearanceMm') && (
            <g>
              <line
                x1="68"
                y1="24"
                x2="252"
                y2="24"
                stroke={accent}
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <line x1="260" y1="24" x2="260" y2="34" stroke={accent} strokeWidth="1.6" />
              <text
                x="266"
                y="32"
                fill={accent}
                fontSize="10"
                fontFamily="var(--font-mono)"
                fontWeight="600"
              >
                +{draft.capTravelClearanceMm.toFixed(2)}
              </text>
            </g>
          )}

          {/* Dimension: socketSizeMm */}
          <g
            className="cursor-pointer"
            onClick={() => onSelectField('socketSizeMm')}
          >
            <line x1="108" y1="30" x2="108" y2="14" stroke={is('socketSizeMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="212" y1="30" x2="212" y2="14" stroke={is('socketSizeMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="108" y1="18" x2="212" y2="18" stroke={strokeOf('socketSizeMm')} strokeWidth={weightOf('socketSizeMm')} />
            <line x1="108" y1="15" x2="108" y2="21" stroke={strokeOf('socketSizeMm')} strokeWidth={weightOf('socketSizeMm')} />
            <line x1="212" y1="15" x2="212" y2="21" stroke={strokeOf('socketSizeMm')} strokeWidth={weightOf('socketSizeMm')} />
            <text
              x="160"
              y="12"
              textAnchor="middle"
              fill={strokeOf('socketSizeMm')}
              fontSize="10.5"
              fontFamily="var(--font-mono)"
              fontWeight={is('socketSizeMm') ? '600' : '500'}
            >
              {draft.socketSizeMm.toFixed(2)} mm
            </text>
          </g>

          {/* Dimension: plateThicknessMm */}
          <g
            className="cursor-pointer"
            onClick={() => onSelectField('plateThicknessMm')}
          >
            <line x1="64" y1="34" x2="48" y2="34" stroke={is('plateThicknessMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="64" y1="50" x2="48" y2="50" stroke={is('plateThicknessMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="52" y1="34" x2="52" y2="50" stroke={strokeOf('plateThicknessMm')} strokeWidth={weightOf('plateThicknessMm')} />
            <text
              x="44"
              y="45"
              textAnchor="end"
              fill={strokeOf('plateThicknessMm')}
              fontSize="10.5"
              fontFamily="var(--font-mono)"
              fontWeight={is('plateThicknessMm') ? '600' : '500'}
            >
              {draft.plateThicknessMm.toFixed(2)}
            </text>
          </g>

          {/* Dimension: innerCavityDepthMm */}
          <g
            className="cursor-pointer"
            onClick={() => onSelectField('innerCavityDepthMm')}
          >
            <line x1="232" y1="50" x2="270" y2="50" stroke={is('innerCavityDepthMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="232" y1="126" x2="270" y2="126" stroke={is('innerCavityDepthMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="264" y1="50" x2="264" y2="126" stroke={strokeOf('innerCavityDepthMm')} strokeWidth={weightOf('innerCavityDepthMm')} />
            <line x1="261" y1="50" x2="267" y2="50" stroke={strokeOf('innerCavityDepthMm')} strokeWidth={weightOf('innerCavityDepthMm')} />
            <line x1="261" y1="126" x2="267" y2="126" stroke={strokeOf('innerCavityDepthMm')} strokeWidth={weightOf('innerCavityDepthMm')} />
            <text
              x="272"
              y="86"
              textAnchor="start"
              fill={strokeOf('innerCavityDepthMm')}
              fontSize="10.5"
              fontFamily="var(--font-mono)"
              fontWeight={is('innerCavityDepthMm') ? '600' : '500'}
            >
              {draft.innerCavityDepthMm.toFixed(1)}
            </text>
            <text
              x="272"
              y="98"
              textAnchor="start"
              fill={strokeOf('innerCavityDepthMm')}
              fontSize="9.5"
              fontFamily="var(--font-mono)"
            >
              mm
            </text>
          </g>
        </svg>
      </div>

      {/* Blueprint 2: Vástago en Cruz (+) (Tapa) */}
      <div className="rounded-xl border border-white/[0.08] bg-canvas/70 px-3 pt-2.5 pb-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
            Tapa · Vástago (+)
          </span>
          <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
            {draft.stemCrossLengthMm.toFixed(2)}×{draft.stemCrossWidthMm.toFixed(2)}
          </span>
        </div>

        <svg
          viewBox="0 0 320 160"
          className="h-auto w-full select-none"
          role="img"
          aria-label="Esquema acotado del vástago en cruz de la tapa"
        >
          {/* Left half: Bottom view of cylindrical stem + cross cavity */}
          <circle
            cx="104"
            cy="84"
            r="38"
            fill={is('stemOuterDiameterMm') ? 'rgba(255,92,40,0.14)' : 'rgba(255,255,255,0.06)'}
            stroke={is('stemOuterDiameterMm') ? accent : 'rgba(244,244,245,0.45)'}
            strokeWidth={is('stemOuterDiameterMm') ? '1.8' : '1.2'}
          />
          <path
            d="M 97 56 H 111 V 77 H 132 V 91 H 111 V 112 H 97 V 91 H 76 V 77 H 97 Z"
            fill={
              is('stemCrossLengthMm') || is('stemCrossWidthMm')
                ? 'rgba(255,92,40,0.22)'
                : '#0B0C0F'
            }
            stroke={
              is('stemCrossLengthMm') || is('stemCrossWidthMm')
                ? accent
                : 'rgba(244,244,245,0.55)'
            }
            strokeWidth={is('stemCrossLengthMm') || is('stemCrossWidthMm') ? '1.6' : '1.1'}
          />

          {/* Dimension: stemOuterDiameterMm */}
          <g
            className="cursor-pointer"
            onClick={() => onSelectField('stemOuterDiameterMm')}
          >
            <line x1="66" y1="78" x2="66" y2="16" stroke={is('stemOuterDiameterMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="142" y1="78" x2="142" y2="16" stroke={is('stemOuterDiameterMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="66" y1="20" x2="142" y2="20" stroke={strokeOf('stemOuterDiameterMm')} strokeWidth={weightOf('stemOuterDiameterMm')} />
            <line x1="66" y1="17" x2="66" y2="23" stroke={strokeOf('stemOuterDiameterMm')} strokeWidth={weightOf('stemOuterDiameterMm')} />
            <line x1="142" y1="17" x2="142" y2="23" stroke={strokeOf('stemOuterDiameterMm')} strokeWidth={weightOf('stemOuterDiameterMm')} />
            <text
              x="104"
              y="13"
              textAnchor="middle"
              fill={strokeOf('stemOuterDiameterMm')}
              fontSize="10.5"
              fontFamily="var(--font-mono)"
              fontWeight={is('stemOuterDiameterMm') ? '600' : '500'}
            >
              Ø {draft.stemOuterDiameterMm.toFixed(2)} mm
            </text>
          </g>

          {/* Dimension: stemCrossLengthMm */}
          <g
            className="cursor-pointer"
            onClick={() => onSelectField('stemCrossLengthMm')}
          >
            <line x1="76" y1="94" x2="76" y2="142" stroke={is('stemCrossLengthMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="132" y1="94" x2="132" y2="142" stroke={is('stemCrossLengthMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="76" y1="138" x2="132" y2="138" stroke={strokeOf('stemCrossLengthMm')} strokeWidth={weightOf('stemCrossLengthMm')} />
            <line x1="76" y1="135" x2="76" y2="141" stroke={strokeOf('stemCrossLengthMm')} strokeWidth={weightOf('stemCrossLengthMm')} />
            <line x1="132" y1="135" x2="132" y2="141" stroke={strokeOf('stemCrossLengthMm')} strokeWidth={weightOf('stemCrossLengthMm')} />
            <text
              x="104"
              y="153"
              textAnchor="middle"
              fill={strokeOf('stemCrossLengthMm')}
              fontSize="10.5"
              fontFamily="var(--font-mono)"
              fontWeight={is('stemCrossLengthMm') ? '600' : '500'}
            >
              {draft.stemCrossLengthMm.toFixed(2)} mm
            </text>
          </g>

          {/* Dimension: stemCrossWidthMm */}
          <g
            className="cursor-pointer"
            onClick={() => onSelectField('stemCrossWidthMm')}
          >
            <line x1="74" y1="77" x2="46" y2="77" stroke={is('stemCrossWidthMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="74" y1="91" x2="46" y2="91" stroke={is('stemCrossWidthMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="50" y1="77" x2="50" y2="91" stroke={strokeOf('stemCrossWidthMm')} strokeWidth={weightOf('stemCrossWidthMm')} />
            <text
              x="43"
              y="88"
              textAnchor="end"
              fill={strokeOf('stemCrossWidthMm')}
              fontSize="10.5"
              fontFamily="var(--font-mono)"
              fontWeight={is('stemCrossWidthMm') ? '600' : '500'}
            >
              {draft.stemCrossWidthMm.toFixed(2)}
            </text>
          </g>

          {/* Separator between bottom view and side cut */}
          <line
            x1="172"
            y1="24"
            x2="172"
            y2="144"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {/* Right half: Side section of cap roof + hollowed stem */}
          <path
            d="M 190 34 H 264 V 52 H 247 V 126 H 234 V 66 H 220 V 126 H 207 V 52 H 190 Z"
            fill="rgba(255,255,255,0.06)"
            stroke="rgba(244,244,245,0.45)"
            strokeWidth="1.2"
          />
          {is('stemDepthMm') && (
            <rect x="220" y="66" width="14" height="60" fill="rgba(255,92,40,0.24)" />
          )}

          {/* Dimension: stemDepthMm */}
          <g
            className="cursor-pointer"
            onClick={() => onSelectField('stemDepthMm')}
          >
            <line x1="238" y1="66" x2="270" y2="66" stroke={is('stemDepthMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="250" y1="126" x2="270" y2="126" stroke={is('stemDepthMm') ? accent : dimMuted} strokeWidth="0.9" />
            <line x1="264" y1="66" x2="264" y2="126" stroke={strokeOf('stemDepthMm')} strokeWidth={weightOf('stemDepthMm')} />
            <line x1="261" y1="66" x2="267" y2="66" stroke={strokeOf('stemDepthMm')} strokeWidth={weightOf('stemDepthMm')} />
            <line x1="261" y1="126" x2="267" y2="126" stroke={strokeOf('stemDepthMm')} strokeWidth={weightOf('stemDepthMm')} />
            <text
              x="272"
              y="94"
              textAnchor="start"
              fill={strokeOf('stemDepthMm')}
              fontSize="10.5"
              fontFamily="var(--font-mono)"
              fontWeight={is('stemDepthMm') ? '600' : '500'}
            >
              {draft.stemDepthMm.toFixed(2)}
            </text>
            <text
              x="272"
              y="106"
              textAnchor="start"
              fill={strokeOf('stemDepthMm')}
              fontSize="9.5"
              fontFamily="var(--font-mono)"
            >
              mm
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
});

export interface ToleranceModalProps {
  open: boolean;
  onClose: () => void;
  tolerances: SwitchTolerances;
  presets: TolerancePreset[];
  activePresetId: string;
  onSelectPreset: (preset: TolerancePreset) => void;
  onTolerancesChange: (next: SwitchTolerances) => void;
  onSaveNewPreset: (name: string, description: string, tolerances: SwitchTolerances) => string | void;
  onDeletePreset: (id: string) => void;
  onExportToleranceTest: (tolerances?: SwitchTolerances) => void;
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
  const [draftTolerances, setDraftTolerances] = useState<SwitchTolerances>(() => ({
    ...tolerances,
  }));
  const [draftPresetId, setDraftPresetId] = useState<string>(() => activePresetId);
  const [activeField, setActiveField] = useState<keyof SwitchTolerances | null>(null);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetDesc, setNewPresetDesc] = useState('');
  const [showSaveForm, setShowSaveForm] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(open);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Sync draft state when opening the modal (without clobbering edits if presets update)
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraftTolerances({ ...tolerances });
      setDraftPresetId(activePresetId);
      setShowSaveForm(false);
      setActiveField(null);
    }
    wasOpenRef.current = open;
  }, [open, tolerances, activePresetId]);

  // Focus trap (Tab / Shift+Tab), Escape close, and focus restoration on close/unmount
  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const frameId = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = getFocusableElements(dialog);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialog.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;

      const focusables = getFocusableElements(dialog);
      if (focusables.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('keydown', handleKeyDown);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  const isDirty = useMemo(
    () => !tolerancesEqual(draftTolerances, tolerances) || draftPresetId !== activePresetId,
    [draftTolerances, tolerances, draftPresetId, activePresetId]
  );

  const handleSelectFieldFromSchematic = useCallback((key: keyof SwitchTolerances) => {
    setActiveField(key);
    const el = document.getElementById(`tol-${key}`);
    el?.focus();
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  if (!open) return null;

  const activePreset = presets.find((p) => p.id === draftPresetId);
  const printed = clampTolerances(draftTolerances);
  const baseHeightMm = getBaseHeightMm(printed);
  const capHeightMm = getCapBaseHeightMm(printed);

  const updateField = (key: keyof SwitchTolerances, value: number) => {
    if (!Number.isFinite(value)) return;
    setDraftTolerances((prev) => ({
      ...prev,
      [key]: Number(value.toFixed(3)),
    }));
    setDraftPresetId('custom-unsaved');
  };

  const handleBlurField = (key: keyof SwitchTolerances) => {
    const [min, max] = TOLERANCE_LIMITS[key];
    setDraftTolerances((prev) => {
      const clamped = Math.min(max, Math.max(min, prev[key]));
      if (clamped === prev[key]) return prev;
      return { ...prev, [key]: Number(clamped.toFixed(3)) };
    });
  };

  const handleSelectPresetDraft = (preset: TolerancePreset) => {
    setDraftPresetId(preset.id);
    setDraftTolerances({ ...preset.tolerances });
  };

  const handleResetDefaults = () => {
    setDraftPresetId(DEFAULT_TOLERANCE_PRESET.id);
    setDraftTolerances({ ...DEFAULT_TOLERANCES });
  };

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const createdId = onSaveNewPreset(
      trimmed,
      newPresetDesc.trim() || 'Preset personalizado de taller K1 Max.',
      draftTolerances
    );
    if (typeof createdId === 'string') {
      setDraftPresetId(createdId);
    }
    setNewPresetName('');
    setNewPresetDesc('');
    setShowSaveForm(false);
  };

  const handleDeletePresetDraft = (id: string) => {
    onDeletePreset(id);
    if (draftPresetId === id) {
      setDraftPresetId('custom-unsaved');
    }
  };

  const handleApply = () => {
    const matchedPreset = presets.find(
      (p) => p.id === draftPresetId && tolerancesEqual(p.tolerances, draftTolerances)
    );
    if (matchedPreset) {
      onSelectPreset(matchedPreset);
    } else {
      onTolerancesChange(clampTolerances(draftTolerances));
    }
    onClose();
  };

  const renderGroup = (group: ToleranceFieldDef['group'], title: string) => (
    <div className="space-y-3 border-t border-white/[0.08] pt-4">
      <h3 className="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
        {title}
      </h3>
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        {TOLERANCE_FIELDS.filter((f) => f.group === group).map((field) => {
          const [min, max] = TOLERANCE_LIMITS[field.key];
          const highlighted = activeField === field.key;
          return (
            <div
              key={field.key}
              onMouseEnter={() => setActiveField(field.key)}
              onMouseLeave={() =>
                setActiveField((cur) => (cur === field.key ? null : cur))
              }
              onFocusCapture={() => setActiveField(field.key)}
              onBlurCapture={() =>
                setActiveField((cur) => (cur === field.key ? null : cur))
              }
              className={`rounded-lg px-2 py-1.5 -mx-2 transition-colors ${
                highlighted ? 'bg-white/[0.04]' : ''
              }`}
            >
              <SliderField
                id={`tol-${field.key}`}
                label={field.label}
                ariaLabel={field.label}
                helperText={field.description}
                min={min}
                max={max}
                step={field.step}
                value={draftTolerances[field.key]}
                onChange={(val) => updateField(field.key, val)}
                compact
                rightSlot={
                  <div className="flex items-center gap-1">
                    <input
                      id={`tol-num-${field.key}`}
                      type="number"
                      aria-label={`${field.label} en milímetros`}
                      min={min}
                      max={max}
                      step={field.step}
                      value={draftTolerances[field.key]}
                      onChange={(e) => updateField(field.key, parseFloat(e.target.value))}
                      onBlur={() => handleBlurField(field.key)}
                      className="w-16 rounded-md border border-white/[0.12] bg-white/[0.04] px-1.5 py-0.5 text-right font-mono text-[11px] text-ink tabular-nums focus:border-accent"
                    />
                    <span className="font-mono text-[11px] text-ink-secondary">mm</span>
                  </div>
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tolerance-modal-title"
      data-testid="tolerance-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="cf-glass-shell cf-pill-in flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
              <Sliders className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="tolerance-modal-title"
                  className="text-sm font-semibold text-ink"
                >
                  Tolerancias MX · Presets K1 Max
                </h2>
                {isDirty && (
                  <span className="rounded-md bg-accent/15 px-1.5 py-0.5 text-[11px] font-medium text-accent ring-1 ring-accent/35">
                    Sin aplicar
                  </span>
                )}
              </div>
              <p className="font-mono text-[11px] text-ink-secondary tabular-nums">
                Base {baseHeightMm.toFixed(2)} mm · Tapa {capHeightMm.toFixed(2)} mm
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-white/[0.08] hover:text-ink cursor-pointer"
            aria-label="Cerrar modal de tolerancias"
            data-testid="close-tolerance-modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="cf-scroll flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Interactive CAD Dimensioned Schematic */}
          <ToleranceSchematic
            draft={printed}
            activeField={activeField}
            onSelectField={handleSelectFieldFromSchematic}
          />

          {/* Presets */}
          <div className="space-y-3 border-t border-white/[0.08] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold tracking-wider text-ink-secondary uppercase">
                Presets guardados
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetDefaults}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-white/[0.08] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Defaults
                </button>
                <button
                  type="button"
                  onClick={() => setShowSaveForm((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-accent/22 cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  Nuevo preset
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => {
                const isActive = preset.id === draftPresetId;
                return (
                  <div
                    key={preset.id}
                    className={`flex items-center rounded-lg border transition-colors ${
                      isActive
                        ? 'cf-glass-pill-active border-accent/60 text-ink'
                        : 'border-white/[0.08] bg-white/[0.03] text-ink-secondary hover:bg-white/[0.06] hover:text-ink'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectPresetDraft(preset)}
                      className="px-2.5 py-1.5 text-left text-[11px] font-medium cursor-pointer"
                      title={preset.description}
                    >
                      <span>{preset.name}</span>
                      <span className="ml-2 font-mono text-[11px] text-ink-secondary tabular-nums">
                        {preset.tolerances.socketSizeMm.toFixed(2)}/{preset.tolerances.stemCrossWidthMm.toFixed(2)}
                      </span>
                    </button>
                    {!preset.isBuiltin && (
                      <button
                        type="button"
                        onClick={() => handleDeletePresetDraft(preset.id)}
                        className="border-l border-white/[0.08] px-2 py-1.5 text-ink-secondary transition-colors hover:text-rose-400 cursor-pointer"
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
              <p className="text-[11px] text-ink-secondary">{activePreset.description}</p>
            )}

            {showSaveForm && (
              <form
                onSubmit={handleSavePreset}
                className="grid grid-cols-1 gap-2 border-t border-white/[0.08] pt-3 sm:grid-cols-[1fr_1fr_auto]"
              >
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Nombre (ej. PLA Silk · Lote B)"
                  aria-label="Nombre del nuevo preset"
                  maxLength={48}
                  required
                  className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-secondary focus:border-accent"
                />
                <input
                  type="text"
                  value={newPresetDesc}
                  onChange={(e) => setNewPresetDesc(e.target.value)}
                  placeholder="Nota opcional"
                  aria-label="Descripción opcional del preset"
                  maxLength={80}
                  className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-secondary focus:border-accent"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover cursor-pointer"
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] px-5 py-3.5">
          <button
            type="button"
            data-testid="modal-export-tolerance-test"
            onClick={() => onExportToleranceTest(printed)}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:bg-white/[0.08] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-accent" />
            Exportar Test de Tolerancia (~{TOLERANCE_TEST_MINUTES} min)
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="cancel-tolerance-modal"
              onClick={onClose}
              className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:bg-white/[0.08] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              data-testid="apply-tolerance-modal"
              onClick={handleApply}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              Aplicar cambios
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ToleranceModal;
