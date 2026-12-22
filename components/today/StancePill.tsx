import { ArrowDownRight, ArrowUpRight, Eye } from "lucide-react";
import { stance } from "./brief";
import s from "./Ideas.module.css";

const ICON = { up: ArrowUpRight, down: ArrowDownRight, wait: Eye };

/** The call in one word. The arrow says which way; the colour doesn't, because red and green belong to prices. */
export function StancePill({ verb, large }: { verb: string; large?: boolean }) {
  if (!verb) return null;
  const way = stance(verb), Icon = ICON[way];
  return <span className={s.pill} data-way={way} data-large={large || undefined}><Icon aria-hidden="true" />{verb}</span>;
}
