// Optional local server extensions.
//
// Loads `server/private/plugin.ts` when it exists (the folder is git-ignored). Without it the server
// runs exactly the same, just without extension routes / WebSocket frames.

import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Express } from 'express';
import type { WebSocket } from 'ws';
import type { CandleBar, SymbolId, Timeframe } from '../src/types/market.ts';

export interface ServerExtensionHost {
  app: Express;
  symbols: readonly SymbolId[];
  decimalsOf(symbol: SymbolId): number;
  fetchCandles(symbol: SymbolId, timeframe: Timeframe, count: number): Promise<CandleBar[]>;
  isSourceAvailable(): boolean;
  hasClients(): boolean;
  /** Send a raw JSON string to every connected WebSocket client. */
  broadcast(payload: string): void;
  send(ws: WebSocket, payload: string): void;
  log(message: string): void;
}

export interface ServerExtensionInstance {
  /** Called for every new WebSocket connection (e.g. send the latest snapshot). */
  onConnection?(ws: WebSocket): void;
  start?(): void;
  stop?(): void;
}

export interface ServerExtension {
  name: string;
  setup(host: ServerExtensionHost): ServerExtensionInstance;
}

export async function loadServerExtensions(): Promise<ServerExtension[]> {
  const url = new URL('./private/plugin.ts', import.meta.url);
  if (!existsSync(url)) return [];
  const mod = (await import(pathToFileURL(url.pathname.replace(/^\/([A-Za-z]:)/, '$1')).href)) as {
    default?: ServerExtension | ServerExtension[];
  };
  const exts = mod.default;
  if (!exts) return [];
  return Array.isArray(exts) ? exts : [exts];
}
