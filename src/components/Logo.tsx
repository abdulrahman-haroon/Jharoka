import "../logo.css";

const SMALL_BELOW = 30;

const FULL = {
  box: "40 40 944 944",
  braces: "M392 252H376A84 84 0 0 0 292 336V432A80 80 0 0 1 212 512A80 80 0 0 1 292 592V688A84 84 0 0 0 376 772H392M632 252H648A84 84 0 0 1 732 336V432A80 80 0 0 0 812 512A80 80 0 0 0 732 592V688A84 84 0 0 1 648 772H632",
  prompt: "M462 390L584 512L462 634",
  width: [80, 88],
};

const SMALL = {
  box: "0 0 1024 1024",
  braces: "M386 220H354A84 84 0 0 0 270 304V428A84 84 0 0 1 186 512A84 84 0 0 1 270 596V720A84 84 0 0 0 354 804H386M638 220H670A84 84 0 0 1 754 304V428A84 84 0 0 0 838 512A84 84 0 0 0 754 596V720A84 84 0 0 1 670 804H638",
  prompt: "M458 380L590 512L458 644",
  width: [100, 108],
};

export function Logo({ size = 28, bare = false }: { size?: number; bare?: boolean }) {
  const art = size < SMALL_BELOW ? SMALL : FULL;
  const [x, y, w] = art.box.split(" ").map(Number);
  return (
    <svg width={size} height={size} viewBox={art.box} aria-hidden="true" className="logo">
      {!bare && (
        <>
          <rect x={x} y={y} width={w} height={w} rx={w * 0.224} style={{ fill: "var(--logo-tile)" }} />
          <rect x={x + 6} y={y + 6} width={w - 12} height={w - 12} rx={w * 0.224 - 6} fill="none" strokeWidth="12" style={{ stroke: "var(--logo-edge)" }} />
        </>
      )}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={art.braces} strokeWidth={art.width[0]} style={{ stroke: "var(--logo-ink)" }} />
        <path d={art.prompt} strokeWidth={art.width[1]} style={{ stroke: "var(--logo-prompt)" }} />
      </g>
    </svg>
  );
}
