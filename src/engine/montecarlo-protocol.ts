import { createAccumulator, runChunk, summarize } from './montecarlo.ts';
import type { McConfig, McSummary } from './montecarlo.ts';

export type McRequest = { type: 'start'; id: number; config: McConfig } | { type: 'cancel'; id: number };

export type McResponse =
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'done'; id: number; summary: McSummary }
  | { type: 'cancelled'; id: number }
  | { type: 'error'; id: number; message: string };

export interface McHandler {
  handle(request: McRequest): Promise<void>;
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Обробник повідомлень Web Worker: рахує прогони шматками й між шматками віддає керування циклу подій,
 * щоб команда `cancel` могла перервати довгий розрахунок. Не залежить від середовища, тому тестується в Node.
 */
export function createMcHandler(post: (response: McResponse) => void, chunkSize = 20): McHandler {
  const cancelled = new Set<number>();
  return {
    async handle(request) {
      if (request.type === 'cancel') {
        cancelled.add(request.id);
        return;
      }
      const { id, config } = request;
      try {
        const acc = createAccumulator(config);
        for (let from = 0; from < config.runs; from += chunkSize) {
          if (cancelled.has(id)) {
            cancelled.delete(id);
            post({ type: 'cancelled', id });
            return;
          }
          runChunk(acc, config, from, from + chunkSize);
          post({ type: 'progress', id, done: acc.done, total: config.runs });
          await yieldToEventLoop();
        }
        post({ type: 'done', id, summary: summarize(acc, config) });
      } catch (error) {
        post({ type: 'error', id, message: error instanceof Error ? error.message : 'Невідома помилка розрахунку' });
      }
    },
  };
}
