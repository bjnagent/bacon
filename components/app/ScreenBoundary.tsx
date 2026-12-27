"use client";

import { useEffect } from "react";
import { catchError, type ErrorInfo } from "next/error";
import { Button, EmptyState, PageHeader, Sheet, toast } from "@/components/ui";
import { isChunkError, reloadOnce } from "@/lib/client/chunks";
import { useOnline } from "./OfflineBanner";

interface Props {
  /** On show now: one failing out of sight must not reload the page. */
  active: boolean;
  /** What it covers is a sheet rather than a screen, so the message is one too. */
  sheet?: { title: string; onClose: () => void };
}

function Failed({ active, sheet, error, reset }: Props & Pick<ErrorInfo, "error" | "reset">) {
  const online = useOnline();
  const chunk = isChunkError(error);
  useEffect(() => { if (active && chunk && online) reloadOnce(); }, [active, chunk, online]);

  const [title, body] = !chunk
    ? ["Something went wrong", "Your data is safe. Try again, or carry on somewhere else in Bacon."]
    : online
      ? ["This didn’t load", "Bacon may have been updated since you opened it. Try again to get the latest."]
      : ["You’re offline", "This part of Bacon hasn’t loaded yet. It will when you’re back online."];
  const again = () => {
    if (!chunk) reset();
    else if (online) window.location.reload();
    else toast("Still offline");
  };
  const button = <Button variant="primary" onClick={again}>Try again</Button>;

  return sheet
    ? <Sheet open={active} onClose={sheet.onClose} title={sheet.title} initialFocus="sheet"><EmptyState title={title} body={body} actions={button} /></Sheet>
    : <div className="page" role="alert"><PageHeader title={title} subtitle={body} /><div>{button}</div></div>;
}

/** Keeps a failure inside the screen or sheet it happened in, so everything around it still works. */
export default catchError((props: Props, { error, reset }) => <Failed {...props} error={error} reset={reset} />);
