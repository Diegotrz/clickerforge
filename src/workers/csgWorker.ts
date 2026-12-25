import * as THREE from 'three';
import { positionsOf } from '../cad/geometryOps';
import type {
  ClickerBuildResult,
  Image25DConfig,
  KeyringConfig,
  MagnetConfig,
  Mesh3DConfig,
  SwitchTolerances,
  TemplateConfig,
} from '../types/clicker';
import { buildImage25DClickerFromGrid } from '../generators/image25d';
import { convertExternalMeshToClicker } from '../generators/meshConverter';
import { buildTemplateClicker } from '../generators/templates';

/** Mallas sin índice: posición y normal por esquina. */
export interface SerializedGeometryBuffers {
  position: Float32Array;
  normal: Float32Array;
}

interface CommonRequest {
  jobId: number;
  tolerances: SwitchTolerances;
  keyring: KeyringConfig;
  magnet?: MagnetConfig;
  infillFactor: number;
}

export type CsgWorkerRequest = CommonRequest &
  (
    | { mode: 'template'; templateConfig: TemplateConfig }
    | {
        mode: 'image25d';
        imageConfig: Image25DConfig;
        heightGrid: { width: number; height: number; data: Float32Array };
      }
    | {
        mode: 'mesh3d';
        meshConfig: Mesh3DConfig;
        meshKey: string;
        /** Solo se envía si cambió el `meshKey` o tras reiniciar el worker. */
        sourcePositions?: Float32Array;
      }
  );

export type CsgWorkerResponse =
  | ({
      ok: true;
      jobId: number;
      baseBuffers: SerializedGeometryBuffers;
      capBuffers: SerializedGeometryBuffers;
    } & Omit<ClickerBuildResult, 'baseGeometry' | 'capGeometry'>)
  | { ok: false; jobId: number; error: string };

const workerScope = self as unknown as {
  postMessage: (message: CsgWorkerResponse, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<CsgWorkerRequest>) => void) | null;
};

let sourceMesh: { key: string; geometry: THREE.BufferGeometry } | null = null;

/** Un buffer que solo cubre parte de su ArrayBuffer se copia: transferirlo se llevaría lo demás. */
function transferable(array: Float32Array): Float32Array {
  return array.byteLength === array.buffer.byteLength ? array : array.slice();
}

function serializeGeometry(geometry: THREE.BufferGeometry): SerializedGeometryBuffers {
  const normal = geometry.getAttribute('normal').array as Float32Array;
  return { position: transferable(positionsOf(geometry)), normal: transferable(normal) };
}

function build(req: CsgWorkerRequest): ClickerBuildResult {
  if (req.mode === 'template') {
    return buildTemplateClicker(
      req.templateConfig,
      req.tolerances,
      req.keyring,
      req.infillFactor,
      req.magnet,
    );
  }
  if (req.mode === 'image25d') {
    return buildImage25DClickerFromGrid(
      req.heightGrid,
      req.imageConfig,
      req.tolerances,
      req.keyring,
      req.infillFactor,
      req.magnet,
    );
  }
  if (req.sourcePositions) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(req.sourcePositions, 3));
    sourceMesh = { key: req.meshKey, geometry };
  }
  if (sourceMesh?.key !== req.meshKey) {
    throw new Error('No hay malla externa cargada en el worker CSG.');
  }
  return convertExternalMeshToClicker(
    sourceMesh.geometry,
    req.meshConfig,
    req.tolerances,
    req.keyring,
    req.infillFactor,
    req.magnet,
  );
}

workerScope.onmessage = (event) => {
  const req = event.data;
  try {
    const { baseGeometry, capGeometry, ...rest } = build(req);
    const baseBuffers = serializeGeometry(baseGeometry);
    const capBuffers = serializeGeometry(capGeometry);
    workerScope.postMessage({ ...rest, ok: true, jobId: req.jobId, baseBuffers, capBuffers }, [
      baseBuffers.position.buffer,
      baseBuffers.normal.buffer,
      capBuffers.position.buffer,
      capBuffers.normal.buffer,
    ]);
  } catch (err) {
    workerScope.postMessage({
      ok: false,
      jobId: req.jobId,
      error: err instanceof Error ? err.message : 'Error inesperado al ejecutar CSG en el Web Worker.',
    });
  }
};
