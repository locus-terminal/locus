import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, Plus } from 'lucide-react';
import { appStorage } from '../../services/persist.ts';

export const CUSTOM_COLORS_STORAGE_KEY = 'tv_terminal_custom_colors_v1';
const MAX_CUSTOM_COLORS = 19;

/**
 * 10x7 TradingView palette matrix:
 * Row 0: 10 grayscale tones (white -> black)
 * Row 1: 10 primary vivid hues
 * Rows 2..6: 5 tint/shade levels per column
 */
export const TRADINGVIEW_COLOR_MATRIX: readonly (readonly string[])[] = [
  [
    '#ffffff',
    '#e0e3eb',
    '#d1d4dc',
    '#b2b5be',
    '#9598a1',
    '#787b86',
    '#5d606b',
    '#434651',
    '#2a2e39',
    '#000000',
  ],
  [
    '#f23645',
    '#ff9800',
    '#ffeb3b',
    '#4caf50',
    '#089981',
    '#00bcd4',
    '#2962ff',
    '#673ab7',
    '#9c27b0',
    '#e91e63',
  ],
  [
    '#fccbcd',
    '#ffe0b2',
    '#fff9c4',
    '#c8e6c9',
    '#ace5dc',
    '#b2ebf2',
    '#bbd9fb',
    '#d1c4e9',
    '#e1bee7',
    '#f8bbd0',
  ],
  [
    '#faa1a4',
    '#ffcc80',
    '#fff59d',
    '#a5d6a7',
    '#70ccbd',
    '#80deea',
    '#90bff9',
    '#b39ddb',
    '#ce93d8',
    '#f48fb1',
  ],
  [
    '#f77c80',
    '#ffb74d',
    '#fff176',
    '#81c784',
    '#42bda8',
    '#4dd0e1',
    '#5b9cf6',
    '#9575cd',
    '#ba68c8',
    '#f06292',
  ],
  [
    '#b22833',
    '#f57c00',
    '#fbc02d',
    '#388e3c',
    '#066656',
    '#0097a7',
    '#1848cc',
    '#512da8',
    '#7b1fa2',
    '#c2185b',
  ],
  [
    '#801922',
    '#e65100',
    '#f57f17',
    '#1b5e20',
    '#043b32',
    '#006064',
    '#0c3299',
    '#311b92',
    '#4a148c',
    '#880e4f',
  ],
];

export interface ParsedColor {
  hex: string;
  r: number;
  g: number;
  b: number;
  alpha: number;
}

