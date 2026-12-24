import { useState } from 'react';
import { Check, Copy, Layers, PauseCircle } from 'lucide-react';
import type { ColorLayerSpec } from '../types/clicker';

export interface ColorPauseGuideProps {
  colorLayers: ColorLayerSpec[];
  layerHeightMm: number;
}

export function ColorPauseGuide({ colorLayers, layerHeightMm }: ColorPauseGuideProps) {
  const [copied, setCopied] = useState(false);

  const sortedLayers = [...colorLayers].sort((a, b) => a.zStartMm - b.zStartMm);
  const totalHeightMm =
    sortedLayers.length > 0 ? Math.max(...sortedLayers.map((l) => l.zEndMm), 0.2) : 0;
  const pauseCount = Math.max(0, sortedLayers.length - 1);

  const buildSummaryText = () => {
    const lines: string[] = [
      `ClickerForge 3D · Guía de Pausas M600 (OrcaSlicer)`,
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
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section className="cf-card rounded-xl p-3.5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/30">
            <Layers className="h-3.5 w-3.5" />
          </div>
          <div>
            <h2 className="text-xs font-semibold tracking-wide text-slate-100 uppercase">
              Guía de Pausas M600
            </h2>
            <p className="text-[11px] text-slate-400 tabular-nums">
              {sortedLayers.length} {sortedLayers.length === 1 ? 'color' : 'colores'} · capa{' '}
              {layerHeightMm.toFixed(2)} mm
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          disabled={sortedLayers.length === 0}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            copied
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:border-amber-400/50 hover:text-amber-200'
          }`}
          title="Copiar lista de capas y pausas M600 para OrcaSlicer"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3" />
              ¡Copiado!
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copiar pausas
            </>
          )}
        </button>
      </div>

      {sortedLayers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-700/80 bg-slate-900/40 px-3 py-4 text-center text-xs text-slate-400">
          Sin capas de color generadas todavía.
        </div>
      ) : (
        <div className="flex gap-3">
          {/* Pila vertical proporcional de filamento */}
          <div
            className="flex w-5 shrink-0 flex-col-reverse overflow-hidden rounded-md border border-slate-700/80 bg-slate-950"
            aria-label="Pila visual proporcional de capas de filamento"
          >
            {sortedLayers.map((layer) => {
              const thickness = Math.max(0.15, layer.zEndMm - layer.zStartMm);
              const pct = totalHeightMm > 0 ? (thickness / totalHeightMm) * 100 : 100;
              return (
                <div
                  key={`${layer.layerIndex}-${layer.zStartMm}`}
                  className="w-full border-t border-slate-950/60 first:border-t-0 transition-all"
                  style={{
                    height: `${Math.max(10, pct)}%`,
                    minHeight: '8px',
                    backgroundColor: layer.colorHex,
                  }}
                  title={`${layer.label}: ${layer.zStartMm.toFixed(2)}–${layer.zEndMm.toFixed(2)} mm`}
                />
              );
            })}
          </div>

          {/* Lista detallada (de arriba a abajo o en orden de impresión) */}
          <ol className="flex-1 space-y-2">
            {sortedLayers.map((layer, idx) => {
              const isPause = idx > 0;
              return (
                <li
                  key={`${layer.layerIndex}-${layer.label}-${layer.zStartMm}`}
                  className={`rounded-lg border px-2.5 py-2 transition-colors ${
                    isPause
                      ? 'border-amber-400/25 bg-amber-500/[0.06]'
                      : 'border-slate-700/70 bg-slate-900/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-sm border border-white/20 shadow-inner"
                        style={{ backgroundColor: layer.colorHex }}
                      />
                      <span className="truncate text-xs font-medium text-slate-100">
                        {layer.label}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                      {layer.colorHex.toUpperCase()}
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                      {layer.zStartMm.toFixed(2)}–{layer.zEndMm.toFixed(2)} mm
                    </span>

                    {isPause ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-400/35 tabular-nums">
                        <PauseCircle className="h-2.5 w-2.5" />
                        Pausa M600 · Capa {layer.pauseLayerNumber}
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-slate-700">
                        Color inicial · Capa 1
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {pauseCount > 0 && (
        <p className="mt-2.5 rounded-lg bg-slate-900/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-400">
          En OrcaSlicer: vista previa → clic derecho en la barra derecha en cada{' '}
          <span className="font-semibold text-amber-300">Capa N</span> →{' '}
          <span className="text-slate-200">Añadir pausa (M600)</span>.
        </p>
      )}
    </section>
  );
}

export default ColorPauseGuide;
