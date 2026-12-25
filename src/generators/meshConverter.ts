import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type {
  ClickerBuildResult,
  KeyringConfig,
  MagnetConfig,
  Mesh3DConfig,
  MeshTransformSummary,
  SwitchTolerances,
} from '../types/clicker';
import { computeColorLayers, type ColorBand } from '../cad/colorLayers';
import { csgSubtract, csgUnion } from '../cad/csgOps';
import { carveClosed, carveFlatFace, splitAndCarve, type Cavity } from '../cad/figureCarver';
import { countSourceOpenEdges, getFigureSource, transformShell } from '../cad/figureSource';
import { validateGeometry, geometryFromPositions, positionsOf } from '../cad/geometryOps';
import { keepAttachedShells } from '../cad/islands';
import { cleanMesh, creasedNormals } from '../cad/meshClean';
import { concatPositions, splitShells, type Shell } from '../cad/meshShells';
import {
  CAP_ROOF_THICKNESS_MM,
  FIGURE_CAP_POCKET_DEPTH_MM,
  MIN_WALL_MM,
  applyMagnetPocketToBase,
  buildMxBaseFromOuterSolid,
  buildMxCapFromOuterSolid,
  carveAddon,
  createBaseCavity,
  createCapCavity,
  createCrownKeyringGeometry,
  createKeyringGeometry,
  createRoundedRectShape,
  extrudeShapeZ,
  getBaseHeightMm,
  getCapBaseHeightMm,
  getHiddenBaseHeightMm,
  getHiddenPocketDepthMm,
  getKeyringHeightMm,
  getMinimumFootprintMm,
  measureKeyringAnchors,
  type KeyringAnchors,
} from '../cad/mxGeometry';
import { MX_TRAVEL_MM } from '../cad/mxSwitch';
import { capSection, sliceShell } from '../cad/planeSlice';
import { estimatePrintMetrics } from '../cad/printMetrics';
import { buildMeshOrientationMatrix, computeMeshTransformSummary } from './meshFit';

export { buildMeshOrientationMatrix, computeMeshTransformSummary, createSampleExternalMesh } from './meshFit';
export { parseUploadedMeshFile } from './meshFile';

const PLINTH_HEIGHT_MM = 2.2;
/** Lo que se hunde la figura en la tapa del modo "Solo Tapa": una base redonda necesita apoyo. */
const CAP_ONLY_SINK_MM = 0.6;
/** Volumen suelto (mm³) a partir del cual merece la pena avisar de que se descartó. */
const NOTICEABLE_LOOSE_MM3 = 5;
/** Distancia máxima al plano de corte (mm) para reasignar un apéndice desconectado. */
const PROTRUSION_CONTACT_TOL_MM = 0.4;
/** Volumen mínimo (mm³ = 0.08 cm³) para conservar una cola, ala u oreja suelta tras el corte. */
const PROTRUSION_MIN_VOLUME_MM3 = 80;
/** Micro-solape en Z (mm) para sellar la costura watertight al fusionar un apéndice de vuelta. */
const PROTRUSION_SEAL_OVERLAP_MM = 0.05;
/** Holgura lateral mínima (mm) entre la cabeza móvil y un apéndice conservado en la base. */
const PROTRUSION_CLEARANCE_MM = 0.4;
const IDENTITY_MATRIX = new THREE.Matrix4();


/** Base y tapa ya talladas, sin argolla: se reutilizan mientras no cambie nada que las afecte. */
interface CarvedFigure {
  key: string;
  base: Part;
  cap: Part;
  baseCavity: Cavity;
  capCavity: Cavity;
  /** Altura nominal del corte/labio superior de la base (sin contar colas que suban más). */
  cutHeightMm: number;
  /** Altura Z real de la placa de montaje del switch en la base. */
  plateZMm: number;
  bands: ColorBand[];
  warnings: string[];
}

interface Part {
  positions: Float32Array;
  normals: Float32Array;
  heightMm: number;
  anchors?: KeyringAnchors;
}

const carvedCache = new WeakMap<THREE.BufferGeometry, CarvedFigure>();

function shiftZ(pos: Float32Array, dz: number): Float32Array {
  if (dz === 0) return pos;
  const out = pos.slice();
  for (let i = 2; i < out.length; i += 3) out[i] += dz;
  return out;
}

function minZ(pos: Float32Array): number {
  let z = Infinity;
  for (let i = 2; i < pos.length; i += 3) if (pos[i] < z) z = pos[i];
  return Number.isFinite(z) ? z : 0;
}