export interface HsvColor {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

export interface PopoverAnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface ComputedPopoverPosition {
  left: number;
  top: number;
  placement: 'bottom' | 'top';
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function clampByte(n: number): number {
  // [SIM-LOW-07 | sim-8 CP-05] NaN must not leak into CSS output ("rgba(NaN, ...)"); ±Infinity clamps.
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function toHexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, '0');
}

// [SIM-MED-25 | sim-8 CP-03] Strict hex body check: parseInt('5z', 16) === 5 used to accept '#12345z'.
const HEX_BODY_RE = /^[0-9a-f]+$/i;

// [SIM-MED-30 | sim-10 COLOR-02] Single shared rgb()/rgba() grammar (comma + modern space/slash
// syntax, % channels and % alpha) so ChartSettingsModal and this picker parse identically.
const RGB_NUM = '(?:\\d+(?:\\.\\d+)?|\\.\\d+)%?';
const RGB_COMMA_PARSE_RE = new RegExp(
  `^rgba?\\(\\s*(${RGB_NUM})\\s*,\\s*(${RGB_NUM})\\s*,\\s*(${RGB_NUM})\\s*(?:,\\s*(${RGB_NUM})\\s*)?\\)$`,
  'i'
);
const RGB_SPACE_PARSE_RE = new RegExp(
  `^rgba?\\(\\s*(${RGB_NUM})\\s+(${RGB_NUM})\\s+(${RGB_NUM})\\s*(?:\\/\\s*(${RGB_NUM})\\s*)?\\)$`,
  'i'
);

function parseRgbChannel(token: string): number {
  const n = token.endsWith('%') ? (Number(token.slice(0, -1)) / 100) * 255 : Number(token);
  return clampByte(n);
}

function parseAlphaToken(token: string | undefined): number {
  if (token === undefined) return 1;
  const n = token.endsWith('%') ? Number(token.slice(0, -1)) / 100 : Number(token);
  return Number.isFinite(n) ? clamp(n, 0, 1) : 1;
}

/**
 * Shared CSS color parser (hex 3/4/6/8 + rgb()/rgba()). Invalid input → `fallbackHex`.
 * Also re-exported as `parseCssColor` from ChartSettingsModal for backward compatibility.
 */
export function parseColorValue(input: string, fallbackHex = '#2962ff'): ParsedColor {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (raw.startsWith('#')) {
    const body = raw.slice(1);
    // [SIM-MED-25 | sim-8 CP-03] reject non-hex bodies before parseInt
    if (HEX_BODY_RE.test(body) && (body.length === 3 || body.length === 4)) {
      const r = parseInt(body[0] + body[0], 16);
      const g = parseInt(body[1] + body[1], 16);
      const b = parseInt(body[2] + body[2], 16);
      const a = body.length === 4 ? parseInt(body[3] + body[3], 16) / 255 : 1;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return {
          hex: `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`,
          r,
          g,
          b,
          alpha: Number.isFinite(a) ? clamp(a, 0, 1) : 1,
        };
      }
    } else if (HEX_BODY_RE.test(body) && (body.length === 6 || body.length === 8)) {
      const r = parseInt(body.slice(0, 2), 16);
      const g = parseInt(body.slice(2, 4), 16);
      const b = parseInt(body.slice(4, 6), 16);
      const a = body.length === 8 ? parseInt(body.slice(6, 8), 16) / 255 : 1;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return {
          hex: `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`,
          r,
          g,
          b,
          alpha: Number.isFinite(a) ? clamp(a, 0, 1) : 1,
        };
      }
    }
  }

  const rgbaMatch = RGB_COMMA_PARSE_RE.exec(raw) ?? RGB_SPACE_PARSE_RE.exec(raw);
  if (rgbaMatch) {
    const r = parseRgbChannel(rgbaMatch[1]);
    const g = parseRgbChannel(rgbaMatch[2]);
    const b = parseRgbChannel(rgbaMatch[3]);
    const a = parseAlphaToken(rgbaMatch[4]);
    return {
      hex: `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`,
      r,
      g,
      b,
      alpha: a,
    };
  }

  if (raw !== fallbackHex) {
    return parseColorValue(fallbackHex, '#2962ff');
  }
  return { hex: '#2962ff', r: 41, g: 98, b: 255, alpha: 1 };
}

export function formatColorOutput(
  r: number,
  g: number,
  b: number,
  alpha: number,
  mode: 'css' | 'hex6' | 'hex8' = 'css'
): string {
  const cr = clampByte(r);
  const cg = clampByte(g);
  const cb = clampByte(b);
  // [SIM-LOW-07 | sim-8 CP-05] NaN alpha → opaque instead of "rgba(..., NaN)"
  const ca = Number.isNaN(alpha) ? 1 : clamp(alpha, 0, 1);
  const hex6 = `#${toHexByte(cr)}${toHexByte(cg)}${toHexByte(cb)}`;
  if (mode === 'hex6' || ca >= 0.999) {
    return hex6;
  }
  if (mode === 'hex8') {
    return `${hex6}${toHexByte(Math.round(ca * 255))}`;
  }
  return `rgba(${cr}, ${cg}, ${cb}, ${Number(ca.toFixed(3))})`;
}

