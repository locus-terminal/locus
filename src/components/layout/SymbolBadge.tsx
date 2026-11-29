import { SYMBOL_MAP } from '../../constants/symbols.ts';
import type { SymbolId, SymbolInfo } from '../../types/market.ts';
import { formatPriceParts } from './formatters.ts';

export type BadgeSize = 'xs' | 'sm' | 'md' | 'lg';

interface CurrencyCircleProps {
  code: string;
  sizePx: number;
  className?: string;
}

export function CurrencyFlagCircle({ code, sizePx, className = '' }: CurrencyCircleProps) {
  const renderFlagContent = () => {
    switch (code) {
      case 'EUR':
        return (
          <>
            <rect width="24" height="24" fill="#003399" />
            <circle
              cx="12"
              cy="12"
              r="6.2"
              fill="none"
              stroke="#FFCC00"
              strokeWidth="2.1"
              strokeDasharray="1.4 1.85"
            />
          </>
        );
      case 'USD':
        return (
          <>
            <rect width="24" height="24" fill="#FFFFFF" />
            <rect y="0" width="24" height="3.5" fill="#B22234" />
            <rect y="7" width="24" height="3.5" fill="#B22234" />
            <rect y="14" width="24" height="3.5" fill="#B22234" />
            <rect y="20.5" width="24" height="3.5" fill="#B22234" />
            <rect width="12.5" height="13" fill="#3C3B6E" />
            <circle cx="4" cy="4" r="1" fill="#FFFFFF" />
            <circle cx="8.5" cy="4" r="1" fill="#FFFFFF" />
            <circle cx="6.2" cy="6.8" r="1" fill="#FFFFFF" />
            <circle cx="4" cy="9.5" r="1" fill="#FFFFFF" />
            <circle cx="8.5" cy="9.5" r="1" fill="#FFFFFF" />
          </>
        );
      case 'GBP':
        return (
          <>
            <rect width="24" height="24" fill="#012169" />
            <path d="M0,0 L24,24 M24,0 L0,24" stroke="#FFFFFF" strokeWidth="4.2" />
            <path d="M0,0 L24,24 M24,0 L0,24" stroke="#C8102E" strokeWidth="2.1" />
            <path d="M12,0 V24 M0,12 H24" stroke="#FFFFFF" strokeWidth="6" />
            <path d="M12,0 V24 M0,12 H24" stroke="#C8102E" strokeWidth="3.4" />
          </>
        );
      case 'JPY':
        return (
          <>
            <rect width="24" height="24" fill="#F8FAFC" />
            <circle cx="12" cy="12" r="5.8" fill="#BC002D" />
          </>
        );
      case 'CHF':
        return (
          <>
            <rect width="24" height="24" fill="#D52B1E" />
            <rect x="9.5" y="4.5" width="5" height="15" fill="#FFFFFF" />
            <rect x="4.5" y="9.5" width="15" height="5" fill="#FFFFFF" />
          </>
        );
      case 'CAD':
        return (
          <>
            <rect width="24" height="24" fill="#FFFFFF" />
            <rect x="0" width="6.5" height="24" fill="#D80621" />
            <rect x="17.5" width="6.5" height="24" fill="#D80621" />
            <path
              d="M12,5 L13.4,8.6 L16.5,7.8 L15,11 L17.2,12.5 L14.2,13.8 L14.8,16.5 L12.5,15.5 L12.5,19 L11.5,19 L11.5,15.5 L9.2,16.5 L9.8,13.8 L6.8,12.5 L9,11 L7.5,7.8 L10.6,8.6 Z"
              fill="#D80621"
            />
          </>
        );
      case 'AUD':
        return (
          <>
            <rect width="24" height="24" fill="#00008B" />
            <rect width="12" height="12" fill="#012169" />
            <path d="M0,0 L12,12 M12,0 L0,12" stroke="#FFFFFF" strokeWidth="2.2" />
            <path d="M0,0 L12,12 M12,0 L0,12" stroke="#C8102E" strokeWidth="1.1" />
            <path d="M6,0 V12 M0,6 H12" stroke="#FFFFFF" strokeWidth="3.2" />
            <path d="M6,0 V12 M0,6 H12" stroke="#C8102E" strokeWidth="1.8" />
            <circle cx="17.5" cy="7.5" r="1.3" fill="#FFFFFF" />
            <circle cx="19" cy="13.5" r="1.1" fill="#FFFFFF" />
            <circle cx="14.5" cy="17" r="1.2" fill="#FFFFFF" />
            <circle cx="6.5" cy="17.5" r="1.6" fill="#FFFFFF" />
          </>
        );
      case 'NZD':
        return (
          <>
            <rect width="24" height="24" fill="#00247D" />
            <rect width="12" height="12" fill="#012169" />
            <path d="M0,0 L12,12 M12,0 L0,12" stroke="#FFFFFF" strokeWidth="2.2" />
            <path d="M0,0 L12,12 M12,0 L0,12" stroke="#C8102E" strokeWidth="1.1" />
            <path d="M6,0 V12 M0,6 H12" stroke="#FFFFFF" strokeWidth="3.2" />
            <path d="M6,0 V12 M0,6 H12" stroke="#C8102E" strokeWidth="1.8" />
            <circle cx="18" cy="6.5" r="1.3" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
            <circle cx="19.5" cy="12" r="1.2" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
            <circle cx="16.5" cy="17.5" r="1.4" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
            <circle cx="14.5" cy="11.5" r="1.1" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
          </>
        );
      default:
        return (
          <>
            <rect width="24" height="24" fill="#334155" />
            <text
              x="12"
              y="15.5"
              textAnchor="middle"
              fontSize="9"
              fontWeight="700"
              fill="#FFFFFF"
            >
              {code.slice(0, 2)}
            </text>
          </>
        );
    }
  };

  return (
    <svg
      width={sizePx}
      height={sizePx}
      viewBox="0 0 24 24"
      className={`block shrink-0 overflow-hidden rounded-full ring-1 ring-black/15 dark:ring-white/20 ${className}`}
      aria-hidden="true"
    >
      {renderFlagContent()}
    </svg>
  );
}