function maxZ(pos: Float32Array): number {
  let z = -Infinity;
  for (let i = 2; i < pos.length; i += 3) if (pos[i] > z) z = pos[i];
  return Number.isFinite(z) ? z : 0;
}

function takePositions(geometry: THREE.BufferGeometry): Float32Array {
  const pos = positionsOf(geometry);
  geometry.dispose();
  return pos;
}

function prism(width: number, depth: number, radius: number, height: number, bevelMm = 0): Float32Array {
  return takePositions(
    extrudeShapeZ(
      createRoundedRectShape(width, depth, radius),
      height,
      0,
      bevelMm > 0 ? { enabled: true, thickness: bevelMm + 0.05, size: bevelMm, segments: 2 } : undefined,
    ),
  );
}

function boxesOverlap(a: Shell, b: Shell, margin = 0): boolean {
  for (let k = 0; k < 3; k++) {
    if (a.min[k] - margin > b.max[k] || b.min[k] - margin > a.max[k]) return false;
  }
  return true;
}

function buildShellBvh(pos: Float32Array): MeshBVH {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const bvh = new MeshBVH(geo);
  Object.assign(geo, { boundsTree: bvh });
  return bvh;
}

function pickMainShell(shells: Shell[]): Shell {
  const containsAxis = shells.filter(
    (s) => s.min[0] <= 0 && s.max[0] >= 0 && s.min[1] <= 0 && s.max[1] >= 0,
  );
  const pool = containsAxis.length > 0 ? containsAxis : shells;
  return pool.reduce((best, s) =>
    Math.abs(s.volumeMm3) > Math.abs(best.volumeMm3) ? s : best,
  );
}

function partitionAttachedShells(shells: Shell[]): {
  main: Shell | null;
  attached: Shell[];
  orphans: Shell[];
} {
  if (shells.length === 0) return { main: null, attached: [], orphans: [] };
  const main = pickMainShell(shells);
  if (shells.length === 1) return { main, attached: [main], orphans: [] };

  const attached: Shell[] = [main];
  let pending = shells.filter((s) => s !== main);
  const trees = new Map<Shell, MeshBVH>();
  const treeOf = (s: Shell): MeshBVH => {
    let t = trees.get(s);
    if (!t) {
      t = buildShellBvh(s.pos);
      trees.set(s, t);
    }
    return t;
  };

  for (let i = 0; i < attached.length && pending.length > 0; i++) {
    const anchor = attached[i];
    pending = pending.filter((s) => {
      if (!boxesOverlap(anchor, s)) return true;
      if (!treeOf(anchor).intersectsGeometry(treeOf(s).geometry, IDENTITY_MATRIX)) return true;
      attached.push(s);
      return false;
    });
  }
  return { main, attached, orphans: pending };
}

function buildExpandedCapGeo(mainCap: Shell, clearanceMm: number, dz: number): THREE.BufferGeometry {
  const capW = mainCap.max[0] - mainCap.min[0];
  const capD = mainCap.max[1] - mainCap.min[1];
  const cx = (mainCap.min[0] + mainCap.max[0]) / 2;
  const cy = (mainCap.min[1] + mainCap.max[1]) / 2;
  const sx = (capW + clearanceMm * 2) / Math.max(1, capW);
  const sy = (capD + clearanceMm * 2) / Math.max(1, capD);

  const pos = mainCap.pos.slice();
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = cx + (pos[i] - cx) * sx;
    pos[i + 1] = cy + (pos[i + 1] - cy) * sy;
    pos[i + 2] += dz;
  }
  return geometryFromPositions(pos);
}

function findTouchingShellIndex(targetShells: Shell[], candidate: Shell): number {
  const candidateBvh = buildShellBvh(candidate.pos);
  for (let i = 0; i < targetShells.length; i++) {
    const target = targetShells[i];
    if (!boxesOverlap(target, candidate)) continue;
    const targetBvh = buildShellBvh(target.pos);
    if (targetBvh.intersectsGeometry(candidateBvh.geometry, IDENTITY_MATRIX)) {
      return i;
    }
  }
  return -1;
}

function shellFromPositions(pos: Float32Array): Shell | null {
  const rebuilt = splitShells(cleanMesh(pos));
  if (rebuilt.length === 0) return null;
  if (rebuilt.length === 1) return rebuilt[0];
  return rebuilt.reduce((best, s) =>
    Math.abs(s.volumeMm3) > Math.abs(best.volumeMm3) ? s : best,
  );
}

