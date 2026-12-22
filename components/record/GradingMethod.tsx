import type { ReactNode } from "react";
import s from "./Record.module.css";

// How grading works, in plain English. One source for the Record tab and the
// public page, so the two can never describe different rules. Every sentence
// describes what lib/calls, lib/recordStats and recordModel actually do: change the code,
// change this.

export function GradingMethod({ audience = "user" }: { audience?: "user" | "public" }) {
  const rules: { k: string; body: ReactNode }[] = [
    { k: "Written down first", body: "Every idea in a brief and every full analysis is saved with its date. After that day it can't be changed." },
    { k: "Priced later", body: "Thirty days on, and every night after, the latest close is compared with the close on the day of the call. On its end date the result is final." },
    { k: "Right or wrong", body: "A call to buy is right if the price rose. A call to avoid or sell is right if it fell. By how much doesn't matter, which is why the S&P 500 is shown beside it." },
    { k: "Not counted", body: "The same call made again within two weeks, a call that names no single thing to price, and watch or hold, which don't say which way. They're listed all the same." },
    audience === "public"
      ? { k: "Kept back", body: "A call appears here once it has been priced at 30 days. Newer ones are counted but not shown, because members get them first." }
      : { k: "Nothing hidden", body: "Filters change the list, never the score. The score uses every settled call that counts, whichever way it went." },
  ];
  return (
    <dl className={s.method}>
      {rules.map((r) => <div key={r.k}><dt>{r.k}</dt><dd>{r.body}</dd></div>)}
    </dl>
  );
}
