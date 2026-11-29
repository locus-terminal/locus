// [PINE | 2026-11-28] Pine tarzı gösterge editörü (sağ panel).
// Ek paket kullanmadan: renklendirme, satır numarası, otomatik tamamlama, imleç altındaki fonksiyonun
// açıklaması (Pine referansı gibi), "Açıklamalar" sekmesi ve ayarlar (input.*) sekmesi.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { BookOpen, ChevronDown, Code2, Play, Plus, Save, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { findDoc, PINE_COMPLETIONS, PINE_DOCS, type PineDoc } from './docs.ts';
import { getPineStatus, subscribePineStatus } from './pineHost.ts';
import { pineActions, usePineScripts, type PineScript } from './scriptsStore.ts';

const KEYWORDS = new Set(['const', 'let', 'var', 'if', 'else', 'for', 'while', 'return', 'function', 'true', 'false', 'null', 'break', 'continue', 'of', 'in', 'new']);
const LINE_H = 18;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Basit renklendirme: yorum, metin, sayı, anahtar kelime, hazır fonksiyon. */
function highlight(code: string): string {
  const re = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    out += escapeHtml(code.slice(last, m.index));
    const t = m[0];
    if (m[1]) out += `<span style="color:#6a9955">${escapeHtml(t)}</span>`;
    else if (m[2]) out += `<span style="color:#ce9178">${escapeHtml(t)}</span>`;
    else if (m[3]) out += `<span style="color:#b5cea8">${t}</span>`;
    else if (KEYWORDS.has(t)) out += `<span style="color:#c586c0">${t}</span>`;
    else if (findDoc(t) || findDoc(t.split('.')[0])) out += `<span style="color:#4fc1ff">${t}</span>`;
    else out += escapeHtml(t);
    last = m.index + t.length;
  }
  return out + escapeHtml(code.slice(last)) + '\n';
}

/** İmlecin solundaki ad (nokta dahil): "ta.cr" gibi. */
function wordBefore(text: string, pos: number): string {
  const m = /[A-Za-z_$][\w$.]*$/.exec(text.slice(0, pos));
  return m ? m[0] : '';
}

/** İmlecin üzerindeki tam ad; fonksiyon çağrısının içindeysek o fonksiyon. */
function wordAt(text: string, pos: number): string {
  const left = /[A-Za-z_$][\w$.]*$/.exec(text.slice(0, pos))?.[0] ?? '';
  const right = /^[\w$.]*/.exec(text.slice(pos))?.[0] ?? '';
  const w = (left + right).replace(/\.$/, '');
  if (findDoc(w)) return w;
  // parantez içindeysek: en yakın açık "ad(" bul
  let depth = 0;
  for (let k = pos - 1; k >= 0 && k > pos - 400; k--) {
    const ch = text[k];
    if (ch === ')') depth++;
    else if (ch === '(') {
      if (depth === 0) {
        const name = /[A-Za-z_$][\w$.]*$/.exec(text.slice(0, k))?.[0] ?? '';
        if (findDoc(name)) return name;
        break;
      }
      depth--;
    } else if (ch === '\n' && depth === 0) break;
  }
  return w;
}

function DocCard({ d }: { d: PineDoc }) {
  return (
    <div className="space-y-1">
      <div className="font-mono text-[11px] text-[#4fc1ff]">{d.signature}</div>
      <div className="text-[11px] leading-snug text-[var(--tv-text)]">{d.desc}</div>
      {d.example && (
        <pre className="overflow-x-auto rounded bg-[var(--tv-bg)] px-2 py-1 font-mono text-[10.5px] whitespace-pre text-[var(--tv-text-muted)]">{d.example}</pre>
      )}
    </div>
  );
}

let statusV = 0;
const subStatus = (l: () => void) =>
  subscribePineStatus(() => {
    statusV++;
    l();
  });