function trimOrphanForCapClearance(
  orphan: Shell,
  mainCap: Shell,
  targetBase: Shell,
  switchStyle: Mesh3DConfig['switchStyle'],
  clickGapMm: number,
): Shell | null {
  const overlapXY =
    orphan.min[0] <= mainCap.max[0] + PROTRUSION_CLEARANCE_MM &&
    orphan.max[0] >= mainCap.min[0] - PROTRUSION_CLEARANCE_MM &&
    orphan.min[1] <= mainCap.max[1] + PROTRUSION_CLEARANCE_MM &&
    orphan.max[1] >= mainCap.min[1] - PROTRUSION_CLEARANCE_MM;
  if (!overlapXY) return orphan;

  // Chequeamos la tapa en reposo, a mitad y al fondo del recorrido de 4.0 mm
  const offsets = [0, -MX_TRAVEL_MM / 2, -MX_TRAVEL_MM];
  if (switchStyle === 'hidden') {
    const hiddenBottom = Math.min(0, clickGapMm - MX_TRAVEL_MM);
    if (!offsets.includes(hiddenBottom)) offsets.push(hiddenBottom);
  }

  let currentGeo = geometryFromPositions(orphan.pos);
  let orphanBvh = buildShellBvh(orphan.pos);
  let passIndex = 0;

  for (const dz of offsets) {
    // Pequeño paso radial por pasada para evitar paredes verticales coplanares entre cortes sucesivos
    const clearanceMm = PROTRUSION_CLEARANCE_MM + passIndex * 0.01;
    const cutter = buildExpandedCapGeo(mainCap, clearanceMm, dz);
    const cutterPos = positionsOf(cutter);
    const cutterBvh = buildShellBvh(cutterPos);
    const hits = orphanBvh.intersectsGeometry(cutterBvh.geometry, IDENTITY_MATRIX);
    if (!hits) {
      cutter.dispose();
      continue;
    }
    const next = csgSubtract(currentGeo, cutter);
    currentGeo.dispose();
    cutter.dispose();
    currentGeo = next;
    passIndex++;
    const nextPos = positionsOf(currentGeo);
    if (nextPos.length < 9 * 4) {
      currentGeo.dispose();
      return null;
    }
    orphanBvh = buildShellBvh(nextPos);
  }

  if (passIndex === 0) {
    currentGeo.dispose();
    return orphan;
  }

  const remainingPos = takePositions(currentGeo);
  const pieces = splitShells(cleanMesh(remainingPos)).filter(
    (s) => Math.abs(s.volumeMm3) >= PROTRUSION_MIN_VOLUME_MM3,
  );
  const touchingPieces = pieces.filter(
    (p) => findTouchingShellIndex([targetBase], p) >= 0,
  );
  if (touchingPieces.length === 0) return null;
  if (touchingPieces.length === 1) return touchingPieces[0];
  return shellFromPositions(concatPositions(touchingPieces.map((p) => p.pos)));
}

/**
 * Reasigna apéndices cortados (colas, alas, mochilas, orejas colgantes) que quedan
 * desconectados tras el corte horizontal en `cutZ`, fusionándolos de vuelta a la pieza
 * con la que realmente se sostienen y descartando solo micro-escombros flotantes.
 */
