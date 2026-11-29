import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  BellPlus,
  BringToFront,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Files,
  Layers,
  Lock,
  LockOpen,
  Pin,
  RotateCcw,
  SendToBack,
  Settings,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { ContextMenuPayload, SymbolId } from '../../types/market.ts';
import type { ChartSettingsTab } from './ChartSettingsModal.tsx';

export type VisualOrderAction =
  | 'bring_to_front'
  | 'send_to_back'
  | 'bring_forward'
  | 'send_backward';

export interface VisualOrderState {
  canBringFront: boolean;
  canSendBack: boolean;
  canBringForward: boolean;
  canSendBackward: boolean;
}

export interface ChartContextMenuProps {
  open: boolean;
  payload: ContextMenuPayload | null;
  symbol?: SymbolId;
  /** Optional override for the settings tab opened by "Ayarlar...". */
  settingsTabHint?: ChartSettingsTab;
  /** Optional override to explicitly disable Paste; enabled by default for OS/cross-tab clipboard support. */
  disablePaste?: boolean;
  /** Optional visual order availability flags for the target drawing. */
  visualOrderState?: VisualOrderState | null;
  onClose: () => void;
  onAddAlert?: (price: number) => void;
  onOpenDrawingSettings?: (drawingId: string) => void;
  onCopyDrawing?: (drawingId: string) => void;
  onCloneDrawing?: (drawingId: string) => void;
  onVisualOrder?: (action: VisualOrderAction) => void;
  onToggleLockDrawing?: (drawingId: string) => void;
  onRemoveDrawing?: (drawingId: string) => void;
  onResetView: () => void;
  onCopyPrice: (formattedPrice: string, price: number | null) => void;
  onPaste: () => void;
  onTogglePinVerticalCursor: () => void;
  onRemoveAllDrawings: () => void;
  onOpenSettings: (tab: ChartSettingsTab) => void;
}

interface SubmenuItem {
  id: string;
  label: string;
  disabled?: boolean;
  icon: typeof Copy;
  onSelect: () => void;
}

type MenuRow =
  | {
      kind: 'separator';
      id: string;
    }
  | {
      kind: 'item';
      id: string;
      label: string;
      shortcutLabel?: string;
      ariaKeyShortcuts?: string;
      disabled?: boolean;
      danger?: boolean;
      role: 'menuitem' | 'menuitemcheckbox';
      checked?: boolean;
      icon: typeof Copy;
      onSelect: () => void;
    }
  | {
      kind: 'submenu';
      id: string;
      label: string;
      disabled?: boolean;
      icon: typeof Copy;
      submenuItems: SubmenuItem[];
    };

type ActionableRow = Extract<MenuRow, { kind: 'item' | 'submenu' }>;

function resolveContextualSettingsTab(
  payload: ContextMenuPayload,
  hint?: ChartSettingsTab
): ChartSettingsTab {
  if (hint) return hint;
  if (payload.targetKind === 'price-scale' || payload.targetKind === 'time-scale') {
    return 'scales';
  }
  return 'canvas';
}

