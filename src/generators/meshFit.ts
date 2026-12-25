import * as THREE from 'three';
import type { Mesh3DConfig, MeshTransformSummary, SwitchTolerances } from '../types/clicker';
import { FigureSections, getFigureSource, sectionWallMm } from '../cad/figureSource';
import { mergeGeometriesClean } from '../cad/geometryOps';
import {
  CAP_POCKET_CHAMFER_MM,
  CAP_POCKET_RIM_MM,
  CAP_POCKET_ROOF_MM,
  CAP_POCKET_SHOULDER_MM,
  CAP_ROOF_THICKNESS_MM,
  FIGURE_CAP_POCKET_DEPTH_MM,
  HIDDEN_BASE_FLOOR_MM,
  MIN_WALL_MM,
  TARGET_WALL_MM,
  getBaseCavitySlabs,
  getBaseHeightMm,
  getHiddenBaseHeightMm,
  getHiddenPocketDepthMm,
} from '../cad/mxLayout';

/*
 * Orientación, escala y encaje del switch en una malla externa. Sin CSG: lo usa tanto la vista
 * previa del hilo principal como el conversor del worker.
 */

/** Tamaño máximo al que el auto-ajuste agranda una figura para que quepa el switch. */
const MAX_AUTO_SIZE_MM = 120;
const MIN_FIGURE_CAP_HEIGHT_MM = FIGURE_CAP_POCKET_DEPTH_MM + CAP_ROOF_THICKNESS_MM;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function percentile(sorted: Float32Array, p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const idx = clamp(p, 0, 1) * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Crea la matriz de orientación determinista 4×4 para una malla externa.
 * Orden: conversión opcional Y-up→Z-up (+90° en X), luego rotaciones locales X, Y, Z.
 */
export function buildMeshOrientationMatrix(
  config: Pick<Mesh3DConfig, 'yUpToZUp' | 'rotateXDeg' | 'rotateYDeg' | 'rotateZDeg'>,
): THREE.Matrix4 {
  const mat = new THREE.Matrix4();
  const step = new THREE.Matrix4();

  if (config.yUpToZUp) {
    step.makeRotationX(Math.PI / 2);
    mat.premultiply(step);
  }
  if (config.rotateXDeg) {
    step.makeRotationX(THREE.MathUtils.degToRad(config.rotateXDeg));
    mat.premultiply(step);
  }
  if (config.rotateYDeg) {
    step.makeRotationY(THREE.MathUtils.degToRad(config.rotateYDeg));
    mat.premultiply(step);
  }
  if (config.rotateZDeg) {
    step.makeRotationZ(THREE.MathUtils.degToRad(config.rotateZDeg));
    mat.premultiply(step);
  }

  return mat;
}

const EMPTY_SUMMARY: MeshTransformSummary = {
  scaleFactor: 1,
  widthMm: 0,
  depthMm: 0,
  heightMm: 0,
  cutZMm: 0,
  offsetMm: [0, 0, 0],
  centroidXYMm: [0, 0],
  sectionWidthMm: 0,
  sectionDepthMm: 0,
  lowerHeightMm: 0,
  upperHeightMm: 0,
  minWallMm: 0,
  meetsSwitchRequirements: false,
  triangleCount: 0,
};

const orientedCache = new WeakMap<THREE.BufferGeometry, { key: string; sections: FigureSections }>();

function getSections(geometry: THREE.BufferGeometry, config: Mesh3DConfig): FigureSections {
  const key = [config.yUpToZUp, config.rotateXDeg, config.rotateYDeg, config.rotateZDeg].join('|');
  const known = orientedCache.get(geometry);
  if (known?.key === key) return known.sections;
  const sections = new FigureSections(getFigureSource(geometry).positions, buildMeshOrientationMatrix(config));
  orientedCache.set(geometry, { key, sections });
  return sections;
}

/** Plano de control: a `z` mm del corte debe haber `wall` mm de material alrededor de la cavidad. */
interface FitPlane {
  z: number;
  half: number;
  corner: number;
  wall: number;
}

function getFitPlanes(config: Mesh3DConfig, tolerances: SwitchTolerances): FitPlane[] {
  const planes: FitPlane[] = [];
  const pocket = config.switchStyle === 'hidden' ? getHiddenPocketDepthMm(config.clickGapMm) : 0;
  const slabs = getBaseCavitySlabs(tolerances, pocket);
  const between = (lo: number, hi: number, maxStep: number): number[] => {
    const steps = Math.max(1, Math.ceil((hi - lo) / maxStep));
    return Array.from({ length: steps + 1 }, (_, i) => lo + ((hi - lo) * i) / steps);
  };
  for (const slab of slabs) {
    for (const z of between(slab.zMin + 0.05, slab.zMax - 0.05, 1.2)) {
      planes.push({ z, half: slab.halfSizeMm, corner: slab.cornerRadiusMm, wall: TARGET_WALL_MM });
    }
  }
  const floor = slabs[0].halfSizeMm - 1;
  planes.push({ z: slabs[0].zMin - HIDDEN_BASE_FLOOR_MM * 0.6, half: floor, corner: 0.2, wall: 0 });

  const shoulder = FIGURE_CAP_POCKET_DEPTH_MM - CAP_POCKET_CHAMFER_MM;
  for (const z of between(0.05, shoulder, 0.65)) {
    const size = CAP_POCKET_RIM_MM + (CAP_POCKET_SHOULDER_MM - CAP_POCKET_RIM_MM) * (z / shoulder);
    planes.push({ z, half: size / 2, corner: 1.4, wall: TARGET_WALL_MM });
  }
  const roof = CAP_POCKET_ROOF_MM / 2;
  planes.push({ z: FIGURE_CAP_POCKET_DEPTH_MM, half: roof, corner: 1.2, wall: TARGET_WALL_MM });
  planes.push({ z: FIGURE_CAP_POCKET_DEPTH_MM + TARGET_WALL_MM, half: roof, corner: 1.2, wall: 0 });
  return planes;
}

/** Encaje del switch en una figura partida: busca la escala mínima con pared real suficiente. */
class SwitchFit {
  private readonly sections: FigureSections;
  private readonly planes: FitPlane[];
  private readonly rawCutZ: number;
  private readonly axisOffsetMm: [number, number];
  private readonly overlapping: boolean;
  private worst = 0;

  constructor(
    sections: FigureSections,
    planes: FitPlane[],
    rawCutZ: number,
    axisOffsetMm: [number, number],
    overlapping: boolean,
  ) {
    this.sections = sections;
    this.planes = planes;
    this.rawCutZ = rawCutZ;
    this.axisOffsetMm = axisOffsetMm;
    this.overlapping = overlapping;
  }

  private wallAt(plane: FitPlane, scale: number, center: readonly [number, number], limit: number): number {
    // El cuadrado de esquinas redondeadas es el interior, encogido y vuelto a dilatar
    const reach = sectionWallMm(
      this.sections.at(this.rawCutZ + plane.z / scale),
      center[0] + this.axisOffsetMm[0] / scale,
      center[1] + this.axisOffsetMm[1] / scale,
      scale,
      plane.half - plane.corner,
      limit + plane.corner,
      this.overlapping,
    );
    return Math.max(0, reach - plane.corner);
  }

  /** Margen (mm) del plano más exigente respecto a su pared objetivo; ≥ 0 si todo cabe. */
  margin(scale: number, center: readonly [number, number], giveUpBelow = -Infinity): number {
    const n = this.planes.length;
    let worstMargin = Infinity;
    for (let i = 0; i < n; i++) {
      // Empieza por el plano que falló la última vez
      const k = (this.worst + i) % n;
      const plane = this.planes[k];
      // El 0.01 distingue «justo» de «fuera» en los planos que solo exigen presencia de material
      const m = this.wallAt(plane, scale, center, plane.wall + 0.01) - Math.max(plane.wall, 0.005);
      if (m < worstMargin) {
        worstMargin = m;
        if (m < 0) this.worst = k;
        if (m < giveUpBelow) return m;
      }
    }
    return worstMargin;
  }

  minimumWall(scale: number, center: readonly [number, number]): number {
    let min = Infinity;
    for (const plane of this.planes) {
      const wall = plane.wall === 0 ? (this.wallAt(plane, scale, center, 0.01) > 0 ? Infinity : 0) : this.wallAt(plane, scale, center, 20);
      if (wall < min) min = wall;
    }
    return Number.isFinite(min) ? min : 0;
  }

  /** Menor escala entre `from` y `to` en la que cabe el switch, o `null`. */
  smallestScale(from: number, to: number, center: readonly [number, number]): number | null {
    let previous = from;
    for (let scale = from; ; scale = Math.min(to, scale * 1.08)) {
      if (this.margin(scale, center, 0) >= 0) {
        let lo = previous;
        let hi = scale;
        for (let i = 0; i < 5 && hi - lo > hi * 4e-3; i++) {
          const mid = (lo + hi) / 2;
          if (this.margin(mid, center, 0) >= 0) hi = mid;
          else lo = mid;
        }
        return hi;
      }
      if (scale >= to) return null;
      previous = scale;
    }
  }

  /** Desplaza el eje hacia donde la figura tiene más cuerpo alrededor de la cavidad. */
  recenter(scale: number, start: readonly [number, number], reachRaw: number): [number, number] {
    const probes = this.planes
      .filter((_, i) => i % 4 === 0)
      .map((p) => ({ ...p, half: p.half * 0.35, corner: 0 }));
    /** Peor plano; abandona en cuanto no puede superar `toBeat`. */
    const score = (c: readonly [number, number], toBeat: number): number => {
      let worst = Infinity;
      for (const plane of probes) {
        worst = Math.min(worst, this.wallAt(plane, scale, c, 30) - plane.half * 1.86);
        if (worst <= toBeat) return worst;
      }
      return worst;
    };
    let best: [number, number] = [start[0], start[1]];
    let bestScore = score(best, -Infinity);
    for (let step = reachRaw * 0.12; step > reachRaw * 0.008; ) {
      let moved = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const candidate: [number, number] = [best[0] + dx * step, best[1] + dy * step];
        const s = score(candidate, bestScore + 0.02);
        if (s > bestScore + 0.02) {
          best = candidate;
          bestScore = s;
          moved = true;
        }
      }
      if (!moved) step /= 2;
    }
    return best;
  }
}

