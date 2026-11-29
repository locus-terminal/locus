// [2026-11-28] Grafikteki olay kartında "Tüm ekonomik olayları gör" → izleme listesi panelindeki takvim.
export const OPEN_CALENDAR_PANEL_EVENT = 'calendar:open-panel';

let pending = false;

export function requestOpenCalendarPanel(): void {
  pending = true;
  window.dispatchEvent(new CustomEvent(OPEN_CALENDAR_PANEL_EVENT));
}

/** Panel kapalıyken istenmişse, panel açılınca takvimi açsın diye bir kerelik bayrak. */
export function consumeCalendarOpenPending(): boolean {
  const v = pending;
  pending = false;
  return v;
}