function reassignCutProtrusions(
  lower: Float32Array[],
  upper: Float32Array[],
  cutZ: number,
  config: Mesh3DConfig,
  capCavity: Cavity | null,
  warnings: string[],
): { lower: Float32Array[]; upper: Float32Array[]; reattachedToCap: boolean } {
  if (lower.length === 0 || upper.length === 0) {
    return { lower, upper, reattachedToCap: false };
  }

  const lowerShells = splitShells(cleanMesh(concatPositions(lower)));
  const upperShells = splitShells(cleanMesh(concatPositions(upper)));
  const lowerPart = partitionAttachedShells(lowerShells);
  const upperPart = partitionAttachedShells(upperShells);

  // Fast path: sin fragmentos desconectados -> 0 llamadas CSG (cero impacto en rendimiento)
  if (lowerPart.orphans.length === 0 && upperPart.orphans.length === 0) {
    return {
      lower: lowerPart.attached.map((s) => s.pos),
      upper: upperPart.attached.map((s) => s.pos),
      reattachedToCap: false,
    };
  }

  const attachedBase = [...lowerPart.attached];
  const attachedCap = [...upperPart.attached];
  const mainCapSnapshot = upperPart.main;
  let discardedFloatingMm3 = 0;
  let reattachedToCap = false;

  // 1. Apéndices en la mitad superior (ej. cola/alas/mochila) -> fusionar a base si apoyan en cutZ
  for (const orphan of upperPart.orphans) {
    const vol = Math.abs(orphan.volumeMm3);
    if (vol < PROTRUSION_MIN_VOLUME_MM3 || orphan.min[2] > cutZ + PROTRUSION_CONTACT_TOL_MM) {
      discardedFloatingMm3 += vol;
      continue;
    }
    const shifted = shellFromPositions(shiftZ(orphan.pos, -PROTRUSION_SEAL_OVERLAP_MM));
    if (!shifted) {
      discardedFloatingMm3 += vol;
      continue;
    }
    const targetIdx = findTouchingShellIndex(attachedBase, shifted);
    if (targetIdx < 0) {
      discardedFloatingMm3 += vol;
      continue;
    }

    const cleared = mainCapSnapshot
      ? trimOrphanForCapClearance(
          shifted,
          mainCapSnapshot,
          attachedBase[targetIdx],
          config.switchStyle,
          config.clickGapMm,
        )
      : shifted;
    if (!cleared) {
      discardedFloatingMm3 += vol;
      continue;
    }

    const baseGeo = geometryFromPositions(attachedBase[targetIdx].pos);
    const orphanGeo = geometryFromPositions(cleared.pos);
    const fusedGeo = csgUnion(baseGeo, orphanGeo);
    baseGeo.dispose();
    orphanGeo.dispose();
    const fusedShell = shellFromPositions(takePositions(fusedGeo));
    if (fusedShell) {
      attachedBase[targetIdx] = fusedShell;
    } else {
      attachedBase.push(cleared);
    }
  }

  // 2. Apéndices colgantes en la mitad inferior (ej. orejas/flequillo) -> fusionar a tapa si tocan cutZ
  for (const orphan of lowerPart.orphans) {
    const vol = Math.abs(orphan.volumeMm3);
    if (vol < PROTRUSION_MIN_VOLUME_MM3 || orphan.max[2] < cutZ - PROTRUSION_CONTACT_TOL_MM) {
      discardedFloatingMm3 += vol;
      continue;
    }
    let shiftedPos = shiftZ(orphan.pos, PROTRUSION_SEAL_OVERLAP_MM);
    const shifted = shellFromPositions(shiftedPos);
    if (!shifted) {
      discardedFloatingMm3 += vol;
      continue;
    }
    const targetIdx = findTouchingShellIndex(attachedCap, shifted);
    if (targetIdx < 0) {
      discardedFloatingMm3 += vol;
      continue;
    }

    if (capCavity) {
      shiftedPos = carveClosed(shiftedPos, capCavity);
    }
    const carvedShell = shellFromPositions(shiftedPos);
    if (!carvedShell || Math.abs(carvedShell.volumeMm3) < PROTRUSION_MIN_VOLUME_MM3) {
      discardedFloatingMm3 += vol;
      continue;
    }

    const capGeo = geometryFromPositions(attachedCap[targetIdx].pos);
    const orphanGeo = geometryFromPositions(carvedShell.pos);
    const fusedGeo = csgUnion(capGeo, orphanGeo);
    capGeo.dispose();
    orphanGeo.dispose();
    const fusedShell = shellFromPositions(takePositions(fusedGeo));
    if (fusedShell) {
      attachedCap[targetIdx] = fusedShell;
      reattachedToCap = true;
    } else {
      attachedCap.push(carvedShell);
      reattachedToCap = true;
    }
  }

  if (discardedFloatingMm3 > NOTICEABLE_LOOSE_MM3) {
    warnings.push(
      `Se descartaron fragmentos flotantes (${(discardedFloatingMm3 / 1000).toFixed(2)} cm³) que no tocan ni la base ni la tapa.`,
    );
  }

  return {
    lower: attachedBase.map((s) => s.pos),
    upper: attachedCap.map((s) => s.pos),
    reattachedToCap,
  };
}