/**
 * Escala, centro del switch y dimensiones finales de una malla externa.
 *
 * El centro es la mediana de los vértices de la banda de corte (inmune a colas y orejas). El
 * auto-ajuste mide la pared real alrededor de cada cavidad en secciones de la malla —no su caja
 * envolvente— y elige la menor escala que deja {@link TARGET_WALL_MM} en todas.
 */
export function computeMeshTransformSummary(
  sourceGeometry: THREE.BufferGeometry,
  config: Mesh3DConfig,
  tolerances: SwitchTolerances,
): MeshTransformSummary {
  const source = getFigureSource(sourceGeometry);
  if (source.triangleCount === 0) return { ...EMPTY_SUMMARY };

  const sections = getSections(sourceGeometry, config);
  const { pos, min, max } = sections;
  const rawW = Math.max(1e-9, max[0] - min[0]);
  const rawD = Math.max(1e-9, max[1] - min[1]);
  const rawH = Math.max(1e-9, max[2] - min[2]);
  const isSplit = config.convertMode === 'split';
  const cutRatio = clamp(config.cutRatio || 0.48, 0.2, 0.8);
  const rawCutZ = min[2] + rawH * cutRatio;

  const bandLo = isSplit ? rawCutZ - rawH * 0.15 : min[2];
  const bandHi = isSplit ? rawCutZ + rawH * 0.15 : min[2] + rawH * 0.3;
  const stride = Math.max(1, Math.floor(pos.length / 3 / 60_000)) * 3;
  const collect = (lo: number, hi: number): [Float32Array, Float32Array] => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < pos.length; i += stride) {
      if (pos[i + 2] < lo || pos[i + 2] > hi) continue;
      xs.push(pos[i]);
      ys.push(pos[i + 1]);
    }
    return [Float32Array.from(xs).sort(), Float32Array.from(ys).sort()];
  };
  let [xs, ys] = collect(bandLo, bandHi);
  if (xs.length < 6) [xs, ys] = collect(-Infinity, Infinity);

  const trim = xs.length >= 64 ? 0.02 : 0;
  const spanAround = (sorted: Float32Array, center: number): number => {
    const lo = percentile(sorted, trim);
    const hi = percentile(sorted, 1 - trim);
    return Math.max((hi - lo) * 0.15, 2 * Math.min(center - lo, hi - center), 1e-9);
  };
  let center: [number, number] = [percentile(xs, 0.5), percentile(ys, 0.5)];

  const minSwitchSpanMm = tolerances.socketSizeMm + 0.8 + 4.4;
  const minLowerHeightMm =
    config.switchStyle === 'hidden'
      ? getHiddenBaseHeightMm(tolerances, config.clickGapMm)
      : getBaseHeightMm(tolerances);
  const switchOffset: [number, number] = [
    clamp(config.switchOffsetXMm || 0, -15, 15),
    clamp(config.switchOffsetYMm || 0, -15, 15),
  ];
  const fit = isSplit
    ? new SwitchFit(sections, getFitPlanes(config, tolerances), rawCutZ, switchOffset, source.shells.length > 1)
    : null;

  const flatBottomTrimMm = clamp(config.flatBottomTrimMm || 0, 0, 3.0);

  let scaleFactor: number;
  if (!config.autoScaleToSwitch) {
    scaleFactor = clamp(config.targetSizeMm || 36, 25, 85) / Math.max(rawW, rawD);
  } else if (!fit) {
    scaleFactor = Math.max(
      minSwitchSpanMm / spanAround(xs, center[0]),
      minSwitchSpanMm / spanAround(ys, center[1]),
      28 / Math.max(rawW, rawD),
    );
    scaleFactor = Math.min(scaleFactor, MAX_AUTO_SIZE_MM / Math.max(rawW, rawD));
  } else {
    const minTotalTrimmedHeight = Math.max(
      minLowerHeightMm / cutRatio,
      MIN_FIGURE_CAP_HEIGHT_MM / (1 - cutRatio),
    );
    const byHeight = (minTotalTrimmedHeight + flatBottomTrimMm) / rawH;
    const largest = Math.max(byHeight, MAX_AUTO_SIZE_MM / Math.max(rawW, rawD));
    let best = fit.smallestScale(byHeight, largest, center);
    if (best === null || best > byHeight * 1.03) {
      const moved = fit.recenter(best ?? largest, center, Math.min(spanAround(xs, center[0]), spanAround(ys, center[1])));
      const alternative = fit.smallestScale(byHeight, best ?? largest, moved);
      if (alternative !== null && alternative < (best ?? Infinity) * 0.95) {
        best = alternative;
        center = moved;
      }
    }
    scaleFactor =
      best ??
      clamp(
        Math.max(minSwitchSpanMm / spanAround(xs, center[0]), minSwitchSpanMm / spanAround(ys, center[1])),
        byHeight,
        largest,
      );
  }

  const rawHeightMm = rawH * scaleFactor;
  const effectiveTrimMm = Math.min(flatBottomTrimMm, Math.max(0, rawHeightMm - 2));
  const heightMm = Math.max(1, rawHeightMm - effectiveTrimMm);
  const lowerHeightMm = isSplit ? heightMm * cutRatio : minLowerHeightMm;
  const upperHeightMm = isSplit ? heightMm - lowerHeightMm : heightMm;
  const minWallMm = fit ? fit.minimumWall(scaleFactor, center) : TARGET_WALL_MM;

  return {
    scaleFactor,
    widthMm: rawW * scaleFactor,
    depthMm: rawD * scaleFactor,
    heightMm,
    cutZMm: lowerHeightMm,
    offsetMm: [
      -center[0] * scaleFactor - switchOffset[0],
      -center[1] * scaleFactor - switchOffset[1],
      -min[2] * scaleFactor - effectiveTrimMm,
    ],
    centroidXYMm: center,
    sectionWidthMm: spanAround(xs, center[0]) * scaleFactor,
    sectionDepthMm: spanAround(ys, center[1]) * scaleFactor,
    lowerHeightMm,
    upperHeightMm,
    minWallMm,
    meetsSwitchRequirements:
      !isSplit ||
      (minWallMm >= MIN_WALL_MM &&
        lowerHeightMm >= minLowerHeightMm - 0.05 &&
        upperHeightMm >= MIN_FIGURE_CAP_HEIGHT_MM - 0.05),
    triangleCount: source.triangleCount,
  };
}

