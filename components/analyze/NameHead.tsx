"use client";

import { Bookmark, MessageCircle, Share } from "lucide-react";
import { asOfLabel, AssetTile, Button, DayMove, IconButton, PriceText, Skeleton } from "@/components/ui";
import type { MarketClock, PriceSeries } from "@/lib/marketTypes";
import { tagFor, type Alternative, type Identity } from "./name";
import s from "./Name.module.css";

/** Who this is, what it costs and when that price is from. */
export default function NameHead({ id, name, series, loading, clock, matched, tracked, onTrack, onAsk, onShare, onOther }: {
  id: Identity;
  /** A real name when anything knows one, else the symbol. */
  name: string;
  series: PriceSeries | null;
  loading: boolean;
  clock: MarketClock | null;
  /** What a typed company name turned out to be, once an analysis has looked. */
  matched: string | null;
  tracked: boolean;
  onTrack: () => void;
  onAsk: () => void;
  onShare: () => void;
  onOther: (o: Alternative) => void;
}) {
  const tick = tagFor(id, name);
  return (
    <header className={s.head}>
      <div className={s.who}>
        <AssetTile symbol={id.symbol} cls={id.cls} name={name} size={62} />
        <div className={s.id}>
          <h1 className={s.title}>{name}</h1>
          <p className={s.sub}>{[tick, id.word].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <div className={s.actions}>
        <Button variant={tracked ? "tonal" : "yolk"} icon={<Bookmark fill={tracked ? "currentColor" : "none"} />} aria-pressed={tracked} onClick={onTrack}>{tracked ? "Following" : "Follow"}</Button>
        <Button icon={<MessageCircle />} aria-label={`Ask Bacon about ${name}`} onClick={onAsk}>Ask</Button>
        <IconButton label="Share" onClick={onShare}><Share /></IconButton>
      </div>
      <div className={s.now}>
        {series ? (
          <p className={s.quote}>
            <PriceText series={series} className={s.price} />
            <DayMove series={series} className={s.move} />
            <span className={s.asof}>{asOfLabel(series, clock)}</span>
          </p>
        ) : loading ? (
          <div className={s.quote}><Skeleton height={38} width={210} /></div>
        ) : null}
        {matched && <p className={s.also}>Matched to {matched}.</p>}
        {id.other && (
          <p className={s.also}>
            {id.shown} is also {id.other.label}, the {id.other.cls === "Crypto" ? "coin" : id.other.word.toLowerCase()}.{" "}
            <button type="button" className={s.link} onClick={() => onOther(id.other!)}>Open {id.other.label}</button>
          </p>
        )}
      </div>
    </header>
  );
}
