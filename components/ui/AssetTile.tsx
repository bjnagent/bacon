import { Bitcoin, ChartNoAxesCombined, Droplet, Flame, Gem, House, Landmark, Layers, Lightbulb, Wheat, type LucideIcon } from "lucide-react";
import { assetLook, type TileIcon } from "@/lib/assetLook";

const ICON: Record<TileIcon, LucideIcon> = {
  oil: Droplet, gas: Flame, metal: Gem, crop: Wheat, crypto: Bitcoin, index: ChartNoAxesCombined, rate: Landmark, fund: Layers, theme: Lightbulb, home: House,
};

/**
 * The coloured tile that stands for a company or an asset, the way an app icon
 * does. Decorative: the name is always written beside it.
 */
export function AssetTile({ symbol, cls, name, size = 44 }: { symbol?: string | null; cls?: string | null; name?: string | null; size?: number }) {
  const look = assetLook(symbol, cls, name);
  const Icon = look.icon ? ICON[look.icon] : null;
  return (
    <span className="ui-tile" aria-hidden="true" style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), background: look.bg, fontSize: Math.round(size * 0.46) }}>
      {Icon ? <Icon size={Math.round(size * 0.5)} strokeWidth={2.2} /> : look.text}
    </span>
  );
}
