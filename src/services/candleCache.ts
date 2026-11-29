import { ALL_SYMBOL_IDS, isSupportedSymbol } from '../constants/symbols.ts';
import type {
  CandleBar,
  CandlesResponse,
  OverviewRange,
  SymbolId,
  Timeframe,
} from '../types/market.ts';
import { fetchCandles } from './marketApi.ts';

// [MT5 | yasal veri kaynağı 2026-11-27] Veri kaynağı TradingView'den FOREX.com MT5'e geçti. Eski önbellekteki
// günlük/haftalık mumlar farklı zaman etiketleriyle (oturum başlangıcı) saklıydı ve yeni MT5 mumlarıyla
// birleşince her gün için çift mum oluşuyordu. Yeni veritabanı adı + eski DB'nin bir kerelik silinmesi.
// [GAPLESS | const.md §2] v3: gapsız (stitch) öncesi MT5 mumlarını içeren v2 önbelleği de atılır.
const DB_NAME = 'tv_candle_cache_v3';
const LEGACY_DB_NAMES = ['tv_candle_cache_v1', 'tv_candle_cache_v2'];
const DB_VERSION = 1;
const STORE_NAME = 'series';
const STRIDE = 6; // [time, open, high, low, close, volumeOrNaN]
const BYTES_PER_BAR = STRIDE * Float64Array.BYTES_PER_ELEMENT; // 48 bytes
const CHUNK_BARS = 512;
const MAX_RAM_ENTRIES = 120;
const DEFAULT_FRESH_MS = 10_000;
const IDB_QUOTA_EVICT_COUNT = 10;

interface RamChunkedEntry {
  key: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  range?: OverviewRange;
  gapless: boolean;
  source: string;
  lastUpdated: number;
  cachedAt: number;
  totalBars: number;
  requestedLimit?: number;
  startedAt?: number;
  chunks: Float64Array[];
}

interface IdbStoredEntry {
  key: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  range?: OverviewRange;
  gapless: boolean;
  source: string;
  lastUpdated: number;
  cachedAt: number;
  totalBars: number;
  requestedLimit?: number;
  chunks: ArrayBuffer[];
}

interface InFlightRequestEntry {
  promise: Promise<CandlesResponse>;
  controller: AbortController | null;
  activeConsumers: number;
  epoch: number;
}

const ramCache = new Map<string, RamChunkedEntry>();
const inFlightRequests = new Map<string, InFlightRequestEntry>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
// [SIM-MED-08 | sim-3 MED-2] Epoch counter invalidates pre-clear in-flight writes after clearCandleCache().
let cacheEpoch = 0;

function buildSeriesKey(
  symbol: SymbolId,
  timeframe: Timeframe,
  range?: OverviewRange,
): string {
  return range ? `${symbol}::${timeframe}::${range}` : `${symbol}::${timeframe}`;
}

function isValidFiniteBar(b: CandleBar | null | undefined): b is CandleBar {
  return Boolean(
    b &&
      Number.isFinite(b.time) &&
      Number.isFinite(b.open) &&
      Number.isFinite(b.high) &&
      Number.isFinite(b.low) &&
      Number.isFinite(b.close),
  );
}

function encodeBarsToChunks(bars: readonly CandleBar[]): {
  chunks: Float64Array[];
  totalBars: number;
} {
  const valid: CandleBar[] = [];
  let isStrictlyAscending = true;
  let prevTime = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    if (isValidFiniteBar(b)) {
      if (b.time <= prevTime) {
        isStrictlyAscending = false;
      }
      prevTime = b.time;
      valid.push(b);
    }
  }

  if (valid.length === 0) {
    return { chunks: [], totalBars: 0 };
  }

  // [SIM-HIGH-12 | sim-3 HIGH-3] Guarantee ascending order and timestamp deduplication (last-wins) before chunk encoding.
  let ordered: CandleBar[] = valid;
  if (!isStrictlyAscending) {
    const byTime = new Map<number, CandleBar>();
    for (let i = 0; i < valid.length; i += 1) {
      byTime.set(valid[i].time, valid[i]);
    }
    ordered = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  const totalBars = ordered.length;
  const chunks: Float64Array[] = [];
  for (let offset = 0; offset < totalBars; offset += CHUNK_BARS) {
    const count = Math.min(CHUNK_BARS, totalBars - offset);
    const arr = new Float64Array(count * STRIDE);
    for (let i = 0; i < count; i += 1) {
      const b = ordered[offset + i];
      const base = i * STRIDE;
      arr[base] = b.time;
      arr[base + 1] = b.open;
      arr[base + 2] = b.high;
      arr[base + 3] = b.low;
      arr[base + 4] = b.close;
      arr[base + 5] =
        b.volume !== undefined && Number.isFinite(b.volume)
          ? b.volume
          : Number.NaN;
    }
    chunks.push(arr);
  }

  return { chunks, totalBars };
}

