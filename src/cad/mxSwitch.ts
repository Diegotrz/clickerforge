/**
 * Cotas de un switch mecánico tipo MX (Cherry MX1A y clones azules), en mm.
 * Origen: Z = 0 en la cara superior de la placa de montaje, +Z hacia el usuario.
 *
 * La brida de 15.6 × 15.6 y la altura total de 18.5 (3.3 pines + 5.0 cuerpo + 6.6 carcasa
 * + vástago) son las que publica Cherry: https://www.cherrymx.de/en/dev.html
 */
export const MX_BELOW_PLATE_MM = 8.3;
export const MX_BODY_BELOW_PLATE_MM = 5.0;
export const MX_FLANGE_SIZE_MM = 15.6;
export const MX_FLANGE_HEIGHT_MM = 1.0;
/** Altura de la carcasa superior fija sobre la placa. */
export const MX_HOUSING_TOP_MM = 6.6;
/** Altura del vástago `+` sobre la carcasa en reposo. */
export const MX_STEM_PROTRUSION_MM = 4.0;
export const MX_TRAVEL_MM = 4.0;

/** Sección de la carcasa justo encima de la brida y en su cara superior. */
export const MX_HOUSING_SHOULDER_MM = { x: 14.0, y: 13.8 } as const;
export const MX_HOUSING_TOP_SIZE_MM = { x: 11.0, y: 10.6 } as const;

/**
 * Abertura de la carcasa por la que baja el vástago. Ningún fabricante la publica; se toma el
 * vástago de tecla Cherry de 7.2 × 5.5 mm más holgura. El poste de la tapa entra aquí al pulsar.
 */
export const MX_STEM_OPENING_MM = { x: 7.2, y: 5.8 } as const;

/** Tamaño X/Y de la carcasa superior a la altura `z` sobre la placa. */
export function mxHousingSizeAt(z: number): { x: number; y: number } {
  if (z <= MX_FLANGE_HEIGHT_MM) return { x: MX_FLANGE_SIZE_MM, y: MX_FLANGE_SIZE_MM };
  const t = Math.min(1, (z - MX_FLANGE_HEIGHT_MM) / (MX_HOUSING_TOP_MM - MX_FLANGE_HEIGHT_MM));
  return {
    x: MX_HOUSING_SHOULDER_MM.x + (MX_HOUSING_TOP_SIZE_MM.x - MX_HOUSING_SHOULDER_MM.x) * t,
    y: MX_HOUSING_SHOULDER_MM.y + (MX_HOUSING_TOP_SIZE_MM.y - MX_HOUSING_SHOULDER_MM.y) * t,
  };
}

/** Altura de la carcasa fija sobre la placa en `(x, y)`, o `null` fuera de ella o en la abertura. */
export function mxHousingTopAt(x: number, y: number): number | null {
  const ax = Math.abs(x) * 2;
  const ay = Math.abs(y) * 2;
  if (ax < MX_STEM_OPENING_MM.x && ay < MX_STEM_OPENING_MM.y) return null;
  if (ax > MX_FLANGE_SIZE_MM || ay > MX_FLANGE_SIZE_MM) return null;
  if (ax > MX_HOUSING_SHOULDER_MM.x || ay > MX_HOUSING_SHOULDER_MM.y) return MX_FLANGE_HEIGHT_MM;
  const span = MX_HOUSING_TOP_MM - MX_FLANGE_HEIGHT_MM;
  const tx = (MX_HOUSING_SHOULDER_MM.x - ax) / (MX_HOUSING_SHOULDER_MM.x - MX_HOUSING_TOP_SIZE_MM.x);
  const ty = (MX_HOUSING_SHOULDER_MM.y - ay) / (MX_HOUSING_SHOULDER_MM.y - MX_HOUSING_TOP_SIZE_MM.y);
  return MX_FLANGE_HEIGHT_MM + span * Math.min(1, tx, ty);
}
