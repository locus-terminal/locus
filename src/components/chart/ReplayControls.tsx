import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  FastForward,
  Pause,
  Play,
  Scissors,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import type { UTCTimestamp } from 'lightweight-charts';
import type { ThemeMode, TimezoneId } from '../../types/market.ts';
import { formatCrosshairTime } from './chartTimezone.ts';
import {
  BarReplayEngine,
  REPLAY_SPEEDS,
  type ReplaySpeed,
} from './replayEngine.ts';

export interface SelectDatePopoverProps {
  open: boolean;
  timezone: TimezoneId;
  initialTimeSec: number | null;
  earliestTimeSec: number | null;
  latestTimeSec: number | null;
  onSelectTimestamp: (timestampSec: number) => void;
  onSelectFirstAvailableDay: () => void;
  onClose: () => void;
}

const WEEKDAY_LABELS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

interface ZonedCalendarParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
}

function getZonedCalendarParts(
  timeSec: number,
  timezone: TimezoneId
): ZonedCalendarParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(new Date(timeSec * 1000));
  let year = 2026;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
  }
  return { year, month, day, hour, minute };
}

/**
 * Converts a wall-clock date/time in `timezone` into a UTC Unix timestamp (seconds)
 * via two-pass offset resolution so DST boundaries resolve cleanly.
 */
function zonedPartsToUtcSeconds(
  parts: ZonedCalendarParts,
  timezone: TimezoneId
): number {
  const targetUtcGuess = Math.floor(
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0) /
      1000
  );
  const pass1 = getZonedCalendarParts(targetUtcGuess, timezone);
  const pass1Utc = Math.floor(
    Date.UTC(pass1.year, pass1.month - 1, pass1.day, pass1.hour, pass1.minute, 0) /
      1000
  );
  const offsetSec = pass1Utc - targetUtcGuess;
  const candidate = targetUtcGuess - offsetSec;

  const pass2 = getZonedCalendarParts(candidate, timezone);
  const pass2Utc = Math.floor(
    Date.UTC(pass2.year, pass2.month - 1, pass2.day, pass2.hour, pass2.minute, 0) /
      1000
  );
  const delta = targetUtcGuess - pass2Utc;
  return candidate + delta;
}

