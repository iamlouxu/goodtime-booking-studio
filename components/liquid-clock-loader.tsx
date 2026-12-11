'use client';

import { useId } from 'react';

export function LiquidClockLoader({
  label = '載入中',
}: {
  label?: string;
}) {
  const rawId = useId();
  const clipId = `liquid-clock-clip-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <div className="liquid-clock-wrap" role="status" aria-label={label}>
      <svg
        className="liquid-clock-svg"
        viewBox="0 0 88 88"
        width="82"
        height="82"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <clipPath id={clipId}>
            <circle cx="44" cy="44" r="38" />
          </clipPath>
        </defs>

        {/* Subtle tinted dial base so white hands stay legible at all fill heights */}
        <circle className="liquid-clock-base" cx="44" cy="44" r="38" />

        {/* Animated dual-layer liquid waves clipped inside the dial */}
        <g clipPath={`url(#${clipId})`}>
          <g className="liquid-wave-rise">
            <path
              className="liquid-wave-back"
              d="M0 16 Q 22 6, 44 16 T 88 16 T 132 16 T 176 16 L 176 110 L 0 110 Z"
            />
            <path
              className="liquid-wave-front"
              d="M0 18 Q 22 28, 44 18 T 88 18 T 132 18 T 176 18 L 176 110 L 0 110 Z"
            />
          </g>
        </g>

        {/* Delicate white dial ticks (12, 3, 6, 9) */}
        <g className="liquid-clock-ticks">
          <line x1="44" y1="12" x2="44" y2="16.5" />
          <line x1="76" y1="44" x2="71.5" y2="44" />
          <line x1="44" y1="76" x2="44" y2="71.5" />
          <line x1="12" y1="44" x2="16.5" y2="44" />
        </g>

        {/* Rotating white clock hands */}
        <g className="liquid-clock-hour">
          <line x1="44" y1="44" x2="44" y2="28" />
        </g>
        <g className="liquid-clock-minute">
          <line x1="44" y1="44" x2="44" y2="20" />
        </g>

        {/* Center watch pin */}
        <circle cx="44" cy="44" r="2.8" fill="#ffffff" />
        <circle className="liquid-clock-pin" cx="44" cy="44" r="1.2" />

        {/* Outer watch ring */}
        <circle className="liquid-clock-ring" cx="44" cy="44" r="38.5" />
      </svg>
    </div>
  );
}
