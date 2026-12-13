'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';

export type RevealSelectOption<T extends string | number = string> = {
  value: T;
  label: string;
};

type MenuPosition = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
};

export function RevealSelect<T extends string | number>({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  className = '',
  compact = false,
}: {
  value: T;
  options: RevealSelectOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const activeOptionRef = useRef<HTMLButtonElement>(null);
  const scrolledOnOpenRef = useRef(false);

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  );
  const selectedOption = options[selectedIndex] || options[0] || null;

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const gap = 6;
    const pad = 10;

    const spaceBelow = viewportH - rect.bottom - gap - pad;
    const spaceAbove = rect.top - gap - pad;
    const preferTop = spaceBelow < 180 && spaceAbove > spaceBelow;

    const width = Math.min(rect.width, viewportW - pad * 2);
    const left = Math.max(pad, Math.min(rect.left, viewportW - width - pad));
    const maxHeight = Math.max(
      112,
      Math.min(240, preferTop ? spaceAbove : spaceBelow),
    );

    if (preferTop) {
      setPos({
        left,
        width,
        bottom: viewportH - rect.top + gap,
        maxHeight,
        placement: 'top',
      });
    } else {
      setPos({
        left,
        width,
        top: rect.bottom + gap,
        maxHeight,
        placement: 'bottom',
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useLayoutEffect(() => {
    if (!open) {
      scrolledOnOpenRef.current = false;
      return;
    }
    if (!pos || scrolledOnOpenRef.current) return;
    const menu = menuRef.current;
    const active = activeOptionRef.current;
    if (menu && active) {
      const targetScroll =
        active.offsetTop - (menu.clientHeight - active.offsetHeight) / 2;
      menu.scrollTop = Math.max(0, targetScroll);
      scrolledOnOpenRef.current = true;
    }
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const curIdx = options.findIndex((o) => o.value === value);
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx =
          curIdx < 0
            ? 0
            : (curIdx + delta + options.length) % options.length;
        onChange(options[nextIdx].value);
      }
    }

    function handleReposition(e: Event) {
      if (
        e.type === 'scroll' &&
        menuRef.current &&
        e.target instanceof Node &&
        menuRef.current.contains(e.target)
      ) {
        return;
      }
      updatePosition();
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, options, value, onChange, updatePosition]);

  const menuStyle: CSSProperties | undefined = pos
    ? {
        position: 'fixed',
        left: `${pos.left}px`,
        width: `${pos.width}px`,
        maxHeight: `${pos.maxHeight}px`,
        ...(pos.placement === 'top'
          ? { bottom: `${pos.bottom}px` }
          : { top: `${pos.top}px` }),
      }
    : undefined;

  return (
    <div
      className={`reveal-select ${open ? 'is-open' : ''} ${compact ? 'is-compact' : ''} ${className}`.trim()}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        className="reveal-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
        }}
      >
        <span className="reveal-select-value">
          {selectedOption ? selectedOption.label : ''}
        </span>
        <ChevronDown
          size={compact ? 14 : 15}
          className="reveal-select-arrow"
          aria-hidden="true"
        />
      </button>

      {open &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            className={`reveal-select-menu placement-${pos.placement} ${compact ? 'is-compact' : ''}`}
            style={menuStyle}
          >
            {(() => {
              const approxVisible = Math.max(
                4,
                Math.floor(pos.maxHeight / (compact ? 34 : 36)),
              );
              const maxStart = Math.max(0, options.length - approxVisible);
              const windowStart = Math.min(
                maxStart,
                Math.max(0, selectedIndex - Math.floor(approxVisible / 2)),
              );
              return options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const staggerIndex = Math.max(
                  0,
                  Math.min(idx - windowStart, 6),
                );
                return (
                  <button
                    key={String(opt.value)}
                    ref={isSelected ? activeOptionRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`reveal-select-option ${isSelected ? 'is-selected' : ''}`}
                    style={
                      {
                        '--stagger-i': staggerIndex,
                      } as CSSProperties
                    }
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                  >
                    {opt.label}
                  </button>
                );
              });
            })()}
          </div>,
          triggerRef.current?.closest('dialog') ?? document.body,
        )}
    </div>
  );
}