/** Une las partes, repara agujas y descarta lo que quedaría suelto al imprimir. */
function finishPart(parts: Float32Array[], label: string, warnings: string[]): Part {
  const shells = splitShells(cleanMesh(concatPositions(parts)));
  const kept = keepAttachedShells(shells);
  const loose = shells.reduce((sum, s) => sum + Math.abs(s.volumeMm3), 0) - kept.reduce((sum, s) => sum + Math.abs(s.volumeMm3), 0);
  if (loose > NOTICEABLE_LOOSE_MM3) {
    warnings.push(
      `Se descartaron fragmentos sueltos de la ${label} (${(loose / 1000).toFixed(2)} cm³) que no tocan el cuerpo principal.`,
    );
  }
  const positions = concatPositions(kept.map((s) => s.pos));
  const ids = concatPositions(kept.map((s) => s.ids));
  const normals = creasedNormals({ pos: positions, ids, vertexCount: shells[0]?.vertexCount ?? 0 });
  return { positions, normals, heightMm: maxZ(positions) };
}

function groundPart(part: Part): boolean {
  const lowest = minZ(part.positions);
  if (lowest >= -1e-4) return false;
  const positions = shiftZ(part.positions, -lowest);
  const welded = cleanMesh(positions);
  const normals = creasedNormals(welded);
  part.positions = welded.pos;
  part.normals = normals;
  part.heightMm = maxZ(part.positions);
  return true;
}

function figurePocketDepth(config: Mesh3DConfig): number {
  return config.switchStyle === 'hidden' ? getHiddenPocketDepthMm(config.clickGapMm) : 0;
}

/** Recorta las cáscaras por Z = 0, tapa la base plana y reconstruye sólidos cerrados apoyados en Z = 0. */
function trimShellsAtGround(shells: Shell[]): Shell[] {
  const kept: Shell[] = [];
  for (const shell of shells) {
    const sliced = sliceShell(shell, 0);
    if (sliced.upper.length === 0) continue;
    if (!sliced.contour) {
      kept.push(shell);
      continue;
    }
    const parts: Float32Array[] = [sliced.upper];
    const bottomCap = capSection(sliced.contour, 0, false);
    if (bottomCap && bottomCap.length > 0) {
      parts.push(bottomCap);
    }
    const rebuilt = splitShells(cleanMesh(concatPositions(parts))).filter((s) => s.pos.length >= 9 * 4);
    kept.push(...rebuilt);
  }
  if (kept.length === 0) {
    throw new Error('El recorte inferior eliminó toda la figura. Reduce "Aplanar base (Z=0)".');
  }
  return kept;
}