export function ChartContextMenu({
  open,
  payload,
  symbol,
  settingsTabHint,
  disablePaste = false,
  visualOrderState,
  onClose,
  onAddAlert,
  onOpenDrawingSettings,
  onCopyDrawing,
  onCloneDrawing,
  onVisualOrder,
  onToggleLockDrawing,
  onRemoveDrawing,
  onResetView,
  onCopyPrice,
  onPaste,
  onTogglePinVerticalCursor,
  onRemoveAllDrawings,
  onOpenSettings,
}: ChartContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const submenuItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const closeSubmenuTimerRef = useRef<number | null>(null);

  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: payload?.clientX ?? 0,
    top: payload?.clientY ?? 0,
  });
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);
  const [submenuActiveIndex, setSubmenuActiveIndex] = useState<number>(-1);
  const [submenuPosition, setSubmenuPosition] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  const clearSubmenuCloseTimer = () => {
    if (closeSubmenuTimerRef.current !== null) {
      window.clearTimeout(closeSubmenuTimerRef.current);
      closeSubmenuTimerRef.current = null;
    }
  };

  const scheduleSubmenuClose = () => {
    clearSubmenuCloseTimer();
    closeSubmenuTimerRef.current = window.setTimeout(() => {
      setOpenSubmenuId(null);
      setSubmenuActiveIndex(-1);
    }, 120);
  };

  const rows = useMemo<MenuRow[]>(() => {
    if (!payload) return [];

    const items: MenuRow[] = [];
    // [TV-NAV | kullanıcı geri bildirimi 2026-11-27] TradingView gibi fiyat eksenine sağ tık: yalnız
    // "Reset chart view" (Alt+R) içeren sade menü.
    if (payload.targetKind === 'price-scale') {
      items.push({
        kind: 'item',
        id: 'reset-view',
        label: 'Reset chart view',
        shortcutLabel: 'Alt+R',
        ariaKeyShortcuts: 'Alt+R',
        role: 'menuitem',
        icon: RotateCcw,
        onSelect: onResetView,
      });
      return items;
    }
    // [TV-NAV | kullanıcı geri bildirimi 2026-11-27] TradingView gibi "Grafik görünümünü sıfırla" menünün en üstünde.
    items.push(
      {
        kind: 'item',
        id: 'reset-view',
        label: 'Grafik görünümünü sıfırla',
        shortcutLabel: 'Alt+R',
        ariaKeyShortcuts: 'Alt+R',
        role: 'menuitem',
        icon: RotateCcw,
        onSelect: onResetView,
      },
      { kind: 'separator', id: 'sep-reset-view' }
    );
    const hitDrawingId = payload.drawingId;
    const formattedPrice = payload.formattedPrice;
    const alertTargetLabel = symbol ? `${symbol} için alarm ekle...` : 'alarm ekle...';
    const addAlertLabel = formattedPrice
      ? `${formattedPrice} üzerinden ${alertTargetLabel}`
      : symbol
        ? `${symbol} için alarm ekle...`
        : 'Alarm ekle...';

    items.push({
      kind: 'item',
      id: 'add-alert',
      label: addAlertLabel,
      shortcutLabel: 'Alt+A',
      ariaKeyShortcuts: 'Alt+A',
      disabled: payload.price === null || !Number.isFinite(payload.price),
      role: 'menuitem',
      icon: BellPlus,
      onSelect: () => {
        if (payload.price !== null && Number.isFinite(payload.price)) {
          onAddAlert?.(payload.price);
        }
      },
    });

    if (hitDrawingId) {
      const canBringFront = visualOrderState ? visualOrderState.canBringFront : true;
      const canSendBack = visualOrderState ? visualOrderState.canSendBack : true;
      const canBringForward = visualOrderState ? visualOrderState.canBringForward : true;
      const canSendBackward = visualOrderState ? visualOrderState.canSendBackward : true;

      items.push(
        {
          kind: 'separator',
          id: 'sep-alert-drawing',
        },
        {
          kind: 'item',
          id: 'drawing-settings',
          label: 'Çizim Ayarları...',
          role: 'menuitem',
          icon: SlidersHorizontal,
          onSelect: () => onOpenDrawingSettings?.(hitDrawingId),
        },
        {
          kind: 'item',
          id: 'drawing-copy',
          label: 'Kopyala',
          shortcutLabel: 'Ctrl+C',
          ariaKeyShortcuts: 'Control+C',
          role: 'menuitem',
          icon: Copy,
          onSelect: () => onCopyDrawing?.(hitDrawingId),
        },
        {
          kind: 'item',
          id: 'drawing-clone',
          label: 'Klonla',
          role: 'menuitem',
          icon: Files,
          onSelect: () => onCloneDrawing?.(hitDrawingId),
        },
        {
          kind: 'submenu',
          id: 'drawing-visual-order',
          label: 'Visual order',
          icon: Layers,
          submenuItems: [
            {
              id: 'visual-order-bring-front',
              label: 'Bring to front',
              disabled: !canBringFront,
              icon: BringToFront,
              onSelect: () => onVisualOrder?.('bring_to_front'),
            },
            {
              id: 'visual-order-send-back',
              label: 'Send to back',
              disabled: !canSendBack,
              icon: SendToBack,
              onSelect: () => onVisualOrder?.('send_to_back'),
            },
            {
              id: 'visual-order-bring-forward',
              label: 'Bring forward',
              disabled: !canBringForward,
              icon: ArrowUp,
              onSelect: () => onVisualOrder?.('bring_forward'),
            },
            {
              id: 'visual-order-send-backward',
              label: 'Send backward',
              disabled: !canSendBackward,
              icon: ArrowDown,
              onSelect: () => onVisualOrder?.('send_backward'),
            },
          ],
        },
        {
          kind: 'item',
          id: 'drawing-lock',
          label: payload.drawingLocked ? 'Kilidi Aç' : 'Kilitle',
          role: 'menuitem',
          icon: payload.drawingLocked ? LockOpen : Lock,
          onSelect: () => onToggleLockDrawing?.(hitDrawingId),
        },
        {
          kind: 'item',
          id: 'drawing-remove',
          label: 'Kaldır',
          shortcutLabel: 'Del',
          ariaKeyShortcuts: 'Delete',
          danger: true,
          role: 'menuitem',
          icon: Trash2,
          onSelect: () => onRemoveDrawing?.(hitDrawingId),
        },
        {
          kind: 'separator',
          id: 'sep-drawing',
        }
      );
    }

    const drawingsCount = payload.drawingsCount;
    const contextualTab = resolveContextualSettingsTab(payload, settingsTabHint);

    items.push(
      {
        kind: 'item',
        id: 'copy-price',
        label: formattedPrice
          ? `Fiyatı kopyala (${formattedPrice})`
          : 'Fiyatı kopyala',
        disabled: !formattedPrice,
        role: 'menuitem',
        icon: Copy,
        onSelect: () => {
          if (formattedPrice) {
            onCopyPrice(formattedPrice, payload.price);
          }
        },
      },
      {
        kind: 'item',
        id: 'paste',
        label: 'Yapıştır',
        shortcutLabel: 'Ctrl+V',
        ariaKeyShortcuts: 'Control+V',
        disabled: disablePaste,
        role: 'menuitem',
        icon: ClipboardPaste,
        onSelect: onPaste,
      },
      {
        kind: 'item',
        id: 'pin-vertical-cursor',
        label: 'Dikey imleç çizgisini zamana göre sabitle',
        role: 'menuitemcheckbox',
        checked: payload.isVerticalCursorPinned,
        icon: Pin,
        onSelect: onTogglePinVerticalCursor,
      },
      {
        kind: 'separator',
        id: 'sep-remove-all',
      },
      {
        kind: 'item',
        id: 'remove-all-drawings',
        label:
          drawingsCount > 0
            ? `${drawingsCount} çizimi kaldır`
            : 'Tüm çizimleri kaldır',
        disabled: drawingsCount === 0,
        danger: drawingsCount > 0,
        role: 'menuitem',
        icon: Trash2,
        onSelect: onRemoveAllDrawings,
      },
      {
        kind: 'separator',
        id: 'sep-settings',
      },
      {
        kind: 'item',
        id: 'open-settings',
        label: 'Ayarlar...',
        role: 'menuitem',
        icon: Settings,
        onSelect: () => onOpenSettings(contextualTab),
      }
    );

    return items;
  }, [
    disablePaste,
    onAddAlert,
    onCloneDrawing,
    onCopyDrawing,
    onCopyPrice,
    onOpenDrawingSettings,
    onOpenSettings,
    onPaste,
    onRemoveAllDrawings,
    onRemoveDrawing,
    onResetView,
    onToggleLockDrawing,
    onTogglePinVerticalCursor,
    onVisualOrder,
    payload,
    settingsTabHint,
    symbol,
    visualOrderState,
  ]);

  const actionableItems = useMemo(
    () => rows.filter((row): row is ActionableRow => row.kind === 'item' || row.kind === 'submenu'),
    [rows]
  );

  const openSubmenuEntry = useMemo(() => {
    if (!openSubmenuId) return null;
    const triggerIndex = actionableItems.findIndex(
      (item) => item.kind === 'submenu' && item.id === openSubmenuId
    );
    if (triggerIndex < 0) return null;
    const row = actionableItems[triggerIndex];
    if (row.kind !== 'submenu') return null;
    return { row, triggerIndex };
  }, [actionableItems, openSubmenuId]);

  // Flip/clamp menu within viewport with 8px margin before paint
  useLayoutEffect(() => {
    if (!open || !payload) return;
    const el = menuRef.current;
    if (!el) return;

    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = el.getBoundingClientRect();

    let left = payload.clientX;
    let top = payload.clientY;

    if (left + rect.width > vw - margin) {
      left = payload.clientX - rect.width;
    }
    if (top + rect.height > vh - margin) {
      top = payload.clientY - rect.height;
    }

    const maxLeft = Math.max(margin, vw - rect.width - margin);
    const maxTop = Math.max(margin, vh - rect.height - margin);
    left = Math.max(margin, Math.min(left, maxLeft));
    top = Math.max(margin, Math.min(top, maxTop));

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    setPosition({ left, top });
  }, [open, payload, rows.length]);

  // Flip/clamp open submenu within viewport with 8px margin before paint
  useLayoutEffect(() => {
    if (!open || !openSubmenuEntry) return;
    const subEl = submenuRef.current;
    const triggerEl = itemRefs.current[openSubmenuEntry.triggerIndex];
    if (!subEl || !triggerEl) return;

    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const triggerRect = triggerEl.getBoundingClientRect();
    const subRect = subEl.getBoundingClientRect();

    let left = triggerRect.right - 2;
    if (left + subRect.width > vw - margin) {
      left = triggerRect.left - subRect.width + 2;
    }
    const maxLeft = Math.max(margin, vw - subRect.width - margin);
    left = Math.max(margin, Math.min(left, maxLeft));

    let top = triggerRect.top - 6;
    const maxTop = Math.max(margin, vh - subRect.height - margin);
    top = Math.max(margin, Math.min(top, maxTop));

    subEl.style.left = `${left}px`;
    subEl.style.top = `${top}px`;
    setSubmenuPosition({ left, top });
  }, [open, openSubmenuEntry]);

  const actionableItemsRef = useRef(actionableItems);
  actionableItemsRef.current = actionableItems;

  // Focus menu container on open and reset active item index (only on open/position change)
  useEffect(() => {
    clearSubmenuCloseTimer();
    setOpenSubmenuId(null);
    setSubmenuActiveIndex(-1);

    if (!open) {
      setActiveIndex(-1);
      return;
    }
    const firstEnabled = actionableItemsRef.current.findIndex((item) => !item.disabled);
    setActiveIndex(firstEnabled);
    requestAnimationFrame(() => {
      if (firstEnabled >= 0 && itemRefs.current[firstEnabled]) {
        itemRefs.current[firstEnabled]?.focus();
      } else {
        menuRef.current?.focus();
      }
    });
  }, [open, payload?.clientX, payload?.clientY]);

  useEffect(() => {
    return () => {
      clearSubmenuCloseTimer();
    };
  }, []);

  // Outside capture pointerdown + blur/resize dismiss
  useEffect(() => {
    if (!open) return;

    const handlePointerDownCapture = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (menuRef.current?.contains(target) || submenuRef.current?.contains(target))
      ) {
        return;
      }
      onClose();
    };

    const handleWindowDismiss = () => {
      onClose();
    };

    window.addEventListener('pointerdown', handlePointerDownCapture, { capture: true });
    window.addEventListener('blur', handleWindowDismiss);
    window.addEventListener('resize', handleWindowDismiss);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownCapture, { capture: true });
      window.removeEventListener('blur', handleWindowDismiss);
      window.removeEventListener('resize', handleWindowDismiss);
    };
  }, [open, onClose]);

  if (!open || !payload || typeof document === 'undefined') {
    return null;
  }

  const moveFocus = (direction: 1 | -1) => {
    const count = actionableItems.length;
    if (count === 0) return;

    let idx = activeIndex;
    for (let step = 0; step < count; step++) {
      idx = idx === -1 ? (direction === 1 ? 0 : count - 1) : (idx + direction + count) % count;
      if (!actionableItems[idx].disabled) {
        setActiveIndex(idx);
        itemRefs.current[idx]?.focus();
        return;
      }
    }
  };

  const focusBoundary = (fromEnd: boolean) => {
    const indices = actionableItems.map((_, idx) => idx);
    if (fromEnd) indices.reverse();
    const targetIdx = indices.find((idx) => !actionableItems[idx].disabled);
    if (targetIdx !== undefined) {
      setActiveIndex(targetIdx);
      itemRefs.current[targetIdx]?.focus();
    }
  };

  const openSubmenuAndFocus = (row: Extract<MenuRow, { kind: 'submenu' }>) => {
    clearSubmenuCloseTimer();
    setOpenSubmenuId(row.id);
    const firstEnabledSub = row.submenuItems.findIndex((sub) => !sub.disabled);
    setSubmenuActiveIndex(firstEnabledSub);
    requestAnimationFrame(() => {
      if (firstEnabledSub >= 0 && submenuItemRefs.current[firstEnabledSub]) {
        submenuItemRefs.current[firstEnabledSub]?.focus();
      } else {
        submenuRef.current?.focus();
      }
    });
  };

  const closeSubmenuAndFocusParent = () => {
    clearSubmenuCloseTimer();
    const parentIdx = openSubmenuEntry?.triggerIndex ?? activeIndex;
    setOpenSubmenuId(null);
    setSubmenuActiveIndex(-1);
    requestAnimationFrame(() => {
      if (parentIdx >= 0) {
        setActiveIndex(parentIdx);
        itemRefs.current[parentIdx]?.focus();
      } else {
        menuRef.current?.focus();
      }
    });
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      moveFocus(1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      moveFocus(-1);
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      focusBoundary(false);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      focusBoundary(true);
      return;
    }
    if (e.key === 'ArrowRight') {
      if (activeIndex >= 0) {
        const item = actionableItems[activeIndex];
        if (item && item.kind === 'submenu' && !item.disabled) {
          e.preventDefault();
          e.stopPropagation();
          openSubmenuAndFocus(item);
        }
      }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (activeIndex >= 0) {
        const item = actionableItems[activeIndex];
        if (item && !item.disabled) {
          if (item.kind === 'submenu') {
            openSubmenuAndFocus(item);
          } else {
            onClose();
            item.onSelect();
          }
        }
      }
    }
  };

  const handleSubmenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!openSubmenuEntry) return;
    const subItems = openSubmenuEntry.row.submenuItems;

    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'Escape' || e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      closeSubmenuAndFocusParent();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const count = subItems.length;
      if (count === 0) return;
      const direction = e.key === 'ArrowDown' ? 1 : -1;
      let idx = submenuActiveIndex;
      for (let step = 0; step < count; step++) {
        idx = idx === -1 ? (direction === 1 ? 0 : count - 1) : (idx + direction + count) % count;
        if (!subItems[idx].disabled) {
          setSubmenuActiveIndex(idx);
          submenuItemRefs.current[idx]?.focus();
          return;
        }
      }
      return;
    }
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      const indices = subItems.map((_, idx) => idx);
      if (e.key === 'End') indices.reverse();
      const targetIdx = indices.find((idx) => !subItems[idx].disabled);
      if (targetIdx !== undefined) {
        setSubmenuActiveIndex(targetIdx);
        submenuItemRefs.current[targetIdx]?.focus();
      }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (submenuActiveIndex >= 0) {
        const subItem = subItems[submenuActiveIndex];
        if (subItem && !subItem.disabled) {
          onClose();
          subItem.onSelect();
        }
      }
    }
  };

  let itemCounter = 0;

  return createPortal(
    <>
      <div
        ref={menuRef}
        role="menu"
        aria-label="Grafik bağlam menüsü"
        data-modal="true"
        tabIndex={-1}
        onKeyDown={handleMenuKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          left: `${position.left}px`,
          top: `${position.top}px`,
          maxHeight: 'calc(100vh - 16px)',
        }}
        className="fixed z-[1000] min-w-[270px] max-w-[340px] overflow-y-auto rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1.5 text-[12px] text-[var(--tv-text)] shadow-2xl outline-none select-none"
      >
        {rows.map((row) => {
          if (row.kind === 'separator') {
            return (
              <div
                key={row.id}
                role="separator"
                className="my-1 h-px bg-[var(--tv-border)]"
              />
            );
          }

          const currentIndex = itemCounter++;
          const Icon = row.icon;
          const isFocused = currentIndex === activeIndex;

          if (row.kind === 'submenu') {
            const isSubmenuOpen = openSubmenuId === row.id;
            return (
              <button
                key={row.id}
                ref={(el) => {
                  itemRefs.current[currentIndex] = el;
                }}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={isSubmenuOpen}
                aria-disabled={row.disabled ? 'true' : undefined}
                disabled={row.disabled}
                onMouseEnter={() => {
                  clearSubmenuCloseTimer();
                  if (!row.disabled) {
                    setActiveIndex(currentIndex);
                    setOpenSubmenuId(row.id);
                    setSubmenuActiveIndex(-1);
                  }
                }}
                onMouseLeave={scheduleSubmenuClose}
                onClick={() => {
                  if (row.disabled) return;
                  if (isSubmenuOpen) {
                    setOpenSubmenuId(null);
                    setSubmenuActiveIndex(-1);
                  } else {
                    openSubmenuAndFocus(row);
                  }
                }}
                className={`flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left transition-colors outline-none ${
                  row.disabled
                    ? 'cursor-not-allowed text-[var(--tv-text-muted)] opacity-45'
                    : isFocused || isSubmenuOpen
                      ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]'
                      : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                    <Icon className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                  </span>
                  <span className="truncate font-medium">{row.label}</span>
                </span>

                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-muted)]" />
              </button>
            );
          }

          return (
            <button
              key={row.id}
              ref={(el) => {
                itemRefs.current[currentIndex] = el;
              }}
              type="button"
              role={row.role}
              aria-checked={row.role === 'menuitemcheckbox' ? Boolean(row.checked) : undefined}
              aria-disabled={row.disabled ? 'true' : undefined}
              aria-keyshortcuts={row.ariaKeyShortcuts}
              disabled={row.disabled}
              onMouseEnter={() => {
                clearSubmenuCloseTimer();
                setOpenSubmenuId(null);
                setSubmenuActiveIndex(-1);
                if (!row.disabled) {
                  setActiveIndex(currentIndex);
                }
              }}
              onClick={() => {
                if (row.disabled) return;
                onClose();
                row.onSelect();
              }}
              className={`flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left transition-colors outline-none ${
                row.disabled
                  ? 'cursor-not-allowed text-[var(--tv-text-muted)] opacity-45'
                  : row.danger
                    ? isFocused
                      ? 'bg-[#f23645]/15 text-[#f23645]'
                      : 'text-[#f23645] hover:bg-[#f23645]/15'
                    : isFocused
                      ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]'
                      : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                  {row.role === 'menuitemcheckbox' && row.checked ? (
                    <Check className="h-3.5 w-3.5 text-[var(--tv-accent)]" />
                  ) : (
                    <Icon
                      className={`h-3.5 w-3.5 ${
                        row.danger
                          ? 'text-[#f23645]'
                          : row.role === 'menuitemcheckbox' && row.checked
                            ? 'text-[var(--tv-accent)]'
                            : 'text-[var(--tv-text-muted)]'
                      }`}
                    />
                  )}
                </span>
                <span className="truncate font-medium">{row.label}</span>
              </span>

              {row.shortcutLabel && (
                <span className="shrink-0 text-[11px] font-normal tabular-nums text-[var(--tv-text-muted)]">
                  {row.shortcutLabel}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {openSubmenuEntry && (
        <div
          ref={submenuRef}
          role="menu"
          aria-label={openSubmenuEntry.row.label}
          data-modal="true"
          tabIndex={-1}
          onMouseEnter={clearSubmenuCloseTimer}
          onMouseLeave={scheduleSubmenuClose}
          onKeyDown={handleSubmenuKeyDown}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            left: `${submenuPosition.left}px`,
            top: `${submenuPosition.top}px`,
            maxHeight: 'calc(100vh - 16px)',
          }}
          className="fixed z-[1001] min-w-[200px] max-w-[260px] overflow-y-auto rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1.5 text-[12px] text-[var(--tv-text)] shadow-2xl outline-none select-none"
        >
          {openSubmenuEntry.row.submenuItems.map((subItem, subIdx) => {
            const SubIcon = subItem.icon;
            const isSubFocused = subIdx === submenuActiveIndex;

            return (
              <button
                key={subItem.id}
                ref={(el) => {
                  submenuItemRefs.current[subIdx] = el;
                }}
                type="button"
                role="menuitem"
                aria-disabled={subItem.disabled ? 'true' : undefined}
                disabled={subItem.disabled}
                onMouseEnter={() => {
                  if (!subItem.disabled) {
                    setSubmenuActiveIndex(subIdx);
                  }
                }}
                onClick={() => {
                  if (subItem.disabled) return;
                  onClose();
                  subItem.onSelect();
                }}
                className={`flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left transition-colors outline-none ${
                  subItem.disabled
                    ? 'cursor-not-allowed text-[var(--tv-text-muted)] opacity-45'
                    : isSubFocused
                      ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]'
                      : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                    <SubIcon className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                  </span>
                  <span className="truncate font-medium">{subItem.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </>,
    document.body
  );
}
