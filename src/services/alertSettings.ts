// [2026-11-28] Alarm ayarları (Ayarlar → Alarmlar): ses türü, ses düzeyi, kaç kez çalsın,
// masaüstü bildirimi. Tüm alarmlar için ortak (layout'a bağlı değil). appStorage `tv_alert_settings_v1`.
import { useSyncExternalStore } from 'react';
import { appStorage } from './persist.ts';

export type AlertSoundId = 'chime' | 'bell' | 'digital' | 'beep' | 'alarm' | 'soft' | 'none';

export const ALERT_SOUND_OPTIONS: ReadonlyArray<{ id: AlertSoundId; label: string }> = [
  { id: 'chime', label: 'Zil (varsayılan)' },
  { id: 'bell', label: 'Çan' },
  { id: 'digital', label: 'Dijital' },
  { id: 'beep', label: 'Bip' },
  { id: 'alarm', label: 'Alarm (dikkat çekici)' },
  { id: 'soft', label: 'Yumuşak' },
  { id: 'none', label: 'Sessiz' },
];

export interface AlertSettings {
  sound: AlertSoundId;
  /** 0–100 */
  volume: number;
  /** Ses kaç kez çalsın (1–5). */
  repeat: number;
  /** Uygulama içi bildirim (sağ alttaki kutucuk). */
  toast: boolean;
  /** Windows masaüstü bildirimi (tarayıcı izni gerekir). */
  desktop: boolean;
  /** [2026-11-28] Fiyat ekseni yanındaki "+" (alarm ekle / yatay çizgi) düğmesi görünsün mü. */
  axisPlusButton: boolean;
}

export const ALERT_SETTINGS_KEY = 'tv_alert_settings_v1';

export const DEFAULT_ALERT_SETTINGS: AlertSettings = Object.freeze({
  sound: 'chime',
  volume: 70,
  repeat: 1,
  toast: true,
  desktop: true,
  axisPlusButton: true,
}) as AlertSettings;

const SOUND_IDS = new Set<string>(ALERT_SOUND_OPTIONS.map((o) => o.id));

export function normalizeAlertSettings(raw: unknown): AlertSettings {
  const d = DEFAULT_ALERT_SETTINGS;
  if (!raw || typeof raw !== 'object') return { ...d };
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, def: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : def;
  return {
    sound: typeof r.sound === 'string' && SOUND_IDS.has(r.sound) ? (r.sound as AlertSoundId) : d.sound,
    volume: num(r.volume, 0, 100, d.volume),
    repeat: num(r.repeat, 1, 5, d.repeat),
    toast: typeof r.toast === 'boolean' ? r.toast : d.toast,
    desktop: typeof r.desktop === 'boolean' ? r.desktop : d.desktop,
    axisPlusButton: typeof r.axisPlusButton === 'boolean' ? r.axisPlusButton : d.axisPlusButton,
  };
}

let current: AlertSettings | null = null;
const listeners = new Set<() => void>();

export function getAlertSettings(): AlertSettings {
  if (!current) {
    try {
      const raw = appStorage.getItem(ALERT_SETTINGS_KEY);
      current = normalizeAlertSettings(raw ? JSON.parse(raw) : null);
    } catch {
      current = normalizeAlertSettings(null);
    }
  }
  return current;
}

export function updateAlertSettings(patch: Partial<AlertSettings>): void {
  current = normalizeAlertSettings({ ...getAlertSettings(), ...patch });
  try {
    appStorage.setItem(ALERT_SETTINGS_KEY, JSON.stringify(current));
  } catch {
    // depolama kapalı: oturum içinde yine çalışır
  }
  listeners.forEach((l) => l());
}

export function subscribeAlertSettings(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useAlertSettings(): AlertSettings {
  return useSyncExternalStore(subscribeAlertSettings, getAlertSettings, getAlertSettings);
}

// ---------------------------------------------------------------------------
// Sesler: Web Audio ile üretilir, ses dosyası yok.
// ---------------------------------------------------------------------------

type Note = { f: number; at: number; dur: number; type?: OscillatorType; peak?: number };

const PATTERNS: Record<Exclude<AlertSoundId, 'none'>, { notes: Note[]; length: number }> = {
  chime: { notes: [{ f: 880, at: 0, dur: 0.24 }, { f: 1318.51, at: 0.13, dur: 0.34 }], length: 0.55 },
  bell: {
    notes: [
      { f: 1046.5, at: 0, dur: 0.9, type: 'triangle', peak: 1 },
      { f: 2093, at: 0, dur: 0.5, type: 'sine', peak: 0.35 },
    ],
    length: 0.95,
  },
  digital: {
    notes: [
      { f: 1568, at: 0, dur: 0.08, type: 'square', peak: 0.45 },
      { f: 1568, at: 0.12, dur: 0.08, type: 'square', peak: 0.45 },
      { f: 2093, at: 0.24, dur: 0.12, type: 'square', peak: 0.45 },
    ],
    length: 0.45,
  },
  beep: { notes: [{ f: 1000, at: 0, dur: 0.18, type: 'square', peak: 0.4 }], length: 0.3 },
  alarm: {
    notes: [0, 0.18, 0.36, 0.54].flatMap((t, i) => [
      { f: i % 2 ? 784 : 1175, at: t, dur: 0.16, type: 'sawtooth' as OscillatorType, peak: 0.4 },
    ]),
    length: 0.75,
  },
  soft: {
    notes: [
      { f: 523.25, at: 0, dur: 0.5, type: 'sine', peak: 0.8 },
      { f: 659.25, at: 0.18, dur: 0.6, type: 'sine', peak: 0.8 },
    ],
    length: 0.85,
  },
};

/** Seçilen sesi `repeat` kez çalar. Ses düzeyi 0 ya da 'none' ise hiçbir şey yapmaz. */
export function playAlertSoundOn(ctx: AudioContext, settings: Pick<AlertSettings, 'sound' | 'volume' | 'repeat'>): void {
  if (settings.sound === 'none' || settings.volume <= 0) return;
  const pattern = PATTERNS[settings.sound];
  const master = (settings.volume / 100) * 0.3;
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  const start = ctx.currentTime + 0.02;
  for (let r = 0; r < settings.repeat; r++) {
    const base = start + r * (pattern.length + 0.15);
    for (const n of pattern.notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type ?? 'sine';
      osc.frequency.setValueAtTime(n.f, base + n.at);
      const peak = Math.max(0.0002, master * (n.peak ?? 1));
      gain.gain.setValueAtTime(0.0001, base + n.at);
      gain.gain.exponentialRampToValueAtTime(peak, base + n.at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, base + n.at + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(base + n.at);
      osc.stop(base + n.at + n.dur + 0.03);
    }
  }
}

let previewCtx: AudioContext | null = null;
/** Ayarlar ekranındaki "Dinle" düğmesi. */
export function previewAlertSound(settings: Pick<AlertSettings, 'sound' | 'volume' | 'repeat'>): void {
  if (typeof window === 'undefined') return;
  try {
    if (!previewCtx) previewCtx = new (window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    playAlertSoundOn(previewCtx, { ...settings, repeat: 1 });
  } catch {
    // ses kapalı / desteklenmiyor
  }
}