function IndexFuturesBadge({
  symbol,
  sizePx,
}: {
  symbol: SymbolId;
  sizePx: number;
}) {
  const renderMark = () => {
    switch (symbol) {
      case 'ES1!':
        return (
          <>
            <rect width="24" height="24" fill="#E11D48" />
            <text
              x="12"
              y="15.5"
              textAnchor="middle"
              fontSize="9.5"
              fontWeight="800"
              fill="#FFFFFF"
              fontFamily="system-ui, sans-serif"
            >
              500
            </text>
          </>
        );
      case 'NQ1!':
        return (
          <>
            <rect width="24" height="24" fill="#0284C7" />
            <text
              x="12"
              y="15.5"
              textAnchor="middle"
              fontSize="9.5"
              fontWeight="800"
              fill="#FFFFFF"
              fontFamily="system-ui, sans-serif"
            >
              100
            </text>
          </>
        );
      case 'YM1!':
        return (
          <>
            <rect width="24" height="24" fill="#1E3A8A" />
            <text
              x="12"
              y="15.5"
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="800"
              fill="#FFFFFF"
              fontFamily="system-ui, sans-serif"
            >
              30
            </text>
          </>
        );
      case 'BTCUSD':
        return (
          <>
            <rect width="24" height="24" fill="#F7931A" />
            <text x="12" y="17" textAnchor="middle" fontSize="14" fontWeight="800" fill="#FFFFFF" fontFamily="system-ui, sans-serif">
              ₿
            </text>
          </>
        );
      // [2026-11-29] Metaller: altın / gümüş renginde Au / Ag.
      case 'XAUUSD':
        return (
          <>
            <rect width="24" height="24" fill="#D4A017" />
            <text x="12" y="16.5" textAnchor="middle" fontSize="11" fontWeight="800" fill="#FFFFFF" fontFamily="system-ui, sans-serif">
              Au
            </text>
          </>
        );
      case 'XAGUSD':
        return (
          <>
            <rect width="24" height="24" fill="#9AA4AE" />
            <text x="12" y="16.5" textAnchor="middle" fontSize="11" fontWeight="800" fill="#FFFFFF" fontFamily="system-ui, sans-serif">
              Ag
            </text>
          </>
        );
      case 'ETHUSD':
        return (
          <>
            <rect width="24" height="24" fill="#627EEA" />
            <text x="12" y="17" textAnchor="middle" fontSize="14" fontWeight="800" fill="#FFFFFF" fontFamily="system-ui, sans-serif">
              Ξ
            </text>
          </>
        );
      case 'UK100':
        return (
          <>
            <rect width="24" height="24" fill="#012169" />
            <path d="M0,0 L24,24 M24,0 L0,24" stroke="#FFFFFF" strokeWidth="3.5" opacity="0.35" />
            <path d="M12,0 V24 M0,12 H24" stroke="#C8102E" strokeWidth="2.8" opacity="0.55" />
            <text
              x="12"
              y="15.2"
              textAnchor="middle"
              fontSize="8.8"
              fontWeight="800"
              fill="#FFFFFF"
              fontFamily="system-ui, sans-serif"
            >
              UK
            </text>
          </>
        );
      case 'GER40':
        return (
          <>
            <rect y="0" width="24" height="8" fill="#111827" />
            <rect y="8" width="24" height="8" fill="#DC2626" />
            <rect y="16" width="24" height="8" fill="#FACC15" />
            <circle cx="12" cy="12" r="7.5" fill="rgba(15, 23, 42, 0.78)" />
            <text
              x="12"
              y="15"
              textAnchor="middle"
              fontSize="8.5"
              fontWeight="800"
              fill="#FFFFFF"
              fontFamily="system-ui, sans-serif"
            >
              40
            </text>
          </>
        );
      default:
        return (
          <>
            <rect width="24" height="24" fill="#2962FF" />
            <text
              x="12"
              y="15"
              textAnchor="middle"
              fontSize="9"
              fontWeight="700"
              fill="#FFFFFF"
            >
              {symbol.slice(0, 2)}
            </text>
          </>
        );
    }
  };

  return (
    <svg
      width={sizePx}
      height={sizePx}
      viewBox="0 0 24 24"
      className="block shrink-0 overflow-hidden rounded-full ring-1 ring-black/15 dark:ring-white/20"
      aria-hidden="true"
    >
      {renderMark()}
    </svg>
  );
}

