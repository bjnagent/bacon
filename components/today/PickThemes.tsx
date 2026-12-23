"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Chip, toast } from "@/components/ui";
import { SUGGESTED_THEMES } from "@/lib/lenses";
import { invalidate } from "@/lib/clientCache";
import { apiFetch, useApi } from "@/lib/client/api";
import { track } from "@/lib/track";
import s from "./Today.module.css";

const DISMISS_KEY = "bacon:themes-dismissed";

/**
 * One tap to make tomorrow's brief more yours. Only for someone who follows no
 * theme yet, and gone for good once closed.
 */
export default function PickThemes() {
  // Only rendered after the client has a brief, so there is no server markup to disagree with.
  const [closed, setClosed] = useState(() => { try { return localStorage.getItem(DISMISS_KEY) === "1"; } catch { return false; } });
  const [picked, setPicked] = useState<string[]>([]);
  const { data } = useApi<{ themes?: unknown[] }>(closed ? null : "/api/themes", 60_000);
  if (closed || !Array.isArray(data?.themes) || (data.themes.length > 0 && !picked.length)) return null;

  const close = () => {
    setClosed(true);
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch { /* a preference, best effort */ }
  };
  const add = async (label: string) => {
    if (picked.includes(label)) return;
    setPicked((p) => [...p, label]);
    track("action", "pick-theme", label);
    try { await apiFetch("/api/themes", { body: { label } }); invalidate("/api/themes"); }
    catch (e) { setPicked((p) => p.filter((x) => x !== label)); toast.error(e instanceof Error ? e.message : "That didn’t save. Try again."); }
  };
  return (
    <section className={s.themes} aria-labelledby="themes-title">
      <header style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <h2 id="themes-title">What are you into?</h2>
        <button type="button" className="ui-iconbtn" aria-label="Close" onClick={close} style={{ margin: "-9px -10px -9px 0" }}><X /></button>
      </header>
      <p>{picked.length ? "Got it. Tomorrow’s brief will look there first." : "Pick a few and tomorrow’s brief will look there first."}</p>
      <div>{SUGGESTED_THEMES.slice(0, 8).map((t) => <Chip key={t} pressed={picked.includes(t)} onClick={() => void add(t)}>{t}</Chip>)}</div>
    </section>
  );
}