export function rgbToHsv(r: number, g: number, b: number): HsvColor {
  const nr = clamp(r / 255, 0, 1);
  const ng = clamp(g / 255, 0, 1);
  const nb = clamp(b / 255, 0, 1);
  const max = Math.max(nr, ng, nb);
  const min = Math.min(nr, ng, nb);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === nr) {
      h = 60 * (((ng - nb) / d) % 6);
    } else if (max === ng) {
      h = 60 * ((nb - nr) / d + 2);
    } else {
      h = 60 * ((nr - ng) / d + 4);
    }
    if (h < 0) h += 360;
  }
  const s = max <= 1e-6 ? 0 : d / max;
  return { h, s, v: max };
}

export function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const nh = ((h % 360) + 360) % 360;
  const ns = clamp(s, 0, 1);
  const nv = clamp(v, 0, 1);
  const c = nv * ns;
  const x = c * (1 - Math.abs(((nh / 60) % 2) - 1));
  const m = nv - c;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (nh < 60) {
    r1 = c;
    g1 = x;
  } else if (nh < 120) {
    r1 = x;
    g1 = c;
  } else if (nh < 180) {
    g1 = c;
    b1 = x;
  } else if (nh < 240) {
    g1 = x;
    b1 = c;
  } else if (nh < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  return {
    r: clampByte((r1 + m) * 255),
    g: clampByte((g1 + m) * 255),
    b: clampByte((b1 + m) * 255),
  };
}

export function computePopoverPosition(
  anchorRect: PopoverAnchorRect,
  popoverSize: { width: number; height: number },
  viewport: { width: number; height: number },
  options?: { margin?: number; gap?: number }
): ComputedPopoverPosition {
  const margin = options?.margin ?? 8;
  const gap = options?.gap ?? 6;
  const pw = Math.max(1, popoverSize.width);
  const ph = Math.max(1, popoverSize.height);

  const spaceBelow = viewport.height - anchorRect.bottom - margin;
  const spaceAbove = anchorRect.top - margin;

  let placement: 'bottom' | 'top' = 'bottom';
  let rawTop = anchorRect.bottom + gap;
  if (ph + gap > spaceBelow && spaceAbove > spaceBelow) {
    placement = 'top';
    rawTop = anchorRect.top - ph - gap;
  }

  const maxLeft = Math.max(margin, viewport.width - pw - margin);
  const maxTop = Math.max(margin, viewport.height - ph - margin);

  return {
    left: clamp(anchorRect.left, margin, maxLeft),
    top: clamp(rawTop, margin, maxTop),
    placement,
  };
}

function loadCustomColors(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = appStorage.getItem(CUSTOM_COLORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && /^#[0-9a-f]{6}$/i.test(item))
      .map((item) => item.toLowerCase())
      .slice(0, MAX_CUSTOM_COLORS);
  } catch {
    return [];
  }
}

function saveCustomColors(colors: readonly string[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(
      CUSTOM_COLORS_STORAGE_KEY,
      JSON.stringify(colors.slice(0, MAX_CUSTOM_COLORS))
    );
  } catch {
    // Ignore storage errors
  }
}

export interface TradingViewColorPickerProps {
  value: string;
  onChange: (nextColor: string, alpha: number) => void;
  /** Optional explicit alpha [0..1] when opacity is stored separately from `value`. */
  alpha?: number;
  /** Optional separate alpha callback; if provided, `onChange` gets `#rrggbb` and `onAlphaChange` gets `[0..1]`. */
  onAlphaChange?: (nextAlpha: number) => void;
  showOpacity?: boolean;
  maxOpacity?: number;
  opacityLabel?: string;
  outputFormat?: 'css' | 'hex8';
  disabled?: boolean;
  ariaLabel: string;
  title?: string;
  popoverHeader?: ReactNode;
  onOpenChange?: (open: boolean) => void;
  renderTrigger?: (args: {
    open: boolean;
    toggle: () => void;
    hex: string;
    alpha: number;
    previewColor: string;
    disabled: boolean;
  }) => ReactNode;
  className?: string;
}

const CHECKERBOARD_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, rgba(120,123,134,0.28) 25%, transparent 25%), linear-gradient(-45deg, rgba(120,123,134,0.28) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(120,123,134,0.28) 75%), linear-gradient(-45deg, transparent 75%, rgba(120,123,134,0.28) 75%)',
  backgroundSize: '8px 8px',
  backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0',
} as const;

