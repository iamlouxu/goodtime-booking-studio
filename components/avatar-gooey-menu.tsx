'use client';

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from 'react';

export type AvatarGooeyMenuItem = {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
  active?: boolean;
  danger?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
};

type AvatarGooeyMenuProps = {
  name: string;
  avatar?: string | null;
  items: AvatarGooeyMenuItem[];
};

const AVATAR_SIZE = 44;
const MENU_WIDTH = 220;
const GAP = 14;
const PANEL_PAD = 8;
const ITEM_HEIGHT = 44;
const DIVIDER_HEIGHT = 13;
const PANEL_RADIUS = 22;
const GOO_STRENGTH = 7;
const OVERSHOOT_PAD = 24;

// Spring tuned to match visualDuration ~0.3s, bounce ~0.3
const SPRING_STIFFNESS = 380;
const SPRING_DAMPING = 26;
const SPRING_EPSILON = 0.0005;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

export function AvatarGooeyMenu({
  name,
  avatar,
  items,
}: AvatarGooeyMenuProps) {
  const [open, setOpen] = useState(false);
  const rawId = useId();
  const filterId = `avatar-goo-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelBlobRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const springStateRef = useRef({ value: 0, velocity: 0 });
  const rafRef = useRef<number | null>(null);

  const dividerCount = useMemo(
    () => items.filter((item) => item.dividerBefore).length,
    [items],
  );

  const geo = useMemo(() => {
    const panelH =
      items.length * ITEM_HEIGHT +
      dividerCount * DIVIDER_HEIGHT +
      PANEL_PAD * 2;
    const panelTop = AVATAR_SIZE + GAP;
    const layerW = MENU_WIDTH + OVERSHOOT_PAD;
    const layerH = panelTop + panelH + OVERSHOOT_PAD;
    const avatarX = layerW - AVATAR_SIZE;
    const panelX = layerW - MENU_WIDTH;

    const closed = {
      x: avatarX,
      y: 0,
      w: AVATAR_SIZE,
      h: AVATAR_SIZE,
      r: AVATAR_SIZE / 2,
    };
    const opened = {
      x: panelX,
      y: panelTop,
      w: MENU_WIDTH,
      h: panelH,
      r: PANEL_RADIUS,
    };

    return {
      panelH,
      panelTop,
      layerW,
      layerH,
      avatarX,
      panelX,
      closed,
      opened,
    };
  }, [items.length, dividerCount]);

  const computeClipPath = useCallback(
    (t: number) => {
      const { closed, opened, layerW, layerH } = geo;
      const x = lerp(closed.x, opened.x, t);
      const y = lerp(closed.y, opened.y, t);
      const w = Math.max(1, lerp(closed.w, opened.w, t));
      const h = Math.max(1, lerp(closed.h, opened.h, t));
      const r = Math.max(0, lerp(closed.r, opened.r, t));

      const top = clamp(y, 0, layerH);
      const left = clamp(x, 0, layerW);
      const right = clamp(layerW - (x + w), 0, layerW);
      const bottom = clamp(layerH - (y + h), 0, layerH);

      return `inset(${top.toFixed(2)}px ${right.toFixed(2)}px ${bottom.toFixed(2)}px ${left.toFixed(2)}px round ${r.toFixed(2)}px)`;
    },
    [geo],
  );

  const applyClipPath = useCallback(
    (t: number) => {
      const clip = computeClipPath(t);
      if (panelBlobRef.current) panelBlobRef.current.style.clipPath = clip;
      if (contentRef.current) contentRef.current.style.clipPath = clip;
    },
    [computeClipPath],
  );

  // Sync initial / geometry-changed clipPath immediately before paint
  useLayoutEffect(() => {
    applyClipPath(springStateRef.current.value);
  }, [applyClipPath]);

  // Run native spring animation on open state change
  useEffect(() => {
    const target = open ? 1 : 0;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      springStateRef.current = { value: target, velocity: 0 };
      applyClipPath(target);
      return;
    }

    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.032);
      lastTime = now;

      const state = springStateRef.current;
      const force = -SPRING_STIFFNESS * (state.value - target);
      const damping = -SPRING_DAMPING * state.velocity;
      const accel = force + damping;

      state.velocity += accel * dt;
      state.value += state.velocity * dt;

      if (
        Math.abs(state.value - target) < SPRING_EPSILON &&
        Math.abs(state.velocity) < SPRING_EPSILON
      ) {
        state.value = target;
        state.velocity = 0;
        applyClipPath(target);
        rafRef.current = null;
        return;
      }

      applyClipPath(state.value);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [open, applyClipPath]);

  // Close on outside pointerdown or Escape key
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleSelect = (item: AvatarGooeyMenuItem) => {
    setOpen(false);
    item.onClick();
  };

  const initialClip = computeClipPath(0);

  return (
    <div
      ref={rootRef}
      className="avatar-goo-root"
      style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }}
    >
      <svg className="avatar-goo-svg" aria-hidden="true">
        <defs>
          <filter
            id={filterId}
            x="-20%"
            y="-20%"
            width="140%"
            height="140%"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur
              in="SourceGraphic"
              stdDeviation={GOO_STRENGTH}
              result="blur"
            />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10"
              result="goo"
            />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      {/* Floating overlay anchored to top-right so closed state takes zero extra space */}
      <div
        className={`avatar-goo-overlay ${open ? 'is-open' : ''}`}
        style={{ width: geo.layerW, height: geo.layerH }}
      >
        {/* Outer shadow wrapper around the gooey metaball layer */}
        <div className="avatar-goo-shadow-wrap">
          <div
            className="avatar-goo-blob-layer"
            style={{ filter: `url(#${filterId})` }}
          >
            <div
              className="avatar-goo-trigger-blob"
              style={{
                left: geo.avatarX,
                top: 0,
                width: AVATAR_SIZE,
                height: AVATAR_SIZE,
              }}
            />
            <div
              ref={panelBlobRef}
              className="avatar-goo-panel-blob"
              style={{ clipPath: initialClip }}
            />
          </div>
        </div>

        {/* Crisp content layer (unfiltered) */}
        <div className="avatar-goo-content-layer">
          <button
            ref={triggerRef}
            type="button"
            className={`avatar-goo-trigger ${open ? 'is-open' : ''}`}
            style={{
              left: geo.avatarX,
              top: 0,
              width: AVATAR_SIZE,
              height: AVATAR_SIZE,
            }}
            onClick={() => setOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`${name} 選單`}
            title={name}
          >
            {avatar ? (
              <img
                src={avatar}
                alt={name}
                className="avatar-goo-img"
              />
            ) : (
              <span className="avatar-goo-fallback">
                {name.slice(0, 1) || '好'}
              </span>
            )}
          </button>

          <div
            ref={contentRef}
            role="menu"
            aria-label="工作室設定與帳號選單"
            className="avatar-goo-menu-clip"
            style={{
              clipPath: initialClip,
              pointerEvents: open ? 'auto' : 'none',
            }}
          >
            <div
              className="avatar-goo-menu-panel"
              style={{
                left: geo.panelX,
                top: geo.panelTop,
                width: MENU_WIDTH,
                height: geo.panelH,
                padding: PANEL_PAD,
              }}
            >
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <React.Fragment key={item.id}>
                    {item.dividerBefore && (
                      <div className="avatar-goo-divider" role="separator" />
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={open ? 0 : -1}
                      onClick={() => handleSelect(item)}
                      style={{ height: ITEM_HEIGHT }}
                      className={`avatar-goo-item${item.active ? ' is-active' : ''}${item.danger ? ' is-danger' : ''}`}
                    >
                      <Icon size={18} strokeWidth={1.85} />
                      <span>{item.label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
