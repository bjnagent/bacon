"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Plus, X } from "lucide-react";
import BaconMark from "@/components/BaconMark";
import { Button, Callout, Switch } from "@/components/ui";
import { apiFetch } from "@/lib/client/api";
import { CompanyMatches } from "@/components/CompanyMatches";
import { useCompanies } from "@/lib/client/companies";
import { namesLead, type Company } from "@/lib/companies";
import { shortName, tickerTag } from "@/lib/displayName";
import { SUGGESTED_THEMES } from "@/lib/lenses";
import { track } from "@/lib/track";
import { STARTERS, guessClass, normaliseSymbol, saveEach, type Name } from "./steps";
import s from "./onboarding.module.css";

// Three quick, skippable steps between a new account and its first brief: names
// to follow, themes to look in, then the brief itself. Each step saves when you
// leave it, so skipping a later one loses nothing.

type Notice = { tone: "warn" | "neg"; text: string } | null;

const NAMES = 0, THEMES = 1, DONE = 2;

const STEPS = [
  { title: "Which names do you follow?", sub: "Your brief is written around them, and Bacon follows their news." },
  { title: "Any themes to watch?", sub: "Each night Bacon looks for ideas inside them, as well as across the wider market." },
  { title: "You’re set", sub: "Your first brief is next. After that, a new one is ready every morning." },
] as const;

