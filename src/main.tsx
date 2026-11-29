import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { initPersist } from './services/persist.ts';

// [SİYAH EKRAN | 2026-11-28] Arayüz hiç çizilmezse pencere tamamen siyah kalıyordu (hata görünmüyordu).
// - Açılışta düz bir "yükleniyor" ekranı gösterilir.
// - Yeni derlemeden sonra eski sayfa artık olmayan bir dosyayı isterse (chunk hatası) sayfa bir kez kendisi yenilenir.
// - Uygulama içinde çökme olursa siyah yerine hata metni + "Yeniden yükle" düğmesi çıkar.
// - Açılış 12 sn'yi geçerse (kayıt veritabanı takıldıysa) bunu söyleyen bir ekran çıkar.

const RELOAD_GUARD_KEY = 'tv_boot_reload_at';
const rootEl = document.getElementById('root')!;

function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0);
    if (Date.now() - last < 15_000) return false; // döngüye girmesin
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // sessionStorage yoksa yine de bir kez dene
  }
  window.location.reload();
  return true;
}

function isChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /dynamically imported module|Importing a module script failed|Failed to fetch|ChunkLoadError|Unable to preload/i.test(msg);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function showPlainScreen(title: string, detail?: string): void {
  rootEl.innerHTML = `
    <div style="height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#d1d4dc;font:13px system-ui,sans-serif">
      <div style="max-width:520px;text-align:center;padding:16px">
        <div style="font-size:15px;font-weight:600;margin-bottom:8px">${escapeHtml(title)}</div>
        ${detail ? `<pre style="white-space:pre-wrap;text-align:left;font-size:11px;color:#9598a1;background:#131722;border:1px solid #2a2e39;border-radius:6px;padding:8px;max-height:200px;overflow:auto">${escapeHtml(detail)}</pre>` : ''}
        <button id="boot-reload" style="margin-top:10px;background:#2962ff;color:#fff;border:0;border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer">Yeniden yükle</button>
      </div>
    </div>`;
  document.getElementById('boot-reload')?.addEventListener('click', () => window.location.reload());
}

// Vite: önceden yüklenen bir dosya bulunamadı (çoğunlukla yeni derleme sonrası eski sayfa).
window.addEventListener('vite:preloadError', (e) => {
  if (reloadOnce()) e.preventDefault();
});

rootEl.innerHTML =
  '<div style="height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#787b86;font:12px system-ui,sans-serif">Yükleniyor…</div>';

let mounted = false;
const bootTimer = window.setTimeout(() => {
  if (!mounted) {
    showPlainScreen(
      'Açılış uzun sürdü',
      'Kayıtlar (IndexedDB) okunamadı ya da uygulama dosyaları yüklenemedi. Pencereyi kapatıp uygulamayı yeniden açmayı ya da aşağıdaki düğmeyi dene.',
    );
  }
}, 12_000);

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[app] çökme', error, info.componentStack);
    if (isChunkError(error)) reloadOnce();
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex h-screen items-center justify-center bg-black p-4 text-[13px] text-[#d1d4dc]">
        <div className="max-w-xl text-center">
          <div className="mb-2 text-[15px] font-semibold">Arayüzde bir hata oluştu</div>
          <pre className="max-h-52 overflow-auto rounded-md border border-[#2a2e39] bg-[#131722] p-2 text-left text-[11px] whitespace-pre-wrap text-[#9598a1]">
            {`${error.name}: ${error.message}\n${(error.stack ?? '').split('\n').slice(1, 6).join('\n')}`}
          </pre>
          <p className="mt-2 text-[11px] text-[#787b86]">Kayıtların duruyor. Bu metnin ekran görüntüsünü gönderirsen sebebi bulunur.</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-2 rounded-md bg-[#2962ff] px-3.5 py-1.5 text-xs text-white"
          >
            Yeniden yükle
          </button>
        </div>
      </div>
    );
  }
}

// [LAYOUT-WS] Kayıtlar (IndexedDB) belleğe alınmadan uygulama modülleri yüklenmez: bazı depolar
// modül yüklenirken okur, bu yüzden App dinamik içe aktarılır.
void initPersist()
  .then(async () => {
    const { default: App } = await import('./App.tsx');
    mounted = true;
    window.clearTimeout(bootTimer);
    rootEl.innerHTML = '';
    createRoot(rootEl).render(
      <StrictMode>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      </StrictMode>
    );
  })
  .catch((err: unknown) => {
    window.clearTimeout(bootTimer);
    console.error('[app] açılış hatası', err);
    if (isChunkError(err) && reloadOnce()) return;
    showPlainScreen('Uygulama açılamadı', err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  });