function decodeChunksToBars(
  chunks: readonly Float64Array[],
  totalBars: number,
): CandleBar[] {
  // [SIM-HIGH-10 | sim-3 HIGH-1] Never size arrays from the (possibly negative/corrupt) stored totalBars; the real
  // bar count is derived from chunk lengths and every decoded OHLC/time field is validated for finiteness below.
  void totalBars;
  const bars: CandleBar[] = [];

  for (let c = 0; c < chunks.length; c += 1) {
    const chunk = chunks[c];
    const count = Math.floor(chunk.length / STRIDE);
    for (let i = 0; i < count; i += 1) {
      const base = i * STRIDE;
      const time = chunk[base];
      const open = chunk[base + 1];
      const high = chunk[base + 2];
      const low = chunk[base + 3];
      const close = chunk[base + 4];
      if (
        !Number.isFinite(time) ||
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close)
      ) {
        continue;
      }
      const vol = chunk[base + 5];
      const bar: CandleBar = Number.isFinite(vol)
        ? { time, open, high, low, close, volume: vol }
        : { time, open, high, low, close };
      bars.push(bar);
    }
  }

  return bars;
}

function chunksNeedNormalization(chunks: readonly Float64Array[]): boolean {
  let prevTime = Number.NEGATIVE_INFINITY;
  for (let c = 0; c < chunks.length; c += 1) {
    const chunk = chunks[c];
    const count = Math.floor(chunk.length / STRIDE);
    for (let i = 0; i < count; i += 1) {
      const base = i * STRIDE;
      const time = chunk[base];
      if (
        !Number.isFinite(time) ||
        !Number.isFinite(chunk[base + 1]) ||
        !Number.isFinite(chunk[base + 2]) ||
        !Number.isFinite(chunk[base + 3]) ||
        !Number.isFinite(chunk[base + 4]) ||
        time <= prevTime
      ) {
        return true;
      }
      prevTime = time;
    }
  }
  return false;
}

function countChunkBars(chunks: readonly Float64Array[]): number {
  let count = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    count += Math.floor(chunks[i].length / STRIDE);
  }
  return count;
}

function entryToResponse(entry: RamChunkedEntry): CandlesResponse {
  return {
    symbol: entry.symbol,
    timeframe: entry.timeframe,
    gapless: entry.gapless,
    source: entry.source,
    bars: decodeChunksToBars(entry.chunks, entry.totalBars),
    lastUpdated: entry.lastUpdated,
  };
}

function touchRamEntry(key: string): RamChunkedEntry | null {
  const entry = ramCache.get(key);
  if (!entry) return null;
  // [SIM-MED-10 | sim-3 MED-4] Refresh Map insertion order on every RAM cache hit for true LRU behavior.
  ramCache.delete(key);
  ramCache.set(key, entry);
  return entry;
}

