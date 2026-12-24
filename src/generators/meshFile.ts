import * as THREE from 'three';
import { mergeGeometriesClean, normalizeGeometryForCSG, validateGeometry } from '../cad/geometryOps';

/** Un nodo con escala negativa (espejo de Blender) invierte sus caras: se reordenan los vértices. */
function mirrorWinding(geometry: THREE.BufferGeometry): void {
  for (const attr of Object.values(geometry.attributes)) {
    const size = attr.itemSize;
    for (let v = 0; v + 2 < attr.count; v += 3) {
      for (let k = 0; k < size; k++) {
        const tmp = attr.getComponent(v + 1, k);
        attr.setComponent(v + 1, k, attr.getComponent(v + 2, k));
        attr.setComponent(v + 2, k, tmp);
      }
    }
  }
}

/**
 * Carga un archivo .STL, .GLB o .GLTF y devuelve una sola BufferGeometry normalizada.
 */
export async function parseUploadedMeshFile(file: File): Promise<THREE.BufferGeometry> {
  const lower = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();

  if (lower.endsWith('.stl')) {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const loader = new STLLoader();
    const raw = loader.parse(buffer);
    const normalized = normalizeGeometryForCSG(raw);
    raw.dispose();
    if (!validateGeometry(normalized).valid) {
      normalized.dispose();
      throw new Error(`El archivo STL "${file.name}" no contiene triángulos válidos.`);
    }
    return normalized;
  }

  if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    let gltf: { scene: THREE.Group };
    try {
      gltf = await loader.parseAsync(buffer, '');
    } catch (error) {
      const reason =
        error instanceof SyntaxError
          ? 'está dañado o no es un GLB/GLTF'
          : error instanceof Error
            ? error.message
            : String(error);
      throw new Error(`No se pudo leer "${file.name}": ${reason}`, { cause: error });
    }

    gltf.scene.updateMatrixWorld(true);
    const meshes: THREE.BufferGeometry[] = [];
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        const cloned = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
        cloned.applyMatrix4(obj.matrixWorld);
        if (obj.matrixWorld.determinant() < 0) mirrorWinding(cloned);
        meshes.push(cloned);
        obj.geometry.dispose();
      }
    });

    if (meshes.length === 0) {
      throw new Error(`El archivo "${file.name}" no contiene ninguna malla 3D utilizable.`);
    }

    const merged =
      meshes.length === 1 ? normalizeGeometryForCSG(meshes[0]) : mergeGeometriesClean(meshes);
    for (const g of meshes) g.dispose();
    if (!validateGeometry(merged).valid) {
      merged.dispose();
      throw new Error(`Las mallas en "${file.name}" no generaron geometría válida.`);
    }
    return merged;
  }

  throw new Error(`Formato no soportado para "${file.name}". Usa archivos .STL, .GLB o .GLTF.`);
}
