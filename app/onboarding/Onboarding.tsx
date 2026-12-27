"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Plus, X } from "lucide-react";
import BaconMark from "@/components/BaconMark";
import { AssetTile, Button, Callout, Switch } from "@/components/ui";
import { apiFetch, ApiError } from "@/lib/client/api";
import { CompanyMatches } from "@/components/CompanyMatches";
import { useCompanies } from "@/lib/client/companies";
import { namesLead, type Company } from "@/lib/companies";
import { shortName } from "@/lib/displayName";
import { SUGGESTED_THEMES } from "@/lib/lenses";
import { track } from "@/lib/track";
import { STARTERS, guessClass, savePicks, type Name, type Saved } from "./steps";
import s from "./onboarding.module.css";

// Three quick, skippable steps between a new account and its first brief: names
// to follow, themes to look in, then what to be told about. Each step saves when
// you leave it, so skipping a later one loses nothing.

/** What can really be switched on for this account, decided on the server. */
export interface Offers {
  /** Plan includes the daily check on whether an idea has gone wrong. */
  watch: boolean;
  /** Plan includes the morning email, and email can be sent. */
  email: boolean;
  /** A brief of their own every day, rather than the shared one. */
  personal: boolean;
}

type Notice = { tone: "warn" | "neg"; text: string } | null;

const NAMES = 0, THEMES = 1, DONE = 2;

const steps = (personal: boolean) => [
  { title: "What do you want to follow?", sub: `${personal ? "Your daily brief is written around these." : "You’ll see their prices and news in one place."} You can change them any time.` },
  { title: "Any big ideas you care about?", sub: personal ? "Bacon looks for opportunities inside them every night." : "On a paid plan, Bacon looks for opportunities inside them every night." },
  { title: "You’re set", sub: personal ? "Bacon writes you a new brief every day, around what you picked." : "There’s a new brief to read every day." },
];

