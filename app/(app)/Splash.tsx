import BaconMark from "@/components/BaconMark";

/**
 * Shown while the signed-in shell is prepared. Deliberately not a root
 * loading.tsx: that file wraps every route, so the public pages were sent as
 * this splash and only swapped to their content by JavaScript.
 */
export default function Splash() {
  return (
    <div className="center-screen" aria-busy="true">
      <div className="center-card">
        <BaconMark size={48} />
        <span className="sr-only">Loading</span>
      </div>
    </div>
  );
}
