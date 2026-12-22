"use client";

import { useCallback, useState } from "react";
import { useApp } from "@/components/app/AppContext";
import { paths } from "@/lib/client/routes";
import type { AnalysisListItem } from "@/lib/analysisStore";
import LookUp from "@/components/analyze/LookUp";
import NamePage from "@/components/analyze/NamePage";
import type { OpenRequest } from "@/components/analyze/useAnalysis";

// /analyze is the look-up field and what you've looked at; /analyze/SYM is the
// page for that name.
//
// Both stay mounted once visited. The name page is kept (hidden) while the member goes back
// to the list, so an analysis in progress keeps streaming and finishes into
// history instead of being thrown away. It's keyed by symbol: opening another
// name aborts the old run and starts clean.
//
// The symbol only follows the URL while this tab is on screen — the route is
// global, so on another tab `route.symbol` is empty, and treating that as
// "symbol changed" would abort a run the moment the member looked elsewhere.
export default function AnalyzeScreen({ active }: { active: boolean }) {
  const app = useApp();
  const routeSymbol = app.route.tab === "analyze" ? app.route.symbol ?? null : null;

  const [shown, setShown] = useState<string | null>(routeSymbol);
  const [last, setLast] = useState<string | null>(routeSymbol);
  // The look-up list is only built once it has been on screen: a link straight
  // to a name shouldn't also load prices for a page behind it.
  const [home, setHome] = useState(!routeSymbol);
  if (active && routeSymbol !== shown) {
    setShown(routeSymbol);
    if (routeSymbol) setLast(routeSymbol); else setHome(true);
  }

  const [open, setOpen] = useState<OpenRequest | null>(null);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const openItem = useCallback((it: AnalysisListItem) => {
    setOpen({ id: it.id, symbol: it.symbol, nonce: Date.now() });
    app.openName(it.symbol, it.asset_class);
  }, [app]);

  const back = useCallback(() => { app.navigate(paths.analyze()); window.scrollTo(0, 0); }, [app]);

  return (
    <>
      {home && (
        <div hidden={!!shown}>
          <LookUp active={active && !shown} version={version} onOpen={openItem} />
        </div>
      )}
      {last && (
        <div hidden={!shown}>
          <NamePage
            key={last}
            symbol={last}
            active={active && !!shown}
            open={open && open.symbol === last ? open : null}
            onBack={back}
            onChanged={bump}
          />
        </div>
      )}
    </>
  );
}
