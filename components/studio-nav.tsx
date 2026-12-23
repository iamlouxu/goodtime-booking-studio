'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
} from 'react';

export type StudioNavItem<T extends string> = {
  id: T;
  name: string;
  icon: ComponentType<{ size?: number }>;
  badge?: number;
};

export function StudioNav<T extends string>({
  items,
  activeId,
  onSelect,
}: {
  items: StudioNavItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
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
    const btn = btnRefs.current.get(activeId);
    if (!btn) {
      setIndicator((prev) =>
        prev.visible ? { ...prev, visible: false } : prev,
      );
      return;
    }
    setIndicator({
      left: btn.offsetLeft,
      top: btn.offsetTop,
      width: btn.offsetWidth,
      height: btn.offsetHeight,
      visible: true,
    });
  }, [activeId]);

  useLayoutEffect(() => {
    measure();
  }, [measure, items.length]);

  useEffect(() => {
    if (!indicator.visible || animated) return;
    const id = requestAnimationFrame(() => setAnimated(true));
    return () => cancelAnimationFrame(id);
  }, [indicator.visible, animated]);

  useEffect(() => {
    const el = navRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      measure();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <nav ref={navRef}>
      <span
        className={`mobile-tab-indicator ${animated ? 'is-animated' : ''}`}
        aria-hidden="true"
        style={{
          opacity: indicator.visible ? 1 : 0,
          width: `${indicator.width}px`,
          height: `${indicator.height}px`,
          transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
        }}
      />
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeId === item.id;
        return (
          <button
            key={item.id}
            ref={(node) => {
              if (node) btnRefs.current.set(item.id, node);
              else btnRefs.current.delete(item.id);
            }}
            type="button"
            onClick={() => onSelect(item.id)}
            className={isActive ? 'active' : ''}
            aria-current={isActive ? 'page' : undefined}
          >
            <Icon size={18} />
            {item.name}
            {typeof item.badge === 'number' && item.badge > 0 && (
              <b className="nav-count">{item.badge}</b>
            )}
          </button>
        );
      })}
    </nav>
  );
}