function setRamEntry(key: string, entry: RamChunkedEntry): void {
  if (ramCache.has(key)) {
    ramCache.delete(key);
  } else if (ramCache.size >= MAX_RAM_ENTRIES) {
    const oldestKey = ramCache.keys().next().value;
    if (oldestKey !== undefined) {
      ramCache.delete(oldestKey);
    }
  }
  ramCache.set(key, entry);
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    // [SIM-MED-09 | sim-3 MED-3] Settle exactly once; a late onsuccess after onblocked/onerror must not leak an open DB.
    let settled = false;
    const settle = (db: IDBDatabase | null) => {
      if (settled) return false;
      settled = true;
      resolve(db);
      return true;
    };
    try {
      for (const legacy of LEGACY_DB_NAMES) {
        try {
          indexedDB.deleteDatabase(legacy);
        } catch {
          // ignore (private mode / unsupported)
        }
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          // [SIM-MED-09 | sim-3 MED-3] Open completed after we already gave up (blocked); close it so it does not leak.
          try {
            db.close();
          } catch {
            // ignore
          }
          return;
        }
        db.onclose = () => {
          dbPromise = null;
        };
        // [SIM-MED-09 | sim-3 MED-3] Release the connection on version change so a later open (other tab / upgrade) can retry.
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
          dbPromise = null;
        };
        settle(db);
      };
      // [SIM-MED-09 | sim-3 MED-3] Reset dbPromise on transient open failure so future IDB calls can retry.
      req.onerror = () => {
        dbPromise = null;
        settle(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        settle(null);
      };
    } catch {
      dbPromise = null;
      settle(null);
    }
  });

  return dbPromise;
}

function deleteCorruptIdbEntry(db: IDBDatabase, key: string): void {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(key);
  } catch {
    // Best-effort cleanup of corrupt IDB record
  }
}

async function readIdbEntry(key: string): Promise<RamChunkedEntry | null> {
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: RamChunkedEntry | null) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        // [SIM-CRIT-02 | sim-3 CRIT-1] Guard async onsuccess against truncated/detached ArrayBuffers so Promise never hangs.
        try {
          const raw = req.result as IdbStoredEntry | undefined;
          if (
            !raw ||
            !Array.isArray(raw.chunks) ||
            raw.chunks.length === 0 ||
            typeof raw.symbol !== 'string' ||
            !isSupportedSymbol(raw.symbol) ||
            // [SIM-CRIT-02 | sim-3 CRIT-1] Reject records with a missing/corrupt timeframe field.
            typeof raw.timeframe !== 'string'
          ) {
            finish(null);
            return;
          }

          let chunks: Float64Array[] = [];
          for (let i = 0; i < raw.chunks.length; i += 1) {
            const buf = raw.chunks[i];
            if (
              !(buf instanceof ArrayBuffer) ||
              buf.byteLength === 0 ||
              buf.byteLength % BYTES_PER_BAR !== 0
            ) {
              deleteCorruptIdbEntry(db, key);
              finish(null);
              return;
            }
            chunks.push(new Float64Array(buf));
          }

          let totalBars = countChunkBars(chunks);
          // [SIM-HIGH-10, SIM-HIGH-12 | sim-3 HIGH-1, HIGH-3] Sanitize non-finite or unsorted legacy/corrupt IDB chunks on load.
          if (chunksNeedNormalization(chunks)) {
            const sanitizedBars = decodeChunksToBars(chunks, totalBars);
            const reEncoded = encodeBarsToChunks(sanitizedBars);
            chunks = reEncoded.chunks;
            totalBars = reEncoded.totalBars;
          }

          if (totalBars === 0 || chunks.length === 0) {
            deleteCorruptIdbEntry(db, key);
            finish(null);
            return;
          }

          finish({
            key: raw.key,
            symbol: raw.symbol,
            timeframe: raw.timeframe,
            range: raw.range,
            gapless: Boolean(raw.gapless),
            source: typeof raw.source === 'string' ? raw.source : 'idb',
            lastUpdated: Number.isFinite(raw.lastUpdated) ? raw.lastUpdated : 0,
            cachedAt: Number.isFinite(raw.cachedAt) ? raw.cachedAt : 0,
            totalBars,
            requestedLimit:
              typeof raw.requestedLimit === 'number' && Number.isFinite(raw.requestedLimit)
                ? raw.requestedLimit
                : undefined,
            chunks,
          });
        } catch {
          deleteCorruptIdbEntry(db, key);
          finish(null);
        }
      };
      req.onerror = () => finish(null);
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'InvalidStateError') {
        dbPromise = null;
      }
      finish(null);
    }
  });
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

