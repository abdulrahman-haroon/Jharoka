import { useId } from "react";

const SMALL_BELOW = 30;
const LENS = "M80 256 A200.92 200.92 0 0 1 432 256 A200.92 200.92 0 0 1 80 256 Z";
const LENS_SMALL = "M84 256 A192.55 192.55 0 0 1 428 256 A192.55 192.55 0 0 1 84 256 Z";

export function Logo({ size = 28 }: { size?: number }) {
  const id = useId();
  const disc = `${id}d`;
  const ink = `${id}g`;
  const rim = `${id}r`;
  const glow = `${id}f`;
  const cut = `${id}m`;
  const small = size < SMALL_BELOW;
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="logo">
      <defs>
        <radialGradient id={disc} cx="256" cy="120" r="420" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#143532" />
          <stop offset="0.55" stopColor="#0b1717" />
          <stop offset="1" stopColor="#060a0b" />
        </radialGradient>
        <linearGradient id={ink} x1="0" y1="96" x2="0" y2="416" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#b4fbef" />
          <stop offset="0.5" stopColor="#5eead4" />
          <stop offset="1" stopColor="#22c3ae" />
        </linearGradient>
        <linearGradient id={rim} x1="0" y1="16" x2="0" y2="496" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.26" />
          <stop offset="0.45" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="1" stopColor="#2dd4bf" stopOpacity="0.22" />
        </linearGradient>
        <filter id={glow} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14" /></filter>
        <mask id={cut} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
          <rect width="512" height="512" fill="#fff" />
          <path d={LENS} fill="none" stroke="#000" strokeWidth="56" />
        </mask>
      </defs>
      <circle cx="256" cy="256" r="244" fill={`url(#${disc})`} />
      {small ? (
        <g transform="translate(256 256) scale(1.04) translate(-256 -256)">
          <path d={LENS_SMALL} fill="none" stroke={`url(#${ink})`} strokeWidth="40" strokeLinejoin="round" />
          <path d="M256 204 V308 M204 232 V280 M308 232 V280" fill="none" stroke={`url(#${ink})`} strokeWidth="40" strokeLinecap="round" />
        </g>
      ) : (
        <>
          <g filter={`url(#${glow})`} opacity="0.35">
            <path d={LENS} fill="none" stroke="#2dd4bf" strokeWidth="24" strokeLinejoin="round" />
            <circle cx="256" cy="256" r="68" fill="none" stroke="#2dd4bf" strokeWidth="20" mask={`url(#${cut})`} />
            <path d="M256 214 V298 M220 234 V278 M292 234 V278" fill="none" stroke="#2dd4bf" strokeWidth="20" strokeLinecap="round" />
          </g>
          <path d={LENS} fill="none" stroke={`url(#${ink})`} strokeWidth="24" strokeLinejoin="round" />
          <circle cx="256" cy="256" r="68" fill="none" stroke={`url(#${ink})`} strokeWidth="20" mask={`url(#${cut})`} />
          <path d="M256 214 V298 M220 234 V278 M292 234 V278" fill="none" stroke={`url(#${ink})`} strokeWidth="20" strokeLinecap="round" />
          <circle cx="256" cy="256" r="241" fill="none" stroke={`url(#${rim})`} strokeWidth="4" />
          <circle cx="256" cy="256" r="244" fill="none" stroke="#1f4743" strokeOpacity="0.7" strokeWidth="2" />
        </>
      )}
    </svg>
  );
}