function carveSplitFigure(
  source: ReturnType<typeof getFigureSource>,
  placement: THREE.Matrix4,
  summary: MeshTransformSummary,
  config: Mesh3DConfig,
  tolerances: SwitchTolerances,
): Omit<CarvedFigure, 'key'> {
  const warnings: string[] = [];
  let shells = source.shells.map((s) => transformShell(s, placement));
  if ((config.flatBottomTrimMm ?? 0) > 0) {
    shells = trimShellsAtGround(shells);
  }
  const selfSupportingRoof = config.selfSupportingRoof ?? true;
  const preserveProtrusions = config.preserveProtrusions ?? true;
  const minBaseHeight =
    config.switchStyle === 'hidden'
      ? getHiddenBaseHeightMm(tolerances, config.clickGapMm)
      : getBaseHeightMm(tolerances);
  const cutZ = summary.cutZMm;
  const pocketDepth = figurePocketDepth(config);

  if (config.addReinforcementPedestal) {
    // La figura se monta sobre un núcleo recto que ya garantiza pared alrededor del switch
    const footprint = getMinimumFootprintMm(tolerances);
    const lift = Math.max(PLINTH_HEIGHT_MM - 0.3, minBaseHeight - cutZ);
    const baseTopZ = cutZ + lift;
    const baseCavity = createBaseCavity(tolerances, baseTopZ, pocketDepth);
    const capCavity = createCapCavity(tolerances, FIGURE_CAP_POCKET_DEPTH_MM, 0, selfSupportingRoof);
    let { lower, upper } = splitAndCarve(
      shells,
      cutZ,
      createBaseCavity(tolerances, cutZ, pocketDepth),
      null,
    );
    let reattachedToCap = false;
    if (preserveProtrusions) {
      const reassigned = reassignCutProtrusions(lower, upper, cutZ, config, null, warnings);
      lower = reassigned.lower;
      upper = reassigned.upper;
      reattachedToCap = reassigned.reattachedToCap;
    }

    const plinthW = Math.max(footprint, summary.sectionWidthMm + 2);
    const plinthD = Math.max(footprint, summary.sectionDepthMm + 2);
    const core = geometryFromPositions(prism(footprint, footprint, 4, baseTopZ));
    const plinth = geometryFromPositions(
      prism(plinthW, plinthD, Math.min(6, Math.min(plinthW, plinthD) * 0.22), lift + 0.3, 0.3),
    );
    const support = takePositions(csgUnion(core, plinth));
    core.dispose();
    plinth.dispose();
    const base = [...lower.map((p) => shiftZ(p, lift)), carveFlatFace(support, baseTopZ, true, baseCavity)];

    const padH = FIGURE_CAP_POCKET_DEPTH_MM + 1.2;
    const padW = Math.max(footprint, summary.sectionWidthMm + 1.5);
    const padD = Math.max(footprint, summary.sectionDepthMm + 1.5);
    const cap = [
      carveFlatFace(prism(padW, padD, Math.min(5.5, Math.min(padW, padD) * 0.22), padH), 0, false, capCavity),
      ...upper.map((p) => shiftZ(p, padH - 0.15 - cutZ)),
    ];
    const capPart = finishPart(cap, 'tapa', warnings);
    if (reattachedToCap && groundPart(capPart)) {
      warnings.push(
        'Un apéndice colgante se conservó en la tapa; puede requerir soportes de árbol "solo en la placa".',
      );
    }
    return {
      base: finishPart(base, 'base', warnings),
      cap: capPart,
      baseCavity,
      capCavity,
      cutHeightMm: baseTopZ,
      plateZMm: baseTopZ - pocketDepth,
      warnings,
      bands: [
        { label: 'Pedestal Tapa MX', colorHex: config.baseColorHex, slot: 'mesh-base', heightMm: Math.min(padH, capPart.heightMm) },
        { label: 'Figura Superior', colorHex: config.capColorHex, slot: 'mesh-cap', heightMm: Math.max(0, capPart.heightMm - padH) },
      ],
    };
  }

  const baseCavity = createBaseCavity(tolerances, cutZ, pocketDepth);
  const cutCapCavity = createCapCavity(tolerances, FIGURE_CAP_POCKET_DEPTH_MM, cutZ, selfSupportingRoof);
  let { lower, upper } = splitAndCarve(shells, cutZ, baseCavity, cutCapCavity);
  let reattachedToCap = false;
  if (preserveProtrusions) {
    const reassigned = reassignCutProtrusions(lower, upper, cutZ, config, cutCapCavity, warnings);
    lower = reassigned.lower;
    upper = reassigned.upper;
    reattachedToCap = reassigned.reattachedToCap;
  }

  if (!summary.meetsSwitchRequirements) {
    const reasons: string[] = [];
    if (summary.lowerHeightMm < minBaseHeight - 0.05) {
      reasons.push(`la base mide ${summary.lowerHeightMm.toFixed(1)} mm y necesita ${minBaseHeight.toFixed(1)} mm`);
    }
    if (summary.upperHeightMm < FIGURE_CAP_POCKET_DEPTH_MM + CAP_ROOF_THICKNESS_MM - 0.05) {
      reasons.push(
        `la tapa mide ${summary.upperHeightMm.toFixed(1)} mm y necesita ${(FIGURE_CAP_POCKET_DEPTH_MM + CAP_ROOF_THICKNESS_MM).toFixed(1)} mm`,
      );
    }
    if (summary.minWallMm < MIN_WALL_MM) {
      reasons.push(
        summary.minWallMm < 0.05
          ? 'el hueco del switch atraviesa la pared de la figura'
          : `la pared más fina queda en ${summary.minWallMm.toFixed(2)} mm (mínimo ${MIN_WALL_MM} mm)`,
      );
    }
    warnings.push(
      `El switch no cabe bien: ${reasons.join('; ')}. Activa "Auto-ajustar tamaño", mueve el plano de corte o usa el pedestal de refuerzo.`,
    );
  }

  const base = finishPart(lower, 'base', warnings);
  const cap = finishPart(upper.map((p) => shiftZ(p, -cutZ)), 'tapa', warnings);
  if (reattachedToCap && groundPart(cap)) {
    warnings.push(
      'Un apéndice colgante se conservó en la tapa; puede requerir soportes de árbol "solo en la placa".',
    );
  }
  return {
    base,
    cap,
    baseCavity,
    capCavity: createCapCavity(tolerances, FIGURE_CAP_POCKET_DEPTH_MM, 0, selfSupportingRoof),
    cutHeightMm: cutZ,
    plateZMm: cutZ - pocketDepth,
    warnings,
    bands: [{ label: 'Tapa Figura 3D', colorHex: config.capColorHex, slot: 'mesh-cap', heightMm: cap.heightMm }],
  };
}