async function evictOldestIdbEntries(
  db: IDBDatabase,
  excludeKey: string,
  maxDelete = IDB_QUOTA_EVICT_COUNT,
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (typeof store.getAll !== 'function') {
        resolve(false);
        return;
      }
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        try {
          const all = (getAllReq.result as IdbStoredEntry[] | undefined) ?? [];
          const candidates = all
            .filter((item) => item && typeof item.key === 'string' && item.key !== excludeKey)
            .sort((a, b) => (a.cachedAt || 0) - (b.cachedAt || 0));
          if (candidates.length === 0) {
            resolve(false);
            return;
          }
          const deleteCount = Math.min(maxDelete, Math.max(1, Math.ceil(candidates.length / 4)));
          for (let i = 0; i < deleteCount; i += 1) {
            store.delete(candidates[i].key);
          }
        } catch {
          resolve(false);
        }
      };
      getAllReq.onerror = () => resolve(false);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function putIdbStored(
  db: IDBDatabase,
  stored: IdbStoredEntry,
): Promise<{ ok: boolean; quotaError: boolean }> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(stored);
      tx.oncomplete = () => resolve({ ok: true, quotaError: false });
      tx.onerror = () =>
        resolve({
          ok: false,
          quotaError: isQuotaExceededError(tx.error) || isQuotaExceededError(req.error),
        });
      tx.onabort = () =>
        resolve({
          ok: false,
          quotaError: isQuotaExceededError(tx.error) || isQuotaExceededError(req.error),
        });
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'InvalidStateError') {
        dbPromise = null;
      }
      resolve({ ok: false, quotaError: isQuotaExceededError(err) });
    }
  });
}

async function writeIdbEntry(
  entry: RamChunkedEntry,
  expectedEpoch?: number,
): Promise<void> {
  if (expectedEpoch !== undefined && cacheEpoch !== expectedEpoch) return;
  const db = await openCacheDb();
  if (!db) return;
  if (expectedEpoch !== undefined && cacheEpoch !== expectedEpoch) return;

  const stored: IdbStoredEntry = {
    key: entry.key,
    symbol: entry.symbol,
    timeframe: entry.timeframe,
    range: entry.range,
    gapless: entry.gapless,
    source: entry.source,
    lastUpdated: entry.lastUpdated,
    cachedAt: entry.cachedAt,
    totalBars: entry.totalBars,
    requestedLimit: entry.requestedLimit,
    chunks: entry.chunks.map((chunk) =>
      chunk.buffer.slice(
        chunk.byteOffset,
        chunk.byteOffset + chunk.byteLength,
      ) as ArrayBuffer,
    ),
  };

  const firstAttempt = await putIdbStored(db, stored);
  // [SIM-LOW-02 | sim-3 LOW-1] On QuotaExceededError, evict oldest IDB entries and retry once.
  if (!firstAttempt.ok && firstAttempt.quotaError) {
    if (expectedEpoch !== undefined && cacheEpoch !== expectedEpoch) return;
    const evicted = await evictOldestIdbEntries(db, entry.key);
    if (evicted && (expectedEpoch === undefined || cacheEpoch === expectedEpoch)) {
      await putIdbStored(db, stored);
    }
  }
}

/**
 * Synchronous RAM-only TypedArray cache lookup for zero-frame-delay render.
 */
export function getCachedCandlesSync(
  symbol: SymbolId,
  timeframe: Timeframe,
  range?: OverviewRange,
): CandlesResponse | null {
  const key = buildSeriesKey(symbol, timeframe, range);
  const entry = touchRamEntry(key);
  if (!entry) return null;
  return entryToResponse(entry);
}

/**
 * Async cache lookup (RAM Float64Array chunks first, then IndexedDB fallback).
 */
export async function getCachedCandles(
  symbol: SymbolId,
  timeframe: Timeframe,
  range?: OverviewRange,
): Promise<CandlesResponse | null> {
  const syncHit = getCachedCandlesSync(symbol, timeframe, range);
  if (syncHit) return syncHit;

  const key = buildSeriesKey(symbol, timeframe, range);
  const epochAtStart = cacheEpoch;
  const idbHit = await readIdbEntry(key);
  if (!idbHit || epochAtStart !== cacheEpoch) return null;

  setRamEntry(key, idbHit);
  return entryToResponse(idbHit);
}

