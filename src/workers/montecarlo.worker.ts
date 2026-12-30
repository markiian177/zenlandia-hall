import { createMcHandler } from '../engine/montecarlo-protocol.ts';
import type { McRequest, McResponse } from '../engine/montecarlo-protocol.ts';

// Web Worker: усі важкі розрахунки Монте-Карло виконуються тут, інтерфейс не підвисає.
const handler = createMcHandler((response: McResponse) => {
  self.postMessage(response);
});

self.onmessage = (event: MessageEvent<McRequest>) => {
  void handler.handle(event.data);
};
