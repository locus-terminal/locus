// [PINE] Kullanıcı scriptleri: GLOBAL (her layout'ta ve her grafik bölmesinde aynı).
// appStorage `tv_pine_scripts_v1` = { scripts: [{ id, name, code, enabled, hidden, inputs }] }.
import { useSyncExternalStore } from 'react';
import { appStorage } from '../services/persist.ts';

export const PINE_SCRIPTS_KEY = 'tv_pine_scripts_v1';
export const OPEN_PINE_EDITOR_EVENT = 'pine:open-editor';

export interface PineScript {
  id: string;
  name: string;
  code: string;
  enabled: boolean;
  hidden: boolean;
  /** input slot → kullanıcı değeri */
  inputs: Record<number, unknown>;
  updatedAt: number;
}

export const EXAMPLE_SCRIPT = `// Örnek: iki hareketli ortalama + kesişim okları
// Yukarıdaki "Açıklamalar" sekmesinde her fonksiyonun ne yaptığı yazıyor; imleci bir adın üstüne getirince altta da çıkar.
indicator("EMA Kesişimi", { overlay: true })

const hizli = input.int(20, "Hızlı EMA", { minval: 1 })
const yavas = input.int(50, "Yavaş EMA", { minval: 1 })

const e1 = ta.ema(close, hizli)
const e2 = ta.ema(close, yavas)

plot(e1, "Hızlı", { color: color.orange, linewidth: 2 })
plot(e2, "Yavaş", { color: color.blue, linewidth: 2 })

plotshape(ta.crossover(e1, e2), { location: location.belowbar, shape: shape.arrowup, color: color.green, text: "AL" })
plotshape(ta.crossunder(e1, e2), { location: location.abovebar, shape: shape.arrowdown, color: color.red, text: "SAT" })
`;

export const NEW_SCRIPT = `indicator("Yeni gösterge", { overlay: true })

plot(ta.sma(close, 20), "SMA 20", { color: color.blue })
`;

interface State {
  scripts: PineScript[];
}

function uid(): string {
  return `ps_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function load(): State {
  try {
    const raw = appStorage.getItem(PINE_SCRIPTS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as State;
      if (Array.isArray(p.scripts)) {
        return {
          scripts: p.scripts
            .filter((s) => s && typeof s.id === 'string' && typeof s.code === 'string')
            .map((s) => ({
              id: s.id,
              name: String(s.name ?? 'Script').slice(0, 60),
              code: s.code.slice(0, 200_000),
              enabled: Boolean(s.enabled),
              hidden: Boolean(s.hidden),
              inputs: s.inputs && typeof s.inputs === 'object' ? s.inputs : {},
              updatedAt: Number(s.updatedAt) || Date.now(),
            })),
        };
      }
    }
  } catch {
    // bozuk kayıt
  }
  return { scripts: [{ id: uid(), name: 'EMA Kesişimi (örnek)', code: EXAMPLE_SCRIPT, enabled: false, hidden: false, inputs: {}, updatedAt: Date.now() }] };
}

let state: State = load();
const listeners = new Set<() => void>();

function commit(next: State): void {
  state = next;
  appStorage.setItem(PINE_SCRIPTS_KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}

export function getPineScripts(): PineScript[] {
  return state.scripts;
}

export function subscribePineScripts(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function usePineScripts(): PineScript[] {
  return useSyncExternalStore(subscribePineScripts, getPineScripts, getPineScripts);
}

function patch(id: string, p: Partial<PineScript>): void {
  commit({ scripts: state.scripts.map((s) => (s.id === id ? { ...s, ...p, updatedAt: Date.now() } : s)) });
}

export const pineActions = {
  create(code = NEW_SCRIPT, name = 'Yeni gösterge'): string {
    const id = uid();
    commit({ scripts: [...state.scripts, { id, name, code, enabled: false, hidden: false, inputs: {}, updatedAt: Date.now() }] });
    return id;
  },
  save(id: string, code: string, name?: string): void {
    patch(id, name ? { code, name: name.slice(0, 60) } : { code });
  },
  rename(id: string, name: string): void {
    if (name.trim()) patch(id, { name: name.trim().slice(0, 60) });
  },
  setEnabled(id: string, enabled: boolean): void {
    patch(id, { enabled, hidden: false });
  },
  setHidden(id: string, hidden: boolean): void {
    patch(id, { hidden });
  },
  setInputs(id: string, inputs: Record<number, unknown>): void {
    patch(id, { inputs });
  },
  remove(id: string): void {
    commit({ scripts: state.scripts.filter((s) => s.id !== id) });
  },
};

export function requestOpenPineEditor(scriptId?: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_PINE_EDITOR_EVENT, { detail: { scriptId } }));
}
