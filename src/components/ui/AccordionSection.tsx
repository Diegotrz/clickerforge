import { type ReactNode, useId } from 'react';
import { ChevronDown } from 'lucide-react';

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  testId?: string;
}

export function ToggleSwitch({ checked, onChange, ariaLabel, testId }: ToggleSwitchProps) {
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

export interface AccordionSectionProps {
  title: string;
  open: boolean;
  onToggle: () => void;
  testId?: string;
  /** Optional inline control (e.g. ToggleSwitch) placed before the right-aligned chevron. */
  headerAction?: ReactNode;
  /** Optional status pill next to the section title. */
  badge?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function AccordionSection({
  title,
  open,
  onToggle,
  testId,
  headerAction,
  badge,
  children,
  className = '',
}: AccordionSectionProps) {
  const panelId = useId();

  return (
    <section className={`border-b border-white/[0.08] last:border-b-0 ${className}`}>
      <div className="flex w-full items-center gap-2 px-4 py-3 transition-colors hover:bg-white/[0.03]">
        <button
          type="button"
          data-testid={testId}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left cursor-pointer"
        >
          <span
            className={`truncate text-[11px] font-semibold tracking-wider uppercase transition-colors ${
              open ? 'text-ink' : 'text-ink-secondary'
            }`}
          >
            {title}
          </span>
          {badge}
        </button>

        {headerAction && <div className="shrink-0">{headerAction}</div>}

        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={onToggle}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-secondary transition-colors hover:text-ink cursor-pointer"
        >
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-200 ${
              open ? 'rotate-180 text-ink' : ''
            }`}
          />
        </button>
      </div>

      {open && (
        <div id={panelId} className="space-y-4 px-4 pb-4">
          {children}
        </div>
      )}
    </section>
  );
}

export default AccordionSection;