function carveCapOnlyFigure(
  source: ReturnType<typeof getFigureSource>,
  placement: THREE.Matrix4,
  summary: MeshTransformSummary,
  config: Mesh3DConfig,
  tolerances: SwitchTolerances,
): Omit<CarvedFigure, 'key'> {
  const warnings: string[] = [];
  const selfSupportingRoof = config.selfSupportingRoof ?? true;
  const footprint = getMinimumFootprintMm(tolerances);
  const side = (section: number, full: number): number =>
    config.addReinforcementPedestal
      ? Math.max(footprint, full + 2)
      : Math.max(footprint, Math.min(section + 2, full + 1));
  const padW = side(summary.sectionWidthMm, summary.widthMm);
  const padD = side(summary.sectionDepthMm, summary.depthMm);
  const radius = Math.min(6, Math.min(padW, padD) * 0.2);
  const capBaseHeightMm = getCapBaseHeightMm(tolerances);

  const outerBase = geometryFromPositions(prism(padW, padD, radius, getBaseHeightMm(tolerances), 0.4));
  const baseSolid = takePositions(
    buildMxBaseFromOuterSolid(outerBase, tolerances, { enabled: false } as KeyringConfig, { switchStyle: 'compact' }),
  );
  outerBase.dispose();

  const outerCap = geometryFromPositions(prism(padW * 0.96, padD * 0.96, radius * 0.9, capBaseHeightMm, 0.3));
  const capBody = takePositions(buildMxCapFromOuterSolid(outerCap, tolerances, { selfSupportingRoof }));
  outerCap.dispose();

  let sourceShells = source.shells.map((s) => transformShell(s, placement));
  if ((config.flatBottomTrimMm ?? 0) > 0) {
    sourceShells = trimShellsAtGround(sourceShells);
  }
  const seat = new THREE.Matrix4().makeTranslation(0, 0, capBaseHeightMm - CAP_ONLY_SINK_MM);
  const figure = sourceShells.map((s) => transformShell(s, seat).pos);
  const cap = finishPart([capBody, ...figure], 'tapa', warnings);
  const base = finishPart([baseSolid], 'base', warnings);

  return {
    base,
    cap,
    baseCavity: createBaseCavity(tolerances, getBaseHeightMm(tolerances)),
    capCavity: createCapCavity(tolerances, undefined, 0, selfSupportingRoof),
    cutHeightMm: base.heightMm,
    plateZMm: base.heightMm,
    warnings,
    bands: [
      { label: 'Base de Tapa', colorHex: config.baseColorHex, slot: 'mesh-base', heightMm: capBaseHeightMm },
      { label: 'Figura 3D', colorHex: config.capColorHex, slot: 'mesh-cap', heightMm: Math.max(0.2, cap.heightMm - capBaseHeightMm) },
    ],
  };
}

function carveFigure(
  sourceGeometry: THREE.BufferGeometry,
  config: Mesh3DConfig,
  tolerances: SwitchTolerances,
): CarvedFigure {
  // Solo lo que cambia la forma: ni argolla, ni colores visibles, ni altura de capa
  const { fileName: _file, baseColorHex, capColorHex, ...shape } = config;
  const { layerHeightMm: _layer, ...cavity } = tolerances;
  const key = JSON.stringify([shape, cavity]);
  const known = carvedCache.get(sourceGeometry);
  if (known?.key === key) {
    const bands = known.bands.map((band) => ({
      ...band,
      colorHex: band.slot === 'mesh-base' ? baseColorHex : capColorHex,
    }));
    return { ...known, bands };
  }

  const summary = computeMeshTransformSummary(sourceGeometry, config, tolerances);
  if (summary.triangleCount === 0) {
    throw new Error('La geometría externa está vacía o tiene dimensiones inválidas.');
  }
  const source = getFigureSource(sourceGeometry);
  const placement = new THREE.Matrix4()
    .makeTranslation(...summary.offsetMm)
    .multiply(new THREE.Matrix4().makeScale(summary.scaleFactor, summary.scaleFactor, summary.scaleFactor))
    .multiply(buildMeshOrientationMatrix(config));

  const carve = config.convertMode === 'split' ? carveSplitFigure : carveCapOnlyFigure;
  const carved: CarvedFigure = { key, ...carve(source, placement, summary, config, tolerances) };
  const openEdges = countSourceOpenEdges(source);
  if (openEdges > 0) {
    carved.warnings.push(
      `La malla original tiene ${openEdges.toLocaleString('es-GT')} aristas abiertas; OrcaSlicer reparará esos huecos al importar. Revisa la vista por capas.`,
    );
  }
  carvedCache.set(sourceGeometry, carved);
  return carved;
}

