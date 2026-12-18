import { useId } from "react";

const SMALL_BELOW = 30;

export function Logo({ size = 28 }: { size?: number }) {
  const id = useId();
  const small = size < SMALL_BELOW;
  return (
    <svg width={size} height={size} viewBox="32 32 960 960" aria-hidden="true" className="logo">
      <defs>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={small ? "#16303a" : "#14232e"} />
          <stop offset="1" stopColor="#070b10" />
        </linearGradient>
        <radialGradient id={`${id}g`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#2dd4bf" stopOpacity="0.38" />
          <stop offset="1" stopColor="#2dd4bf" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}c`} cx="36%" cy="30%" r="78%">
          <stop offset="0" stopColor="#d9fff8" />
          <stop offset="0.4" stopColor="#3fe0cc" />
          <stop offset="1" stopColor={small ? "#0d7d75" : "#0b6f68"} />
        </radialGradient>
        <linearGradient id={`${id}r`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#2dd4bf" />
          <stop offset="1" stopColor="#7dd3fc" />
        </linearGradient>
      </defs>
      <rect x="32" y="32" width="960" height="960" rx="228" fill={`url(#${id}t)`} />
      {!small && <circle cx="512" cy="512" r="330" fill={`url(#${id}g)`} />}
      <g transform="rotate(-28 512 512)">
        <ellipse cx="512" cy="512" rx={small ? 356 : 352} ry={small ? 140 : 130} fill="none" stroke={small ? "#2dd4bf" : `url(#${id}r)`} strokeOpacity={small ? 0.6 : 0.55} strokeWidth={small ? 64 : 26} />
      </g>
      <circle cx="512" cy="512" r={small ? 190 : 156} fill={`url(#${id}c)`} />
      <g transform="rotate(-28 512 512)">
        <path d={small ? "M 156 512 A 356 140 0 0 0 868 512" : "M 160 512 A 352 130 0 0 0 864 512"} fill="none" stroke={small ? "#7de8da" : `url(#${id}r)`} strokeWidth={small ? 72 : 30} strokeLinecap="round" />
        {small ? <circle cx="836" cy="424" r="78" fill="#ffd37a" /> : (
          <>
            <circle cx="831" cy="430" r="46" fill="#fff2c9" />
            <circle cx="831" cy="430" r="46" fill="none" stroke="#f5b73b" strokeWidth="12" />
          </>
        )}
      </g>
    </svg>
  );
}
