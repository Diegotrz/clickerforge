import * as THREE from 'three';
import type {
  ColorLayerSpec,
  Image25DConfig,
  KeyringConfig,
  Mesh3DConfig,
  SwitchTolerances,
  TemplateConfig,
} from '../types/clicker';
import { buildImage25DClickerFromGrid } from '../generators/image25d';
import { convertExternalMeshToClicker } from '../generators/meshConverter';
import { buildTemplateClicker } from '../generators/templates';

export interface SerializedGeometryBuffers {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
}

export type CsgWorkerRequest =
  | {
      jobId: number;
      mode: 'template';
      tolerances: SwitchTolerances;
      keyring: KeyringConfig;
      infillFactor: number;
      templateConfig: TemplateConfig;
    }
  | {
      jobId: number;
      mode: 'image25d';
      tolerances: SwitchTolerances;
      keyring: KeyringConfig;
      infillFactor: number;
      imageConfig: Image25DConfig;
      heightGrid: { width: number; height: number; data: Float32Array };
    }
  | {
      jobId: number;
      mode: 'mesh3d';
      tolerances: SwitchTolerances;
      keyring: KeyringConfig;
      infillFactor: number;
      meshConfig: Mesh3DConfig;
      meshKey: string;
      /** Solo se envía si cambió el `meshKey` o tras reiniciar el worker. */
      sourceBuffers?: SerializedGeometryBuffers;
    };

export type CsgWorkerResponse =
  | {
      ok: true;
      jobId: number;
      mode: 'template' | 'image25d' | 'mesh3d';
      baseBuffers: SerializedGeometryBuffers;
      capBuffers: SerializedGeometryBuffers;
      colorLayers: ColorLayerSpec[];
      estimatedVolumeCm3: number;
      estimatedGramsPLA: number;
      warnings: string[];
    }
  | {
      ok: false;
      jobId: number;
      error: string;
    };

let cachedMeshKey: string | null = null;
let cachedMeshGeometry: THREE.BufferGeometry | null = null;

const workerScope = self as unknown as {
  postMessage: (message: CsgWorkerResponse, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<CsgWorkerRequest>) => void) | null;
};

function makeTransferableFloat32(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  if (!(attr instanceof THREE.InterleavedBufferAttribute) && attr.array instanceof Float32Array) {
    const arr = attr.array;
    if (arr.byteOffset === 0 && arr.byteLength === arr.buffer.byteLength) {
      return arr;
    }
    return arr.slice();
  }
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) {
    out[i * attr.itemSize] = attr.getX(i);
    if (attr.itemSize >= 2) out[i * attr.itemSize + 1] = attr.getY(i);
    if (attr.itemSize >= 3) out[i * attr.itemSize + 2] = attr.getZ(i);
  }
  return out;
}

function serializeGeometry(geometry: THREE.BufferGeometry): SerializedGeometryBuffers {
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  const uvAttr = geometry.getAttribute('uv');

  return {
    position: posAttr ? makeTransferableFloat32(posAttr) : new Float32Array(0),
    normal: normAttr ? makeTransferableFloat32(normAttr) : new Float32Array(0),
    uv: uvAttr ? makeTransferableFloat32(uvAttr) : new Float32Array(0),
  };
}

function deserializeGeometry(buffers: SerializedGeometryBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(buffers.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(buffers.normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(buffers.uv, 2));
  geo.userData.__csgNormalized = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

self.onmessage = (event: MessageEvent<CsgWorkerRequest>) => {
  const req = event.data;

  try {
    let result;

    if (req.mode === 'template') {
      result = buildTemplateClicker(
        req.templateConfig,
        req.tolerances,
        req.keyring,
        req.infillFactor,
      );
    } else if (req.mode === 'image25d') {
      result = buildImage25DClickerFromGrid(
        req.heightGrid,
        req.imageConfig,
        req.tolerances,
        req.keyring,
        req.infillFactor,
      );
    } else {
      if (req.sourceBuffers && req.meshKey !== cachedMeshKey) {
        cachedMeshGeometry?.dispose();
        cachedMeshGeometry = deserializeGeometry(req.sourceBuffers);
        cachedMeshKey = req.meshKey;
      }
      if (!cachedMeshGeometry) {
        throw new Error('No hay malla externa cargada en el worker CSG.');
      }
      result = convertExternalMeshToClicker(
        cachedMeshGeometry,
        req.meshConfig,
        req.tolerances,
        req.keyring,
        req.infillFactor,
      );
    }

    const baseBuffers = serializeGeometry(result.baseGeometry);
    const capBuffers = serializeGeometry(result.capGeometry);
    result.baseGeometry.dispose();
    result.capGeometry.dispose();

    const response: CsgWorkerResponse = {
      ok: true,
      jobId: req.jobId,
      mode: req.mode,
      baseBuffers,
      capBuffers,
      colorLayers: result.colorLayers,
      estimatedVolumeCm3: result.estimatedVolumeCm3,
      estimatedGramsPLA: result.estimatedGramsPLA,
      warnings: result.warnings,
    };

    const transferList: Transferable[] = [
      baseBuffers.position.buffer,
      baseBuffers.normal.buffer,
      baseBuffers.uv.buffer,
      capBuffers.position.buffer,
      capBuffers.normal.buffer,
      capBuffers.uv.buffer,
    ];

    workerScope.postMessage(response, transferList);
  } catch (err) {
    const response: CsgWorkerResponse = {
      ok: false,
      jobId: req.jobId,
      error:
        err instanceof Error
          ? err.message
          : 'Error inesperado al ejecutar CSG en el Web Worker.',
    };
    workerScope.postMessage(response);
  }
};
