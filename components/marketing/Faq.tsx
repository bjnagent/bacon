import type { ReactNode } from "react";
import { IconChevronDown } from "./icons";
import s from "./Marketing.module.css";

export interface FaqEntry { q: string; a: ReactNode }

// Native disclosure widgets: keyboard and screen-reader support for free, find-
// in-page opens the matching answer (Chrome), and no JavaScript.
export function Faq({ title, items }: { title: string; items: FaqEntry[] }) {
  return (
    <section className={s.section} aria-labelledby="faq-title">
      <div className={`${s.container} ${s.split}`}>
        <h2 id="faq-title" className={s.h2}>{title}</h2>
        <div className={s.faq}>
          {items.map((it) => (
            <details key={it.q} className={s.faqItem}>
              <summary>
                <span>{it.q}</span>
                <IconChevronDown />
              </summary>
              <div className={s.faqBody}>{it.a}</div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
