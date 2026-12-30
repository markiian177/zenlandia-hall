import type { McConfig, McSummary } from '../engine/montecarlo.ts';
import type { McRequest, McResponse } from '../engine/montecarlo-protocol.ts';

export interface McRun {
  promise: Promise<McSummary>;
  cancel: () => void;
}

export class McCancelled extends Error {
  constructor() {
    super('Розрахунок скасовано');
    this.name = 'McCancelled';
  }
}

/** Геометрія регіонів не потрібна рушієві, тож її не копіюємо у воркер. */
function lean(config: McConfig): McConfig {
  return { ...config, regions: config.regions.map((region) => ({ ...region, pathD: '', description: '' })) };
}

/** Запускає Монте-Карло у Web Worker. Кожен запуск має власний воркер, який завершується після відповіді. */
export function runMonteCarlo(config: McConfig, onProgress?: (done: number, total: number) => void): McRun {
  const worker = new Worker(new URL('../workers/montecarlo.worker.ts', import.meta.url), { type: 'module' });
  const id = 1;
  let settled = false;
  const promise = new Promise<McSummary>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<McResponse>) => {
      const message = event.data;
      if (message.id !== id) return;
      if (message.type === 'progress') {
        onProgress?.(message.done, message.total);
        return;
      }
      settled = true;
      worker.terminate();
      if (message.type === 'done') resolve(message.summary);
      else if (message.type === 'cancelled') reject(new McCancelled());
      else reject(new Error(message.message));
    };
    worker.onerror = (event) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      reject(new Error(event.message || 'Помилка воркера розрахунку'));
    };
    const request: McRequest = { type: 'start', id, config: lean(config) };
    worker.postMessage(request);
  });
  return {
    promise,
    cancel: () => {
      if (settled) return;
      const request: McRequest = { type: 'cancel', id };
      worker.postMessage(request);
    },
  };
}
