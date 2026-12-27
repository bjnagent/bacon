"use client";

import { Fragment, useState } from "react";
import { useApp } from "@/components/app/AppContext";
import type { Company } from "@/lib/companies";
import SearchBox from "./SearchBox";
import { STOCK } from "./name";
import s from "./Name.module.css";

/** Instead of the page, for something that isn't a name: another go at finding one. */
export default function NotFound({ symbol, near, active }: { symbol: string; near: Company[]; active: boolean }) {
  const app = useApp();
  const [query, setQuery] = useState("");
  const offer = near.slice(0, 3);
  return (
    <div className={s.lost}>
      <h1 className={s.title}>We can’t find that name</h1>
      <p>Nothing is listed as “{symbol}”. Try the company’s full name, or its ticker.</p>
      {offer.length > 0 && (
        <p>
          Did you mean{" "}
          {offer.map((c, i) => (
            <Fragment key={c.symbol}>
              {i > 0 && (i === offer.length - 1 ? " or " : ", ")}
              <button type="button" className={s.link} onClick={() => app.openName(c.symbol, STOCK)}>{c.name}</button>
            </Fragment>
          ))}?
        </p>
      )}
      <div className={s.lostSearch}><SearchBox query={query} onQuery={setQuery} active={active} /></div>
    </div>
  );
}
