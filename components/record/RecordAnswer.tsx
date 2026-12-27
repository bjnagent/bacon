import { Move } from "@/components/ui/Price";
import { count, fmtAhead, listOf, nextSettleDate, TOO_FEW, type Average, type GradableCall, type RecordView } from "./recordModel";
import s from "./Record.module.css";

// The answer, first, as a sentence. The same words whether the number is good
// or bad: the score, what guessing would get, what the names did next to the
// market, and what isn't counted. Server-safe, so the public page renders it
// without shipping any script.

export function answerTitle(v: Pick<RecordView, "right" | "wrong" | "open" | "all">): string {
  const n = v.right + v.wrong;
  // One result is not a record, so the headline doesn't lead with how it went.
  if (n === 1) return v.open ? `1 call settled, ${v.open} still open` : "1 call settled so far";
  if (n > 1) return `${v.right} of ${n} calls went the right way`;
  return v.open ? `${count(v.open, "call")} open, none settled yet` : "No calls to score yet";
}

/** "14 repeats of an earlier call, 3 that name no single thing to price and 8 that only say watch or hold" */
export function leftOutText({ repeats, unpriceable, undirected }: RecordView["leftOut"]): string {
  return listOf([
    repeats ? count(repeats, "repeat of an earlier call", "repeats of an earlier call") : "",
    unpriceable ? `${unpriceable} that ${unpriceable === 1 ? "names" : "name"} no single thing to price` : "",
    undirected ? `${undirected} that only ${undirected === 1 ? "says" : "say"} watch or hold` : "",
  ].filter(Boolean));
}

/** "The names it said to buy moved +1.2% on average; the S&P 500 moved +3.0% over the same days." */
const Moved = ({ said, avg }: { said: string; avg: Average }) => (
  <>The {avg.count === 1 ? "one name" : "names"} it said to {said} moved <Move value={avg.calls} />{avg.count > 1 && " on average"}; the S&amp;P&nbsp;500 moved <Move value={avg.market} /> over the same days. </>
);

export function RecordAnswer<T extends GradableCall>({ view, today, eyebrow, id }: {
  view: RecordView<T>;
  today: string;
  /** Above the score, where the page has no title of its own. */
  eyebrow?: string;
  id?: string;
}) {
  const n = view.right + view.wrong;
  const left = leftOutText(view.leftOut);
  const next = nextSettleDate(view.all, today);
  const only = view.benched[0];
  // While few have settled, how the open ones are doing says more than the score,
  // and it is said as plainly: one early win must not hide seven losses in progress.
  const { priced, right: ahead } = view.soFar;
  const running = n > 0 && n < TOO_FEW && priced > 0;
  const uncounted = [
    left ? `Not counted: ${left}.` : "",
  ].filter(Boolean).join(" ");

  const parts = [
    { k: "right", n: view.right, label: "right" }, { k: "wrong", n: view.wrong, label: "wrong" }, { k: "open", n: view.open, label: "still open" },
  ].filter((x) => x.n > 0);

  return (
    <header className={s.answer}>
      {eyebrow && <p className={s.eyebrow}>{eyebrow}</p>}
      <h1 id={id} className={s.headline}>{answerTitle(view)}</h1>
      {n > 1 && (
        <div className={s.score}>
          <div className={s.bar} aria-hidden="true">
            {parts.map((x) => <span key={x.k} data-k={x.k} style={{ flexGrow: x.n }} />)}
          </div>
          <ul className={s.legend}>
            {parts.map((x) => <li key={x.k} data-k={x.k}><strong>{x.n}</strong> {x.label}</li>)}
          </ul>
        </div>
      )}
      <div className={s.context}>
        {n > 0 ? (
          <p className={s.lede}>
            {n > 1 && <>That&apos;s {Math.round((view.right / n) * 100)}%, and a coin flip gets about half. </>}
            {n > 1 && n < TOO_FEW && <>It&apos;s also too few calls to judge by. </>}
            {n === 1 && <>It went the {view.right ? "right" : "wrong"} way. </>}
            {n === 1 && only && <>The price moved <Move value={only.actualPct} />; the S&amp;P&nbsp;500 moved <Move value={only.benchPct} /> over the same days. </>}
            {n > 1 && view.average && <Moved said="buy" avg={view.average} />}
            {n > 1 && view.avoided && <Moved said="avoid or sell" avg={view.avoided} />}
            {running && <>Of the {count(priced, "open call", "open calls")}{priced < view.open ? " with a price" : ""}, {ahead || "none"} {ahead > 1 ? "are" : "is"} going the right way so far.</>}
          </p>
        ) : (
          <p className={s.lede}>
            {next ? <>The first settles {fmtAhead(next, today)}. </> : null}
            {view.soFar.priced > 0
              ? <>So far {view.soFar.right} of the {view.soFar.priced} with a price {view.soFar.right === 1 ? "is" : "are"} going the right way, and that can still change.</>
              : view.open > 0 ? <>Each call is first priced 30 days after it&apos;s made, then every night until it settles.</> : null}
          </p>
        )}
        {uncounted && <p className={s.fine}>{uncounted}</p>}
      </div>
    </header>
  );
}

export function RecordAnswerSkeleton({ eyebrow }: { eyebrow?: string }) {
  return (
    <div className={s.answer}>
      {eyebrow && <p className={s.eyebrow}>{eyebrow}</p>}
      <h1 className="sr-only">Track record</h1>
      <div className="ui-skel" style={{ height: 40, maxWidth: 620, borderRadius: 8 }} aria-hidden="true" />
      <div className="ui-skel" style={{ height: 16, maxWidth: 520, marginTop: 16 }} aria-hidden="true" />
      <div className="ui-skel" style={{ height: 16, maxWidth: 380, marginTop: 9 }} aria-hidden="true" />
    </div>
  );
}
