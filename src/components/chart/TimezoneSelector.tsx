import { useEffect, useRef, useState } from 'react';
import { Check, ChevronUp, Clock } from 'lucide-react';
import { TIMEZONE_OPTIONS } from '../../constants/symbols.ts';
import type { TimezoneId } from '../../types/market.ts';
import { formatLiveClock } from './chartTimezone.ts';

export interface TimezoneSelectorProps {
  timezone: TimezoneId;
  nowMs: number;
  onTimezoneChange: (timezone: TimezoneId) => void;
}

export function TimezoneSelector({
  timezone,
  nowMs,
  onTimezoneChange,
}: TimezoneSelectorProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const currentOption =
    TIMEZONE_OPTIONS.find((tz) => tz.id === timezone) ?? TIMEZONE_OPTIONS[0];
  const liveTime = formatLiveClock(nowMs, timezone);

  return (
    <div ref={containerRef} className="relative select-none">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Select chart timezone"
        className="flex h-6 items-center gap-1.5 rounded px-2 text-[11px] font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
      >
        <Clock className="h-3 w-3 text-[var(--tv-text-muted)]" />
        <span className="tabular-nums">{liveTime}</span>
        <span className="text-[var(--tv-text-muted)]">({currentOption.utcOffsetLabel})</span>
        <span className="hidden text-[var(--tv-text-muted)] sm:inline">
          {currentOption.label.replace(/^\([^)]+\)\s*/, '')}
        </span>
        <ChevronUp
          className={`h-3 w-3 text-[var(--tv-text-muted)] transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Timezone options"
          className="absolute right-0 bottom-full z-50 mb-1.5 w-64 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 shadow-xl"
        >
          <div className="border-b border-[var(--tv-border)] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
            Timezone
          </div>
          <div className="max-h-64 overflow-y-auto py-1">
            {TIMEZONE_OPTIONS.map((tz) => {
              const selected = tz.id === timezone;
              return (
                <button
                  key={tz.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onTimezoneChange(tz.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors ${
                    selected
                      ? 'bg-[var(--tv-accent)]/15 font-semibold text-[var(--tv-accent)]'
                      : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
                  }`}
                >
                  <span>{tz.label}</span>
                  {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
