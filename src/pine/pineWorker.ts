// [PINE] Scriptler ana sayfadan yalıtılmış bu Worker'da çalışır: sayfaya, çizimlere, kayıtlara erişemez.
// Ağ erişimi de kapatılır (script dışarıya veri gönderemez / çekemez).
import { runPine, type PineBar } from './runtime.ts';

const g = self as unknown as Record<string, unknown>;
for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel']) {
  try {
    Object.defineProperty(g, k, { value: undefined, configurable: false, writable: false });
  } catch {
    g[k] = undefined;
  }
}

export interface PineJob {
  id: number;
  code: string;
  bars: PineBar[];
  inputs: Record<number, unknown>;
  meta: { ticker: string; timeframe: string; tfSeconds: number };
}

self.onmessage = (e: MessageEvent<PineJob>) => {
  const job = e.data;
  const result = runPine(job.code, job.bars, job.inputs, job.meta);
  (self as unknown as Worker).postMessage({ id: job.id, result });
};