export default function Onboarding({ next }: { next: string }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  // Once a cap is hit on a step, Continue moves on instead of retrying.
  const [capped, setCapped] = useState<[boolean, boolean]>([false, false]);

  const [themes, setThemes] = useState<string[]>([]);
  const [customTheme, setCustomTheme] = useState("");
  const savedThemes = useRef(new Set<string>());

  const [names, setNames] = useState<Name[]>([]);
  const [ticker, setTicker] = useState("");
  const [tickerErr, setTickerErr] = useState<string | null>(null);
  const savedNames = useRef(new Set<string>());

  const [emailOn, setEmailOn] = useState(true);

  // Move focus to the new step's heading so screen readers announce it and
  // keyboard users start at the top.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    headingRef.current?.focus();
  }, [step]);

  const go = (to: number) => { setNotice(null); setStep(to); window.scrollTo({ top: 0 }); };

  // ---- Themes ----
  const toggleTheme = (t: string) => setThemes((xs) => (xs.includes(t) ? xs.filter((x) => x !== t) : [...xs, t]));
  const addCustomTheme = (e?: FormEvent) => {
    e?.preventDefault();
    const t = customTheme.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!t) return;
    if (!themes.some((x) => x.toLowerCase() === t.toLowerCase())) setThemes((xs) => [...xs, t]);
    setCustomTheme("");
  };
  const customThemes = themes.filter((t) => !SUGGESTED_THEMES.includes(t));

  // ---- Names ----
  const toggleName = (n: Name) => setNames((xs) => (xs.some((x) => x.sym === n.sym) ? xs.filter((x) => x.sym !== n.sym) : [...xs, n]));
  const addTicker = (e?: FormEvent) => {
    e?.preventDefault();
    if (!ticker.trim()) return;
    if (namesLead(companies, ticker)) { addCompany(companies[0]); return; }
    const sym = normaliseSymbol(ticker);
    if (!sym) { setTickerErr("Use the ticker symbol, like AAPL, BRK.B or BTC-USD."); return; }
    if (!names.some((n) => n.sym === sym)) setNames((xs) => [...xs, { sym, cls: guessClass(sym) }]);
    setTicker("");
    setTickerErr(null);
  };
  const companies = useCompanies(ticker, step === NAMES);
  const addCompany = (c: Company) => {
    if (!names.some((n) => n.sym === c.symbol)) setNames((xs) => [...xs, { sym: c.symbol, cls: "Equity / Stock" }]);
    setTicker("");
    setTickerErr(null);
  };
  const typedNames = names.filter((n) => !STARTERS.some((x) => x.sym === n.sym));

  async function saveThemes(): Promise<boolean> {
    const todo = themes.filter((t) => !savedThemes.current.has(t.toLowerCase()));
    const r = await saveEach(todo, (label) => apiFetch("/api/themes", { body: { label }, paywall: false }), (t) => savedThemes.current.add(t.toLowerCase()));
    return settle(THEMES, r, "themes");
  }

  async function saveNames(): Promise<boolean> {
    const todo = names.filter((n) => !savedNames.current.has(n.sym));
    const r = await saveEach(todo, (n) => apiFetch("/api/watchlist", { body: { symbol: n.sym, asset_class: n.cls }, paywall: false }), (n) => savedNames.current.add(n.sym));
    return settle(NAMES, r, "names");
  }

  function settle(i: 0 | 1, r: { limit: string | null; error: string | null }, what: string): boolean {
    if (r.error) { setNotice({ tone: "neg", text: r.error }); return false; }
    if (r.limit) {
      setCapped((c) => (i === 0 ? [true, c[1]] : [c[0], true]));
      setNotice({ tone: "warn", text: `${r.limit} We added the ${what} that fit. You can carry on, or upgrade later for more.` });
      return false;
    }
    return true;
  }

  async function onContinue() {
    if (busy) return;
    if ((step === NAMES && capped[NAMES]) || (step === THEMES && capped[THEMES])) { go(step + 1); return; }
    setBusy(true);
    try {
      const ok = step === NAMES ? await saveNames() : await saveThemes();
      if (ok) go(step + 1);
    } finally {
      setBusy(false);
    }
  }

  async function finish(saveEmail: boolean) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      if (saveEmail) {
        try {
          await apiFetch("/api/settings", { method: "PATCH", body: { brief_email_enabled: emailOn }, paywall: false });
        } catch (e) {
          setNotice({ tone: "neg", text: e instanceof Error ? e.message : "Couldn't save that. Please try again." });
          setBusy(false);
          return;
        }
      }
      // Marks setup done so the app stops offering it. Older servers answer
      // 400 for an unknown field; that's harmless, so it's ignored.
      await apiFetch("/api/settings", { method: "PATCH", body: { onboarded_at: true }, paywall: false }).catch(() => undefined);
      track("action", "onboarding", `themes:${savedThemes.current.size} names:${savedNames.current.size} email:${saveEmail ? emailOn : "skip"}`);
      // A full load, not a client transition: the app shell boots fresh with
      // the new watchlist and themes instead of a cache primed before them.
      window.location.assign(next);
    } catch {
      setBusy(false);
    }
  }

  const skip = () => {
    if (step < DONE) go(step + 1);
    else void finish(false);
  };

  const meta = STEPS[step];

  return (
    <div className={s.screen}>
      <header className={s.top}>
        <BaconMark size={30} />
        <p className={s.count}>Step {step + 1} of {STEPS.length}</p>
        <button type="button" className={s.skip} onClick={skip} disabled={busy}>Skip</button>
        <div className={s.progress} aria-hidden="true">
          {STEPS.map((_, i) => <span key={i} data-state={i === step ? "now" : i < step ? "done" : undefined} />)}
        </div>
      </header>

      <main className={s.main}>
        <div key={step} className={s.step}>
          <h1 ref={headingRef} tabIndex={-1} className={s.title}>{meta.title}</h1>
          <p className={s.sub}>{meta.sub}</p>

          {step === NAMES && (
            <div className={s.body}>
              <form className={s.addRow} onSubmit={addTicker} noValidate>
                <label htmlFor="ob-ticker" className="sr-only">Company or ticker</label>
                <input
                  id="ob-ticker" className={`ui-input ${s.input}`} placeholder="Company or ticker"
                  value={ticker} onChange={(e) => { setTicker(e.target.value); setTickerErr(null); }} maxLength={40}
                  autoComplete="off" autoCapitalize="words" autoCorrect="off" spellCheck={false} enterKeyHint="done"
                  aria-invalid={tickerErr ? true : undefined} aria-describedby={tickerErr ? "ob-ticker-err" : undefined}
                />
                <Button type="submit" size="lg" disabled={!ticker.trim()}>Add</Button>
              </form>
              {tickerErr && <p id="ob-ticker-err" className={s.fieldError}>{tickerErr}</p>}

              <CompanyMatches matches={companies} typed={ticker} onPick={addCompany} />

              {typedNames.length > 0 && (
                <div className={s.picks} role="group" aria-label="Names you added">
                  {typedNames.map((n) => <Pick key={n.sym} on remove label={shortName(n.sym, n.cls)} onClick={() => toggleName(n)} />)}
                </div>
              )}

              <h2 className={s.groupLabel}>Or start with a few that many people follow</h2>
              <div className={s.picks} role="group" aria-label="Widely followed names">
                {STARTERS.map(({ name, ...n }) => (
                  <Pick key={n.sym} on={names.some((x) => x.sym === n.sym)} label={name} sym={tickerTag(n.sym, name)} onClick={() => toggleName(n)} />
                ))}
              </div>
              <p className={s.aside}>This is a starting list. Nothing on it is a recommendation.</p>
            </div>
          )}

          {step === THEMES && (
            <div className={s.body}>
              <div className={s.picks} data-long role="group" aria-label="Themes">
                {[...SUGGESTED_THEMES, ...customThemes].map((t) => (
                  <Pick key={t} on={themes.includes(t)} label={t} onClick={() => toggleTheme(t)} />
                ))}
              </div>
              <form className={s.addRow} onSubmit={addCustomTheme}>
                <label htmlFor="ob-theme" className="sr-only">Add your own theme</label>
                <input
                  id="ob-theme" className={`ui-input ${s.input}`} placeholder="Add your own"
                  value={customTheme} onChange={(e) => setCustomTheme(e.target.value)} maxLength={80}
                  autoComplete="off" enterKeyHint="done"
                />
                <Button type="submit" size="lg" disabled={!customTheme.trim()}>Add</Button>
              </form>
            </div>
          )}

          {step === DONE && (
            <div className={s.body}>
              <div className={s.setting}>
                <div>
                  <h2>Email it to me each morning</h2>
                  <p>Included with Pro and Desk, and during your trial.</p>
                </div>
                <Switch checked={emailOn} onChange={setEmailOn} label="Email me my brief each morning" />
              </div>
              <p className={s.aside}>
                On iPhone, the Bacon app can also alert you when an idea breaks or a price you set is reached. You can change
                any of this later in Account.
              </p>
            </div>
          )}

          {notice && <div className={s.notice} role="status"><Callout tone={notice.tone}>{notice.text}</Callout></div>}
        </div>
      </main>

      <footer className={s.bar}>
        <div className={s.barInner}>
          {step > 0 && <Button variant="ghost" size="lg" onClick={() => go(step - 1)} disabled={busy}>Back</Button>}
          <Button
            variant="primary" size="lg" className={s.primary} loading={busy}
            onClick={() => (step < DONE ? void onContinue() : void finish(true))}
          >
            {step < DONE ? "Continue" : "Open my brief"}
          </Button>
        </div>
      </footer>
    </div>
  );
}

/** One thing to follow: a ruled row that switches on and off. */
function Pick({ on, label, sym, remove, onClick }: { on: boolean; label: string; sym?: string; remove?: boolean; onClick: () => void }) {
  const Icon = remove ? X : on ? Check : Plus;
  return (
    <button type="button" className={s.pick} aria-pressed={on} onClick={onClick}>
      <span className={s.pickName}>{label}{sym && <> <span className="ui-ticker">{sym}</span></>}</span>
      <Icon aria-hidden="true" />
    </button>
  );
}
