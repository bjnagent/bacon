"use client";

import { useState } from "react";
import Ideas from "@/components/today/Ideas";
import { SAMPLE_IDEAS } from "@/components/today/sampleBrief";
import s from "./ProductPreview.module.css";

// What the landing page shows when there is no real past brief of the right age
// (see AgedBrief): Today's own idea cards, live, holding the example brief. The
// companies are generic on purpose (see components/today/sampleBrief), and there
// is no price, no chart and no call on them, because a made-up figure next to a
// made-up idea still reads as a claim.

export function ProductPreview() {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className={s.page}>
      <p className={s.tag}>An example, with made-up companies. Tap one.</p>
      <Ideas items={SAMPLE_IDEAS} get={() => null} clock={null} selected={selected} onSelect={setSelected} tag="Example" />
    </div>
  );
}
