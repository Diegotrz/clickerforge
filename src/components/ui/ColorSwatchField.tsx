import { useId } from 'react';

export interface PlaFilamentPreset {
  name: string;
  hex: string;
}

export const PLA_FILAMENT_PRESETS: readonly PlaFilamentPreset[] = [
  { name: 'Blanco Mate', hex: '#F4F4F5' },
  { name: 'Negro Mate', hex: '#18181B' },
  { name: 'Morado', hex: '#8B5CF6' },
  { name: 'Azul', hex: '#2563EB' },
  { name: 'Rojo', hex: '#E11D48' },
  { name: 'Amarillo', hex: '#FACC15' },
  { name: 'Naranja', hex: '#FF5C28' },
] as const;

export interface ColorSwatchFieldProps {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  showPresets?: boolean;
  presets?: readonly PlaFilamentPreset[];
  testId?: string;
  className?: string;
}

export function ColorSwatchField({
  label,
  value,
  onChange,
  showPresets = true,
  presets = PLA_FILAMENT_PRESETS,
  testId,
  className = '',
}: ColorSwatchFieldProps) {
  const inputId = useId();
  const normalizedValue = value.trim().toLowerCase();

  return (
    <div className={`space-y-2 py-1 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="flex min-w-0 items-center gap-2.5 cursor-pointer"
        >
          <span
            className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-1 ring-white/25 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.55)]"
            style={{ backgroundColor: value }}
          >
            <input
              id={inputId}
              data-testid={testId}
              type="color"
              aria-label={`Color PLA para ${label}`}
              className="cf-color absolute inset-0 h-full w-full opacity-0 cursor-pointer"
              value={value}
              onChange={(e) => onChange(e.target.value)}
            />
          </span>
          <span className="truncate text-xs font-medium text-ink">{label}</span>
        </label>

        <span className="shrink-0 font-mono text-[11px] uppercase text-ink-secondary tabular-nums">
          {value}
        </span>
      </div>

      {showPresets && (
        <div
          className="flex items-center gap-1.5 pl-8"
          role="group"
          aria-label={`Filamentos PLA rápidos para ${label}`}
        >
          {presets.map((preset) => {
            const isSelected = normalizedValue === preset.hex.toLowerCase();
            return (
              <button
                key={preset.name}
                type="button"
                onClick={() => onChange(preset.hex)}
                title={`${preset.name} (${preset.hex})`}
                aria-label={`${label}: ${preset.name}`}
                aria-pressed={isSelected}
                className={`h-4 w-4 rounded-full transition-transform hover:scale-115 cursor-pointer ${
                  isSelected
                    ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface-solid scale-110'
                    : 'ring-1 ring-white/25 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.45)]'
                }`}
                style={{ backgroundColor: preset.hex }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

export default ColorSwatchField;
