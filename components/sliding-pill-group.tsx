'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SlidingPillItem<T extends string> {
  key: T;
  content: React.ReactNode;
}

export function SlidingPillGroup<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: SlidingPillItem<T>[];
  value: T;
  onChange: (next: T) => void;
  className: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [indicator, setIndicator] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    visible: boolean;
  }>({ left: 0, top: 0, width: 0, height: 0, visible: false });
  const [animated, setAnimated] = useState(false);

  const measure = useCallback(() => {
    const btn = btnRefs.current.get(value);
    if (!btn || btn.offsetWidth === 0) return;
    const nextLeft = btn.offsetLeft;
    const nextTop = btn.offsetTop;
    const nextWidth = btn.offsetWidth;
    const nextHeight = btn.offsetHeight;
    setIndicator((prev) =>
      prev.visible &&
      prev.left === nextLeft &&
      prev.top === nextTop &&
      prev.width === nextWidth &&
      prev.height === nextHeight
        ? prev
        : {
            left: nextLeft,
            top: nextTop,
            width: nextWidth,
            height: nextHeight,
            visible: true,
          },
    );
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, items.length]);

  useEffect(() => {
    if (!indicator.visible || animated) return;
    const id = requestAnimationFrame(() => setAnimated(true));
    return () => cancelAnimationFrame(id);
  }, [indicator.visible, animated]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      measure();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div ref={containerRef} className={`${className} sliding-pill-group`}>
      <span
        className={`sliding-pill-indicator ${animated ? 'is-animated' : ''}`}
        aria-hidden="true"
        style={{
          opacity: indicator.visible ? 1 : 0,
          width: `${indicator.width}px`,
          height: `${indicator.height}px`,
          transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
        }}
      />
      {items.map((item) => {
        const isSelected = value === item.key;
        return (
          <button
            type="button"
            key={item.key}
            ref={(node) => {
              if (node) btnRefs.current.set(item.key, node);
              else btnRefs.current.delete(item.key);
            }}
            aria-pressed={isSelected}
            className={isSelected ? 'active' : ''}
            onClick={() => onChange(item.key)}
          >
            {item.content}
          </button>
        );
      })}
    </div>
  );
}
