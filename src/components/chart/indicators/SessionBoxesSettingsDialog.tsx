// [W1-D | Session Boxes] Ayar diyaloğu — Pine input grupları birebir (RTH / VWAP / NDOG / NWOG kullanıcı
// isteğiyle çıkarıldı): Hızlı kontrol (master şalterler), Genel, 00:00, Daily / Weekly Genesis, Session 1–7.
// Sekmeler: Girdiler (şalterler + genel + 00:00), Seanslar (1–7), Genesis, Görünürlük.

import type { ReactNode } from 'react';
import {
  sessionBoxesStore,
  type GenesisDef,
  type SessionBoxDef,
  type SessionBoxesSettings,
} from '../../../indicators/sessionBoxesSettings.ts';
import { parseSessionSpec } from '../../../indicators/tradingCalendar.ts';
import {
  Check,
  Divider,
  Group,
  Hint,
  IndicatorDialogShell,
  LineRow,
  LINE_STYLE_OPTIONS,
  NumberField,
  Row,
  Select,
  Swatch,
  TextField,
  VisibilityTab,
  widthOptions,
} from './dialogKit.tsx';

type Tab = 'inputs' | 'sessions' | 'genesis' | 'visibility';
const TABS = [
  { id: 'inputs', label: 'Girdiler' },
  { id: 'sessions', label: 'Seanslar' },
  { id: 'genesis', label: 'Genesis' },
  { id: 'visibility', label: 'Görünürlük' },
] as const satisfies ReadonlyArray<{ id: Tab; label: string }>;

function GenesisGroup({
  title,
  enableLabel,
  countLabel,
  g,
  onChange,
}: {
  title: string;
  enableLabel: string;
  countLabel: string;
  g: GenesisDef;
  onChange: (p: Partial<GenesisDef>) => void;
}) {
  const color = (label: string, key: keyof GenesisDef) => (
    <Row label={label}>
      <Swatch value={g[key] as string} label={`${title} ${label}`} onChange={(c) => onChange({ [key]: c } as Partial<GenesisDef>)} />
    </Row>
  );
  return (
    <Group title={title}>
      <Row label={<Check checked={g.enabled} onChange={(v) => onChange({ enabled: v })} label={enableLabel} />} />
      <Row label={countLabel}>
        <NumberField ariaLabel={`${title} ${countLabel}`} value={g.count} min={1} max={50} onChange={(v) => onChange({ count: v })} />
      </Row>
      {color('High Renk', 'highColor')}
      {color('Low Renk', 'lowColor')}
      {color('Mid Renk', 'midColor')}
      {color('0.25 Renk', 'q25Color')}
      {color('0.75 Renk', 'q75Color')}
      <Row label="Çizgi Kalınlığı">
        <Select ariaLabel={`${title} çizgi kalınlığı`} value={g.width} options={widthOptions(5)} onChange={(v) => onChange({ width: v })} className="w-16" />
      </Row>
      <Row label="Çizgi Stili">
        <Select ariaLabel={`${title} çizgi stili`} value={g.style} options={LINE_STYLE_OPTIONS} onChange={(v) => onChange({ style: v })} className="w-[84px]" />
      </Row>
    </Group>
  );
}

function SessionGroup({ index, d, onChange }: { index: number; d: SessionBoxDef; onChange: (p: Partial<SessionBoxDef>) => void }) {
  const t = `SESSION ${index + 1}`;
  return (
    <Group title={t}>
      <Row label={<Check checked={d.enabled} onChange={(v) => onChange({ enabled: v })} label="Aktif" />}>
        <TextField
          ariaLabel={`${t} saat (NY)`}
          value={d.time}
          validate={(v) => parseSessionSpec(v) !== null}
          onCommit={(v) => onChange({ time: v })}
        />
        <Swatch value={d.bgColor} label={`${t} arka plan rengi`} onChange={(c) => onChange({ bgColor: c })} />
      </Row>
      <LineRow
        label="STDV Aktif"
        show={d.stdvEnabled}
        color={d.stdvColor}
        style={d.stdvStyle}
        width={d.stdvWidth}
        onChange={(p) =>
          onChange({
            ...(p.show !== undefined && { stdvEnabled: p.show }),
            ...(p.color !== undefined && { stdvColor: p.color }),
            ...(p.style !== undefined && { stdvStyle: p.style }),
            ...(p.width !== undefined && { stdvWidth: p.width }),
          })
        }
      />
    </Group>
  );
}

