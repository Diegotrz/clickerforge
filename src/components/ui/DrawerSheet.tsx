import { type ReactNode, useEffect } from 'react';
import { X } from 'lucide-react';

export interface DrawerSheetProps {
  open: boolean;
  onClose: () => void;
  side: 'left' | 'right';
  title: string;
  /** Desktop width utility, e.g. "md:w-[320px]" or "md:w-[288px]". */
  desktopWidthClass?: string;
  /** When true on desktop (>=768px), panel sizes to content up to max-h instead of stretching to bottom-3. */
  adaptiveDesktopHeight?: boolean;
  testId?: string;
  children: ReactNode;
}

export function DrawerSheet({
  open,
  onClose,
  side,
  title,
  desktopWidthClass = 'md:w-[320px]',
  adaptiveDesktopHeight = false,
  testId,
  children,
}: DrawerSheetProps) {
  // On mobile (< 768px), allow closing the bottom sheet with Escape
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (typeof window !== 'undefined' && window.innerWidth >= 768) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const sideClass =
    side === 'left'
      ? 'md:left-3 md:right-auto'
      : 'md:right-3 md:left-auto';

  const desktopVerticalClass = adaptiveDesktopHeight
    ? 'md:top-[72px] md:bottom-auto md:h-auto md:max-h-[calc(100vh-84px)]'
    : 'md:top-[72px] md:bottom-3 md:h-auto md:max-h-[calc(100vh-84px)]';

  return (
    <>
      {/* Mobile backdrop scrim (no blur to keep 60 FPS WebGL canvas crisp above sheet) */}
      <div
        className="fixed inset-0 z-40 bg-black/60 md:hidden"
        onClick={onClose}
        aria-hidden="true"
        data-testid={testId ? `${testId}-backdrop` : undefined}
      />

      <aside
        data-testid={testId}
        aria-label={title}
        className={`cf-glass-shell cf-sheet-in fixed inset-x-2 bottom-2 z-50 flex h-[68vh] max-h-[72vh] flex-col overflow-hidden rounded-2xl md:inset-x-auto md:z-20 md:animate-none ${sideClass} ${desktopWidthClass} ${desktopVerticalClass}`}
      >
        {/* Mobile bottom-sheet grab handle & explicit close header */}
        <div className="flex shrink-0 flex-col border-b border-white/[0.08] px-4 pt-2 pb-2.5 md:hidden">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold tracking-wider text-ink uppercase">
              {title}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Cerrar ${title}`}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-white/[0.08] hover:text-ink cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
      </aside>
    </>
  );
}

export default DrawerSheet;
