import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_KEYRING, DEFAULT_TOLERANCES, type ClickerBuildResult } from '../types/clicker';
import { MESH_CONFIG } from '../test/clickerAudit';
import type { CsgWorkerRequest, CsgWorkerResponse } from './csgWorker';
import { CsgWorkerClient, type CsgJobInput } from './csgWorkerClient';

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((event: { data: CsgWorkerResponse }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  received: CsgWorkerRequest[] = [];
  terminated = false;

  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(message: CsgWorkerRequest): void {
    this.received.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  finish(request: CsgWorkerRequest): void {
    const buffers = () => ({ position: new Float32Array(9), normal: new Float32Array(9) });
    this.onmessage?.({
      data: {
        ok: true, jobId: request.jobId, baseBuffers: buffers(), capBuffers: buffers(),
        colorLayers: [], warnings: [`trabajo ${request.jobId}`], estimatedVolumeCm3: 1, estimatedGramsPLA: 1,
      },
    });
  }
}

const source = new THREE.BoxGeometry(10, 10, 10);
const job = (cutRatio: number, meshKey = 'a'): CsgJobInput => ({
  mode: 'mesh3d',
  meshConfig: { ...MESH_CONFIG, cutRatio },
  meshKey,
  sourceGeometry: source,
  tolerances: DEFAULT_TOLERANCES,
  keyring: DEFAULT_KEYRING,
  infillFactor: 0.45,
});

describe('CsgWorkerClient', () => {
  let results: ClickerBuildResult[];
  let errors: string[];
  let client: CsgWorkerClient;

  beforeEach(() => {
    FakeWorker.all = [];
    vi.stubGlobal('Worker', FakeWorker);
    vi.useFakeTimers({ toFake: ['performance'] });
    results = [];
    errors = [];
    client = new CsgWorkerClient({ onResult: (r) => results.push(r), onError: (m) => errors.push(m) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('20 cambios seguidos calculan solo el primero y el último, con un único worker', () => {
    for (let i = 0; i < 20; i++) client.submit(job(0.3 + i * 0.01));
    expect(FakeWorker.all).toHaveLength(1);
    const [worker] = FakeWorker.all;
    expect(worker.received).toHaveLength(1);

    worker.finish(worker.received[0]);
    expect(results).toHaveLength(0); // ya estaba obsoleto
    expect(worker.received).toHaveLength(2);
    worker.finish(worker.received[1]);
    expect(results.map((r) => r.warnings)).toEqual([['trabajo 20']]);
  });

  it('envía la malla una sola vez por archivo y no toca la original', () => {
    client.submit(job(0.4));
    const [worker] = FakeWorker.all;
    worker.finish(worker.received[0]);
    client.submit(job(0.5));
    worker.finish(worker.received[1]);
    client.submit(job(0.5, 'b'));
    const sent = worker.received.map((m) => (m.mode === 'mesh3d' ? m.sourcePositions?.length : -1));
    expect(sent).toEqual([108, undefined, 108]);
    expect(source.getAttribute('position').count).toBe(24);
  });

  it('un cálculo lento no se cancela; uno colgado reinicia el worker y reenvía la malla', () => {
    client.submit(job(0.4));
    vi.advanceTimersByTime(5000);
    client.submit(job(0.5));
    expect(FakeWorker.all).toHaveLength(1);

    vi.advanceTimersByTime(4000);
    client.submit(job(0.6));
    const [first, second] = FakeWorker.all;
    expect(first.terminated).toBe(true);
    expect(second.received).toHaveLength(1);
    expect(second.received[0]).toHaveProperty('sourcePositions');
  });

  it('si el worker se cae, sigue con lo pendiente en uno nuevo', () => {
    client.submit(job(0.4));
    client.submit(job(0.5));
    FakeWorker.all[0].onerror?.({ message: 'sin memoria' });
    expect(errors).toEqual([]);
    const second = FakeWorker.all[1];
    second.finish(second.received[0]);
    expect(results).toHaveLength(1);

    client.submit(job(0.6));
    second.onerror?.({ message: 'sin memoria' });
    expect(errors).toEqual(['sin memoria']);
  });

  it('dispose termina el worker y descarta lo que llegue tarde', () => {
    client.submit(job(0.4));
    const [worker] = FakeWorker.all;
    client.dispose();
    expect(worker.terminated).toBe(true);
    worker.finish(worker.received[0]);
    expect(results).toHaveLength(0);
  });
});