export function SessionBoxesSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = sessionBoxesStore.useSettings();
  const set = (patch: Partial<SessionBoxesSettings>) => sessionBoxesStore.update(patch);
  const setSession = (i: number, p: Partial<SessionBoxDef>) =>
    set({ sessions: s.sessions.map((x, k) => (k === i ? { ...x, ...p } : x)) });

  const body = (tab: Tab): ReactNode => {
    if (tab === 'visibility') {
      return (
        <VisibilityTab
          store={sessionBoxesStore}
          note="Seans kutuları ve NYMO yalnız gün içi grafiklerde (≤ 4h anlamlı), günlük grafikte yalnız Weekly Genesis çizilir."
        />
      );
    }
    if (tab === 'sessions') {
      return (
        <>
          <Hint>Saatler New York saatidir (HHMM-HHMM). Gece yarısını geçen seanslar (ör. 2000-0000) desteklenir.</Hint>
          {s.sessions.map((d, i) => (
            <div key={i}>
              {i > 0 && <Divider />}
              <SessionGroup index={i} d={d} onChange={(p) => setSession(i, p)} />
            </div>
          ))}
        </>
      );
    }
    if (tab === 'genesis') {
      return (
        <>
          <GenesisGroup
            title="DAILY GENESIS"
            enableLabel="Daily Genesis Ayarını Aç"
            countLabel="Son Kaç Gün Gösterilsin"
            g={s.daily}
            onChange={(p) => set({ daily: { ...s.daily, ...p } })}
          />
          <Divider />
          <GenesisGroup
            title="WEEKLY GENESIS"
            enableLabel="Weekly Genesis Ayarını Aç"
            countLabel="Son Kaç Hafta Gösterilsin"
            g={s.weekly}
            onChange={(p) => set({ weekly: { ...s.weekly, ...p } })}
          />
          <Hint>Gün / hafta FOREX.com işlem seansına göre 17:00 NY'de başlar (uygulamanın D mumlarıyla aynı).</Hint>
        </>
      );
    }
    return (
      <>
        <Group title="HIZLI KONTROL (MASTER ŞALTERLER)">
          <Row label={<Check checked={s.masterNymo} onChange={(v) => set({ masterNymo: v })} label="NYMO Göster" />} />
          <Row label={<Check checked={s.masterDailyGenesis} onChange={(v) => set({ masterDailyGenesis: v })} label="Daily Genesis Göster" />} />
          <Row label={<Check checked={s.masterWeeklyGenesis} onChange={(v) => set({ masterWeeklyGenesis: v })} label="Weekly Genesis Göster" />} />
          <Row label={<Check checked={s.masterSessions} onChange={(v) => set({ masterSessions: v })} label="SESSIONS Göster" />} />
          <Row label={<Check checked={s.masterStdvs} onChange={(v) => set({ masterStdvs: v })} label="SESSION STDVS Göster" />} />
        </Group>
        <Divider />
        <Group title="GENEL AYARLAR">
          <Row label="Son Kaç Seans Gösterilsin">
            <NumberField ariaLabel="Son kaç seans gösterilsin" value={s.sessionCount} min={1} max={50} onChange={(v) => set({ sessionCount: v })} />
          </Row>
        </Group>
        <Divider />
        <Group title="00:00 AYARLARI">
          <Row label="Son Kaç NYMO (00:00) Gösterilsin">
            <NumberField ariaLabel="Son kaç NYMO gösterilsin" value={s.midCount} min={1} max={500} onChange={(v) => set({ midCount: v })} />
          </Row>
          <LineRow
            label="Vertical Midnight Line"
            show={s.showMidVLine}
            color={s.midVColor}
            style={s.midVStyle}
            width={s.midVWidth}
            onChange={(p) =>
              set({
                ...(p.show !== undefined && { showMidVLine: p.show }),
                ...(p.color !== undefined && { midVColor: p.color }),
                ...(p.style !== undefined && { midVStyle: p.style }),
                ...(p.width !== undefined && { midVWidth: p.width }),
              })
            }
          />
          <LineRow
            label="Price Open Line"
            show={s.showMidHLine}
            color={s.midHColor}
            style={s.midHStyle}
            width={s.midHWidth}
            onChange={(p) =>
              set({
                ...(p.show !== undefined && { showMidHLine: p.show }),
                ...(p.color !== undefined && { midHColor: p.color }),
                ...(p.style !== undefined && { midHStyle: p.style }),
                ...(p.width !== undefined && { midHWidth: p.width }),
              })
            }
          />
          <Hint>Açılış fiyatı çizgisi Pine'daki gibi her zaman son 3 gece yarısı için çizilir.</Hint>
        </Group>
      </>
    );
  };

  return (
    <IndicatorDialogShell open={open} onClose={onClose} title="Session Boxes" store={sessionBoxesStore} tabs={TABS} dataAttr="sessions">
      {body}
    </IndicatorDialogShell>
  );
}
