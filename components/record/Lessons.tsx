import { count, type Lesson } from "./recordModel";
import s from "./Record.module.css";

// The feedback half of the loop, in plain sentences: what the settled calls say
// about the kind of call Bacon gets right. Below the sample the memo needs, say
// how far along it is instead of drawing conclusions from noise.

export function Lessons({ items, settled, min }: { items: Lesson[]; settled: number; min: number }) {
  return (
    <section className="section" aria-labelledby="learned-title">
      <div>
        <h2 id="learned-title" className="section-title">What it has learned</h2>
        <p className="section-sub">Bacon reads its own results before every new brief.</p>
      </div>
      {items.length ? (
        <ul className={s.lessons}>
          {items.map((l) => <li key={l.key}><strong>{l.lead}</strong> <span>{l.evidence}</span></li>)}
        </ul>
      ) : (
        <p className={s.emptyList}>
          {settled < min
            ? `It takes ${min} settled calls before a pattern means anything. ${settled === 0 ? "None have" : count(settled, "has", "have")} settled so far.`
            : "Nothing stands out yet. It takes a few more calls of each kind to compare them."}
        </p>
      )}
    </section>
  );
}
