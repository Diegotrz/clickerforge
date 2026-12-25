import { type CSSProperties, type ReactNode, useId } from 'react';

export function sliderPctStyle(value: number, min: number, max: number): CSSProperties {
  const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return { '--slider-pct': `${pct.toFixed(1)}%` } as CSSProperties;
}

export interface SliderFieldProps {
  /** Visible text label above the slider track. */
  label?: string;
  /** Accessible name when no visible label is rendered or to override it. */
  ariaLabel?: string;
  /** Formatted monospace value displayed on the right of the header row. */
  valueDisplay?: ReactNode;
  /** Optional custom right slot (e.g. synchronized numeric input). */
  rightSlot?: ReactNode;
  /** Optional helper caption rendered below the slider track. */
  helperText?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  id?: string;
  testId?: string;
  className?: string;
  compact?: boolean;
  /** Continuous change handler while dragging or stepping via keyboard. */
  onChange: (value: number) => void;
  /** Optional pointer/touch drag start hook for 60 FPS GPU live previews. */
  onDragStart?: () => void;
  /** Optional commit hook fired on pointerup / touchend / keyup for Web Worker CSG builds. */
  onCommit?: (value: number) => void;
}

export function SliderField({
  label,
  ariaLabel,
  valueDisplay,
  rightSlot,
  helperText,
  value,
  min,
  max,
  step = 1,
  disabled = false,
  id,
  testId,
  className = '',
  compact = false,
  onChange,
  onDragStart,
  onCommit,
}: SliderFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const computedAriaLabel = ariaLabel ?? label ?? 'Ajuste de rango';

  const handleCommit = (rawValue: string) => {
    if (!onCommit) return;
    const parsed = parseFloat(rawValue);
    onCommit(Number.isFinite(parsed) ? parsed : value);
  };

  return (
    <div className={`${compact ? 'space-y-1' : 'space-y-1.5'} ${className}`}>
      {(label || valueDisplay !== undefined || rightSlot) && (
        <div className="flex items-center justify-between gap-2">
          {label ? (
            <label
              htmlFor={inputId}
              className={`${compact ? 'text-[11px]' : 'text-xs'} font-medium text-ink-secondary`}
            >
              {label}
            </label>
          ) : (
            <span />
          )}
          {rightSlot ?? (
            valueDisplay !== undefined && (
              <span
                className={`font-mono ${compact ? 'text-[11px]' : 'text-xs'} font-medium text-ink tabular-nums`}
              >
                {valueDisplay}
              </span>
            )
          )}
        </div>
      )}

      <input
        id={inputId}
        type="range"
        data-testid={testId}
        aria-label={computedAriaLabel}
        className="cf-slider block"
        style={sliderPctStyle(value, min, max)}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onPointerDown={onDragStart}
        onTouchStart={onDragStart}
        onPointerUp={(e) => handleCommit(e.currentTarget.value)}
        onTouchEnd={(e) => handleCommit(e.currentTarget.value)}
        onKeyUp={(e) => handleCommit(e.currentTarget.value)}
        onChange={(e) => {
          const parsed = parseFloat(e.target.value);
          if (Number.isFinite(parsed)) onChange(parsed);
        }}
      />

      {helperText && (
        <p className="text-[11px] leading-snug text-ink-secondary">{helperText}</p>
      )}
    </div>
  );
}

export default SliderField;
