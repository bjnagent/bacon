"use client";

import { Fragment, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { Sunrise, Bookmark, Search, Trophy, CircleUser, MessageCircle } from "lucide-react";
import BaconMark from "@/components/BaconMark";
import type { PaletteAction } from "@/components/CommandPalette";
import PaywallSheet from "@/components/billing/PaywallSheet";
import TodayScreen from "@/components/screens/TodayScreen";
import { Button, PageHeader, Toaster, toast, SkeletonCard } from "@/components/ui";
import { AppCtx, type AppApi, type AnalyzeRequest, type MeState, type WatchItem } from "./AppContext";
import OfflineBanner from "./OfflineBanner";
import NativeBridge from "./NativeBridge";
import ScreenBoundary from "./ScreenBoundary";
import TrialNote from "./TrialNote";
import { isAppPath, pageTitle, parsePath, paths, screenName, TABS, type TabId } from "@/lib/client/routes";
import { apiFetch, ApiError } from "@/lib/client/api";
import { openPaywall } from "@/lib/client/paywall";
import { changeUrl } from "@/lib/client/sheets";
import { STALE_MS, onRefreshStale, refreshStale } from "@/lib/client/stale";
import { cachedJson, invalidate, peekJson } from "@/lib/clientCache";
import type { DailyBriefResponse } from "@/lib/marketTypes";
import { briefContext, deriveContext, type ChatContext } from "@/lib/chatContext";
import { splitSymCls, mapClass } from "@/lib/lenses";
import { mergeWatchlist, sameInstrument } from "@/lib/client/tracked";
import { shortName } from "@/lib/displayName";
import { track } from "@/lib/track";
import { haptic, hideSplash } from "@/lib/native";
import type { Feature, Meter } from "@/lib/plans";
import s from "./AppShell.module.css";

// Code-split: only the screen you land on (and Today, the default) is in the
// first download; the others follow once that is on screen, then mount when
// first opened and stay mounted. Chat loads on first use.
const screenFallback = () => <div className="page" aria-busy="true"><SkeletonCard lines={4} /><SkeletonCard lines={3} /></div>;
// `soon` keeps each loader so it can be run early. It has to be the same one: the
// same import() written out twice is built, and downloaded, as two copies.
const loaders: (() => Promise<unknown>)[] = [];
const soon = <T,>(load: () => Promise<T>) => { loaders.push(load); return load; };
const WatchlistScreen = dynamic(soon(() => import("@/components/screens/WatchlistScreen")), { loading: screenFallback });
const AnalyzeScreen = dynamic(soon(() => import("@/components/screens/AnalyzeScreen")), { loading: screenFallback });
const RecordScreen = dynamic(soon(() => import("@/components/screens/RecordScreen")), { loading: screenFallback });
const AccountScreen = dynamic(soon(() => import("@/components/screens/AccountScreen")), { loading: screenFallback });
const CommandPalette = dynamic(soon(() => import("@/components/CommandPalette")));
const ChatSheet = dynamic(() => import("@/components/chat/ChatSheet"));

const TAB_ICON: Record<TabId, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  today: Sunrise,
  watchlist: Bookmark,
  analyze: Search,
  record: Trophy,
  account: CircleUser,
};

/** Account isn't a place you visit daily: it sits behind your initial instead. */
const MAIN_TABS = TABS.filter((t) => t.id !== "account");

function PlanPill({ me, onUpgrade }: { me: MeState | null; onUpgrade: () => void }) {
  if (!me) return null;
  const { plan } = me;
  if (plan.source === "operator" || plan.source === "fallback") return null;
  if (plan.source === "trial" && me.trialDaysLeft != null) {
    const days = me.trialDaysLeft;
    return (
      <button type="button" className="app-plancard" onClick={onUpgrade}>
        <strong>{days === 0 ? "Last day of your trial" : `${days} day${days === 1 ? "" : "s"} left on your trial`}</strong>
        {me.billingOpen ? "Keep your own brief and alerts" : "Then you’re on Free"}
      </button>
    );
  }
  if (plan.plan === "free") {
    return (
      <button type="button" className="app-plancard" onClick={onUpgrade}>
        <strong>Get your own brief</strong>
        Built around the names you track
      </button>
    );
  }
  return null;
}

