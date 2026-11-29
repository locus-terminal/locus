// [W1-D | IPDA] Ayar diyaloğu — kullanıcının TradingView "Δ IPDA" panelindeki (w1/ipda_settings.png) sıra:
// Δ GENERAL: Timeframe · Δ IPDA: IPDA20 / IPDA40 / IPDA60 / IPDA EQ, Texts? (boyut, üst/alt), Label,
// Lines, Lines Width, Premium, Discount, Coloring?

import type { ReactNode } from 'react';
import { ipdaStore, type IpdaSettings } from '../../../indicators/ipdaSettings.ts';
import { Check, Divider, Group, Hint, IndicatorDialogShell, Row, Select, Swatch, VisibilityTab } from './dialogKit.tsx';

type Tab = 'inputs' | 'visibility';
const TABS = [
  { id: 'inputs', label: 'Girdiler' },
  { id: 'visibility', label: 'Görünürlük' },
] as const satisfies ReadonlyArray<{ id: Tab; label: string }>;

export function IpdaSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = ipdaStore.useSettings();
  const set = (patch: Partial<IpdaSettings>) => ipdaStore.update(patch);

  const body = (tab: Tab): ReactNode =>
    tab === 'visibility' ? (
      <VisibilityTab store={ipdaStore} note="IPDA kutuları tüm zaman dilimlerinde günlük (veya haftalık) barlarla çizilir." />
    ) : (
      <>
        <Group title="Δ General">
          <Row label="Timeframe">
            <Select
              ariaLabel="IPDA zaman dilimi"
              value={s.timeframe}
              options={[
                { value: 'D', label: '1 gün' },
                { value: 'W', label: '1 hafta' },
              ]}
              onChange={(v) => set({ timeframe: v })}
              className="w-28"
            />
          </Row>
        </Group>
        <Divider />
        <Group title="Δ IPDA">
          <div className="flex min-h-[32px] flex-wrap items-center gap-x-4 gap-y-1">
            <Check checked={s.show20} onChange={(v) => set({ show20: v })} label="IPDA20" />
            <Check checked={s.show40} onChange={(v) => set({ show40: v })} label="IPDA40" />
            <Check checked={s.show60} onChange={(v) => set({ show60: v })} label="IPDA60" />
            <Check checked={s.showEq} onChange={(v) => set({ showEq: v })} label="IPDA EQ" />
          </div>
          <Row label={<Check checked={s.showTexts} onChange={(v) => set({ showTexts: v })} label="Yazılar" />}>
            <Select
              ariaLabel="Yazı boyutu"
              value={s.textSize}
              options={[
                { value: 'tiny', label: 'çok küçük' },
                { value: 'small', label: 'küçük' },
                { value: 'normal', label: 'normal' },
                { value: 'large', label: 'büyük' },
              ]}
              onChange={(v) => set({ textSize: v })}
            />
            <Select
              ariaLabel="Yazı konumu"
              value={s.textPosition}
              options={[
                { value: 'top', label: 'üst' },
                { value: 'bottom', label: 'alt' },
              ]}
              onChange={(v) => set({ textPosition: v })}
              className="w-20"
            />
          </Row>
          <Row label="Etiket">
            <Swatch value={s.labelColor} label="Etiket rengi" onChange={(c) => set({ labelColor: c })} />
          </Row>
          <Row label="Çizgiler">
            <Swatch value={s.lineColor} label="Çizgi rengi" onChange={(c) => set({ lineColor: c })} />
          </Row>
          <Row label="Çizgi kalınlığı">
            <Select
              ariaLabel="Çizgi kalınlığı"
              value={s.lineWidth}
              options={[1, 2, 3, 4].map((w) => ({ value: w, label: String(w) }))}
              onChange={(v) => set({ lineWidth: v })}
              className="w-20"
            />
          </Row>
          <Row label="Premium">
            <Swatch value={s.premiumColor} label="Premium rengi" onChange={(c) => set({ premiumColor: c })} />
          </Row>
          <Row label="Discount">
            <Swatch value={s.discountColor} label="Discount rengi" onChange={(c) => set({ discountColor: c })} />
          </Row>
          <Row label="Coloring">
            <Select
              ariaLabel="Boyama"
              value={s.coloring}
              options={[
                { value: 'box', label: 'Box' },
                { value: 'none', label: 'Yok' },
              ]}
              onChange={(v) => set({ coloring: v })}
            />
          </Row>
          <Hint>
            Bölümler: IPDA60 = 60→40 gün önce, IPDA40 = 40→20, IPDA20 = son 20 gün; her biri kendi aralığının orta
            noktasında premium (üst) / discount (alt) olarak ayrılır. İçinde bulunulan gün dahil edilmez.
          </Hint>
        </Group>
      </>
    );

  return (
    <IndicatorDialogShell open={open} onClose={onClose} title="Δ IPDA" store={ipdaStore} tabs={TABS} dataAttr="ipda">
      {body}
    </IndicatorDialogShell>
  );
}
