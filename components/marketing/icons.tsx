// The few stroke icons the public pages need, as plain server-rendered SVG.
//
// The app uses lucide-react, but its icons are client components ("use
// client" + context): every one used on a marketing page would ship and
// hydrate JavaScript for a static picture. These render to markup only.

import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement>;

function Svg({ children, ...rest }: P) {
  return (
    <svg
      viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
      strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconCheck = (p: P) => <Svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>;
export const IconMinus = (p: P) => <Svg {...p}><path d="M8 12h8" /></Svg>;
export const IconChevronDown = (p: P) => <Svg {...p}><path d="M6 9l6 6 6-6" /></Svg>;
export const IconMenu = (p: P) => <Svg {...p}><path d="M4 8h16M4 16h16" /></Svg>;
export const IconClose = (p: P) => <Svg {...p}><path d="M6 6l12 12M18 6L6 18" /></Svg>;
