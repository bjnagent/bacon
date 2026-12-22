"use client";

import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Sheet, Skeleton } from "@/components/ui";
import { useMedia } from "@/components/analyze/useMedia";
import type { Idea, MarketClock, PriceSeries } from "@/lib/marketTypes";
import IdeaRow from "./IdeaRow";
import IdeaDetail from "./IdeaDetail";
import s from "./Ideas.module.css";

/** Wide enough for the list and the reading pane side by side. */
export const SPLIT = "(min-width: 1080px)";

export interface IdeaActions {
  onOpen: (o: Idea) => void;
  onTrack: (o: Idea) => void;
  onAsk: (o: Idea) => void;
  onShare: (o: Idea) => void;
  isTracked: (o: Idea) => boolean;
}

/** Stepping to the next idea starts it from its top, not where the last one was left. */
const toTop = (el: HTMLDivElement | null) => { if (el?.parentElement) el.parentElement.scrollTop = 0; };

/**
 * The ideas: a list you can scan, and one you can read. On a wide screen both
 * are visible, like mail; on a phone the idea opens over the list and you can
 * step through all of them without going back.
 *
 * `selected` is the id the reader chose. Wide screens fall back to the first
 * idea so the reading pane is never empty; phones open nothing until asked.
 */
export default function Ideas({ items, get, clock, selected, onSelect, actions, inert, writing, tag, below }: {
  items: Idea[];
  get: (symbol: string | null) => PriceSeries | null;
  clock: MarketClock | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  actions?: IdeaActions;
  inert?: boolean;
  writing?: boolean;
  /** Label every row (the example brief marks each one "Example"). */
  tag?: string;
  /** Follows the list: under it on a phone, beside the reading pane when wide. */
  below?: ReactNode;
}) {
  const split = useMedia(SPLIT);
  // While writing, follow the idea being written.
  const chosen = items.find((o) => o.id === selected) ?? (writing ? items[items.length - 1] : split ? items[0] : undefined);
  const at = chosen ? items.indexOf(chosen) : -1;
  const open = !split && !writing && !!selected && !!chosen;

  const detail = (o: Idea) => (
    <IdeaDetail
      key={o.id} idea={o} series={get(o.symbol)} clock={clock} inert={inert || writing}
      tracked={actions?.isTracked(o) ?? false}
      onOpen={() => actions?.onOpen(o)} onTrack={() => actions?.onTrack(o)}
      onAsk={() => actions?.onAsk(o)} onShare={() => actions?.onShare(o)}
    />
  );

  return (
    <div className={s.split} data-split={split || undefined}>
      <div className={s.list}>
        <div aria-live={writing ? "polite" : undefined} aria-busy={writing || undefined}>
          {items.map((o) => (
            <IdeaRow key={o.id} idea={o} series={get(o.symbol)} tag={tag} selected={split && o.id === chosen?.id} onSelect={writing ? undefined : () => onSelect(o.id)} />
          ))}
          {writing && Array.from({ length: Math.max(1, 3 - items.length) }, (_, i) => (
            <div key={i} className={s.row} aria-hidden="true"><span className={s.what}><Skeleton lines={2} /></span></div>
          ))}
        </div>
        {below && <div className={s.below}>{below}</div>}
      </div>

      {split && chosen && <div className={s.pane}>{detail(chosen)}</div>}

      <Sheet
        open={open} onClose={() => onSelect(null)} full initialFocus="sheet"
        title={chosen ? `Idea ${at + 1} of ${items.length}` : ""}
        footer={items.length > 1 ? (
          <div className={s.step}>
            <Button size="sm" variant="tonal" icon={<ChevronLeft />} disabled={at <= 0} onClick={() => onSelect(items[at - 1].id)}>Previous</Button>
            <Button size="sm" variant="tonal" disabled={at < 0 || at >= items.length - 1} onClick={() => onSelect(items[at + 1].id)}>Next<ChevronRight /></Button>
          </div>
        ) : undefined}
      >
        {open && chosen ? <div key={chosen.id} ref={toTop}>{detail(chosen)}</div> : null}
      </Sheet>
    </div>
  );
}
