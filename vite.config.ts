import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const backendPort = process.env.API_PORT ?? '3001';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // [MOBILE-ACCESS | kullanıcı isteği 2026-11-27] Telefon aynı Wi-Fi'dan (192.168.x.x) veya Tailscale'den
    // (100.x.x.x / *.ts.net) erişebilsin. Backend ve MT5 köprüsü yalnız 127.0.0.1'de kalır.
    // [SEC-LAN | kullanıcı isteği 2026-11-28] Varsayılan KAPALI: yurt/kafe Wi-Fi'ında başkaları erişemesin.
    // Yalnız `TV_LAN=1` ile (Sunucu-Kontrol panelindeki "Telefon erişimi" kutusu) tüm arayüzlere açılır.
    host: process.env.TV_LAN === '1' ? true : 'localhost',
    allowedHosts: ['.ts.net'],
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${backendPort}`,
        changeOrigin: true,
      },
      '/ws': {
        target: `ws://127.0.0.1:${backendPort}`,
        ws: true,
      },
    },
  },
});
