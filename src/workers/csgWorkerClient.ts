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
import type { CsgWorkerRequest, CsgWorkerResponse, SerializedGeometryBuffers } from './csgWorker';

/** Un cálculo que pasa de aquí se da por colgado; reiniciar antes costaría la caché del worker. */
const STUCK_JOB_MS = 8000;

function buildGeometryFromBuffers(buffers: SerializedGeometryBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(buffers.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(buffers.normal, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

interface CommonJobInput {
  tolerances: SwitchTolerances;
  keyring: KeyringConfig;
  magnet?: MagnetConfig;
  infillFactor: number;
}

export type CsgJobInput = CommonJobInput &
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
        sourceGeometry: THREE.BufferGeometry;
      }
  );

export interface CsgWorkerCallbacks {
  onResult: (result: ClickerBuildResult) => void;
  onError: (message: string) => void;
}

/**
 * Cliente del Web Worker CSG.
 * - Un trabajo en curso y, como mucho, uno en espera: el más reciente reemplaza al que esperaba,
 *   así arrastrar un control no acumula cálculos obsoletos.
 * - La malla externa se envía una sola vez por `meshKey`; el worker la conserva.
 * - Solo reinicia el worker si un cálculo se cuelga.
 */
export class CsgWorkerClient {
  private worker: Worker | null = null;
  private jobCounter = 0;
  private active: { jobId: number; startedAt: number } | null = null;
  private queued: { jobId: number; input: CsgJobInput } | null = null;
  private sentMeshKey: string | null = null;
  private readonly callbacks: CsgWorkerCallbacks;

  constructor(callbacks: CsgWorkerCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./csgWorker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    this.sentMeshKey = null;
    worker.onmessage = (event: MessageEvent<CsgWorkerResponse>) => this.handleResponse(event.data);
    worker.onerror = (event) => {
      const next = this.queued;
      this.stopWorker();
      if (next) this.dispatch(next.jobId, next.input);
      else this.callbacks.onError(event.message || 'Fallo interno en el Web Worker CSG.');
    };
    return worker;
  }

  private handleResponse(res: CsgWorkerResponse): void {
    if (res.jobId !== this.active?.jobId) return;
    this.active = null;
    if (this.queued) {
      const { jobId, input } = this.queued;
      this.queued = null;
      this.dispatch(jobId, input);
      return;
    }
    if (!res.ok) {
      this.callbacks.onError(res.error);
      return;
    }
    const { baseBuffers, capBuffers, ok: _ok, jobId: _jobId, ...rest } = res;
    this.callbacks.onResult({
      ...rest,
      baseGeometry: buildGeometryFromBuffers(baseBuffers),
      capGeometry: buildGeometryFromBuffers(capBuffers),
    });
  }

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.active = null;
    this.queued = null;
    this.sentMeshKey = null;
  }

  submit(input: CsgJobInput): number {
    const jobId = ++this.jobCounter;
    if (this.active && performance.now() - this.active.startedAt > STUCK_JOB_MS) {
      this.stopWorker();
    }
    if (this.active) this.queued = { jobId, input };
    else this.dispatch(jobId, input);
    return jobId;
  }

  private dispatch(jobId: number, input: CsgJobInput): void {
    const worker = this.ensureWorker();
    this.active = { jobId, startedAt: performance.now() };

    if (input.mode !== 'mesh3d') {
      worker.postMessage({ ...input, jobId } satisfies CsgWorkerRequest);
      return;
    }

    const { sourceGeometry, ...message } = input;
    if (input.meshKey === this.sentMeshKey) {
      worker.postMessage({ ...message, jobId } satisfies CsgWorkerRequest);
      return;
    }
    // Copia: el hilo principal sigue usando la malla para la vista previa
    const sourcePositions = positionsOf(sourceGeometry).slice();
    this.sentMeshKey = input.meshKey;
    worker.postMessage({ ...message, jobId, sourcePositions } satisfies CsgWorkerRequest, [
      sourcePositions.buffer,
    ]);
  }

  dispose(): void {
    this.stopWorker();
  }
}
