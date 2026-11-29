// [PINE] Grafik sol üstündeki legend satırları: etkin her script için ad + göz / ayarlar / kaldır.
import { useSyncExternalStore } from 'react';
import { IndicatorLegendRow } from '../components/chart/indicators/IndicatorLegendRow.tsx';
import { getPineStatus, subscribePineStatus } from './pineHost.ts';
import { pineActions, requestOpenPineEditor, usePineScripts } from './scriptsStore.ts';

let statusVersion = 0;
const bump = (l: () => void) =>
  subscribePineStatus(() => {
    statusVersion++;
    l();
  });

export function PineLegends() {
  const scripts = usePineScripts();
  useSyncExternalStore(bump, () => statusVersion, () => statusVersion);
  return (
    <>
      {scripts
        .filter((s) => s.enabled)
        .map((s) => {
          const st = getPineStatus(s.id);
          return (
            <IndicatorLegendRow
              key={s.id}
              id={`pine-${s.id}`}
              name={st?.title && st.title !== 'Script' ? st.title : s.name}
              hidden={s.hidden}
              title={st?.error ? `Hata: ${st.error}` : `${s.name} · Pine script (çift tık: düzenle)`}
              value={st?.error ? <span className="text-[var(--tv-down)]">hata</span> : undefined}
              onToggleHidden={() => pineActions.setHidden(s.id, !s.hidden)}
              onOpenSettings={() => requestOpenPineEditor(s.id)}
              onRemove={() => pineActions.setEnabled(s.id, false)}
            />
          );
        })}
    </>
  );
}