interface StoreCandlesOptions {
  requestedLimit?: number;
  startedAt?: number;
  expectedEpoch?: number;
}

function mergeWithLargerExistingEntry(
  existing: RamChunkedEntry,
  freshBars: readonly CandleBar[],
  freshStartedAt: number,
  freshLastUpdated: number,
): CandleBar[] {
  const existingBars = decodeChunksToBars(existing.chunks, existing.totalBars);
  const byTime = new Map<number, CandleBar>();
  const existingLastTime = existingBars[existingBars.length - 1]?.time ?? Number.NEGATIVE_INFINITY;
  const freshIsNewerOrSameRequest =
    (existing.startedAt === undefined || freshStartedAt >= existing.startedAt) &&
    freshLastUpdated >= existing.lastUpdated;

  for (let i = 0; i < existingBars.length; i += 1) {
    byTime.set(existingBars[i].time, existingBars[i]);
  }
  for (let i = 0; i < freshBars.length; i += 1) {
    const b = freshBars[i];
    if (!isValidFiniteBar(b)) continue;
    // Preserve newer tail/overlap values when a slower smaller-limit request arrives late
    if (!byTime.has(b.time) || b.time > existingLastTime || freshIsNewerOrSameRequest) {
      byTime.set(b.time, b);
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

async function storeCandlesInternal(
  response: CandlesResponse,
  range?: OverviewRange,
  options: StoreCandlesOptions = {},
): Promise<void> {
  // [SIM-HIGH-10 | sim-3 HIGH-1] Malformed network payloads (non-array bars) must not throw inside the fire-and-forget write.
  if (!response || !isSupportedSymbol(response.symbol) || !Array.isArray(response.bars)) return;
  const { expectedEpoch, requestedLimit, startedAt } = options;
  if (expectedEpoch !== undefined && expectedEpoch !== cacheEpoch) return;

  const key = buildSeriesKey(response.symbol, response.timeframe, range);
  let encoded = encodeBarsToChunks(response.bars);
  if (encoded.totalBars === 0) return;

  // [SIM-HIGH-13 | sim-3 HIGH-4] Do not allow smaller/default limit fetches to shrink a larger cached history.
  const existing = ramCache.get(key);
  let effectiveLimit = requestedLimit;
  let effectiveStartedAt = startedAt;
  // [SIM-HIGH-13 | sim-3 HIGH-4] Also merge when the existing entry came from a request started AFTER this one
  // (e.g. fast default-limit fetch finished before a slower large-limit fetch): keep its newer tail/overlap bars.
  const existingIsFromNewerRequest =
    existing !== undefined &&
    existing.startedAt !== undefined &&
    startedAt !== undefined &&
    existing.startedAt > startedAt;
  // [MT5 | yasal veri kaynağı 2026-11-27] Farklı veri kaynaklarının mumları asla birleştirilmez (zaman
  // etiketleri farklı olabilir → çift mum). 'cache-stale' sunucu önbelleğinden geldiği için aynı aile sayılır.
  const sameSourceFamily =
    existing === undefined ||
    existing.source === response.source ||
    existing.source === 'cache-stale' ||
    response.source === 'cache-stale';
  if (
    existing &&
    sameSourceFamily &&
    (existing.totalBars > encoded.totalBars || existingIsFromNewerRequest)
  ) {
    const mergedBars = mergeWithLargerExistingEntry(
      existing,
      response.bars,
      startedAt ?? Date.now(),
      response.lastUpdated,
    );
    encoded = encodeBarsToChunks(mergedBars);
    if (encoded.totalBars === 0) return;
    if (
      existing.requestedLimit !== undefined &&
      (effectiveLimit === undefined || existing.requestedLimit > effectiveLimit)
    ) {
      effectiveLimit = existing.requestedLimit;
    }
    if (existing.startedAt !== undefined && effectiveStartedAt !== undefined) {
      effectiveStartedAt = Math.max(existing.startedAt, effectiveStartedAt);
    }
  }

  const now = Date.now();
  const entry: RamChunkedEntry = {
    key,
    symbol: response.symbol,
    timeframe: response.timeframe,
    range,
    gapless: response.gapless,
    source: response.source,
    lastUpdated:
      existing && existing.lastUpdated > response.lastUpdated
        ? existing.lastUpdated
        : response.lastUpdated,
    cachedAt: now,
    totalBars: encoded.totalBars,
    requestedLimit: effectiveLimit,
    startedAt: effectiveStartedAt,
    chunks: encoded.chunks,
  };

  setRamEntry(key, entry);
  await writeIdbEntry(entry, expectedEpoch);
}

/**
 * Stores a CandlesResponse into RAM Float64Array chunks and persists to IndexedDB.
 */
export async function setCachedCandles(
  response: CandlesResponse,
  range?: OverviewRange,
): Promise<void> {
  await storeCandlesInternal(response, range, { expectedEpoch: cacheEpoch });
}

/**
 * Updates the tail bar in the RAM Float64Array chunk when a live WebSocket bar
 * arrives, keeping instant symbol switching up-to-date.
 */
export function appendOrUpdateCachedBar(
  symbol: SymbolId,
  timeframe: Timeframe,
  bar: CandleBar,
): void {
  if (!isSupportedSymbol(symbol)) return;
  // [SIM-HIGH-11 | sim-3 HIGH-2] Reject non-finite time/OHLC fields before mutating Float64Array chunks.
  if (!isValidFiniteBar(bar)) return;

  const key = buildSeriesKey(symbol, timeframe);
  const entry = ramCache.get(key);
  if (!entry || entry.chunks.length === 0) return;

  const lastChunk = entry.chunks[entry.chunks.length - 1];
  const lastOffset = lastChunk.length - STRIDE;
  if (lastOffset < 0) return;

  const lastTime = lastChunk[lastOffset];
  const vol =
    bar.volume !== undefined && Number.isFinite(bar.volume)
      ? bar.volume
      : Number.NaN;

  if (bar.time === lastTime) {
    lastChunk[lastOffset + 1] = bar.open;
    lastChunk[lastOffset + 2] = bar.high;
    lastChunk[lastOffset + 3] = bar.low;
    lastChunk[lastOffset + 4] = bar.close;
    lastChunk[lastOffset + 5] = vol;
    entry.lastUpdated = Date.now();
    entry.cachedAt = entry.lastUpdated;
    return;
  }

  if (bar.time > lastTime) {
    const countInLast = lastChunk.length / STRIDE;
    if (countInLast < CHUNK_BARS) {
      const expanded = new Float64Array(lastChunk.length + STRIDE);
      expanded.set(lastChunk);
      expanded[lastChunk.length] = bar.time;
      expanded[lastChunk.length + 1] = bar.open;
      expanded[lastChunk.length + 2] = bar.high;
      expanded[lastChunk.length + 3] = bar.low;
      expanded[lastChunk.length + 4] = bar.close;
      expanded[lastChunk.length + 5] = vol;
      entry.chunks[entry.chunks.length - 1] = expanded;
    } else {
      const nextChunk = new Float64Array(STRIDE);
      nextChunk[0] = bar.time;
      nextChunk[1] = bar.open;
      nextChunk[2] = bar.high;
      nextChunk[3] = bar.low;
      nextChunk[4] = bar.close;
      nextChunk[5] = vol;
      entry.chunks.push(nextChunk);
    }
    entry.totalBars += 1;
    entry.lastUpdated = Date.now();
    entry.cachedAt = entry.lastUpdated;
  }
}

export interface FetchCandlesWithCacheParams {
  symbol: SymbolId;
  timeframe: Timeframe;
  range?: OverviewRange;
  limit?: number;
  maxAgeMs?: number;
  signal?: AbortSignal;
  /**
   * Optional immediate callback invoked when RAM or IndexedDB already holds
   * cached bars so the UI renders with zero blank flash while revalidating.
   */
  onCacheHit?: (cached: CandlesResponse) => void;
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Aborted', 'AbortError');
  }
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Stale-while-revalidate candle loader backed by RAM Float64Array chunks + IndexedDB.
 * Deduplicates concurrent in-flight network requests for the same key.
 */
export async function fetchCandlesWithCache(
  params: FetchCandlesWithCacheParams,
): Promise<CandlesResponse> {
  const {
    symbol,
    timeframe,
    range,
    limit,
    maxAgeMs = DEFAULT_FRESH_MS,
    signal,
    onCacheHit,
  } = params;

  if (signal?.aborted) {
    throw createAbortError();
  }

  const key = buildSeriesKey(symbol, timeframe, range);
  const requestKey = limit !== undefined ? `${key}::${limit}` : key;
  const epochAtStart = cacheEpoch;

  // [SIM-MED-10 | sim-3 MED-4] Refresh LRU position on RAM hit during fetchCandlesWithCache.
  let cachedEntry = touchRamEntry(key);
  if (!cachedEntry) {
    cachedEntry = await readIdbEntry(key);
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (cachedEntry && epochAtStart === cacheEpoch) {
      setRamEntry(key, cachedEntry);
    } else if (epochAtStart !== cacheEpoch) {
      cachedEntry = null;
    }
  }

  let cachedResponse: CandlesResponse | null = null;
  if (cachedEntry) {
    cachedResponse = entryToResponse(cachedEntry);
    onCacheHit?.(cachedResponse);
    if (
      !onCacheHit &&
      maxAgeMs >= 0 &&
      Date.now() - cachedEntry.cachedAt <= maxAgeMs
    ) {
      return cachedResponse;
    }
  }

  const currentEpoch = cacheEpoch;
  let inFlight = inFlightRequests.get(requestKey);
  if (!inFlight || inFlight.epoch !== currentEpoch) {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const startedAt = Date.now();
    const entryRef: InFlightRequestEntry = {
      promise: null as unknown as Promise<CandlesResponse>,
      controller,
      activeConsumers: 0,
      epoch: currentEpoch,
    };

    entryRef.promise = fetchCandles({
      symbol,
      timeframe,
      range,
      limit,
      signal: controller?.signal,
    })
      .then((fresh) => {
        // [SIM-MED-07, SIM-MED-08 | sim-3 MED-1, MED-2] Skip cache write if cancelled or cleared while in-flight.
        if (entryRef.activeConsumers > 0 && entryRef.epoch === cacheEpoch) {
          // [SIM-HIGH-10 | sim-3 HIGH-1] Swallow write errors so a bad payload never becomes an unhandled rejection.
          storeCandlesInternal(fresh, range, {
            requestedLimit: limit,
            startedAt,
            expectedEpoch: entryRef.epoch,
          }).catch(() => {});
        }
        return fresh;
      })
      .finally(() => {
        if (inFlightRequests.get(requestKey) === entryRef) {
          inFlightRequests.delete(requestKey);
        }
      });

    inFlightRequests.set(requestKey, entryRef);
    inFlight = entryRef;
  }

  inFlight.activeConsumers += 1;
  let consumerSettled = false;
  const releaseConsumer = () => {
    if (consumerSettled) return;
    consumerSettled = true;
    inFlight!.activeConsumers = Math.max(0, inFlight!.activeConsumers - 1);
    if (inFlight!.activeConsumers === 0) {
      if (inFlightRequests.get(requestKey) === inFlight) {
        inFlightRequests.delete(requestKey);
      }
      inFlight!.controller?.abort();
    }
  };

  try {
    const response = await new Promise<CandlesResponse>((resolve, reject) => {
      const onAbort = () => {
        releaseConsumer();
        reject(createAbortError());
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      inFlight!.promise.then(
        (res) => {
          signal?.removeEventListener('abort', onAbort);
          consumerSettled = true;
          resolve(res);
        },
        (err) => {
          signal?.removeEventListener('abort', onAbort);
          consumerSettled = true;
          reject(err);
        },
      );
    });
    return response;
  } catch (err) {
    // [SIM-HIGH-14 | sim-3 HIGH-5] Rethrow network errors when maxAgeMs < 0 (forced refresh / left-edge history load) instead of returning stale cache.
    if (cachedResponse && maxAgeMs >= 0 && !signal?.aborted) {
      return cachedResponse;
    }
    throw err;
  }
}

export interface PrefetchOptions {
  /** Initial delay before starting idle prefetch so active chart loads first. */
  initialDelayMs?: number;
  /** Delay between idle batches in ms. */
  delayMs?: number;
  /** Max concurrent background fetches. */
  concurrency?: number;
  /** Skip re-fetching entries cached within this window. */
  freshWithinMs?: number;
  /** Prioritize/skip active symbol (already being fetched by UI). */
  activeSymbol?: SymbolId;
}

/**
 * Gently prefetches candle histories for all 30 const.md symbols during
 * browser idle periods (requestIdleCallback with setTimeout fallback).
 * Returns a cancellation callback.
 */
export function prefetchAllSymbols(
  timeframe: Timeframe = '15m',
  options: PrefetchOptions = {},
): () => void {
  const {
    initialDelayMs = 1500,
    delayMs = 250,
    concurrency = 2,
    freshWithinMs = 60_000,
    activeSymbol,
  } = options;

  let cancelled = false;
  let timerId: number | null = null;
  let idleId: number | null = null;
  // [SIM-MED-07 | sim-3 MED-1] AbortController cancels in-flight prefetch requests and suppresses cache writes after cancel().
  const abortController =
    typeof AbortController !== 'undefined' ? new AbortController() : null;

  const queue = ALL_SYMBOL_IDS.filter((sym) => sym !== activeSymbol);
  let cursor = 0;

  const scheduleNext = (waitMs: number) => {
    if (cancelled || cursor >= queue.length) return;
    timerId = window.setTimeout(() => {
      timerId = null;
      if (cancelled) return;
      const ric = (
        window as Window & {
          requestIdleCallback?: (
            cb: () => void,
            opts?: { timeout: number },
          ) => number;
        }
      ).requestIdleCallback;
      if (typeof ric === 'function') {
        idleId = ric(
          () => {
            idleId = null;
            void processBatch();
          },
          { timeout: 2000 },
        );
      } else {
        void processBatch();
      }
    }, waitMs);
  };

  const processBatch = async () => {
    if (cancelled || cursor >= queue.length) return;

    const batch: SymbolId[] = [];
    while (batch.length < concurrency && cursor < queue.length) {
      if (cancelled) return;
      const sym = queue[cursor];
      cursor += 1;
      const key = buildSeriesKey(sym, timeframe);
      const ramHit = ramCache.get(key);
      if (ramHit && Date.now() - ramHit.cachedAt <= freshWithinMs) {
        continue;
      }
      const epochBeforeRead = cacheEpoch;
      const idbHit = ramHit ? ramHit : await readIdbEntry(key);
      if (cancelled) return;
      // [SIM-MED-08 | sim-3 MED-2] An IDB read that straddled clearCandleCache() must not resurrect the wiped entry in RAM.
      if (idbHit && epochBeforeRead === cacheEpoch) {
        setRamEntry(key, idbHit);
        if (Date.now() - idbHit.cachedAt <= freshWithinMs) {
          continue;
        }
      }
      batch.push(sym);
    }

    if (cancelled) return;

    if (batch.length > 0) {
      await Promise.allSettled(
        batch.map((sym) =>
          fetchCandlesWithCache({
            symbol: sym,
            timeframe,
            maxAgeMs: freshWithinMs,
            signal: abortController?.signal,
          }),
        ),
      );
    }

    if (!cancelled && cursor < queue.length) {
      scheduleNext(batch.length > 0 ? delayMs : 0);
    }
  };

  scheduleNext(initialDelayMs);

  return () => {
    cancelled = true;
    abortController?.abort();
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    const cic = (
      window as Window & { cancelIdleCallback?: (id: number) => void }
    ).cancelIdleCallback;
    if (idleId !== null && typeof cic === 'function') {
      cic(idleId);
      idleId = null;
    }
  };
}

/**
 * Clears both RAM Float64Array cache and IndexedDB candle cache.
 */
export async function clearCandleCache(): Promise<void> {
  // [SIM-MED-08 | sim-3 MED-2] Increment cacheEpoch and clear inFlightRequests so pre-clear responses cannot resurrect wiped entries.
  cacheEpoch += 1;
  ramCache.clear();
  inFlightRequests.clear();
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
