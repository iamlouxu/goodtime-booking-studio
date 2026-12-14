'use client';

import React, { useEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';

type ReorderItemBase = {
  id: string;
};

type ReorderListProps<T extends ReorderItemBase> = {
  items: T[];
  onReorder: (nextItems: T[]) => void;
  renderContent: (item: T) => React.ReactNode;
  variant?: 'category' | 'service';
  className?: string;
};

type DragState = {
  id: string;
  originIndex: number;
  overIndex: number;
  dy: number;
  settling: boolean;
  settleY: number;
};

type RectMetric = {
  id: string;
  top: number;
  height: number;
  center: number;
};

export function ReorderList<T extends ReorderItemBase>({
  items,
  onReorder,
  renderContent,
  variant = 'category',
  className = '',
}: ReorderListProps<T>) {
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const metricsRef = useRef<RectMetric[]>([]);
  const slotPitchRef = useRef<number>(64);
  const pointerIdRef = useRef<number | null>(null);
  const startYRef = useRef<number>(0);
  const lastClientYRef = useRef<number>(0);
  const startScrollYRef = useRef<number>(0);
  const holdTimerRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{
    id: string;
    index: number;
    pointerId: number;
    startX: number;
    startY: number;
    pointerType: string;
  } | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const rafScrollRef = useRef<number | null>(null);

  const clearTimers = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (rafScrollRef.current !== null) {
      window.cancelAnimationFrame(rafScrollRef.current);
      rafScrollRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimers();
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  const measureMetrics = () => {
    const list = itemsRef.current;
    const metrics: RectMetric[] = [];
    for (const item of list) {
      const el = itemRefs.current.get(item.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      metrics.push({
        id: item.id,
        top: rect.top + window.scrollY,
        height: rect.height,
        center: rect.top + window.scrollY + rect.height / 2,
      });
    }
    metricsRef.current = metrics;
    if (metrics.length >= 2) {
      const gap = Math.max(
        4,
        metrics[1].top - (metrics[0].top + metrics[0].height),
      );
      slotPitchRef.current = metrics[0].height + gap;
    } else if (metrics.length === 1) {
      slotPitchRef.current = metrics[0].height + 10;
    }
  };

  const computeOverIndex = (originIndex: number, dy: number): number => {
    const metrics = metricsRef.current;
    if (!metrics.length || !metrics[originIndex]) return originIndex;
    const activeCenter = metrics[originIndex].center + dy;
    let target = originIndex;
    if (dy > 0) {
      for (let i = originIndex + 1; i < metrics.length; i++) {
        if (activeCenter > metrics[i].center) {
          target = i;
        }
      }
    } else if (dy < 0) {
      for (let i = originIndex - 1; i >= 0; i--) {
        if (activeCenter < metrics[i].center) {
          target = i;
        }
      }
    }
    return target;
  };

  const updateDragPosition = (clientY: number) => {
    const current = dragRef.current;
    if (!current || current.settling) return;
    lastClientYRef.current = clientY;
    const scrollDelta = window.scrollY - startScrollYRef.current;
    const dy = clientY - startYRef.current + scrollDelta;
    const overIndex = computeOverIndex(current.originIndex, dy);
    const next: DragState = {
      ...current,
      dy,
      overIndex,
    };
    dragRef.current = next;
    setDrag(next);
  };

  const runAutoScroll = () => {
    const current = dragRef.current;
    if (!current || current.settling) {
      rafScrollRef.current = null;
      return;
    }
    const edge = 72;
    const vh = window.innerHeight;
    const y = lastClientYRef.current;
    let delta = 0;
    if (y < edge) {
      delta = -Math.ceil(((edge - y) / edge) * 10);
    } else if (y > vh - edge) {
      delta = Math.ceil(((y - (vh - edge)) / edge) * 10);
    }
    if (delta !== 0) {
      window.scrollBy(0, delta);
      updateDragPosition(lastClientYRef.current);
    }
    rafScrollRef.current = window.requestAnimationFrame(runAutoScroll);
  };

  const beginDrag = (
    id: string,
    index: number,
    pointerId: number,
    clientY: number,
  ) => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    measureMetrics();
    pointerIdRef.current = pointerId;
    startYRef.current = clientY;
    lastClientYRef.current = clientY;
    startScrollYRef.current = window.scrollY;
    pendingDragRef.current = null;

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(10);
      } catch {}
    }

    const next: DragState = {
      id,
      originIndex: index,
      overIndex: index,
      dy: 0,
      settling: false,
      settleY: 0,
    };
    dragRef.current = next;
    setDrag(next);
    rafScrollRef.current = window.requestAnimationFrame(runAutoScroll);
  };

  const finishDrag = () => {
    clearTimers();
    pendingDragRef.current = null;
    const current = dragRef.current;
    if (!current || current.settling) return;

    const metrics = metricsRef.current;
    const originMetric = metrics[current.originIndex];
    const targetMetric = metrics[current.overIndex];
    let settleY =
      (current.overIndex - current.originIndex) * slotPitchRef.current;
    if (originMetric && targetMetric) {
      settleY =
        current.overIndex >= current.originIndex
          ? targetMetric.top +
            targetMetric.height -
            originMetric.height -
            originMetric.top
          : targetMetric.top - originMetric.top;
    }

    const settlingState: DragState = {
      ...current,
      settling: true,
      settleY,
      dy: settleY,
    };
    dragRef.current = settlingState;
    setDrag(settlingState);

    const fromIdx = current.originIndex;
    const toIdx = current.overIndex;
    pointerIdRef.current = null;

    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      dragRef.current = null;
      setDrag(null);
      if (fromIdx !== toIdx) {
        const nextList = [...itemsRef.current];
        const [moved] = nextList.splice(fromIdx, 1);
        if (moved) {
          nextList.splice(toIdx, 0, moved);
          onReorder(nextList);
        }
      }
    }, 280);
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (dragRef.current && !dragRef.current.settling) {
        if (
          pointerIdRef.current !== null &&
          e.pointerId !== pointerIdRef.current
        ) {
          return;
        }
        e.preventDefault();
        updateDragPosition(e.clientY);
        return;
      }

      const pending = pendingDragRef.current;
      if (!pending || e.pointerId !== pending.pointerId) return;
      const moveX = Math.abs(e.clientX - pending.startX);
      const moveY = Math.abs(e.clientY - pending.startY);
      if (pending.pointerType === 'mouse') {
        if (moveY > 3 || moveX > 3) {
          clearTimers();
          beginDrag(pending.id, pending.index, pending.pointerId, e.clientY);
        }
      } else if (moveX > 8 || moveY > 8) {
        // User is scrolling the page on touch before hold completed
        clearTimers();
        pendingDragRef.current = null;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (
        pendingDragRef.current &&
        e.pointerId === pendingDragRef.current.pointerId
      ) {
        clearTimers();
        pendingDragRef.current = null;
      }
      if (
        dragRef.current &&
        !dragRef.current.settling &&
        (pointerIdRef.current === null || e.pointerId === pointerIdRef.current)
      ) {
        finishDrag();
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (dragRef.current && !dragRef.current.settling) {
        e.preventDefault();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('touchmove', onTouchMove);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    item: T,
    index: number,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (dragRef.current) return;

    const target = e.target as HTMLElement | null;
    const isHandle = Boolean(target?.closest('[data-reorder-handle]'));

    if (isHandle) {
      e.preventDefault();
      beginDrag(item.id, index, e.pointerId, e.clientY);
      return;
    }

    pendingDragRef.current = {
      id: item.id,
      index,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      pointerType: e.pointerType,
    };

    if (e.pointerType !== 'mouse') {
      holdTimerRef.current = window.setTimeout(() => {
        const p = pendingDragRef.current;
        if (!p || p.id !== item.id) return;
        beginDrag(p.id, p.index, p.pointerId, p.startY);
      }, 150);
    }
  };

  return (
    <div
      className={`reorder-list reorder-list--${variant} ${drag ? 'is-sorting-active' : ''} ${className}`.trim()}
    >
      {items.map((item, index) => {
        const isDragging = drag?.id === item.id;
        const isSettling = Boolean(isDragging && drag?.settling);
        let translateY = 0;

        if (drag) {
          if (isDragging) {
            translateY = drag.settling ? drag.settleY : drag.dy;
          } else {
            const pitch = slotPitchRef.current;
            if (
              drag.originIndex < drag.overIndex &&
              index > drag.originIndex &&
              index <= drag.overIndex
            ) {
              translateY = -pitch;
            } else if (
              drag.originIndex > drag.overIndex &&
              index >= drag.overIndex &&
              index < drag.originIndex
            ) {
              translateY = pitch;
            }
          }
        }

        const style: React.CSSProperties = drag
          ? isDragging
            ? {
                transform: `translate3d(0, ${translateY}px, 0) scale(${isSettling ? 1 : 1.02})`,
                zIndex: 30,
                transition: isSettling
                  ? 'transform 0.28s cubic-bezier(0.34, 1.38, 0.64, 1), box-shadow 0.22s ease, border-color 0.22s ease'
                  : 'box-shadow 0.18s ease, border-color 0.18s ease',
              }
            : {
                transform: `translate3d(0, ${translateY}px, 0)`,
                transition: 'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1)',
              }
          : {};

        return (
          <div
            key={item.id}
            ref={(el) => {
              if (el) {
                itemRefs.current.set(item.id, el);
              } else {
                itemRefs.current.delete(item.id);
              }
            }}
            className={`reorder-card reorder-card--${variant} ${isDragging && !isSettling ? 'is-dragging' : ''} ${isSettling ? 'is-settling' : ''}`.trim()}
            style={style}
            onPointerDown={(e) => handlePointerDown(e, item, index)}
          >
            <span
              className="reorder-grip"
              data-reorder-handle="true"
              aria-label="拖曳排序"
            >
              <GripVertical size={17} />
            </span>
            <div className="reorder-card-content">{renderContent(item)}</div>
          </div>
        );
      })}
    </div>
  );
}
