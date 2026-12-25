import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { ColorLayerSpec } from '../types/clicker';

export interface ColorPauseGuideProps {
  colorLayers: ColorLayerSpec[];
  layerHeightMm: number;
}

export function ColorPauseGuide({ colorLayers, layerHeightMm }: ColorPauseGuideProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const sortedLayers = useMemo(
    () => [...colorLayers].sort((a, b) => a.zStartMm - b.zStartMm),
    [colorLayers]
  );

  const totalHeightMm = useMemo(() => {
    if (sortedLayers.length === 0) return 0;
    let maxEnd = 0.2;
    for (const layer of sortedLayers) {
      if (layer.zEndMm > maxEnd) maxEnd = layer.zEndMm;
    }
    return maxEnd;
  }, [sortedLayers]);

  const pauseCount = Math.max(0, sortedLayers.length - 1);

  const buildSummaryText = () => {
    const lines: string[] = [
      `ClickerForge · Guía de Pausas M600 (OrcaSlicer)`,
      `Altura de capa: ${layerHeightMm.toFixed(2)} mm | Altura total tapa: ${totalHeightMm.toFixed(2)} mm`,
      `Cambios de filamento requeridos: ${pauseCount}`,
      ``,
    ];
    sortedLayers.forEach((layer, idx) => {
      const prefix =
        idx === 0
          ? `[Inicio · Capa 1]`
          : `[Pausa M600 · Capa ${layer.pauseLayerNumber}]`;
      lines.push(
        `${prefix} ${layer.label} (${layer.colorHex.toUpperCase()}) · ${layer.zStartMm.toFixed(2)}–${layer.zEndMm.toFixed(2)} mm`
      );
    });
    return lines.join('\n');
  };

  const handleCopy = async () => {
    const text = buildSummaryText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1800);
  };

  // Estado colapsado en una sola línea cuando hay 0 o 1 color
  if (sortedLayers.length <= 1) {
    const singleLayer = sortedLayers[0];
    return (
      <section
        data-testid="color-pause-guide"
        data-collapsed="true"
        className="flex items-center justify-between gap-2 py-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          {singleLayer && (
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/25"
              style={{ backgroundColor: singleLayer.colorHex }}
            />
          )}
          <span className="truncate text-[11px] font-medium text-ink-secondary">
            M600 · 1 color · sin pausas
          </span>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-ink-secondary tabular-nums">
          {layerHeightMm.toFixed(2)} mm
        </span>
      </section>
    );
  }

  return (
    <section
      data-testid="color-pause-guide"
      data-collapsed="false"
      className="space-y-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-[11px] font-semibold tracking-wider text-ink uppercase">
            Pausas M600
          </h2>
          <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
            {sortedLayers.length} col · {layerHeightMm.toFixed(2)} mm
          </span>
        </div>

        <button
          type="button"
          data-testid="copy-m600-btn"
          onClick={handleCopy}
          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
            copied
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'text-ink-secondary hover:bg-white/[0.06] hover:text-ink'
          }`}
          title="Copiar lista de capas M600 para OrcaSlicer"
          aria-label="Copiar pausas M600"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3" />
              Copiado
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copiar
            </>
          )}
        </button>
      </div>

      <div className="flex gap-2.5">
        {/* Barra vertical proporcional alineada de Capa 1 (arriba) a Capa N (abajo) */}
        <div
          className="flex w-1.5 shrink-0 flex-col overflow-hidden rounded-full bg-white/[0.06]"
          aria-label="Pila visual proporcional de capas de filamento"
        >
          {sortedLayers.map((layer) => {
            const thickness = Math.max(0.15, layer.zEndMm - layer.zStartMm);
            return (
              <div
                key={`${layer.layerIndex}-${layer.zStartMm}`}
                className="w-full transition-all"
                style={{
                  flexGrow: thickness,
                  flexBasis: 0,
                  minHeight: '8px',
                  backgroundColor: layer.colorHex,
                }}
                title={`${layer.label}: ${layer.zStartMm.toFixed(2)}–${layer.zEndMm.toFixed(2)} mm`}
              />
            );
          })}
        </div>

        {/* Lista con divisores hairline */}
        <ol className="flex-1 divide-y divide-white/[0.06]">
          {sortedLayers.map((layer, idx) => {
            const isPause = idx > 0;
            return (
              <li
                key={`${layer.layerIndex}-${layer.label}-${layer.zStartMm}`}
                className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/25"
                    style={{ backgroundColor: layer.colorHex }}
                  />
                  <div className="min-w-0">
                    <span className="block truncate text-[11px] font-medium text-ink">
                      {layer.label}
                    </span>
                    <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                      {layer.zStartMm.toFixed(2)}–{layer.zEndMm.toFixed(2)} mm
                    </span>
                  </div>
                </div>

                {isPause ? (
                  <span className="shrink-0 rounded-md bg-accent/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-accent ring-1 ring-accent/35 tabular-nums">
                    Capa {layer.pauseLayerNumber}
                  </span>
                ) : (
                  <span className="shrink-0 font-mono text-[11px] text-ink-secondary tabular-nums">
                    Capa 1
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      <p className="text-[11px] leading-snug text-ink-secondary">
        OrcaSlicer: clic derecho en cada <span className="font-medium text-ink">Capa N</span> → Añadir pausa M600.
      </p>
    </section>
  );
}

export default ColorPauseGuide;
