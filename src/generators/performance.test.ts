import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYRING, DEFAULT_TOLERANCES } from '../types/clicker';
import { normalizeGeometryForCSG } from '../cad/csgOps';
import { CLEAN_MESH, MESH_CONFIG, checkIntegrity } from '../test/clickerAudit';
import { convertExternalMeshToClicker } from './meshConverter';

/** Figura orgánica cerrada de ~100k triángulos, con relieve en toda la superficie. */
function denseFigure(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(18, 316, 158);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    v.multiplyScalar(
      1 + 0.12 * Math.sin(n.y * 7) + 0.02 * Math.sin(n.x * 40) * Math.cos(n.z * 37) * (1 - n.y * n.y),
    );
    p.setXYZ(i, v.x, v.y * 1.35, v.z);
  }
  return g;
}

describe('malla densa de 100k triángulos', () => {
  const source = normalizeGeometryForCSG(denseFigure());
  const timed = (position: 'top' | 'left' | 'crown', offsetXMm = 0) => {
    const start = performance.now();
    const result = convertExternalMeshToClicker(source, MESH_CONFIG, DEFAULT_TOLERANCES, {
      ...DEFAULT_KEYRING,
      position,
      offsetXMm,
    });
    return { result, ms: performance.now() - start };
  };

  // Antes: ~4.3 s por conversión y otro tanto por mover la argolla. Los límites dejan margen
  // amplio para un equipo cargado; lo que vigilan es que no vuelva el coste del CSG completo.
  it('convierte sin CSG completo y mover la argolla no vuelve a cortar la figura', { timeout: 30_000 }, () => {
    const cold = timed('top');
    expect(source.getAttribute('position').count / 3).toBeGreaterThan(95_000);
    expect(checkIntegrity(cold.result.baseGeometry)).toEqual(CLEAN_MESH);
    expect(checkIntegrity(cold.result.capGeometry)).toEqual(CLEAN_MESH);
    expect(cold.ms).toBeLessThan(3000);

    const ringOnly = Math.min(timed('left').ms, timed('crown', 1).ms, timed('crown', 2).ms);
    expect(ringOnly).toBeLessThan(cold.ms / 2);
  });
});
