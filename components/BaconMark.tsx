// The Bacon mark: a streaky rasher on yolk. Five flat waves, no outline, no
// gradient, so it holds from a 16px favicon to a poster and on any ground.
// Keep in step with app/icon.svg, resources/*.svg and public/icons/*
// (scripts/gen-ios-assets.mjs renders those from resources/icon.svg).
export const MARK_WAVES: { y: number; w: number; c: string }[] = [
  { y: 17.5, w: 8.5, c: "#8E1F22" },
  { y: 25.4, w: 7.5, c: "#FFF1E6" },
  { y: 33, w: 8.5, c: "#C43A34" },
  { y: 40.4, w: 6.5, c: "#FFF1E6" },
  { y: 46.6, w: 6.5, c: "#8E1F22" },
];

const wave = (y: number) => `M-4 ${y}c12-9 24 9 36 0s24 9 36 0`;

export default function BaconMark({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" style={{ borderRadius: size * 0.235, flexShrink: 0 }}>
      <rect width="64" height="64" fill="#FFCB2E" />
      {MARK_WAVES.map((s) => <path key={s.y} d={wave(s.y)} stroke={s.c} strokeWidth={s.w} />)}
    </svg>
  );
}