export function PineEditorPanel({ initialScriptId, onClose }: { initialScriptId?: string; onClose: () => void }) {
  const scripts = usePineScripts();
  useSyncExternalStore(subStatus, () => statusV, () => statusV);
  const [currentId, setCurrentId] = useState<string>(() => initialScriptId ?? scripts[0]?.id ?? '');
  const current: PineScript | undefined = scripts.find((s) => s.id === currentId) ?? scripts[0];
  const [draft, setDraft] = useState<string>(current?.code ?? '');
  const [tab, setTab] = useState<'code' | 'inputs' | 'docs'>('code');
  const [menuOpen, setMenuOpen] = useState(false);
  const [caret, setCaret] = useState(0);
  const [ac, setAc] = useState<{ items: string[]; index: number; prefix: string } | null>(null);
  const [docQuery, setDocQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [charW, setCharW] = useState(7.2);

  useEffect(() => {
    if (initialScriptId) setCurrentId(initialScriptId);
  }, [initialScriptId]);

  // Script değişince taslak o scriptin kodu olur.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (current && loadedFor.current !== current.id) {
      loadedFor.current = current.id;
      setDraft(current.code);
      setAc(null);
    }
  }, [current]);

  useEffect(() => {
    const c = document.createElement('canvas').getContext('2d');
    if (c) {
      c.font = '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      setCharW(c.measureText('MMMMMMMMMM').width / 10);
    }
  }, []);

  const dirty = current ? draft !== current.code : false;
  const status = current ? getPineStatus(current.id) : undefined;
  const lines = draft.split('\n').length;
  const html = useMemo(() => highlight(draft), [draft]);
  const caretWord = useMemo(() => wordAt(draft, caret), [draft, caret]);
  const caretDoc = findDoc(caretWord);

  const save = (enable: boolean) => {
    if (!current) return;
    pineActions.save(current.id, draft);
    if (enable && !current.enabled) pineActions.setEnabled(current.id, true);
  };

  const updateAc = (text: string, pos: number) => {
    const w = wordBefore(text, pos);
    if (w.length < 2) {
      setAc(null);
      return;
    }
    const items = PINE_COMPLETIONS.filter((n) => n.startsWith(w) && n !== w).slice(0, 8);
    setAc(items.length ? { items, index: 0, prefix: w } : null);
  };

  const accept = (name: string) => {
    const ta = taRef.current;
    if (!ta || !ac) return;
    const pos = ta.selectionStart;
    const start = pos - ac.prefix.length;
    const doc = findDoc(name);
    const insert = doc?.kind === 'fonksiyon' ? `${name}()` : name;
    const next = draft.slice(0, start) + insert + draft.slice(pos);
    setDraft(next);
    setAc(null);
    const caretPos = start + insert.length - (doc?.kind === 'fonksiyon' ? 1 : 0);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(caretPos, caretPos);
      setCaret(caretPos);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      save(true);
      return;
    }
    if (ac) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setAc({ ...ac, index: (ac.index + d + ac.items.length) % ac.items.length });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        accept(ac.items[ac.index]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAc(null);
        return;
      }
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ta.selectionStart;
      const next = draft.slice(0, s) + '  ' + draft.slice(ta.selectionEnd);
      setDraft(next);
      requestAnimationFrame(() => ta.setSelectionRange(s + 2, s + 2));
    } else if (e.key === 'Enter') {
      // girintiyi koru
      e.preventDefault();
      const s = ta.selectionStart;
      const lineStart = draft.lastIndexOf('\n', s - 1) + 1;
      const indent = /^\s*/.exec(draft.slice(lineStart, s))?.[0] ?? '';
      const extra = /[{(]\s*$/.test(draft.slice(lineStart, s)) ? '  ' : '';
      const ins = '\n' + indent + extra;
      setDraft(draft.slice(0, s) + ins + draft.slice(ta.selectionEnd));
      requestAnimationFrame(() => ta.setSelectionRange(s + ins.length, s + ins.length));
    }
  };

  const syncScroll = () => {
    const ta = taRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
  };

  // otomatik tamamlama kutusunun konumu
  const acPos = useMemo(() => {
    const before = draft.slice(0, caret);
    const line = before.split('\n').length - 1;
    const col = before.length - before.lastIndexOf('\n') - 1;
    const ta = taRef.current;
    return {
      top: (line + 1) * LINE_H + 6 - (ta?.scrollTop ?? 0),
      left: Math.min(40 + col * charW - (ta?.scrollLeft ?? 0), 300),
    };
  }, [draft, caret, charW]);

  const docGroups = useMemo(() => {
    const q = docQuery.trim().toLowerCase();
    const list = PINE_DOCS.filter((d) => !q || d.name.toLowerCase().includes(q) || d.desc.toLowerCase().includes(q));
    const m = new Map<string, PineDoc[]>();
    for (const d of list) m.set(d.group, [...(m.get(d.group) ?? []), d]);
    return [...m];
  }, [docQuery]);

  const tabBtn = (id: typeof tab, label: string, Icon: typeof Code2) => (
    <button
      type="button"
      onClick={() => setTab(id)}
      className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
        tab === id ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]' : 'text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
      }`}
    >
      <Icon className="h-3.5 w-3.5" /> {label}
    </button>
  );

  if (!current) {
    return (
      <aside className="flex h-full w-[520px] shrink-0 flex-col items-center justify-center gap-2 border-l border-[var(--tv-border)] bg-[var(--tv-panel)] text-xs text-[var(--tv-text-muted)]">
        <span>Henüz script yok.</span>
        <button type="button" onClick={() => setCurrentId(pineActions.create())} className="rounded bg-[var(--tv-accent)] px-2 py-1 text-white">
          Yeni gösterge
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[520px] shrink-0 flex-col border-l border-[var(--tv-border)] bg-[var(--tv-panel)] select-none" data-modal="true">
      {/* başlık */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--tv-border)] px-2">
        <div className="relative min-w-0">
          {renaming !== null ? (
            <input
              autoFocus
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              onBlur={() => {
                pineActions.rename(current.id, renaming);
                setRenaming(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setRenaming(null);
              }}
              className="w-44 rounded border border-[var(--tv-accent)] bg-[var(--tv-bg)] px-1.5 py-0.5 text-xs text-[var(--tv-text)] outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              onDoubleClick={() => setRenaming(current.name)}
              title="Scriptler (çift tık: yeniden adlandır)"
              className="flex max-w-52 items-center gap-1 rounded px-1.5 py-1 text-xs font-semibold text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
            >
              <span className="truncate">{current.name}</span>
              {dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--tv-accent)]" title="Kaydedilmemiş değişiklik" />}
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-muted)]" />
            </button>
          )}
          {menuOpen && (
            <div className="absolute top-full left-0 z-50 mt-1 w-60 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 shadow-2xl" onMouseLeave={() => setMenuOpen(false)}>
              {scripts.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setCurrentId(s.id);
                    setMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[var(--tv-elevated)] ${s.id === current.id ? 'text-[var(--tv-accent)]' : 'text-[var(--tv-text)]'}`}
                >
                  <span className="truncate">{s.name}</span>
                  {s.enabled && <span className="text-[10px] text-[var(--tv-up)]">grafikte</span>}
                </button>
              ))}
              <div className="my-1 h-px bg-[var(--tv-border)]" />
              <button
                type="button"
                onClick={() => {
                  setCurrentId(pineActions.create());
                  setMenuOpen(false);
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
              >
                <Plus className="h-3.5 w-3.5" /> Yeni gösterge
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenaming(current.name);
                  setMenuOpen(false);
                }}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
              >
                Yeniden adlandır
              </button>
            </div>
          )}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => save(false)}
            disabled={!dirty}
            title="Kaydet (Ctrl+S)"
            className="flex h-7 items-center gap-1 rounded px-2 text-xs text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5" /> Kaydet
          </button>
          {current.enabled ? (
            <button
              type="button"
              onClick={() => pineActions.setEnabled(current.id, false)}
              title="Grafikten kaldır"
              className="flex h-7 items-center gap-1 rounded px-2 text-xs text-[var(--tv-text)] ring-1 ring-[var(--tv-border)] hover:bg-[var(--tv-elevated)]"
            >
              Grafikten kaldır
            </button>
          ) : (
            <button
              type="button"
              onClick={() => save(true)}
              title="Kaydet ve grafiğe ekle (Ctrl+Enter)"
              className="flex h-7 items-center gap-1 rounded bg-[var(--tv-accent)] px-2 text-xs font-medium text-white hover:opacity-90"
            >
              <Play className="h-3.5 w-3.5" /> Grafiğe ekle
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (window.confirm?.(`"${current.name}" silinsin mi?`)) pineActions.remove(current.id);
            }}
            title="Scripti sil"
            className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-down)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={onClose} title="Kapat" className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--tv-border)] px-2 py-1">
        {tabBtn('code', 'Kod', Code2)}
        {tabBtn('inputs', 'Ayarlar', SlidersHorizontal)}
        {tabBtn('docs', 'Açıklamalar', BookOpen)}
        <span className="ml-auto text-[10px] text-[var(--tv-text-muted)]">
          {status && !status.error ? `${status.ms.toFixed(0)} ms` : ''}
        </span>
      </div>

      {tab === 'code' && (
        <>
          <div className="relative min-h-0 flex-1 overflow-hidden bg-[#1e1e1e] font-mono text-[12px]" style={{ lineHeight: `${LINE_H}px` }}>
            <div ref={gutterRef} className="absolute inset-y-0 left-0 w-9 overflow-hidden border-r border-white/5 pt-1.5 text-right text-[11px] text-white/30 select-none">
              {Array.from({ length: lines }, (_, k) => (
                <div key={k} className={`pr-1.5 ${status?.errorLine === k + 1 ? 'bg-red-500/30 text-white' : ''}`}>
                  {k + 1}
                </div>
              ))}
              <div style={{ height: 200 }} />
            </div>
            <pre
              ref={preRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 m-0 overflow-hidden py-1.5 pr-3 pl-11 whitespace-pre text-[#d4d4d4]"
              dangerouslySetInnerHTML={{ __html: html }}
            />
            <textarea
              ref={taRef}
              value={draft}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              wrap="off"
              onChange={(e) => {
                setDraft(e.target.value);
                setCaret(e.target.selectionStart);
                updateAc(e.target.value, e.target.selectionStart);
              }}
              onKeyDown={onKeyDown}
              onKeyUp={(e) => setCaret(e.currentTarget.selectionStart)}
              onClick={(e) => {
                setCaret(e.currentTarget.selectionStart);
                setAc(null);
              }}
              onScroll={syncScroll}
              onBlur={() => setTimeout(() => setAc(null), 150)}
              className="absolute inset-0 m-0 resize-none overflow-auto border-0 bg-transparent py-1.5 pr-3 pl-11 whitespace-pre text-transparent caret-white outline-none select-text"
              style={{ lineHeight: `${LINE_H}px`, tabSize: 2 }}
            />
            {ac && (
              <div className="absolute z-20 w-64 rounded border border-white/10 bg-[#252526] py-0.5 shadow-2xl" style={{ top: acPos.top, left: acPos.left }}>
                {ac.items.map((n, k) => {
                  const d = findDoc(n);
                  return (
                    <button
                      key={n}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        accept(n);
                      }}
                      className={`block w-full px-2 py-0.5 text-left ${k === ac.index ? 'bg-[#094771]' : ''}`}
                    >
                      <div className="text-[12px] text-[#d4d4d4]">{n}</div>
                      {k === ac.index && d && <div className="truncate font-sans text-[10px] text-white/50">{d.desc}</div>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {/* hata + imleç altındaki fonksiyonun açıklaması */}
          {status?.error && (
            <div className="shrink-0 border-t border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] text-[var(--tv-down)]">{status.error}</div>
          )}
          <div className="h-32 shrink-0 overflow-y-auto border-t border-[var(--tv-border)] px-3 py-2">
            {caretDoc ? (
              <DocCard d={caretDoc} />
            ) : (
              <div className="text-[11px] leading-snug text-[var(--tv-text-muted)]">
                İmleci bir fonksiyonun (ör. <span className="font-mono">ta.ema</span>) üstüne getir, açıklaması burada çıkar. Yazarken öneriler gelir: ↑↓ seç, Enter/Tab
                ekle. <b>Ctrl+S</b> kaydet, <b>Ctrl+Enter</b> kaydet ve grafiğe ekle. Tüm liste: “Açıklamalar” sekmesi.
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'inputs' && (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-xs">
          {!status ? (
            <div className="text-[var(--tv-text-muted)]">Ayarlar, script grafiğe eklenip bir kez çalıştıktan sonra burada görünür.</div>
          ) : status.inputs.length === 0 ? (
            <div className="text-[var(--tv-text-muted)]">
              Bu scriptte ayar yok. Kodda <span className="font-mono">input.int(14, "Uzunluk")</span> gibi yazarsan burada düzenlenebilir alan çıkar.
            </div>
          ) : (
            status.inputs.map((inp) => {
              const v = inp.slot in current.inputs ? current.inputs[inp.slot] : inp.defval;
              const set = (val: unknown) => pineActions.setInputs(current.id, { ...current.inputs, [inp.slot]: val });
              return (
                <label key={inp.slot} className="flex items-center justify-between gap-3">
                  <span className="text-[var(--tv-text)]">{inp.title}</span>
                  {inp.type === 'bool' ? (
                    <input type="checkbox" checked={Boolean(v)} onChange={(e) => set(e.target.checked)} />
                  ) : inp.type === 'color' ? (
                    <input type="color" value={String(v).startsWith('#') ? String(v) : '#2962ff'} onChange={(e) => set(e.target.value)} />
                  ) : inp.options || inp.type === 'source' ? (
                    <select
                      value={String(v)}
                      onChange={(e) => set(e.target.value)}
                      className="rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 py-0.5 text-[var(--tv-text)]"
                    >
                      {(inp.options ?? ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4']).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={inp.type === 'string' ? 'text' : 'number'}
                      value={String(v)}
                      min={inp.minval}
                      max={inp.maxval}
                      step={inp.step ?? (inp.type === 'int' ? 1 : 'any')}
                      onChange={(e) => set(inp.type === 'string' ? e.target.value : Number(e.target.value))}
                      className="w-24 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 py-0.5 text-right text-[var(--tv-text)]"
                    />
                  )}
                </label>
              );
            })
          )}
          {Object.keys(current.inputs).length > 0 && (
            <button type="button" onClick={() => pineActions.setInputs(current.id, {})} className="mt-2 text-[11px] text-[var(--tv-accent)] hover:underline">
              Varsayılanlara dön
            </button>
          )}
        </div>
      )}

      {tab === 'docs' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 p-2">
            <input
              value={docQuery}
              onChange={(e) => setDocQuery(e.target.value)}
              placeholder="Fonksiyon ara (ör. ema, kutu, saat)…"
              className="w-full rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
            />
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-3">
            {docGroups.map(([g, ds]) => (
              <div key={g}>
                <div className="mb-1 text-[10px] font-semibold tracking-wider text-[var(--tv-text-muted)] uppercase">{g}</div>
                <div className="space-y-2.5">
                  {ds.map((d) => (
                    <div key={d.name} className="border-l-2 border-[var(--tv-border)] pl-2">
                      <DocCard d={d} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
