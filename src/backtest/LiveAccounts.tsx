// [LIVE | 2026-11-29] Live > İşlem hesapları (FX Replay düzeni): solda hesap tablosu (kaynak, durum,
// bakiye, son güncelleme, eşitle), sağda "Hesap ekle" paneli (dosya yükle / manuel / MT5 ile eşitle).
import { useRef, useState } from 'react';
import { MoreVertical, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { addLiveAccount, deleteLiveAccount, importLiveTrades, newId, updateLiveAccount, useBacktestState } from './store.ts';
import type { LiveAccount, LiveSource } from './types.ts';
import { parseLiveFile } from './liveImport.ts';
import { syncFromMt5 } from './liveSync.ts';
import { computeLiveStats } from './stats.ts';
import { fmtMoney } from './format.ts';
import { Btn, ConfirmDialog, Field, Modal, NumberInput, inputCls, selectCls } from './ui.tsx';

export const SOURCE_LABEL: Record<LiveSource, string> = { 'mt5-report': 'MT5 rapor', csv: 'CSV', manual: 'Manuel', 'mt5-sync': 'MT5' };

function fmtStamp(ms: number | null | undefined): string {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function AddAccountModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [broker, setBroker] = useState('');
  const [login, setLogin] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [initialBalance, setInitialBalance] = useState(10_000);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!name.trim()) return setError('Hesap adı gerekli.');
    if (!Number.isFinite(initialBalance) || initialBalance < 0) return setError('Başlangıç bakiyesi geçersiz.');
    const cur = currency.trim().toUpperCase() || 'USD';
    if (!/^[A-Z]{3}$/.test(cur)) return setError('Para birimi 3 harfli kod olmalı (USD, EUR...).');
    const id = newId('acc');
    addLiveAccount({ id, name: name.trim(), broker: broker.trim(), login: login.trim(), currency: cur, source: 'manual', initialBalance, createdAt: Date.now() });
    onCreated(id);
    onClose();
  };
  return (
    <Modal
      title="Manuel hesap oluştur"
      onClose={onClose}
      width={460}
      footer={
        <>
          {error && <div className="mr-auto text-[12px] text-[var(--tv-down)]">{error}</div>}
          <Btn onClick={onClose}>Vazgeç</Btn>
          <Btn variant="primary" onClick={save}>
            Oluştur
          </Btn>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Ad" required>
          <input className={inputCls} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. FTMO 100K" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Broker">
            <input className={inputCls} value={broker} onChange={(e) => setBroker(e.target.value)} />
          </Field>
          <Field label="Hesap no (login)">
            <input className={inputCls} value={login} onChange={(e) => setLogin(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Para birimi">
            <input className={inputCls} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
          </Field>
          <Field label="Başlangıç bakiyesi">
            <NumberInput value={initialBalance} onChange={setInitialBalance} min={0} />
          </Field>
        </div>
        <div className="text-[12px] text-[var(--tv-text-muted)]">İşlemleri sonra dosya yükleyerek ya da üstteki "İşlem ekle" ile elle girebilirsin.</div>
      </div>
    </Modal>
  );
}

/** Dosyayı hangi hesaba yükleyeceğini sor (yeni hesap da olabilir). */
function UploadTargetModal({ file, onClose, onDone }: { file: File; onClose: () => void; onDone: (msg: string, ok: boolean) => void }) {
  const st = useBacktestState();
  const [target, setTarget] = useState<string>(st.liveAccounts[0]?.id ?? '__new');
  const [newName, setNewName] = useState(file.name.replace(/\.(html?|csv)$/i, ''));
  const [initial, setInitial] = useState(10_000);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      let accId = target;
      let accName = st.liveAccounts.find((a) => a.id === target)?.name ?? '';
      const isHtml = /\.html?$/i.test(file.name);
      if (target === '__new') {
        accId = newId('acc');
        accName = newName.trim() || file.name;
        addLiveAccount({ id: accId, name: accName, broker: '', login: '', currency: 'USD', source: isHtml ? 'mt5-report' : 'csv', initialBalance: initial, createdAt: Date.now() });
      }
      const res = await parseLiveFile(file, accId);
      if (!res.trades.length) {
        onDone(
          res.format === 'mt5-html'
            ? `${file.name}: "Positions" tablosunda işlem bulunamadı. MT5 > Geçmiş > sağ tık > Rapor > HTML ile kaydedilmiş dosya olmalı.`
            : `${file.name}: CSV'de okunabilir işlem bulunamadı (symbol, type, open time, open price sütunları gerekli).`,
          false
        );
        return;
      }
      const src: LiveSource = res.format === 'mt5-html' ? 'mt5-report' : 'csv';
      const added = importLiveTrades(accId, res.trades.map((t) => ({ ...t, source: src })));
      const dup = res.trades.length - added;
      onDone(`${accName}: ${added} işlem eklendi${dup ? `, ${dup} zaten vardı` : ''}${res.skipped ? `, ${res.skipped} satır okunamadı` : ''}.`, true);
    } catch (e) {
      onDone(`İçe aktarma başarısız: ${e instanceof Error ? e.message : String(e)}`, false);
    } finally {
      setBusy(false);
      onClose();
    }
  };
  return (
    <Modal
      title="Dosyayı içe aktar"
      onClose={onClose}
      width={440}
      footer={
        <>
          <Btn onClick={onClose}>Vazgeç</Btn>
          <Btn variant="primary" onClick={() => void run()} disabled={busy}>
            {busy ? 'Okunuyor…' : 'İçe aktar'}
          </Btn>
        </>
      }
    >
      <div className="space-y-3">
        <div className="text-[13px] text-[var(--tv-text-muted)]">{file.name}</div>
        <Field label="Hangi hesaba?">
          <select className={`${selectCls} w-full`} value={target} onChange={(e) => setTarget(e.target.value)}>
            {st.liveAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value="__new">+ Yeni hesap</option>
          </select>
        </Field>
        {target === '__new' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Hesap adı">
              <input className={inputCls} value={newName} onChange={(e) => setNewName(e.target.value)} />
            </Field>
            <Field label="Başlangıç bakiyesi">
              <NumberInput value={initial} onChange={setInitial} min={0} />
            </Field>
          </div>
        )}
      </div>
    </Modal>
  );
}

