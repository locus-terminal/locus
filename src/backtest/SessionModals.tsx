// [BACKTEST | 2026-11-29] "Oturum oluştur" ve "Oturumu düzenle" pencereleri.
import { useMemo, useState } from 'react';
import { Check, Search, Shuffle } from 'lucide-react';
import { SYMBOL_GROUPS, SYMBOL_MAP } from '../constants/symbols.ts';
import type { SymbolId, Timeframe } from '../types/market.ts';
import { addSession, newId, openSession, updateSession, useBacktestState } from './store.ts';
import type { BtSession, SessionKind, SessionStatus } from './types.ts';
import { fmtMoney, localInputToSec, secToLocalInput } from './format.ts';
import { Btn, Chip, DateTimeField, Field, Modal, NumberInput, Segmented, inputCls, selectCls } from './ui.tsx';

export const SESSION_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', 'D'];
const BALANCE_PRESETS = [10_000, 50_000, 100_000, 250_000];
const DAY = 86_400;

function SymbolPicker({ value, onChange }: { value: SymbolId[]; onChange: (v: SymbolId[]) => void }) {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const toggle = (id: SymbolId) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)]">
      <div className="flex items-center gap-2 border-b border-[var(--tv-border)] px-3">
        <Search className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
        <input className="h-9 w-full bg-transparent text-[13px] outline-none" placeholder="Sembol ara" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1 border-b border-[var(--tv-border)] px-2 py-2">
          {value.map((id, i) => (
            <button
              key={id}
              type="button"
              onClick={() => toggle(id)}
              title={i === 0 ? 'Grafikte ilk açılacak sembol' : 'Kaldır'}
              className="rounded bg-[var(--tv-accent)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--tv-accent)]"
            >
              {id}
              {i === 0 ? ' ★' : ''} ×
            </button>
          ))}
        </div>
      )}
      <div className="max-h-[200px] overflow-y-auto py-1">
        {SYMBOL_GROUPS.map((g) => {
          const items = g.symbols.filter((id) => !query || id.toLowerCase().includes(query) || SYMBOL_MAP[id].name.toLowerCase().includes(query));
          if (!items.length) return null;
          return (
            <div key={g.id}>
              <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--tv-text-muted)]">{g.label}</div>
              {items.map((id) => {
                const on = value.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggle(id)}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-[var(--tv-elevated)]"
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded border ${
                        on ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)] text-white' : 'border-[var(--tv-border)]'
                      }`}
                    >
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span className="w-16 font-semibold">{id}</span>
                    <span className="truncate text-[12px] text-[var(--tv-text-muted)]">{SYMBOL_MAP[id].name}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Son 2 yıl içinden (son 7 gün hariç) rastgele bir hafta içi günü, 08:00 yerel. */
function randomStart(): number {
  const now = Math.floor(Date.now() / 1000);
  const lo = now - 730 * DAY;
  const hi = now - 7 * DAY;
  const d = new Date((lo + Math.random() * (hi - lo)) * 1000);
  d.setHours(8, 0, 0, 0);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return Math.floor(d.getTime() / 1000);
}

export function CreateSessionModal({ onClose }: { onClose: () => void }) {
  const st = useBacktestState();
  const [kind, setKind] = useState<SessionKind>('backtest');
  const [name, setName] = useState('');
  const [balance, setBalance] = useState(100_000);
  const [customBalance, setCustomBalance] = useState(false);
  const [strategyId, setStrategyId] = useState<string>('');
  const [symbols, setSymbols] = useState<SymbolId[]>(['EURUSD']);
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [start, setStart] = useState(() => secToLocalInput(Math.floor(Date.now() / 1000) - 30 * DAY));
  const [endMode, setEndMode] = useState<'auto' | 'custom'>('auto');
  const [end, setEnd] = useState('');
  const [riskPct, setRiskPct] = useState(1);
  const [spread, setSpread] = useState(0);
  const [commission, setCommission] = useState(0);
  const [target, setTarget] = useState(8);
  const [dailyLoss, setDailyLoss] = useState(5);
  const [totalLoss, setTotalLoss] = useState(10);
  const [error, setError] = useState<string | null>(null);

  const startSec = localInputToSec(start);
  const endSec = endMode === 'custom' ? localInputToSec(end) : null;
  const addToEnd = (sec: number) => {
    if (startSec === null) return;
    const base = endSec !== null && endSec > startSec ? endSec : startSec;
    setEnd(secToLocalInput(base + sec));
    setEndMode('custom');
  };

  const submit = () => {
    const nowSec = Math.floor(Date.now() / 1000);
    if (!name.trim()) return setError('Oturum adı gerekli.');
    if (!Number.isFinite(balance) || balance <= 0) return setError('Hesap bakiyesi sıfırdan büyük olmalı.');
    if (!symbols.length) return setError('En az bir varlık seç.');
    if (startSec === null) return setError('Başlangıç tarihi gerekli.');
    if (startSec >= nowSec) return setError('Başlangıç tarihi geçmişte olmalı.');
    if (endMode === 'custom' && (endSec === null || endSec <= startSec)) return setError('Bitiş tarihi başlangıçtan sonra olmalı.');
    if (!Number.isFinite(riskPct) || riskPct <= 0) return setError('Risk % sıfırdan büyük olmalı.');
    const now = Date.now();
    const id = newId('ses');
    const session: BtSession = {
      id,
      name: name.trim(),
      kind,
      createdAt: now,
      updatedAt: now,
      balance,
      symbols,
      activeSymbol: symbols[0],
      timeframe,
      startTime: startSec,
      endTime: endMode === 'custom' ? endSec : null,
      currentTime: startSec,
      riskPct,
      spreadPips: Number.isFinite(spread) ? Math.max(0, spread) : 0,
      commission: Number.isFinite(commission) ? Math.max(0, commission) : 0,
      strategyId: strategyId || null,
      prop:
        kind === 'prop'
          ? {
              profitTargetPct: Number.isFinite(target) ? target : 8,
              maxDailyLossPct: Number.isFinite(dailyLoss) ? dailyLoss : 5,
              maxTotalLossPct: Number.isFinite(totalLoss) ? totalLoss : 10,
            }
          : null,
      status: 'active',
      timeSpentMs: 0,
    };
    addSession(session);
    onClose();
    openSession(id);
  };

  return (
    <Modal
      title="Oturum oluştur"
      onClose={onClose}
      width={600}
      footer={
        <>
          {error && <div className="mr-auto text-[12px] text-[var(--tv-down)]">{error}</div>}
          <Btn onClick={onClose}>Vazgeç</Btn>
          <Btn variant="primary" onClick={submit}>
            Oluştur ve başlat
          </Btn>
        </>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { id: 'backtest', label: 'Backtest' },
            { id: 'prop', label: 'Prop Firma' },
          ]}
        />
        <Field label="Oturum adı" required>
          <input className={inputCls} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. EURUSD Londra killzone" />
        </Field>
        <Field label="Hesap bakiyesi" required>
          <div className="flex flex-wrap items-center gap-1.5">
            {BALANCE_PRESETS.map((b) => (
              <Chip
                key={b}
                active={!customBalance && balance === b}
                onClick={() => {
                  setCustomBalance(false);
                  setBalance(b);
                }}
              >
                ${b / 1000}K
              </Chip>
            ))}
            <Chip active={customBalance} onClick={() => setCustomBalance(true)}>
              Özel
            </Chip>
            {customBalance && (
              <div className="w-36">
                <NumberInput value={balance} onChange={setBalance} min={1} />
              </div>
            )}
            <span className="ml-1 text-[12px] text-[var(--tv-text-muted)]">{Number.isFinite(balance) ? fmtMoney(balance) : ''}</span>
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Strateji">
            <select className={`${selectCls} w-full`} value={strategyId} onChange={(e) => setStrategyId(e.target.value)}>
              <option value="">Yok</option>
              {st.strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Zaman dilimi">
            <select className={`${selectCls} w-full`} value={timeframe} onChange={(e) => setTimeframe(e.target.value as Timeframe)}>
              {SESSION_TIMEFRAMES.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Varlıklar" required hint="İlk seçilen sembol (★) grafikte ilk açılır.">
          <SymbolPicker value={symbols} onChange={setSymbols} />
        </Field>
        <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-5">
          <Field label="Başlangıç tarihi" required hint="Yerel saatinle.">
            <div className="flex min-w-0 gap-1.5">
              <div className="min-w-0 flex-1">
                <DateTimeField value={start} onChange={setStart} />
              </div>
              <Btn title="Son 2 yıldan rastgele tarih" onClick={() => setStart(secToLocalInput(randomStart()))} className="shrink-0 px-2.5">
                <Shuffle className="h-3.5 w-3.5" />
                Rastgele
              </Btn>
            </div>
          </Field>
          <Field label="Bitiş">
            <div className="space-y-1.5">
              <Segmented
                value={endMode}
                onChange={setEndMode}
                options={[
                  { id: 'auto', label: 'Otomatik' },
                  { id: 'custom', label: 'Özel' },
                ]}
              />
              {endMode === 'custom' && <DateTimeField value={end} onChange={setEnd} placeholder="Bitiş tarihi seç" />}
              <div className="flex gap-1">
                <Chip active={false} onClick={() => addToEnd(DAY)}>
                  +1G
                </Chip>
                <Chip active={false} onClick={() => addToEnd(7 * DAY)}>
                  +1H
                </Chip>
                <Chip active={false} onClick={() => addToEnd(30 * DAY)}>
                  +1A
                </Chip>
              </div>
            </div>
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Risk %">
            <NumberInput value={riskPct} onChange={setRiskPct} step="0.1" min={0} />
          </Field>
          <Field label="Spread (pip)">
            <NumberInput value={spread} onChange={setSpread} step="0.1" min={0} />
          </Field>
          <Field label="Komisyon $/işlem">
            <NumberInput value={commission} onChange={setCommission} step="0.5" min={0} />
          </Field>
        </div>
        {kind === 'prop' && (
          <div className="grid grid-cols-3 gap-3 rounded-lg border border-[var(--tv-border)] p-3">
            <Field label="Kâr hedefi %">
              <NumberInput value={target} onChange={setTarget} step="0.5" min={0} />
            </Field>
            <Field label="Günlük max kayıp %">
              <NumberInput value={dailyLoss} onChange={setDailyLoss} step="0.5" min={0} />
            </Field>
            <Field label="Toplam max kayıp %">
              <NumberInput value={totalLoss} onChange={setTotalLoss} step="0.5" min={0} />
            </Field>
          </div>
        )}
      </div>
    </Modal>
  );
}

const STATUS_OPTIONS: { id: SessionStatus; label: string }[] = [
  { id: 'active', label: 'Aktif' },
  { id: 'finished', label: 'Bitti' },
  { id: 'passed', label: 'Geçti' },
  { id: 'failed', label: 'Kaldı' },
];
export const STATUS_LABEL: Record<SessionStatus, string> = Object.fromEntries(STATUS_OPTIONS.map((o) => [o.id, o.label])) as Record<SessionStatus, string>;

export function EditSessionModal({ session, onClose }: { session: BtSession; onClose: () => void }) {
  const st = useBacktestState();
  const [name, setName] = useState(session.name);
  const [riskPct, setRiskPct] = useState(session.riskPct);
  const [spread, setSpread] = useState(session.spreadPips);
  const [commission, setCommission] = useState(session.commission);
  const [strategyId, setStrategyId] = useState(session.strategyId ?? '');
  const [status, setStatus] = useState<SessionStatus>(session.status);
  const [endMode, setEndMode] = useState<'auto' | 'custom'>(session.endTime === null ? 'auto' : 'custom');
  const [end, setEnd] = useState(session.endTime !== null ? secToLocalInput(session.endTime) : '');
  const [error, setError] = useState<string | null>(null);
  const endSec = useMemo(() => (endMode === 'custom' ? localInputToSec(end) : null), [endMode, end]);

  const save = () => {
    if (!name.trim()) return setError('Oturum adı gerekli.');
    if (endMode === 'custom' && (endSec === null || endSec <= session.startTime)) return setError('Bitiş tarihi başlangıçtan sonra olmalı.');
    if (!Number.isFinite(riskPct) || riskPct <= 0) return setError('Risk % sıfırdan büyük olmalı.');
    updateSession(session.id, {
      name: name.trim(),
      riskPct,
      spreadPips: Number.isFinite(spread) ? Math.max(0, spread) : 0,
      commission: Number.isFinite(commission) ? Math.max(0, commission) : 0,
      strategyId: strategyId || null,
      status,
      endTime: endMode === 'custom' ? endSec : null,
    });
    onClose();
  };

  return (
    <Modal
      title="Oturumu düzenle"
      onClose={onClose}
      width={480}
      footer={
        <>
          {error && <div className="mr-auto text-[12px] text-[var(--tv-down)]">{error}</div>}
          <Btn onClick={onClose}>Vazgeç</Btn>
          <Btn variant="primary" onClick={save}>
            Kaydet
          </Btn>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Oturum adı" required>
          <input className={inputCls} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Risk %">
            <NumberInput value={riskPct} onChange={setRiskPct} step="0.1" min={0} />
          </Field>
          <Field label="Spread (pip)">
            <NumberInput value={spread} onChange={setSpread} step="0.1" min={0} />
          </Field>
          <Field label="Komisyon $/işlem">
            <NumberInput value={commission} onChange={setCommission} step="0.5" min={0} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Strateji">
            <select className={`${selectCls} w-full`} value={strategyId} onChange={(e) => setStrategyId(e.target.value)}>
              <option value="">Yok</option>
              {st.strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Durum">
            <select className={`${selectCls} w-full`} value={status} onChange={(e) => setStatus(e.target.value as SessionStatus)}>
              {STATUS_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Bitiş">
          <div className="space-y-1.5">
            <Segmented
              value={endMode}
              onChange={setEndMode}
              options={[
                { id: 'auto', label: 'Otomatik' },
                { id: 'custom', label: 'Özel' },
              ]}
            />
            {endMode === 'custom' && <DateTimeField value={end} onChange={setEnd} placeholder="Bitiş tarihi seç" />}
          </div>
        </Field>
      </div>
    </Modal>
  );
}
