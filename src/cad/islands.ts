import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { createEmptyNormalizedGeometry, geometryFromPositions, positionsOf } from './geometryOps';
import { concatPositions, splitShells, type Shell } from './meshShells';

const IDENTITY = new THREE.Matrix4();
/** Por debajo de esto un fragmento suelto no llega a imprimirse con boquilla de 0.4 mm. */
const MIN_SHELL_VOLUME_MM3 = 0.4;

function boxesOverlap(a: Shell, b: Shell): boolean {
  for (let k = 0; k < 3; k++) {
    if (a.min[k] > b.max[k] || b.min[k] > a.max[k]) return false;
  }
  return true;
}

function bvhOf(shell: Shell): MeshBVH {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(shell.pos, 3));
  const bvh = new MeshBVH(geo);
  // `Object.assign` evita el choque de tipos con la copia de three-mesh-bvh que trae drei
  Object.assign(geo, { boundsTree: bvh });
  return bvh;
}

/**
 * Conserva la cáscara principal y todas las que la atraviesan, directa o indirectamente:
 * orejas, hocico, relieves o argollas que solapan el cuerpo sin compartir vértices se
 * imprimen fundidas con él. Solo descarta lo que de verdad quedaría suelto en el aire.
 */
export function keepAttachedShells(shells: Shell[], minVolumeMm3 = MIN_SHELL_VOLUME_MM3): Shell[] {
  if (shells.length <= 1) return shells;
  const [main, ...rest] = [...shells].sort((a, b) => Math.abs(b.volumeMm3) - Math.abs(a.volumeMm3));
  let pending = rest.filter((s) => Math.abs(s.volumeMm3) >= minVolumeMm3);
  const kept = [main];
  if (pending.length === 0) return kept;

  const trees = new Map<Shell, MeshBVH>();
  const treeOf = (s: Shell): MeshBVH => {
    let tree = trees.get(s);
    if (!tree) {
      tree = bvhOf(s);
      trees.set(s, tree);
    }
    return tree;
  };

  for (let i = 0; i < kept.length && pending.length > 0; i++) {
    const anchor = kept[i];
    pending = pending.filter((s) => {
      if (!boxesOverlap(anchor, s)) return true;
      if (!treeOf(anchor).intersectsGeometry(treeOf(s).geometry, IDENTITY)) return true;
      kept.push(s);
      return false;
    });
  }
  return kept;
}

/**
 * Elimina fragmentos sueltos de una geometría conservando el sólido principal y todo lo que
 * lo atraviesa. Ver {@link keepAttachedShells}.
 */
export function removeFloatingIslands(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const shells = splitShells(positionsOf(geometry));
  if (shells.length === 0) return createEmptyNormalizedGeometry();
  return geometryFromPositions(concatPositions(keepAttachedShells(shells).map((s) => s.pos)));
}