function StatusChip({ a }: { a: LiveAccount }) {
  if (a.source !== 'mt5-sync') return <span className="text-[12px] text-[var(--tv-text-muted)]">Elle / dosya</span>;
  if (a.syncError)
    return (
      <span className="rounded bg-amber-500/15 px-2 py-1 text-[11px] font-semibold leading-tight text-amber-400" title={a.syncError}>
        Yeniden bağlan
      </span>
    );
  return <span className="rounded bg-[var(--tv-accent)]/15 px-2 py-1 text-[11px] font-semibold text-[var(--tv-accent)]">Eşitlendi</span>;
}

export function LiveAccounts({ onSelect, onCreated }: { onSelect: (id: string) => void; onCreated: (id: string) => void }) {
  const st = useBacktestState();
  const [adding, setAdding] = useState(false);
  const [del, setDel] = useState<LiveAccount | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [upload, setUpload] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const [syncing, setSyncing] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const doSync = async (expect?: LiveAccount) => {
    setSyncing(expect?.id ?? '__new');
    setMsg(null);
    const r = await syncFromMt5();
    setSyncing(null);
    if (!r.ok) {
      if (expect) updateLiveAccount(expect.id, { syncError: r.message });
      setMsg({ text: r.message, ok: false });
      return;
    }
    if (expect && r.account.id !== expect.id) {
      setMsg({
        text: `MT5'te şu an ${r.account.login} açık; onu eşitledim. "${expect.name}" hesabını eşitlemek için MT5'te o hesaba geçip tekrar bas.`,
        ok: false,
      });
      return;
    }
    if (r.created) onCreated(r.account.id);
    setMsg({
      text: `${r.account.name}: ${r.added} yeni işlem (MT5'te toplam ${r.total} kapalı işlem)${r.openPositions ? ` · ${r.openPositions} açık pozisyon kapanınca gelecek` : ''}.`,
      ok: true,
    });
  };

  return (
    <div className="flex min-h-full gap-0">
      {/* Sol: hesap tablosu */}
      <div className="min-w-0 flex-1 border-r border-[var(--tv-border)]">
        {msg && (
          <div
            className={`m-4 rounded-md border px-3 py-2 text-[13px] ${
              msg.ok ? 'border-[var(--tv-up)]/40 bg-[var(--tv-up)]/10 text-[var(--tv-up)]' : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            {msg.text}
          </div>
        )}
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-[var(--tv-border)] text-left">
              <th className="px-4 py-3 font-semibold">Hesap</th>
              <th className="px-3 py-3 font-semibold">Kaynak</th>
              <th className="px-3 py-3 font-semibold">Durum</th>
              <th className="px-3 py-3 font-semibold">Hesap bakiyesi</th>
              <th className="px-3 py-3 font-semibold">Son güncelleme</th>
              <th className="px-3 py-3 font-semibold">Eşitle</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {st.liveAccounts.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-[var(--tv-text-muted)]">
                  Henüz hesap yok. Sağdan dosya yükle, manuel hesap oluştur ya da MT5 ile eşitle.
                </td>
              </tr>
            )}
            {st.liveAccounts.map((a) => {
              const trades = st.liveTrades.filter((t) => t.accountId === a.id);
              const s = computeLiveStats(trades, a.initialBalance);
              const bal = a.balance ?? s.balance;
              return (
                <tr key={a.id} className="border-b border-[var(--tv-border)] hover:bg-[var(--tv-elevated)]/50">
                  <td className="max-w-[360px] px-4 py-3">
                    <button type="button" className="block max-w-full truncate text-left font-medium hover:underline" onClick={() => onSelect(a.id)} title={a.name}>
                      {a.name}
                    </button>
                    <div className="text-[11px] text-[var(--tv-text-muted)]">
                      {trades.length} işlem{a.server ? ` · ${a.server}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <span className="rounded bg-[var(--tv-elevated)] px-2 py-1 text-[11px] font-semibold text-[var(--tv-text-muted)]">{SOURCE_LABEL[a.source]}</span>
                  </td>
                  <td className="px-3 py-3">
                    <StatusChip a={a} />
                  </td>
                  <td className="px-3 py-3 tabular-nums">{fmtMoney(bal, a.currency)}</td>
                  <td className="px-3 py-3 tabular-nums text-[var(--tv-text-muted)]">{fmtStamp(a.lastSync ?? a.createdAt)}</td>
                  <td className="px-3 py-3">
                    {a.source === 'mt5-sync' ? (
                      <button
                        type="button"
                        onClick={() => void doSync(a)}
                        disabled={syncing !== null}
                        className="rounded p-1 text-[var(--tv-up)] hover:bg-[var(--tv-elevated)] disabled:opacity-40"
                        title="MT5'ten eşitle (MT5'te bu hesap açık olmalı)"
                      >
                        <RefreshCw className={`h-4 w-4 ${syncing === a.id ? 'animate-spin' : ''}`} />
                      </button>
                    ) : (
                      <span className="text-[var(--tv-text-muted)]">—</span>
                    )}
                  </td>
                  <td className="relative px-2 py-3">
                    <button
                      type="button"
                      onClick={() => setMenu(menu === a.id ? null : a.id)}
                      className="rounded p-1 text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                    {menu === a.id && (
                      <div className="absolute right-2 top-10 z-20 w-40 rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] p-1 text-[12px] shadow-xl">
                        <MenuItem onClick={() => (setMenu(null), onSelect(a.id))}>İşlemleri göster</MenuItem>
                        <MenuItem onClick={() => (setMenu(null), setRename({ id: a.id, name: a.name }))}>Yeniden adlandır</MenuItem>
                        <MenuItem danger onClick={() => (setMenu(null), setDel(a))}>
                          <Trash2 className="h-3.5 w-3.5" /> Sil
                        </MenuItem>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Sağ: hesap ekle */}
      <aside className="w-[380px] shrink-0 space-y-4 p-4">
        <h3 className="text-[16px] font-semibold">Hesap ekle</h3>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.html,.htm,text/csv,text/html"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setUpload(f);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            const f = e.dataTransfer.files?.[0];
            if (f) setUpload(f);
          }}
          className={`flex w-full items-center gap-3 rounded-lg border border-dashed p-4 text-left ${
            drag ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/10' : 'border-[var(--tv-border)] hover:bg-[var(--tv-elevated)]/50'
          }`}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--tv-elevated)]">
            <Upload className="h-4 w-4" />
          </span>
          <span>
            <span className="block text-[15px] font-semibold">Dosya yükle</span>
            <span className="block text-[12px] text-[var(--tv-text-muted)]">MT5 raporu (HTML) ya da CSV. Sürükleyip bırakabilirsin.</span>
          </span>
        </button>
        <div className="text-center text-[12px] text-[var(--tv-text-muted)]">veya</div>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="flex w-full items-center justify-between rounded-lg border border-[var(--tv-border)] p-4 text-left hover:bg-[var(--tv-elevated)]/50"
        >
          <span>
            <span className="block text-[15px] font-semibold">Manuel</span>
            <span className="block text-[12px] text-[var(--tv-text-muted)]">Manuel hesap oluştur</span>
          </span>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--tv-elevated)]">
            <Plus className="h-4 w-4" />
          </span>
        </button>
        <div className="text-center text-[12px] text-[var(--tv-text-muted)]">veya</div>
        <div className="rounded-lg border border-[var(--tv-border)] p-4">
          <div className="mb-1 text-[15px] font-semibold">MetaTrader 5 ile eşitle</div>
          <div className="mb-3 text-[12px] leading-5 text-[var(--tv-text-muted)]">
            Masaüstündeki <b className="text-[var(--tv-text)]">MetaTrader 5</b>'te o an açık olan hesabın kapalı işlemlerini ve bakiyesini okur. Yalnız okur, emir
            göndermez, şifre istemez. Başka hesap için MT5'te o hesaba geçip tekrar bas. MT5 kapalıysa açmaz, haber verir.
          </div>
          <Btn variant="primary" onClick={() => void doSync()} disabled={syncing !== null}>
            <RefreshCw className={`h-4 w-4 ${syncing === '__new' ? 'animate-spin' : ''}`} />
            {syncing === '__new' ? 'Eşitleniyor…' : 'MT5 ile eşitle'}
          </Btn>
        </div>
      </aside>

      {adding && <AddAccountModal onClose={() => setAdding(false)} onCreated={onCreated} />}
      {upload && <UploadTargetModal file={upload} onClose={() => setUpload(null)} onDone={(text, ok) => setMsg({ text, ok })} />}
      {rename && (
        <Modal
          title="Yeniden adlandır"
          onClose={() => setRename(null)}
          width={420}
          footer={
            <>
              <Btn onClick={() => setRename(null)}>Vazgeç</Btn>
              <Btn
                variant="primary"
                onClick={() => {
                  if (rename.name.trim()) updateLiveAccount(rename.id, { name: rename.name.trim() });
                  setRename(null);
                }}
              >
                Kaydet
              </Btn>
            </>
          }
        >
          <input className={inputCls} autoFocus value={rename.name} onChange={(e) => setRename({ ...rename, name: e.target.value })} />
        </Modal>
      )}
      {del && (
        <ConfirmDialog title="Hesabı sil" message={`"${del.name}" ve tüm işlemleri silinecek.`} onConfirm={() => deleteLiveAccount(del.id)} onClose={() => setDel(null)} />
      )}
    </div>
  );
}

function MenuItem({ onClick, danger, children }: { onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-1 rounded px-2 py-1.5 text-left hover:bg-[var(--tv-elevated)] ${danger ? 'text-[var(--tv-down)]' : ''}`}
    >
      {children}
    </button>
  );
}
