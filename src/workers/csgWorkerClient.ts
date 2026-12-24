import * as THREE from 'three';
import type {
  ClickerBuildResult,
  Image25DConfig,
  KeyringConfig,
  Mesh3DConfig,
  SwitchTolerances,
  TemplateConfig,
} from '../types/clicker';
import type {
  CsgWorkerRequest,
  CsgWorkerResponse,
  SerializedGeometryBuffers,
} from './csgWorker';

const STALE_JOB_RESTART_MS = 1500;

function extractGeometryCopies(geometry: THREE.BufferGeometry): SerializedGeometryBuffers {
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  const uvAttr = geometry.getAttribute('uv');

  const copyAttr = (attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, itemSize: number, fallbackCount: number): Float32Array => {
    if (!attr) {
      return new Float32Array(fallbackCount * itemSize);
    }
    if (!(attr instanceof THREE.InterleavedBufferAttribute) && attr.array instanceof Float32Array) {
      return attr.array.slice();
    }
    const out = new Float32Array(attr.count * itemSize);
    for (let i = 0; i < attr.count; i++) {
      out[i * itemSize] = attr.getX(i);
      if (itemSize >= 2) out[i * itemSize + 1] = attr.getY(i);
      if (itemSize >= 3) out[i * itemSize + 2] = attr.getZ(i);
    }
    return out;
  };

  const count = posAttr ? posAttr.count : 0;
  return {
    position: copyAttr(posAttr, 3, count),
    normal: copyAttr(normAttr, 3, count),
    uv: copyAttr(uvAttr, 2, count),
  };
}

function buildGeometryFromBuffers(buffers: SerializedGeometryBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(buffers.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(buffers.normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(buffers.uv, 2));
  geo.userData.__csgNormalized = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export type CsgJobInput =
  | {
      mode: 'template';
      tolerances: SwitchTolerances;
      keyring: KeyringConfig;
      infillFactor: number;
      templateConfig: TemplateConfig;
    }
  | {
      mode: 'image25d';
      tolerances: SwitchTolerances;
      keyring: KeyringConfig;
      infillFactor: number;
      imageConfig: Image25DConfig;
      heightGrid: { width: number; height: number; data: Float32Array };
    }
  | {
      mode: 'mesh3d';
      tolerances: SwitchTolerances;
      keyring: KeyringConfig;
      infillFactor: number;
      meshConfig: Mesh3DConfig;
      meshKey: string;
      sourceGeometry: THREE.BufferGeometry;
    };

export interface CsgWorkerCallbacks {
  onResult: (result: ClickerBuildResult) => void;
  onError: (message: string) => void;
}

/**
 * Cliente dedicado para ejecutar operaciones CSG pesadas en un Web Worker con Float32Array transferibles.
 * - Descarta respuestas obsoletas mediante `jobId` incremental.
 * - Reinicia el worker si un trabajo anterior lleva más de 1.5s bloqueado.
 * - Cachea `sourceGeometry` por `meshKey` dentro del worker para evitar re-transferencias.
 */
export class CsgWorkerClient {
  private worker: Worker | null = null;
  private latestJobId = 0;
  private activeJobId: number | null = null;
  private activeJobStartedAt = 0;
  private sentMeshKey: string | null = null;
  private callbacks: CsgWorkerCallbacks;

  constructor(callbacks: CsgWorkerCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./csgWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.sentMeshKey = null;
      this.worker.onmessage = (event: MessageEvent<CsgWorkerResponse>) => {
        const res = event.data;
        if (res.jobId === this.activeJobId) {
          this.activeJobId = null;
        }
        // Descartar respuestas obsoletas si ya se solicitó un cálculo más reciente
        if (res.jobId !== this.latestJobId) {
          return;
        }
        if (!res.ok) {
          this.callbacks.onError(res.error);
          return;
        }
        const baseGeometry = buildGeometryFromBuffers(res.baseBuffers);
        const capGeometry = buildGeometryFromBuffers(res.capBuffers);
        this.callbacks.onResult({
          baseGeometry,
          capGeometry,
          colorLayers: res.colorLayers,
          estimatedVolumeCm3: res.estimatedVolumeCm3,
          estimatedGramsPLA: res.estimatedGramsPLA,
          warnings: res.warnings,
        });
      };
      this.worker.onerror = (event) => {
        this.callbacks.onError(event.message || 'Fallo interno en el Web Worker CSG.');
      };
    }
    return this.worker;
  }

  private restartWorker() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.activeJobId = null;
    this.sentMeshKey = null;
  }

  submit(input: CsgJobInput): number {
    // Si el worker lleva >1.5s ocupado en un job viejo, lo reiniciamos para atender el estado más reciente
    if (
      this.activeJobId !== null &&
      performance.now() - this.activeJobStartedAt > STALE_JOB_RESTART_MS
    ) {
      this.restartWorker();
    }

    const worker = this.ensureWorker();
    const jobId = ++this.latestJobId;
    this.activeJobId = jobId;
    this.activeJobStartedAt = performance.now();

    if (input.mode === 'template') {
      const msg: CsgWorkerRequest = {
        jobId,
        mode: 'template',
        tolerances: input.tolerances,
        keyring: input.keyring,
        infillFactor: input.infillFactor,
        templateConfig: input.templateConfig,
      };
      worker.postMessage(msg);
      return jobId;
    }

    if (input.mode === 'image25d') {
      const gridCopy = input.heightGrid.data.slice();
      const msg: CsgWorkerRequest = {
        jobId,
        mode: 'image25d',
        tolerances: input.tolerances,
        keyring: input.keyring,
        infillFactor: input.infillFactor,
        imageConfig: input.imageConfig,
        heightGrid: {
          width: input.heightGrid.width,
          height: input.heightGrid.height,
          data: gridCopy,
        },
      };
      worker.postMessage(msg, [gridCopy.buffer]);
      return jobId;
    }

    const needsUpload = input.meshKey !== this.sentMeshKey;
    if (needsUpload) {
      const sourceBuffers = extractGeometryCopies(input.sourceGeometry);
      const msg: CsgWorkerRequest = {
        jobId,
        mode: 'mesh3d',
        tolerances: input.tolerances,
        keyring: input.keyring,
        infillFactor: input.infillFactor,
        meshConfig: input.meshConfig,
        meshKey: input.meshKey,
        sourceBuffers,
      };
      this.sentMeshKey = input.meshKey;
      worker.postMessage(msg, [
        sourceBuffers.position.buffer,
        sourceBuffers.normal.buffer,
        sourceBuffers.uv.buffer,
      ]);
    } else {
      const msg: CsgWorkerRequest = {
        jobId,
        mode: 'mesh3d',
        tolerances: input.tolerances,
        keyring: input.keyring,
        infillFactor: input.infillFactor,
        meshConfig: input.meshConfig,
        meshKey: input.meshKey,
      };
      worker.postMessage(msg);
    }

    return jobId;
  }

  dispose() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.activeJobId = null;
    this.sentMeshKey = null;
  }
}