export function TradingViewColorPicker({
  value,
  onChange,
  alpha: explicitAlpha,
  onAlphaChange,
  showOpacity = true,
  maxOpacity = 1,
  opacityLabel = 'Opaklık',
  outputFormat = 'css',
  disabled = false,
  ariaLabel,
  title,
  popoverHeader,
  onOpenChange,
  renderTrigger,
  className,
}: TradingViewColorPickerProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const svBoxRef = useRef<HTMLDivElement>(null);
  const hueBarRef = useRef<HTMLDivElement>(null);
  const opacityBarRef = useRef<HTMLDivElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [customColors, setCustomColors] = useState<string[]>(() => loadCustomColors());
  const [pos, setPos] = useState<ComputedPopoverPosition>({
    left: 16,
    top: 16,
    placement: 'bottom',
  });

  const parsed = useMemo(() => parseColorValue(value), [value]);
  const effectiveAlpha = clamp(
    explicitAlpha !== undefined ? explicitAlpha : parsed.alpha,
    0,
    maxOpacity
  );
  const previewCss = useMemo(
    () => `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${Number(effectiveAlpha.toFixed(3))})`,
    [parsed.r, parsed.g, parsed.b, effectiveAlpha]
  );

  // Local HSV + Hex text state for smooth 60fps dragging without hue collapse on greyscale
  const [hsv, setHsv] = useState<HsvColor>(() => rgbToHsv(parsed.r, parsed.g, parsed.b));
  const [hexDraft, setHexDraft] = useState<string>(parsed.hex);

  const hsvRef = useRef<HsvColor>(hsv);
  hsvRef.current = hsv;
  const alphaRef = useRef<number>(effectiveAlpha);
  alphaRef.current = effectiveAlpha;

  // Keep HSV / hexDraft synchronized when external value changes while not dragging
  const draggingRef = useRef(false);
  useEffect(() => {
    if (draggingRef.current) return;
    const nextHsv = rgbToHsv(parsed.r, parsed.g, parsed.b);
    setHsv((prev) => ({
      h: nextHsv.s < 0.01 ? prev.h : nextHsv.h,
      s: nextHsv.s,
      v: nextHsv.v,
    }));
    setHexDraft(parsed.hex);
  }, [parsed.r, parsed.g, parsed.b, parsed.hex]);

  const setOpenState = useCallback(
    (nextOpen: boolean) => {
      setIsOpen((prev) => {
        if (prev === nextOpen) return prev;
        if (nextOpen) {
          setCustomColors(loadCustomColors());
          setCustomMode(false);
        }
        onOpenChange?.(nextOpen);
        return nextOpen;
      });
    },
    [onOpenChange]
  );

  const toggleOpen = useCallback(() => {
    if (disabled) return;
    setOpenState(!isOpen);
  }, [disabled, isOpen, setOpenState]);

  const emitColorRgb = useCallback(
    (r: number, g: number, b: number, nextAlpha: number) => {
      const clampedAlpha = clamp(nextAlpha, 0, maxOpacity);
      if (onAlphaChange) {
        onChange(formatColorOutput(r, g, b, 1, 'hex6'), clampedAlpha);
        if (Math.abs(clampedAlpha - alphaRef.current) > 1e-4) {
          onAlphaChange(clampedAlpha);
        }
      } else {
        onChange(
          formatColorOutput(r, g, b, clampedAlpha, outputFormat),
          clampedAlpha
        );
      }
    },
    [maxOpacity, onAlphaChange, onChange, outputFormat]
  );

  const emitAlphaOnly = useCallback(
    (nextAlpha: number) => {
      const clampedAlpha = clamp(nextAlpha, 0, maxOpacity);
      alphaRef.current = clampedAlpha;
      if (onAlphaChange) {
        onAlphaChange(clampedAlpha);
      } else {
        onChange(
          formatColorOutput(parsed.r, parsed.g, parsed.b, clampedAlpha, outputFormat),
          clampedAlpha
        );
      }
    },
    [maxOpacity, onAlphaChange, onChange, outputFormat, parsed.r, parsed.g, parsed.b]
  );

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const popoverEl = popoverRef.current;
    if (!triggerEl || !popoverEl) return;
    const anchorRect = triggerEl.getBoundingClientRect();
    const popRect = popoverEl.getBoundingClientRect();
    const nextPos = computePopoverPosition(
      anchorRect,
      {
        width: popRect.width || 248,
        height: popRect.height || 310,
      },
      {
        width: window.innerWidth,
        height: window.innerHeight,
      }
    );
    setPos(nextPos);
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
  }, [isOpen, customMode, customColors.length, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleReposition = () => updatePosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, updatePosition]);

  // Layered closing: Escape closes ONLY the color picker via stopImmediatePropagation;
  // outside pointerdown closes ONLY the color picker.
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      e.stopPropagation();
      setOpenState(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (customMode) {
        setCustomMode(false);
      } else {
        setOpenState(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, { capture: true });
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, { capture: true });
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [isOpen, customMode, setOpenState]);

  const startSvDrag = (clientX: number, clientY: number) => {
    const updateFromClient = (cx: number, cy: number) => {
      const box = svBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const s = clamp((cx - rect.left) / rect.width, 0, 1);
      const v = clamp(1 - (cy - rect.top) / rect.height, 0, 1);
      const nextHsv = { ...hsvRef.current, s, v };
      hsvRef.current = nextHsv;
      setHsv(nextHsv);
      const rgb = hsvToRgb(nextHsv.h, nextHsv.s, nextHsv.v);
      const hex = formatColorOutput(rgb.r, rgb.g, rgb.b, 1, 'hex6');
      setHexDraft(hex);
      emitColorRgb(rgb.r, rgb.g, rgb.b, alphaRef.current);
    };

    draggingRef.current = true;
    updateFromClient(clientX, clientY);

    const onMove = (ev: PointerEvent) => updateFromClient(ev.clientX, ev.clientY);
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startHueDrag = (clientX: number) => {
    const updateFromClient = (cx: number) => {
      const bar = hueBarRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((cx - rect.left) / rect.width, 0, 1);
      const h = ratio * 360;
      const nextHsv = { ...hsvRef.current, h };
      hsvRef.current = nextHsv;
      setHsv(nextHsv);
      const rgb = hsvToRgb(nextHsv.h, nextHsv.s, nextHsv.v);
      const hex = formatColorOutput(rgb.r, rgb.g, rgb.b, 1, 'hex6');
      setHexDraft(hex);
      emitColorRgb(rgb.r, rgb.g, rgb.b, alphaRef.current);
    };

    draggingRef.current = true;
    updateFromClient(clientX);

    const onMove = (ev: PointerEvent) => updateFromClient(ev.clientX);
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startOpacityDrag = (clientX: number) => {
    const updateFromClient = (cx: number) => {
      const bar = opacityBarRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((cx - rect.left) / rect.width, 0, 1);
      const nextAlpha = Math.round(ratio * maxOpacity * 100) / 100;
      emitAlphaOnly(nextAlpha);
    };

    draggingRef.current = true;
    updateFromClient(clientX);

    const onMove = (ev: PointerEvent) => updateFromClient(ev.clientX);
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleOpacityWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 0.01 : 0.05;
    const delta = e.deltaY < 0 ? step : -step;
    const nextAlpha = clamp(Math.round((effectiveAlpha + delta) * 100) / 100, 0, maxOpacity);
    emitAlphaOnly(nextAlpha);
  };

  const handleRgbChannelChange = (channel: 'r' | 'g' | 'b', rawVal: string) => {
    const num = Number(rawVal);
    if (!Number.isFinite(num)) return;
    const clamped = clampByte(num);
    const nr = channel === 'r' ? clamped : parsed.r;
    const ng = channel === 'g' ? clamped : parsed.g;
    const nb = channel === 'b' ? clamped : parsed.b;
    const nextHsv = rgbToHsv(nr, ng, nb);
    setHsv((prev) => ({
      h: nextHsv.s < 0.01 ? prev.h : nextHsv.h,
      s: nextHsv.s,
      v: nextHsv.v,
    }));
    setHexDraft(formatColorOutput(nr, ng, nb, 1, 'hex6'));
    emitColorRgb(nr, ng, nb, effectiveAlpha);
  };

  const handleSaveCurrentCustomColor = () => {
    const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    const hex = formatColorOutput(rgb.r, rgb.g, rgb.b, 1, 'hex6').toLowerCase();
    const nextList = [hex, ...customColors.filter((c) => c.toLowerCase() !== hex)].slice(
      0,
      MAX_CUSTOM_COLORS
    );
    saveCustomColors(nextList);
    setCustomColors(nextList);
    emitColorRgb(rgb.r, rgb.g, rgb.b, effectiveAlpha);
    setCustomMode(false);
  };

  const opacityPct = Math.round(effectiveAlpha * 100);
  const maxOpacityPct = Math.round(maxOpacity * 100);
  const opacityThumbPct = maxOpacity > 0 ? clamp((effectiveAlpha / maxOpacity) * 100, 0, 100) : 0;

  const popoverNode =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={ariaLabel}
            data-tv-color-picker="true"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              zIndex: 1100,
            }}
            // [SIM-MED-24 | sim-8 CP-07b] cap height to the viewport and scroll so 320x240 never clips controls
            className="fixed z-[80] max-h-[calc(100vh-16px)] w-[248px] select-none overflow-y-auto rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3 text-xs text-[var(--tv-text)] shadow-2xl dark:border-[#2a2e39] dark:bg-[#1e222d]"
          >
            {popoverHeader && (
              <div className="mb-2.5 border-b border-[var(--tv-border)] pb-2 dark:border-[#2a2e39]">
                {popoverHeader}
              </div>
            )}

            {!customMode ? (
              <div className="space-y-2.5">
                {/* 10x7 TradingView Color Matrix */}
                <div className="grid grid-cols-10 gap-1">
                  {TRADINGVIEW_COLOR_MATRIX.flat().map((swatchHex, idx) => {
                    const isSelected =
                      parsed.hex.toLowerCase() === swatchHex.toLowerCase();
                    return (
                      <button
                        key={`${swatchHex}_${idx}`}
                        type="button"
                        title={swatchHex}
                        aria-label={`Renk ${swatchHex}`}
                        onClick={() => {
                          const c = parseColorValue(swatchHex);
                          const nextHsv = rgbToHsv(c.r, c.g, c.b);
                          setHsv((prev) => ({
                            h: nextHsv.s < 0.01 ? prev.h : nextHsv.h,
                            s: nextHsv.s,
                            v: nextHsv.v,
                          }));
                          setHexDraft(c.hex);
                          emitColorRgb(c.r, c.g, c.b, effectiveAlpha);
                        }}
                        style={{ backgroundColor: swatchHex }}
                        className={`h-[18px] w-[18px] rounded-[3px] border transition-transform hover:scale-110 ${
                          isSelected
                            ? 'border-white ring-2 ring-[var(--tv-accent)]'
                            : swatchHex.toLowerCase() === '#ffffff'
                              ? 'border-[#d1d4dc] dark:border-[#434651]'
                              : 'border-transparent'
                        }`}
                      />
                    );
                  })}
                </div>

                {/* Custom Colors Strip + Add Button */}
                <div className="border-t border-[var(--tv-border)] pt-2 dark:border-[#2a2e39]">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--tv-text-muted)]">
                    <span>Özel renkler</span>
                  </div>
                  <div className="grid grid-cols-10 gap-1">
                    {customColors.map((hex) => {
                      const isSelected = parsed.hex.toLowerCase() === hex.toLowerCase();
                      return (
                        <button
                          key={hex}
                          type="button"
                          title={hex}
                          aria-label={`Özel renk ${hex}`}
                          onClick={() => {
                            const c = parseColorValue(hex);
                            emitColorRgb(c.r, c.g, c.b, effectiveAlpha);
                          }}
                          style={{ backgroundColor: hex }}
                          className={`h-[18px] w-[18px] rounded-[3px] border transition-transform hover:scale-110 ${
                            isSelected
                              ? 'border-white ring-2 ring-[var(--tv-accent)]'
                              : 'border-[var(--tv-border)] dark:border-[#363a45]'
                          }`}
                        />
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setCustomMode(true)}
                      title="Özel renk ekle"
                      aria-label="Özel renk ekle"
                      className="flex h-[18px] w-[18px] items-center justify-center rounded-[3px] border border-dashed border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] transition-colors hover:border-[var(--tv-accent)] hover:text-[var(--tv-text)] dark:border-[#434651] dark:bg-[#131722]"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              /* 2D SV + Hue + RGB Custom Spectrum Picker */
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setCustomMode(false)}
                    className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] font-medium text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Palet</span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="relative h-4 w-6 overflow-hidden rounded border border-[var(--tv-border)]"
                      style={CHECKERBOARD_STYLE}
                    >
                      <span
                        className="absolute inset-0"
                        style={{ backgroundColor: previewCss }}
                      />
                    </span>
                    <button
                      type="button"
                      onClick={handleSaveCurrentCustomColor}
                      className="rounded bg-[var(--tv-accent)] px-2 py-0.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90"
                    >
                      Ekle
                    </button>
                  </div>
                </div>

                {/* 2D Saturation / Value Plane */}
                <div
                  ref={svBoxRef}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    startSvDrag(e.clientX, e.clientY);
                  }}
                  style={{ backgroundColor: `hsl(${Math.round(hsv.h)}, 100%, 50%)` }}
                  className="relative h-32 w-full cursor-crosshair touch-none overflow-hidden rounded border border-[var(--tv-border)] dark:border-[#363a45]"
                >
                  <div
                    className="absolute inset-0"
                    style={{
                      background: 'linear-gradient(to right, #ffffff, rgba(255,255,255,0))',
                    }}
                  />
                  <div
                    className="absolute inset-0"
                    style={{
                      background: 'linear-gradient(to top, #000000, rgba(0,0,0,0))',
                    }}
                  />
                  <span
                    style={{
                      left: `${hsv.s * 100}%`,
                      top: `${(1 - hsv.v) * 100}%`,
                    }}
                    className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_2px_rgba(0,0,0,0.85)]"
                  />
                </div>

                {/* Hue Spectrum Slider */}
                <div
                  ref={hueBarRef}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    startHueDrag(e.clientX);
                  }}
                  style={{
                    background:
                      'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
                  }}
                  className="relative h-3 w-full cursor-pointer touch-none rounded-full border border-[var(--tv-border)] dark:border-[#363a45]"
                >
                  <span
                    style={{ left: `${clamp((hsv.h / 360) * 100, 0, 100)}%` }}
                    className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#1e222d]/30 shadow-[0_0_2px_rgba(0,0,0,0.85)]"
                  />
                </div>

                {/* Hex + RGB Inputs */}
                <div className="grid grid-cols-[72px_1fr_1fr_1fr] gap-1.5">
                  <div>
                    <div className="mb-0.5 text-[10px] text-[var(--tv-text-muted)]">HEX</div>
                    <input
                      type="text"
                      aria-label="Hex renk kodu"
                      value={hexDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setHexDraft(raw);
                        if (/^#[0-9a-f]{6}$/i.test(raw.trim())) {
                          const c = parseColorValue(raw.trim());
                          const nextHsv = rgbToHsv(c.r, c.g, c.b);
                          setHsv((prev) => ({
                            h: nextHsv.s < 0.01 ? prev.h : nextHsv.h,
                            s: nextHsv.s,
                            v: nextHsv.v,
                          }));
                          emitColorRgb(c.r, c.g, c.b, effectiveAlpha);
                        }
                      }}
                      onBlur={() => setHexDraft(parsed.hex)}
                      className="h-6 w-full rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 font-mono text-[11px] text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)] dark:border-[#363a45] dark:bg-[#131722]"
                    />
                  </div>
                  {(
                    [
                      { key: 'r', label: 'R', val: parsed.r },
                      { key: 'g', label: 'G', val: parsed.g },
                      { key: 'b', label: 'B', val: parsed.b },
                    ] as const
                  ).map((ch) => (
                    <div key={ch.key}>
                      <div className="mb-0.5 text-center text-[10px] text-[var(--tv-text-muted)]">
                        {ch.label}
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={255}
                        aria-label={`${ch.label} kanalı`}
                        value={ch.val}
                        onChange={(e) => handleRgbChannelChange(ch.key, e.target.value)}
                        className="h-6 w-full rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1 text-center text-[11px] tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)] dark:border-[#363a45] dark:bg-[#131722]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Bottom 0%-100% Opacity Slider */}
            {showOpacity && (
              <div className="mt-2.5 border-t border-[var(--tv-border)] pt-2.5 dark:border-[#2a2e39]">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="text-[var(--tv-text-muted)]">{opacityLabel}</span>
                  <span className="font-medium tabular-nums text-[var(--tv-text)]">
                    {opacityPct}%
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div
                    ref={opacityBarRef}
                    role="slider"
                    aria-label={opacityLabel}
                    aria-valuemin={0}
                    aria-valuemax={maxOpacityPct}
                    aria-valuenow={opacityPct}
                    tabIndex={0}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      startOpacityDrag(e.clientX);
                    }}
                    onWheel={handleOpacityWheel}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                        e.preventDefault();
                        emitAlphaOnly(clamp(effectiveAlpha - 0.05, 0, maxOpacity));
                      } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                        e.preventDefault();
                        emitAlphaOnly(clamp(effectiveAlpha + 0.05, 0, maxOpacity));
                      }
                    }}
                    style={CHECKERBOARD_STYLE}
                    className="relative h-3 flex-1 cursor-pointer touch-none overflow-visible rounded-full border border-[var(--tv-border)] dark:border-[#363a45]"
                  >
                    <div
                      className="absolute inset-0 rounded-full"
                      style={{
                        background: `linear-gradient(to right, rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, 0), rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${maxOpacity}))`,
                      }}
                    />
                    <span
                      style={{ left: `${opacityThumbPct}%` }}
                      className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[var(--tv-accent)] shadow-[0_1px_3px_rgba(0,0,0,0.65)]"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={triggerRef} className={`inline-flex ${className ?? ''}`}>
      {renderTrigger ? (
        renderTrigger({
          open: isOpen,
          toggle: toggleOpen,
          hex: parsed.hex,
          alpha: effectiveAlpha,
          previewColor: previewCss,
          disabled,
        })
      ) : (
        <button
          type="button"
          disabled={disabled}
          title={title ?? ariaLabel}
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          onClick={toggleOpen}
          onWheel={
            showOpacity && !disabled
              ? (e) => {
                  e.preventDefault();
                  const step = e.shiftKey ? 0.01 : 0.05;
                  const delta = e.deltaY < 0 ? step : -step;
                  emitAlphaOnly(clamp(Math.round((effectiveAlpha + delta) * 100) / 100, 0, maxOpacity));
                }
              : undefined
          }
          className={`relative inline-flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] p-0.5 transition-colors dark:border-[#363a45] dark:bg-[#131722] ${
            disabled
              ? 'cursor-not-allowed opacity-45'
              : isOpen
                ? 'border-[var(--tv-accent)] ring-1 ring-[var(--tv-accent)]'
                : 'cursor-pointer hover:border-[var(--tv-accent)]'
          }`}
        >
          <span
            className="relative h-full w-full overflow-hidden rounded-[2px]"
            style={CHECKERBOARD_STYLE}
          >
            <span
              className="absolute inset-0 rounded-[2px]"
              style={{ backgroundColor: previewCss }}
            />
          </span>
        </button>
      )}
      {popoverNode}
    </div>
  );
}