export default function AppShell({ email, isAdmin }: { email: string; isAdmin: boolean }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const route = useMemo(() => parsePath(pathname), [pathname]);
  // Null at an address that is no screen of ours, which the shell says in place of one.
  const tab = isAppPath(pathname) ? route.tab : null;
  const onBrief = tab === "today" && route.sub !== "news";
  useEffect(() => { document.title = pageTitle(pathname); }, [pathname]);

  // ---- navigation -------------------------------------------------------
  const [chatOpen, setChatOpen] = useState(false);
  const navigate = useCallback((path: string, opts?: { replace?: boolean }) => {
    if (typeof window === "undefined") return;
    // Chat would cover the screen just asked for (search opens over it).
    setChatOpen(false);
    changeUrl(path, opts?.replace);
  }, []);

  // Keep visited tabs mounted; restore each tab's own scroll position.
  const [visited, setVisited] = useState<Set<TabId>>(() => new Set(tab ? [tab] : []));
  const scrollByTab = useRef<Partial<Record<TabId, number>>>({});
  const prevTab = useRef(tab);
  useLayoutEffect(() => {
    if (prevTab.current === tab) return;
    prevTab.current = tab;
    setVisited((v) => (!tab || v.has(tab) ? v : new Set(v).add(tab)));
    window.scrollTo(0, (tab && scrollByTab.current[tab]) ?? 0);
  }, [tab]);

  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => {
      setScrolled(window.scrollY > 36);
      // Between an address change and the next screen being drawn, the page is
      // moved for the new screen while the old one is still up. Not its place.
      const here = prevTab.current;
      if (here && parsePath(window.location.pathname).tab === here) scrollByTab.current[here] = window.scrollY;
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  const lastPathByTab = useRef<Partial<Record<TabId, string>>>({});
  useEffect(() => { if (tab) lastPathByTab.current[tab] = pathname; }, [tab, pathname]);

  const goTab = useCallback((id: TabId) => {
    const target = TABS.find((t) => t.id === id)!;
    if (id === tab) {
      // iOS convention: tapping the current tab returns to its top / root.
      haptic("light");
      if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "smooth" });
      else if (pathname !== target.path) navigate(target.path);
      return;
    }
    haptic("selection");
    // Return to where the user left that tab (e.g. /analyze/NVDA), not its root.
    navigate(lastPathByTab.current[id] ?? target.path);
  }, [tab, pathname, navigate]);

  // ---- account / plan ---------------------------------------------------
  const [me, setMe] = useState<MeState | null>(null);
  const loadMe = useCallback(async (maxAge: number) => {
    // cachedJson doesn't throw on an error status, so check the shape: an
    // `{ error }` body must never become `me`.
    try { const d = await cachedJson<MeState>("/api/me", maxAge); if (d && "plan" in d) setMe(d); } catch { /* keep last */ }
  }, []);
  const refreshMe = useCallback(async () => {
    invalidate("/api/me");
    await loadMe(60_000);
  }, [loadMe]);
  useEffect(() => {
    let live = true;
    cachedJson<MeState>("/api/me", 60_000).then((d) => { if (live && d && "plan" in d) setMe(d); }).catch(() => {});
    return () => { live = false; };
  }, []);
  // A completed checkout returns here with ?upgraded=1 — refresh the plan and say so.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("upgraded")) {
      setTimeout(() => void refreshMe(), 0);
      toast("You’re upgraded. Your new allowances are ready.");
      sp.delete("upgraded");
      const q = sp.toString();
      window.history.replaceState(null, "", window.location.pathname + (q ? `?${q}` : ""));
    }
  }, [refreshMe]);

  // New accounts that never went through onboarding (e.g. a magic-link sign-up
  // lands straight here) get sent there once. Only during the reverse trial —
  // accounts that predate onboarding are left alone — and at most once per
  // device, so a settings write that fails can never trap anyone in a loop.
  useEffect(() => {
    if (me?.plan.source !== "trial") return;
    let seen = false;
    try { seen = localStorage.getItem("bacon-onboarding-offered") === "1"; } catch { /* storage blocked */ }
    if (seen) return;
    let live = true;
    cachedJson<{ settings?: { onboarded_at?: string | null } }>("/api/settings", 60_000).then((d) => {
      if (!live || !d?.settings || d.settings.onboarded_at) return;
      try { localStorage.setItem("bacon-onboarding-offered", "1"); } catch { /* storage blocked: still fine, the server flag ends it */ }
      router.replace("/onboarding");
    }).catch(() => {});
    return () => { live = false; };
  }, [me, router]);

  const can = useCallback((f: Feature) => !me || me.features.includes(f) || me.plan.source === "operator" || me.plan.source === "fallback", [me]);
  const remaining = useCallback((m: Meter) => {
    if (!me || me.plan.source === "operator" || me.plan.source === "fallback") return null;
    return Math.max(0, (me.limits[m] ?? 0) - (me.plan.usage[m] ?? 0));
  }, [me]);

  // ---- watchlist (shared by every screen that can "Track") ---------------
  const [watchlist, setWatchlist] = useState<WatchItem[]>([]);
  const [watchlistLoaded, setWatchlistLoaded] = useState(false);
  const [watchlistError, setWatchlistError] = useState(false);
  // Mutations read the CURRENT list through this ref: a caller holding an older
  // closure (an Undo toast, a sheet) must not decide "already tracked" from a
  // stale copy.
  const watchlistRef = useRef<WatchItem[]>([]);
  useEffect(() => { watchlistRef.current = watchlist; }, [watchlist]);
  // `asked` is the list as it was when the request left: what changed here since
  // then is newer than the answer.
  const applyWatchlist = useCallback((d: { items?: WatchItem[] } | null, asked: WatchItem[]) => {
    const { items } = d ?? {};
    if (Array.isArray(items)) { setWatchlist((now) => mergeWatchlist(items, now, asked)); setWatchlistError(false); }
    else setWatchlistError(true);
  }, []);
  const refreshWatchlist = useCallback(async () => {
    invalidate("/api/watchlist");
    const asked = watchlistRef.current;
    try { applyWatchlist(await cachedJson<{ items?: WatchItem[] }>("/api/watchlist", 30_000), asked); }
    catch { setWatchlistError(true); }
    finally { setWatchlistLoaded(true); }
  }, [applyWatchlist]);
  useEffect(() => {
    let live = true;
    cachedJson<{ items?: WatchItem[] }>("/api/watchlist", 30_000)
      .then((d) => { if (live) applyWatchlist(d, []); })
      .catch(() => { if (live) setWatchlistError(true); })
      .finally(() => { if (live) setWatchlistLoaded(true); });
    return () => { live = false; };
  }, [applyWatchlist]);
  // By instrument, not by spelling: someone tracking HG is already tracking the
  // brief's HG=F, and shouldn't be offered it again.
  const isTracked = useCallback((s: string, cls?: string) => watchlist.some((w) => sameInstrument(w, s, cls)), [watchlist]);
  // Follows still being saved, by their temporary id, each ending in the saved row.
  const saving = useRef(new Map<string, Promise<WatchItem | null>>());
  const trackSymbol = useCallback(async (symbol: string, assetClass?: string) => {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return false;
    if (watchlistRef.current.some((w) => sameInstrument(w, sym, assetClass))) return true;
    const optimistic: WatchItem = { id: `tmp-${sym}`, symbol: sym, asset_class: mapClass(assetClass) };
    setWatchlist((w) => [...w, optimistic]);
    let saved: (item: WatchItem | null) => void = () => {};
    saving.current.set(optimistic.id, new Promise((resolve) => { saved = resolve; }));
    let item: WatchItem | null = null;
    try {
      const d = await apiFetch<{ item?: WatchItem }>("/api/watchlist", { body: { symbol: sym, asset_class: mapClass(assetClass) } });
      item = d.item ?? null;
      // A list that landed first may already hold the saved row.
      setWatchlist((w) => (item && w.some((x) => x.id === item!.id)
        ? w.filter((x) => x.id !== optimistic.id)
        : w.map((x) => (x.id === optimistic.id && item ? item : x))));
      invalidate("/api/watchlist");
      track("action", "track", sym);
      toast(`Following ${d.item?.name || shortName(d.item?.symbol ?? sym, assetClass)}`, { action: { label: "View", run: () => navigate(paths.watchlist()) } });
      return true;
    } catch (err) {
      setWatchlist((w) => w.filter((x) => x.id !== optimistic.id));
      // Already followed, perhaps under another spelling: the server's row is the real one.
      if (err instanceof ApiError && err.status === 409) { void refreshWatchlist(); return true; }
      if (!(err instanceof ApiError && err.isUpgrade)) toast.error(err instanceof Error ? err.message : "That didn’t save. Try again.");
      return false;
    } finally {
      saving.current.delete(optimistic.id);
      saved(item);
    }
  }, [navigate, refreshWatchlist]);
  const untrackSymbol = useCallback(async (symbol: string, cls?: string) => {
    let item = watchlistRef.current.find((w) => sameInstrument(w, symbol, cls));
    if (!item) return true;
    // Still being saved, so the server has no row to remove yet.
    const pending = saving.current.get(item.id);
    if (pending) {
      const row = await pending;
      if (!row) return false;
      item = row;
    }
    const gone = item;
    setWatchlist((w) => w.filter((x) => x.id !== gone.id));
    try {
      await apiFetch(`/api/watchlist/${gone.id}`, { method: "DELETE" });
      invalidate("/api/watchlist");
      return true;
    } catch {
      setWatchlist((w) => [...w, gone]);
      toast.error("That wasn’t removed. Try again.");
      return false;
    }
  }, []);

  // ---- coming back to the app --------------------------------------------
  // It stays open for days on a phone. Screens refresh themselves on this signal
  // (useApi, useSeries); the plan and the watchlist are the shell's own. A phone
  // is often back on screen before it is back online, so both count.
  useEffect(() => onRefreshStale(() => {
    void loadMe(STALE_MS);
    const asked = watchlistRef.current;
    cachedJson<{ items?: WatchItem[] }>("/api/watchlist", STALE_MS).then((d) => { if (d?.items) applyWatchlist(d, asked); }).catch(() => {});
  }), [loadMe, applyWatchlist]);
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === "visible") refreshStale(); };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", onShow);
    return () => { document.removeEventListener("visibilitychange", onShow); window.removeEventListener("online", onShow); };
  }, []);

  // ---- analyze / chat / search -----------------------------------------
  const [analyzeRequest, setAnalyzeRequest] = useState<AnalyzeRequest | null>(null);
  // A name's back link returns to the screen it was opened from. One name opened
  // from another keeps the first one's.
  const [nameFrom, setNameFrom] = useState<AppApi["nameFrom"]>(null);
  const goToName = useCallback((asset: string) => {
    if (route.tab !== "analyze") setNameFrom({ label: screenName(route), path: pathname });
    else if (!route.symbol) setNameFrom(null);
    navigate(paths.analyze(asset));
  }, [navigate, route, pathname]);
  const openAnalyze = useCallback((t: { asset: string; cls?: string; run?: boolean }) => {
    const asset = t.asset.trim();
    if (!asset) return;
    track("action", "analyze", asset.slice(0, 120));
    setAnalyzeRequest({ asset, cls: mapClass(t.cls), run: t.run ?? true, nonce: Date.now() });
    goToName(asset);
  }, [goToName]);

  // Every ticker in the app leads to the same place: the name's own page, with
  // its price, what Bacon has said about it and any saved analysis. Opening it
  // costs nothing; running a new analysis is a separate, deliberate button.
  const openName = useCallback((symbol: string, assetClass?: string) => {
    const asset = symbol.trim();
    if (!asset) return;
    track("action", "open-name", asset.slice(0, 80));
    setAnalyzeRequest({ asset, cls: mapClass(assetClass), run: false, nonce: Date.now() });
    goToName(asset);
    scrollByTab.current.analyze = 0;
    window.scrollTo(0, 0);
  }, [goToName]);

  // Mounted from first open onwards (so a conversation survives closing).
  const [chatUsed, setChatUsed] = useState(false);
  const [chatContext, setChatContext] = useState<ChatContext | null>(null);
  const openChat = useCallback((ctx?: ChatContext | null) => {
    track("action", "discuss", ctx?.asset ?? undefined);
    if (ctx) setChatContext(ctx);
    else {
      const view = route.tab === "analyze" ? "analyze" : route.tab === "today" && route.sub === "news" ? "news" : route.tab === "watchlist" ? "radar" : "general";
      setChatContext(view === "general" ? briefContext(peekJson<DailyBriefResponse>("/api/brief")?.brief) : deriveContext(view, route.symbol ? { asset: route.symbol } : null, watchlist.map((w) => ({ asset: w.symbol }))));
    }
    setChatUsed(true);
    setChatOpen(true);
  }, [route, watchlist]);
  const closeChat = useCallback(() => setChatOpen(false), []);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchUsed, setSearchUsed] = useState(false);

  const openSearch = useCallback(() => { setSearchUsed(true); setSearchOpen(true); }, []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  // Once the first screen is up, fetch the rest: a tab then opens at once, and with
  // no connection, and letters typed after the first ⌘K aren't lost to a download.
  // One that fails is dealt with when it's opened.
  useEffect(() => {
    const load = () => loaders.forEach((l) => l().catch(() => {}));
    // Safari has no requestIdleCallback.
    if (!("requestIdleCallback" in window)) { const id = setTimeout(load, 2000); return () => clearTimeout(id); }
    const id = requestIdleCallback(load, { timeout: 5000 });
    return () => cancelIdleCallback(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) { e.preventDefault(); openSearch(); return; }
      const t = e.target as HTMLElement;
      const typing = /^(input|textarea|select)$/i.test(t.tagName || "") || t.isContentEditable;
      if (!typing && e.key === "/") { e.preventDefault(); openSearch(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openSearch]);

  // ---- lifecycle ---------------------------------------------------------
  useEffect(() => { hideSplash(); }, []);
  useEffect(() => { if (tab) track("view", tab === "today" ? (route.sub === "news" ? "news" : "today") : tab === "watchlist" ? (route.sub === "property" ? "property" : "watchlist") : tab); }, [tab, route.sub]);

  const api: AppApi = {
    route, navigate, openName, nameFrom, openAnalyze, analyzeRequest, openChat, openSearch,
    email, isAdmin, me, refreshMe, can, remaining,
    watchlist, watchlistLoaded, watchlistError, refreshWatchlist, isTracked, trackSymbol, untrackSymbol,
  };

  const paletteActions: PaletteAction[] = [
    { id: "today", label: "Today's brief", hint: "Today", run: () => navigate(paths.today()) },
    { id: "news", label: "Headlines", hint: "Today", run: () => navigate(paths.news()) },
    { id: "watchlist", label: "Watchlist", hint: "Watchlist", run: () => navigate(paths.watchlist()) },
    { id: "property", label: "Property tracker", hint: "Watchlist", run: () => navigate(paths.property()) },
    { id: "analyze", label: "Search", hint: "Search", run: () => navigate(paths.analyze()) },
    { id: "record", label: "Record", hint: "Track record", run: () => navigate(paths.record()) },
    { id: "discuss", label: "Ask Bacon", hint: "Chat", run: () => openChat() },
    { id: "plans", label: "Plans & pricing", hint: "Account", run: () => openPaywall({ reason: "browse" }) },
    { id: "account", label: "Account & settings", hint: "Account", run: () => navigate(paths.account()) },
  ];

  const pane = (id: TabId, node: React.ReactNode) =>
    visited.has(id) || id === tab ? (
      <div key={id} className="app-pane" hidden={id !== tab}><ScreenBoundary active={id === tab}>{node}</ScreenBoundary></div>
    ) : null;

  const upgrade = () => openPaywall({ reason: "browse" });

  return (
    <AppCtx.Provider value={api}>
      <div className="app">
        {/* Focus moves without the address changing: here that is what picks the screen. */}
        <a href="#main" className={s.skip} onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
        <aside className="app-sidebar">
          <Link className="app-brand" href="/" onClick={(e) => { e.preventDefault(); goTab("today"); }}>
            <BaconMark size={34} />
            <span className="app-brand-name">Bacon</span>
          </Link>
          <nav aria-label="Primary">
            {MAIN_TABS.map((t) => {
              const Icon = TAB_ICON[t.id];
              return (
                <button key={t.id} type="button" className="app-navitem" aria-current={tab === t.id ? "page" : undefined} onClick={() => goTab(t.id)}>
                  <Icon size={21} strokeWidth={tab === t.id ? 2.4 : 2} />{t.label}
                </button>
              );
            })}
          </nav>
          <button type="button" className="app-ask" onClick={() => openChat()}><MessageCircle aria-hidden="true" />Ask Bacon</button>
          <div className="app-sidebar-spacer" />
          <PlanPill me={me} onUpgrade={upgrade} />
          <button type="button" className="app-navitem" aria-current={tab === "account" ? "page" : undefined} onClick={() => goTab("account")}>
            <CircleUser size={21} strokeWidth={tab === "account" ? 2.4 : 2} />Account
          </button>
          <div className="app-sidebar-foot">Research, not advice. Check before you act.</div>
        </aside>

        <div className="app-main">
          <header className={`app-topbar${scrolled ? " is-scrolled" : ""}${onBrief ? " is-lead" : ""}`}>
            {onBrief
              ? <div className="app-topbar-brand"><BaconMark size={30} />Bacon</div>
              : null}
            <div className="app-topbar-title" data-quiet={!scrolled || onBrief || undefined} aria-hidden={!scrolled}>
              {tab && !onBrief ? screenName(route) : ""}
            </div>
            <div className="app-topbar-side">
              <button type="button" className="app-meb" aria-label="Account" aria-current={tab === "account" ? "page" : undefined} onClick={() => goTab("account")}><span className="app-me">{email.trim().charAt(0) || "B"}</span></button>
            </div>
          </header>

          <OfflineBanner />
          {me && onBrief && <TrialNote key={me.plan.source} me={me} onOpen={() => navigate(paths.account("plan"))} />}
          <main className={`app-content ${s.main}`} id="main" tabIndex={-1}>
            {!tab && (
              <div className="page">
                <PageHeader title="Page not found" subtitle="There’s nothing at this address. It may have moved, or the link is incomplete." />
                <div><Button variant="primary" onClick={() => navigate(paths.today())}>Go to Today</Button></div>
              </div>
            )}
            {pane("today", <TodayScreen active={tab === "today"} />)}
            {pane("watchlist", <WatchlistScreen active={tab === "watchlist"} />)}
            {pane("analyze", <AnalyzeScreen active={tab === "analyze"} />)}
            {pane("record", <RecordScreen active={tab === "record"} />)}
            {pane("account", <AccountScreen active={tab === "account"} />)}
          </main>
        </div>

        <nav className="app-tabbar" aria-label="Primary">
          {MAIN_TABS.map((t, i) => {
            const Icon = TAB_ICON[t.id];
            return (
              <Fragment key={t.id}>
                {i === 2 && (
                  <button type="button" className="app-tab app-tab-ask" onClick={() => openChat()}>
                    <span className="app-tab-yolk" aria-hidden="true"><MessageCircle strokeWidth={2.3} /></span>
                    <span>Ask</span>
                  </button>
                )}
                <button type="button" className="app-tab" aria-current={tab === t.id ? "page" : undefined} onClick={() => goTab(t.id)}>
                  <Icon strokeWidth={tab === t.id ? 2.2 : 1.9} />
                  <span>{t.label}</span>
                </button>
              </Fragment>
            );
          })}
        </nav>

        {/* Their own Suspense: without one, the first open hides the whole app while
            the code loads, and the button that was pressed loses focus for good. */}
        {searchUsed && (
          <ScreenBoundary active={searchOpen} sheet={{ title: "Search", onClose: closeSearch }}>
            <Suspense fallback={null}>
              <CommandPalette
                open={searchOpen}
                onClose={closeSearch}
                actions={paletteActions}
                onOpenName={(q) => { const { sym, cls } = splitSymCls(q); openName(sym, cls); }}
              />
            </Suspense>
          </ScreenBoundary>
        )}
        {chatUsed && (
          <ScreenBoundary active={chatOpen} sheet={{ title: "Ask Bacon", onClose: closeChat }}>
            <Suspense fallback={null}><ChatSheet open={chatOpen} context={chatContext} onClose={closeChat} /></Suspense>
          </ScreenBoundary>
        )}
        <PaywallSheet />
        <Toaster />
        <NativeBridge />
      </div>
    </AppCtx.Provider>
  );
}
