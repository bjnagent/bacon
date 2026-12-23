"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton, Sheet, Skeleton } from "@/components/ui";
import type { Idea, MarketClock, PriceSeries } from "@/lib/marketTypes";
import IdeaCard from "./IdeaCard";
import IdeaDetail, { IdeaActionsBar } from "./IdeaDetail";
import s from "./Ideas.module.css";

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
 * The ideas as cards. Tapping one opens it over the page (a sheet on a phone, a
 * panel from the right on a wide screen) and you can step through the rest from
 * there.
 */
export default function Ideas({ items, get, clock, selected, onSelect, actions, writing, tag }: {
  items: Idea[];
  get: (symbol: string | null) => PriceSeries | null;
  clock: MarketClock | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Without these the ideas can be read but not acted on (the example brief). */
  actions?: IdeaActions;
  writing?: boolean;
  /** Label every card (the example brief marks each one "Example"). */
  tag?: string;
}) {
  const at = items.findIndex((o) => o.id === selected);
  const chosen = writing ? undefined : items[at];
  // With an odd number of cards the first one takes the whole row, so the grid
  // never ends on a hole and the strongest idea gets the biggest picture.
  const leads = items.length % 2 === 1;
  return (
    <>
      <div className={s.grid} aria-live={writing ? "polite" : undefined} aria-busy={writing || undefined}>
        {items.map((o, i) => (
          <IdeaCard
            key={o.id} idea={o} series={get(o.symbol)} tag={tag} wide={leads && i === 0 && !writing}
            tracked={actions?.isTracked(o)}
            onSelect={writing ? undefined : () => onSelect(o.id)}
            onTrack={actions && !writing && o.symbol ? () => actions.onTrack(o) : undefined}
          />
        ))}
        {writing && Array.from({ length: Math.max(1, 3 - items.length) }, (_, i) => (
          <div key={i} className={`${s.card} ${s.ghost}`} aria-hidden="true"><Skeleton height={46} width={46} /><Skeleton height={90} /><Skeleton lines={2} /></div>
        ))}
      </div>

      <Sheet
        open={!!chosen} onClose={() => onSelect(null)} variant="side" full initialFocus="sheet" label={chosen?.name}
        title={(
          <span className={s.step}>
            <IconButton label="Previous idea" disabled={at <= 0} onClick={() => onSelect(items[at - 1].id)}><ChevronLeft /></IconButton>
            <span>{at + 1} of {items.length}</span>
            <IconButton label="Next idea" disabled={at >= items.length - 1} onClick={() => onSelect(items[at + 1].id)}><ChevronRight /></IconButton>
          </span>
        )}
        footer={chosen && actions ? <IdeaActionsBar idea={chosen} actions={actions} /> : undefined}
      >
        {chosen && <div key={chosen.id} ref={toTop}><IdeaDetail idea={chosen} series={get(chosen.symbol)} clock={clock} example={!!tag} /></div>}
      </Sheet>
    </>
  );
}
