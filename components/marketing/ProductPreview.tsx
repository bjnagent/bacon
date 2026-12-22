"use client";

import { useState } from "react";
import IdeaRow from "@/components/today/IdeaRow";
import IdeaDetail from "@/components/today/IdeaDetail";
import { SAMPLE_IDEAS } from "@/components/today/sampleBrief";
import s from "./ProductPreview.module.css";

// The hero's picture is the product: Today's own rows and reading pane, live,
// showing the example brief. The companies are generic on purpose (see
// components/today/sampleBrief), and there is no price, no chart and no call
// on them, because a made-up figure next to a made-up idea still reads as a
// claim.
//
// Not `Ideas` itself: that decides between a side pane and a sheet once it has
// measured the window, which would move the page after it first paints. Here
// CSS does it, and all three ideas share one cell so choosing another never
// changes the height.

const HEADLINE = "Everyone is watching the chip makers. Today’s ideas are in transformers, gas ships and chemicals.";
const READ = "Most of last night’s moves were noise. In three places, more than one thing changed at once, and none of them led the headlines.";

export function ProductPreview() {
  const [selected, setSelected] = useState(SAMPLE_IDEAS[0].id);
  return (
    <div className={s.page}>
      <p className={s.tag}>Example brief, with made-up companies</p>
      <h2 className={s.headline}>{HEADLINE}</h2>
      <p className={s.read}>{READ}</p>
      <div className={s.split}>
        <div className={s.list}>
          {SAMPLE_IDEAS.map((o) => (
            <IdeaRow key={o.id} idea={o} series={null} tag="Example" selected={o.id === selected} onSelect={() => setSelected(o.id)} />
          ))}
        </div>
        <div className={s.pane}>
          {SAMPLE_IDEAS.map((o) => (
            <div key={o.id} className={s.detail} data-on={o.id === selected || undefined}>
              <IdeaDetail idea={o} series={null} clock={null} tracked={false} inert />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