/** Añade cáscaras ya cerradas a una pieza tallada; el laminador las funde por solape. */
function assemble(part: Part, extra: THREE.BufferGeometry | null): THREE.BufferGeometry {
  const extraPos = extra ? positionsOf(extra) : null;
  const extraNorm = extra ? (extra.getAttribute('normal').array as Float32Array) : null;
  const length = part.positions.length + (extraPos?.length ?? 0);
  const pos = new Float32Array(length);
  const norm = new Float32Array(length);
  pos.set(part.positions);
  norm.set(part.normals);
  if (extraPos && extraNorm) {
    pos.set(extraPos, part.positions.length);
    norm.set(extraNorm, part.positions.length);
  }
  extra?.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((length / 3) * 2), 2));
  geometry.userData.__csgNormalized = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Convierte cualquier BufferGeometry externa en un clicker MX listo para imprimir.
 * - Centra el switch en el cuerpo de la figura y la escala hasta dejar pared real suficiente.
 * - No añade bloques de refuerzo salvo que `config.addReinforcementPedestal` sea `true`.
 * - El tallado se guarda por malla: mover la argolla o cambiar colores no vuelve a cortar.
 */
export function convertExternalMeshToClicker(
  sourceGeometry: THREE.BufferGeometry,
  config: Mesh3DConfig,
  tolerances: SwitchTolerances,
  keyring: KeyringConfig,
  infillFactor = 0.45,
  magnet?: MagnetConfig,
): ClickerBuildResult {
  const carved = carveFigure(sourceGeometry, config, tolerances);

  const { base } = carved;
  const keyringBaseHeight = Math.min(base.heightMm, carved.cutHeightMm);
  base.anchors ??= measureKeyringAnchors(base.positions, getKeyringHeightMm(keyringBaseHeight));
  const lug = carveAddon(createKeyringGeometry(keyring, base.anchors, keyringBaseHeight), carved.baseCavity);
  let baseGeometry = assemble(base, lug);
  const magnetWarnings: string[] = [];
  if (magnet?.enabled) {
    const pocketed = applyMagnetPocketToBase(baseGeometry, tolerances, magnet, {
      switchStyle: config.switchStyle,
      clickGapMm: config.clickGapMm,
      switchPositionsX: [0],
    });
    if (pocketed.geometry !== baseGeometry) {
      baseGeometry.dispose();
      baseGeometry = pocketed.geometry;
    }
    magnetWarnings.push(...pocketed.warnings);
  }

  let capGeometry = assemble(carved.cap, null);
  const crown = carveAddon(createCrownKeyringGeometry(keyring, capGeometry), carved.capCavity);
  if (crown) {
    capGeometry.dispose();
    capGeometry = assemble(carved.cap, crown);
  }

  const warnings = [
    ...carved.warnings,
    ...magnetWarnings,
    ...validateGeometry(baseGeometry).warnings,
    ...validateGeometry(capGeometry).warnings,
  ];
  const metrics = estimatePrintMetrics(baseGeometry, capGeometry, infillFactor);
  baseGeometry.computeBoundingBox();
  const baseMaxZ = baseGeometry.boundingBox?.max.z ?? base.heightMm;
  const plateDepthMm =
    config.convertMode === 'split' ? Math.max(0, baseMaxZ - carved.plateZMm) : 0;

  return {
    baseGeometry,
    capGeometry,
    colorLayers: computeColorLayers(carved.bands, tolerances.layerHeightMm, 0),
    plateDepthMm,
    keyringAnchors: base.anchors,
    capBodyVertexCount: carved.cap.positions.length / 3,
    switchPositionsX: [0],
    estimatedVolumeCm3: metrics.volumeCm3,
    estimatedGramsPLA: metrics.gramsPLA,
    warnings,
  };
}
