"use client";

import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { Section } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { useApi } from "@/lib/client/api";
import { paths } from "@/lib/client/routes";
import { shortName } from "@/lib/displayName";
import { hasTicker } from "./brief";
import { fromRow, recencyLabel, type NewsRow } from "./news";
import { useNow } from "./useNow";
import s from "./Rail.module.css";

const SHOWN = 4;

/** The top few headlines. Renders nothing when there are none to show. */
export default function HeadlinesPeek() {
  const app = useApp();
  const now = useNow();
  const { data } = useApi<{ items?: NewsRow[] }>("/api/news", 60_000);
  const items = useMemo(() => (Array.isArray(data?.items) ? data!.items.slice(0, SHOWN).map(fromRow) : []), [data]);
  if (!items.length) return null;
  return (
    <Section title="Headlines" action={<button type="button" className="section-action" onClick={() => app.navigate(paths.news())}>See all<ChevronRight /></button>}>
      <div className={s.heads}>
        {items.map((n) => (
          <button key={n.key} type="button" className={s.news} onClick={() => (hasTicker(n) ? app.openName(n.ticker, n.cls) : app.navigate(paths.news()))}>
            <span className={s.head}>{n.head}</span>
            <span className={s.src}>{[n.source, recencyLabel(n.when, n.createdAt, now), hasTicker(n) ? n.company || shortName(n.ticker, n.cls) : ""].filter(Boolean).join(" · ")}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}
