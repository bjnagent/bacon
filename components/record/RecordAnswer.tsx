import { Move } from "@/components/ui/Price";
import { count, fmtDay, listOf, nextSettleDate, type GradableCall, type RecordView } from "./recordModel";
import s from "./Record.module.css";

// The answer, first, as a sentence. The same words whether the number is good
// or bad: the score, what guessing would get, what the names did next to the
// market, and what isn't counted. Server-safe, so the public page renders it
// without shipping any script.

/** Under this many settled calls the score says little either way, so say so. */
const TOO_FEW = 20;

export function answerTitle(v: Pick<RecordView, "right" | "wrong" | "open" | "all">): string {
  const n = v.right + v.wrong;
  if (n === 1) return `The first call to settle went the ${v.right ? "right" : "wrong"} way.`;
  if (n > 1) return `${v.right} of ${n} calls went the right way.`;
  return v.open ? `${count(v.open, "call")} open, none settled yet.` : "No calls to score yet.";
}

/** "14 repeats of an earlier call, 3 that name no single thing to price and 8 that only say watch or hold" */
export function leftOutText({ repeats, unpriceable, undirected }: RecordView["leftOut"]): string {
  return listOf([
    repeats ? count(repeats, "repeat of an earlier call", "repeats of an earlier call") : "",
    unpriceable ? `${unpriceable} that ${unpriceable === 1 ? "names" : "name"} no single thing to price` : "",
    undirected ? `${undirected} that only ${undirected === 1 ? "says" : "say"} watch or hold` : "",
  ].filter(Boolean));
}

export function RecordAnswer<T extends GradableCall>({ view, today, eyebrow, id }: {
  view: RecordView<T>;
  today: string;
  eyebrow: string;
  id?: string;
}) {
  const n = view.right + view.wrong;
  const left = leftOutText(view.leftOut);
  const next = nextSettleDate(view.all, today);
  const avg = view.average;
  const uncounted = [
    n > 0 && view.open > 0 ? `${count(view.open, "call is", "calls are")} still open.` : "",
    left ? `Not counted: ${left}.` : "",
  ].filter(Boolean).join(" ");

  return (
    <header className={s.answer}>
      <p className={s.eyebrow}>{eyebrow}</p>
      <h1 id={id} className={s.headline}>{answerTitle(view)}</h1>
      <div className={s.context}>
        {n > 0 ? (
          <p className={s.lede}>
            {n > 1 && <>That&apos;s {Math.round((view.right / n) * 100)}%, and a coin flip gets about half. </>}
            {n > 1 && n < TOO_FEW && <>It&apos;s also too few calls to judge by. </>}
            {avg && (view.benched.length === 1
              ? <>The price moved <Move value={avg.calls} />; the S&amp;P&nbsp;500 moved <Move value={avg.market} /> over the same days.</>
              : <>The names it called moved <Move value={avg.calls} /> on average; the S&amp;P&nbsp;500 moved <Move value={avg.market} /> over the same days.</>)}
          </p>
        ) : (
          <p className={s.lede}>
            {next ? <>The first settles {fmtDay(next)}. </> : null}
            {view.soFar.priced > 0
              ? <>So far {view.soFar.right} of the {view.soFar.priced} old enough to price {view.soFar.right === 1 ? "is" : "are"} going the right way, and that can still change.</>
              : view.open > 0 ? <>Each call is first priced 30 days after it&apos;s made, then every night until it settles.</> : null}
          </p>
        )}
        {uncounted && <p className={s.fine}>{uncounted}</p>}
      </div>
    </header>
  );
}

export function RecordAnswerSkeleton({ eyebrow }: { eyebrow: string }) {
  return (
    <div className={s.answer}>
      <p className={s.eyebrow}>{eyebrow}</p>
      <h1 className="sr-only">Track record</h1>
      <div className="ui-skel" style={{ height: 40, maxWidth: 620, borderRadius: 8 }} aria-hidden="true" />
      <div className="ui-skel" style={{ height: 16, maxWidth: 520, marginTop: 16 }} aria-hidden="true" />
      <div className="ui-skel" style={{ height: 16, maxWidth: 380, marginTop: 9 }} aria-hidden="true" />
    </div>
  );
}