/**
 * Crea una figurita sencilla de prueba offline (osito/muñequito Y-up) para demostrar el conversor.
 */
export function createSampleExternalMesh(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Body (chunky rounded torso resting on Y = 0)
  const body = new THREE.CylinderGeometry(9.5, 11.5, 15, 24);
  body.translate(0, 7.5, 0);
  parts.push(body);

  // Barriga: elipsoide cerrado (media esfera abierta dejaba la malla de ejemplo sin tapar)
  const bottomCap = new THREE.SphereGeometry(11.5, 24, 16);
  bottomCap.scale(1, 0.25, 1);
  bottomCap.translate(0, 2.8, 0);
  parts.push(bottomCap);

  // Head
  const head = new THREE.SphereGeometry(8.8, 24, 18);
  head.scale(1.06, 0.96, 1.0);
  head.translate(0, 20.5, 0);
  parts.push(head);

  // Ears
  const earL = new THREE.SphereGeometry(3.2, 16, 12);
  earL.translate(-6.8, 27.6, 0);
  const earR = new THREE.SphereGeometry(3.2, 16, 12);
  earR.translate(6.8, 27.6, 0);
  parts.push(earL, earR);

  // Snout
  const snout = new THREE.SphereGeometry(3.3, 16, 12);
  snout.scale(1.15, 0.85, 0.78);
  snout.translate(0, 19.2, 8.2);
  parts.push(snout);

  const merged = mergeGeometriesClean(parts);
  for (const p of parts) p.dispose();

  // Align bottom cleanly to Y = 0
  merged.computeBoundingBox();
  if (merged.boundingBox) {
    merged.translate(0, -merged.boundingBox.min.y, 0);
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}
