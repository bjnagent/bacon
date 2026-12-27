"use client";

import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { Button, Section } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { useApi } from "@/lib/client/api";
import { paths } from "@/lib/client/routes";
import { shortName } from "@/lib/displayName";
import { hasTicker } from "./brief";
import { fromRow, recencyLabel, type NewsRow } from "./news";
import { useNow } from "./useNow";
import s from "./Rail.module.css";

const SHOWN = 4;

/** The top few headlines, or the way to them: on a phone this is the only door to /news. */
export default function HeadlinesPeek() {
  const app = useApp();
  const now = useNow();
  const { data } = useApi<{ items?: NewsRow[] }>("/api/news", 60_000);
  const items = useMemo(() => (Array.isArray(data?.items) ? data!.items.slice(0, SHOWN).map(fromRow) : []), [data]);
  if (!data) return null;
  if (!items.length) {
    return (
      <Section title="Headlines">
        <div className={s.empty}>
          <p>Business news that could move a price, a line each, with a credit to who reported it. You have none yet.</p>
          <Button size="sm" variant="tonal" onClick={() => app.navigate(paths.news())}>Get some</Button>
        </div>
      </Section>
    );
  }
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