export default function Onboarding({ next, offers }: { next: string; offers: Offers }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  // Once a cap is hit on a step, Continue moves on instead of retrying.
  const [capped, setCapped] = useState<[boolean, boolean]>([false, false]);

  const [themes, setThemes] = useState<string[]>([]);
  const [customTheme, setCustomTheme] = useState("");
  const savedThemes = useRef<Saved>(new Map());

  const [names, setNames] = useState<Name[]>([]);
  const [ticker, setTicker] = useState("");
  const [tickerErr, setTickerErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const savedNames = useRef<Saved>(new Map());

  const [watchOn, setWatchOn] = useState(true);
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
  const setCap = (i: 0 | 1, v: boolean) => setCapped((c) => (i === NAMES ? [v, c[1]] : [c[0], v]));
  /** A different set of picks deserves another try, and the last message was about the old one. */
  const changed = (i: 0 | 1) => { setCap(i, false); setNotice(null); };

  // ---- Themes ----
  const toggleTheme = (t: string) => { setThemes((xs) => (xs.includes(t) ? xs.filter((x) => x !== t) : [...xs, t])); changed(THEMES); };
  const addCustomTheme = (e?: FormEvent) => {
    e?.preventDefault();
    const t = customTheme.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!t) return;
    if (!themes.some((x) => x.toLowerCase() === t.toLowerCase())) setThemes((xs) => [...xs, t]);
    setCustomTheme("");
    changed(THEMES);
  };
  const customThemes = themes.filter((t) => !SUGGESTED_THEMES.includes(t));

  // ---- Names ----
  const toggleName = (n: Name) => { setNames((xs) => (xs.some((x) => x.sym === n.sym) ? xs.filter((x) => x.sym !== n.sym) : [...xs, n])); changed(NAMES); };
  const companies = useCompanies(ticker, step === NAMES);
  const pickName = (n: Name) => {
    setNames((xs) => (xs.some((x) => x.sym === n.sym) ? xs : [...xs, n]));
    setTicker("");
    setTickerErr(null);
    changed(NAMES);
  };
  const addCompany = (c: Company) => pickName({ sym: c.symbol, cls: "Equity / Stock", name: c.name });
  // Typed text is saved here and not on Continue: only the server knows whether
  // there is such a thing, and a misspelling is easiest to fix beside the field.
  const addTicker = async (e?: FormEvent) => {
    e?.preventDefault();
    const typed = ticker.trim();
    if (!typed || adding) return;
    const known = namesLead(companies, typed) ? companies[0] : companies.find((c) => c.symbol === typed.toUpperCase());
    if (known) { addCompany(known); return; }
    setAdding(true);
    try {
      const { item } = await postName(typed, guessClass(typed.toUpperCase()));
      savedNames.current.set(item.symbol, item.id);
      pickName({ sym: item.symbol, cls: item.asset_class, name: item.name || shortName(item.symbol, item.asset_class) });
    } catch (err) {
      setTickerErr(err instanceof ApiError && err.status === 409 ? "You already follow that one." : err instanceof Error ? err.message : "Couldn’t add that. Please try again.");
    } finally {
      setAdding(false);
    }
  };
  const typedNames = names.filter((n) => !STARTERS.some((x) => x.sym === n.sym));

  const saveThemes = async (picks: string[]) => settle(THEMES, await savePicks(picks, savedThemes.current, {
    key: themeKey,
    add: async (label) => (await apiFetch<{ theme: { id: string } }>("/api/themes", { body: { label }, paywall: false })).theme.id,
    remove: (id) => apiFetch("/api/themes", { method: "DELETE", body: { id } }),
  }), "themes");

  const saveNames = async (picks: Name[]) => settle(NAMES, await savePicks(picks, savedNames.current, {
    key: (n) => n.sym,
    add: async (n) => (await postName(n.sym, n.cls)).item.id,
    remove: (id) => apiFetch(`/api/watchlist/${id}`, { method: "DELETE" }),
  }), "names");

  function settle(i: 0 | 1, r: { limit: string | null; error: string | null }, what: string): boolean {
    if (r.error) { setNotice({ tone: "neg", text: r.error }); return false; }
    if (r.limit) {
      setCap(i, true);
      setNotice({ tone: "warn", text: `${r.limit} We added the ${what} that fit. You can carry on, or upgrade later for more.` });
      return false;
    }
    return true;
  }

  /** Continue saves the picks. Skip adds nothing, but what was saved and has since been unticked still goes. */
  async function leave(skipping: boolean) {
    if (busy) return;
    if (!skipping && ((step === NAMES && capped[NAMES]) || (step === THEMES && capped[THEMES]))) { go(step + 1); return; }
    setBusy(true);
    try {
      const ok = step === NAMES
        ? await saveNames(skipping ? names.filter((n) => savedNames.current.has(n.sym)) : names)
        : await saveThemes(skipping ? themes.filter((t) => savedThemes.current.has(themeKey(t))) : themes);
      if (ok || skipping) go(step + 1);
    } finally {
      setBusy(false);
    }
  }

  async function finish(save: boolean) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const prefs = { ...(offers.watch && { watch_enabled: watchOn }), ...(offers.email && { brief_email_enabled: emailOn }) };
      if (save && Object.keys(prefs).length) {
        try {
          await apiFetch("/api/settings", { method: "PATCH", body: prefs, paywall: false });
        } catch (e) {
          // The plan ended since this page loaded: there is nothing left to switch
          // on, and that is no reason to keep someone out of the app.
          if (!(e instanceof ApiError && e.isUpgrade)) {
            setNotice({ tone: "neg", text: e instanceof Error ? e.message : "Couldn't save that. Please try again." });
            setBusy(false);
            return;
          }
        }
      }
      // Marks setup done so the app stops offering it. Older servers answer
      // 400 for an unknown field; that's harmless, so it's ignored.
      await apiFetch("/api/settings", { method: "PATCH", body: { onboarded_at: true }, paywall: false }).catch(() => undefined);
      track("action", "onboarding", `themes:${savedThemes.current.size} names:${savedNames.current.size} watch:${save && offers.watch ? watchOn : "skip"} email:${save && offers.email ? emailOn : "skip"}`);
      // A full load, not a client transition: the app shell boots fresh with
      // the new watchlist and themes instead of a cache primed before them.
      window.location.assign(next);
    } catch {
      setBusy(false);
    }
  }

  const all = steps(offers.personal), meta = all[step];

  return (
    <div className={s.screen}>
      <header className={s.top}>
        <BaconMark size={30} />
        <p className={s.count}>Step {step + 1} of {all.length}</p>
        <button type="button" className={s.skip} onClick={() => void (step < DONE ? leave(true) : finish(false))} disabled={busy || adding}>Skip</button>
        <div className={s.progress} aria-hidden="true">
          {all.map((_, i) => <span key={i} data-state={i === step ? "now" : i < step ? "done" : undefined} />)}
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
                <Button type="submit" size="lg" loading={adding} disabled={!ticker.trim()}>Add</Button>
              </form>
              {tickerErr && <p id="ob-ticker-err" className={s.fieldError} role="alert">{tickerErr}</p>}

              <CompanyMatches matches={companies} typed={ticker} onPick={addCompany} />

              {typedNames.length > 0 && (
                <div className={s.picks} role="group" aria-label="Names you added">
                  {typedNames.map((n) => <Pick key={n.sym} on remove label={n.name} name={n} onClick={() => toggleName(n)} />)}
                </div>
              )}

              <h2 className={s.groupLabel}>Popular</h2>
              <div className={s.picks} role="group" aria-label="Widely followed names">
                {STARTERS.map((n) => (
                  <Pick key={n.sym} on={names.some((x) => x.sym === n.sym)} label={n.name} name={n} onClick={() => toggleName(n)} />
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
              {offers.watch && (
                <Setting
                  title="Tell me when an idea looks wrong" on={watchOn} onChange={setWatchOn}
                  body="Every idea says what would prove it wrong. Bacon checks every day and tells you on the Today page."
                />
              )}
              {offers.email && <Setting title="Email me my brief" on={emailOn} onChange={setEmailOn} body="In your inbox once it’s written, every day." />}
              <p className={s.aside}>
                {offers.watch || offers.email
                  ? "Included with Pro and Desk, and during your trial. You can change this any time in Account."
                  : "You can change what you follow any time in Watchlist."}
              </p>
            </div>
          )}
        </div>
      </main>

      <footer className={s.bar}>
        {/* Here, not after the list, so a tap on Continue is answered where the tap was. */}
        {notice && <div className={s.notice} role="status"><Callout tone={notice.tone}>{notice.text}</Callout></div>}
        <div className={s.barInner}>
          {step > 0 && <Button variant="ghost" size="lg" onClick={() => go(step - 1)} disabled={busy}>Back</Button>}
          <Button
            variant="primary" size="lg" className={s.primary} loading={busy} disabled={adding}
            onClick={() => void (step < DONE ? leave(false) : finish(true))}
          >
            {step < DONE ? "Continue" : "Open Bacon"}
          </Button>
        </div>
      </footer>
    </div>
  );
}

const themeKey = (t: string) => t.toLowerCase();

/** Follow one name. The answer has the listing the server settled on, and its name. */
const postName = (symbol: string, asset_class: string) =>
  apiFetch<{ item: { id: string; symbol: string; asset_class: string; name: string | null } }>("/api/watchlist", { body: { symbol, asset_class }, paywall: false });

function Setting({ title, body, on, onChange }: { title: string; body: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className={s.setting}>
      <div>
        <h2>{title}</h2>
        <p>{body}</p>
      </div>
      <Switch checked={on} onChange={onChange} label={title} />
    </div>
  );
}

/** One thing to follow: a tile that switches on and off. */
function Pick({ on, label, name, remove, onClick }: { on: boolean; label: string; name?: Name; remove?: boolean; onClick: () => void }) {
  const Icon = remove ? X : on ? Check : Plus;
  return (
    <button type="button" className={s.pick} aria-pressed={on} onClick={onClick}>
      {name && <AssetTile symbol={name.sym} cls={name.cls} name={label} size={42} />}
      <span className={s.pickName}>{label}</span>
      <Icon aria-hidden="true" />
    </button>
  );
}