function daySerial(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

/**
 * Custom dark-themed calendar & time popover for Bar Replay (`Select date`),
 * avoiding inconsistent native `<input type="date">` browser widgets.
 */
export function SelectDatePopover({
  open,
  timezone,
  initialTimeSec,
  earliestTimeSec,
  latestTimeSec,
  onSelectTimestamp,
  onSelectFirstAvailableDay,
  onClose,
}: SelectDatePopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);

  const seedTime =
    initialTimeSec ?? latestTimeSec ?? Math.floor(Date.now() / 1000);
  const initialParts = useMemo(
    () => getZonedCalendarParts(seedTime, timezone),
    [seedTime, timezone]
  );

  const [viewYear, setViewYear] = useState(initialParts.year);
  const [viewMonth, setViewMonth] = useState(initialParts.month);
  const [selectedDate, setSelectedDate] = useState({
    year: initialParts.year,
    month: initialParts.month,
    day: initialParts.day,
  });
  const [hour, setHour] = useState(initialParts.hour);
  const [minute, setMinute] = useState(initialParts.minute);

  useEffect(() => {
    if (!open) return;
    setViewYear(initialParts.year);
    setViewMonth(initialParts.month);
    setSelectedDate({
      year: initialParts.year,
      month: initialParts.month,
      day: initialParts.day,
    });
    setHour(initialParts.hour);
    setMinute(initialParts.minute);
  }, [open, initialParts]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open, onClose]);

  const minSerial = useMemo(() => {
    if (earliestTimeSec === null) return null;
    const p = getZonedCalendarParts(earliestTimeSec, timezone);
    return daySerial(p.year, p.month, p.day);
  }, [earliestTimeSec, timezone]);

  const maxSerial = useMemo(() => {
    if (latestTimeSec === null) return null;
    const p = getZonedCalendarParts(latestTimeSec, timezone);
    return daySerial(p.year, p.month, p.day);
  }, [latestTimeSec, timezone]);

  const cells = useMemo(() => {
    const firstDow = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();
    const leadingBlanks = firstDow === 0 ? 6 : firstDow - 1; // Monday-first
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
    const out: Array<{
      day: number | null;
      disabled: boolean;
      selected: boolean;
    }> = [];

    for (let i = 0; i < leadingBlanks; i++) {
      out.push({ day: null, disabled: true, selected: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const s = daySerial(viewYear, viewMonth, d);
      const disabled =
        (minSerial !== null && s < minSerial) ||
        (maxSerial !== null && s > maxSerial);
      const selected =
        selectedDate.year === viewYear &&
        selectedDate.month === viewMonth &&
        selectedDate.day === d;
      out.push({ day: d, disabled, selected });
    }
    return out;
  }, [viewYear, viewMonth, minSerial, maxSerial, selectedDate]);

  if (!open) return null;

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(viewYear, viewMonth - 1 + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth() + 1);
  };

  const handleApply = () => {
    const ts = zonedPartsToUtcSeconds(
      {
        year: selectedDate.year,
        month: selectedDate.month,
        day: selectedDate.day,
        hour,
        minute,
      },
      timezone
    );
    onSelectTimestamp(ts);
    onClose();
  };

  return (
    <div
      ref={popoverRef}
      data-modal="true"
      role="dialog"
      aria-label="Select date for Bar Replay"
      className="absolute bottom-full left-0 z-50 mb-2 w-[276px] rounded-lg border border-[#2a2e39] bg-[#1e222d] p-3 text-[#d1d4dc] shadow-2xl select-none"
    >
      {/* Month / Year header */}
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => shiftMonth(-1)}
          aria-label="Previous month"
          className="flex h-6 w-6 items-center justify-center rounded text-[#9598a1] transition-colors hover:bg-[#2a2e39] hover:text-white"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-xs font-semibold tracking-wide text-white">
          {MONTH_NAMES[viewMonth - 1]} {viewYear}
        </span>
        <button
          type="button"
          onClick={() => shiftMonth(1)}
          aria-label="Next month"
          className="flex h-6 w-6 items-center justify-center rounded text-[#9598a1] transition-colors hover:bg-[#2a2e39] hover:text-white"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* Weekday headers */}
      <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-semibold text-[#787b86]">
        {WEEKDAY_LABELS.map((w) => (
          <div key={w} className="py-0.5">
            {w}
          </div>
        ))}
      </div>

      {/* Day grid */}
      <div className="mb-2.5 grid grid-cols-7 gap-0.5 text-center">
        {cells.map((cell, idx) =>
          cell.day === null ? (
            <div key={`blank-${idx}`} className="h-7" />
          ) : (
            <button
              key={`day-${cell.day}`}
              type="button"
              disabled={cell.disabled}
              onClick={() =>
                setSelectedDate({
                  year: viewYear,
                  month: viewMonth,
                  day: cell.day!,
                })
              }
              className={`h-7 rounded text-[11px] font-medium transition-colors ${
                cell.selected
                  ? 'bg-[#2962ff] font-semibold text-white'
                  : cell.disabled
                    ? 'cursor-not-allowed text-[#434651]'
                    : 'text-[#d1d4dc] hover:bg-[#2a2e39] hover:text-white'
              }`}
            >
              {cell.day}
            </button>
          )
        )}
      </div>

      {/* Hour / Minute picker */}
      <div className="mb-2.5 flex items-center justify-between gap-2 border-t border-[#2a2e39] pt-2.5">
        <span className="text-[11px] font-medium text-[#9598a1]">Time</span>
        <div className="flex items-center gap-1">
          <select
            aria-label="Hour"
            value={hour}
            onChange={(e) => setHour(Number(e.target.value))}
            className="h-7 rounded border border-[#363a45] bg-[#131722] px-1.5 text-xs font-medium text-white outline-none focus:border-[#2962ff]"
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}
              </option>
            ))}
          </select>
          <span className="text-xs font-bold text-[#787b86]">:</span>
          <select
            aria-label="Minute"
            value={minute}
            onChange={(e) => setMinute(Number(e.target.value))}
            className="h-7 rounded border border-[#363a45] bg-[#131722] px-1.5 text-xs font-medium text-white outline-none focus:border-[#2962ff]"
          >
            {Array.from({ length: 60 }, (_, m) => (
              <option key={m} value={m}>
                {String(m).padStart(2, '0')}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => {
            onSelectFirstAvailableDay();
            onClose();
          }}
          className="w-full rounded border border-[#363a45] bg-[#131722] px-2.5 py-1.5 text-[11px] font-medium text-[#d1d4dc] transition-colors hover:border-[#2962ff] hover:text-white"
        >
          Select first available day
        </button>
        <div className="flex items-center justify-end gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2.5 py-1 text-[11px] font-medium text-[#9598a1] transition-colors hover:bg-[#2a2e39] hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="rounded bg-[#2962ff] px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#1e53e5]"
          >
            Jump to date
          </button>
        </div>
      </div>
    </div>
  );
}

export interface ReplayControlsProps {
  engine: BarReplayEngine;
  timezone: TimezoneId;
  theme?: ThemeMode;
  onClose?: () => void;
}

/**
 * Floating bottom Bar Replay control bar with Select bar, Select date popover,
 * Step Backward / Play-Pause / Step Forward, Speed selector (0.5x–10x),
 * Jump to real-time, and Close (`×`).
 */
export function ReplayControls({
  engine,
  timezone,
  onClose,
}: ReplayControlsProps) {
  // [SIM-HIGH-21 | sim-5 #7, sim-9 #11] Provide getServerSnapshot for React 19 SSR
  const snapshot = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    engine.getSnapshot
  );
  const [dateOpen, setDateOpen] = useState(false);

  if (!snapshot.active) return null;

  const isSelecting = snapshot.status === 'selecting';
  const isPlaying = snapshot.status === 'playing';
  const currentBarLabel =
    snapshot.currentTime !== null
      ? formatCrosshairTime(
          snapshot.currentTime as UTCTimestamp,
          timezone,
          snapshot.timeframe
        )
      : 'Select bar';

  const handleClose = () => {
    setDateOpen(false);
    engine.exitToRealTime();
    onClose?.();
  };

  return (
    <div
      data-modal="true"
      className="pointer-events-auto absolute bottom-9 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-[#2a2e39] bg-[#1e222d]/95 px-2 py-1.5 text-xs text-[#d1d4dc] shadow-2xl backdrop-blur-sm select-none"
    >
      {/* Select bar */}
      <button
        type="button"
        onClick={() => engine.enterSelectBarMode()}
        title="Select starting bar on chart"
        className={`flex h-7 items-center gap-1.5 rounded px-2 text-[11px] font-medium transition-colors ${
          isSelecting
            ? 'bg-[#2962ff] text-white'
            : 'text-[#d1d4dc] hover:bg-[#2a2e39] hover:text-white'
        }`}
      >
        <Scissors className="h-3.5 w-3.5" />
        <span>Select bar</span>
      </button>

      {/* Select date + custom calendar popover */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setDateOpen((v) => !v)}
          title="Select date and time"
          className={`flex h-7 items-center gap-1.5 rounded px-2 text-[11px] font-medium transition-colors ${
            dateOpen
              ? 'bg-[#2a2e39] text-white'
              : 'text-[#d1d4dc] hover:bg-[#2a2e39] hover:text-white'
          }`}
        >
          <Calendar className="h-3.5 w-3.5" />
          <span>Select date</span>
        </button>

        <SelectDatePopover
          open={dateOpen}
          timezone={timezone}
          initialTimeSec={snapshot.currentTime ?? snapshot.cutTime}
          earliestTimeSec={snapshot.earliestAvailableTime}
          latestTimeSec={snapshot.latestAvailableTime}
          onSelectTimestamp={(ts) => {
            void engine.cutAtTimestamp(ts);
          }}
          onSelectFirstAvailableDay={() => {
            void engine.selectFirstAvailableDay();
          }}
          onClose={() => setDateOpen(false)}
        />
      </div>

      <div className="mx-0.5 h-4 w-px bg-[#2a2e39]" />

      {/* Step Backward */}
      <button
        type="button"
        disabled={!snapshot.canStepBackward}
        onClick={() => engine.stepBackward()}
        title="Step backward 1 bar"
        aria-label="Step backward"
        className="flex h-7 w-7 items-center justify-center rounded text-[#d1d4dc] transition-colors hover:bg-[#2a2e39] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
      >
        <SkipBack className="h-3.5 w-3.5" />
      </button>

      {/* Play / Pause */}
      <button
        type="button"
        disabled={isSelecting || (!isPlaying && !snapshot.canStepForward)}
        onClick={() => engine.togglePlay()}
        title={isPlaying ? 'Pause replay' : 'Play replay'}
        aria-label={isPlaying ? 'Pause' : 'Play'}
        className={`flex h-7 w-7 items-center justify-center rounded transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
          isPlaying
            ? 'bg-[#2962ff] text-white hover:bg-[#1e53e5]'
            : 'text-[#d1d4dc] hover:bg-[#2a2e39] hover:text-white'
        }`}
      >
        {isPlaying ? (
          <Pause className="h-3.5 w-3.5" />
        ) : (
          <Play className="h-3.5 w-3.5" />
        )}
      </button>

      {/* Step Forward */}
      <button
        type="button"
        disabled={!snapshot.canStepForward}
        onClick={() => engine.stepForward()}
        title="Step forward 1 bar"
        aria-label="Step forward"
        className="flex h-7 w-7 items-center justify-center rounded text-[#d1d4dc] transition-colors hover:bg-[#2a2e39] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
      >
        <SkipForward className="h-3.5 w-3.5" />
      </button>

      {/* Speed selector 0.5x..10x */}
      <select
        aria-label="Replay speed"
        value={snapshot.speed}
        onChange={(e) => engine.setSpeed(Number(e.target.value) as ReplaySpeed)}
        className="h-7 cursor-pointer rounded border border-[#363a45] bg-[#131722] px-1.5 text-[11px] font-semibold text-[#d1d4dc] outline-none hover:border-[#4b5263] focus:border-[#2962ff]"
      >
        {REPLAY_SPEEDS.map((spd) => (
          <option key={spd} value={spd}>
            {spd}x
          </option>
        ))}
      </select>

      <div className="mx-0.5 h-4 w-px bg-[#2a2e39]" />

      {/* Current replay timestamp */}
      <span className="hidden px-1.5 font-mono text-[10px] text-[#9598a1] sm:inline">
        {snapshot.isLoading ? 'Loading...' : currentBarLabel}
      </span>

      {/* Jump to real-time */}
      <button
        type="button"
        onClick={() => engine.exitToRealTime()}
        title={
          snapshot.liveQueueSize > 0
            ? `Jump to real-time (${snapshot.liveQueueSize} live updates buffered)`
            : 'Jump to real-time'
        }
        className="flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium text-[#d1d4dc] transition-colors hover:bg-[#2a2e39] hover:text-white"
      >
        <FastForward className="h-3.5 w-3.5" />
        <span className="hidden md:inline">Real-time</span>
      </button>

      {/* Close (×) */}
      <button
        type="button"
        onClick={handleClose}
        title="Exit Bar Replay"
        aria-label="Close Bar Replay"
        className="flex h-7 w-7 items-center justify-center rounded text-[#9598a1] transition-colors hover:bg-[#2a2e39] hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