const SIZE_DIMENSIONS: Record<
  BadgeSize,
  { primary: number; fxCircle: number; box: string }
> = {
  xs: { primary: 16, fxCircle: 13, box: 'h-4 w-5' },
  sm: { primary: 20, fxCircle: 15, box: 'h-5 w-6' },
  md: { primary: 26, fxCircle: 19, box: 'h-7 w-8' },
  lg: { primary: 40, fxCircle: 28, box: 'h-10 w-12' },
};

export function SymbolBadge({
  symbol,
  size = 'sm',
}: {
  symbol: SymbolId;
  size?: BadgeSize;
}) {
  const info = SYMBOL_MAP[symbol];
  const dims = SIZE_DIMENSIONS[size];

  if (info.assetClass === 'forex' && info.baseCurrency) {
    return (
      <span
        className={`relative inline-flex shrink-0 items-center ${dims.box}`}
        aria-hidden="true"
      >
        <span className="absolute right-0 bottom-0 overflow-hidden rounded-full ring-2 ring-[var(--tv-panel)]">
          <CurrencyFlagCircle code={info.quoteCurrency} sizePx={dims.fxCircle} />
        </span>
        <span className="relative z-10 top-0 left-0 overflow-hidden rounded-full ring-2 ring-[var(--tv-panel)]">
          <CurrencyFlagCircle code={info.baseCurrency} sizePx={dims.fxCircle} />
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex shrink-0 items-center justify-center">
      <IndexFuturesBadge symbol={symbol} sizePx={dims.primary} />
    </span>
  );
}

export function PriceDisplay({
  price,
  info,
  className = '',
}: {
  price?: number;
  info: SymbolInfo;
  className?: string;
}) {
  if (price === undefined || !Number.isFinite(price)) {
    return <span className={`font-mono tabular-nums ${className}`}>—</span>;
  }
  const parts = formatPriceParts(price, info);
  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {parts.main}
      {parts.pipSup !== null && (
        <sup className="ml-[0.5px] text-[0.72em] font-semibold opacity-90">
          {parts.pipSup}
        </sup>
      )}
    </span>
  );
}
