import {
  DEFAULT_TOLERANCES,
  DEFAULT_TOLERANCE_PRESET,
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
