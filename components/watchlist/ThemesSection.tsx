"use client";

import { useRef, useState, type FormEvent } from "react";
import { Check, CircleAlert, Plus } from "lucide-react";
import { Button, Callout, Chip, Section, Skeleton, toast } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { apiFetch, ApiError, type ApiState } from "@/lib/client/api";
import { invalidate } from "@/lib/clientCache";
import { openPaywall } from "@/lib/client/paywall";
import { paths } from "@/lib/client/routes";
import { SUGGESTED_THEMES } from "@/lib/lenses";
import { PLANS, PLAN_ORDER, type PlanId } from "@/lib/plans";
import type { ThemeRow } from "@/lib/types";
import { useEvent } from "./useEvent";
import s from "./Watchlist.module.css";

export interface SettingsData { settings?: { scout_interval_minutes?: number; last_sweep_at?: string | null; voices?: string | null } }

const splitVoices = (v: string | null | undefined) => (v || "").split(",").map((x) => x.trim()).filter(Boolean);

/**
 * Themes steer what the nightly run looks for. A chip that is on is followed:
 * tapping it turns it off, and the suggestions beside them turn on the same
 * way. Voices (public commentators the run checks as one signal among many)
 * are summarised underneath and edited in Account.
 */
export default function ThemesSection({ themesApi, settingsApi }: {
  themesApi: ApiState<{ themes?: ThemeRow[] }>;
  settingsApi: ApiState<SettingsData>;
}) {
  const app = useApp();
  const [input, setInput] = useState("");

  const themes = themesApi.data?.themes ?? [];
  const me = app.me;
  const unmetered = !me || me.plan.source === "operator" || me.plan.source === "fallback";
  const max = unmetered ? null : me.themesMax;
  const plan: PlanId = me?.plan.plan ?? "free";
  const atCap = max != null && themes.length >= max;
  const steers = app.can("personal_brief") ? "What the nightly run looks for" : "What Pro looks for each night";
  const suggestions = SUGGESTED_THEMES.filter((t) => !themes.some((x) => x.label.toLowerCase() === t.toLowerCase()));

  const upgrade = () => openPaywall({
    reason: "limit", plan,
    suggested: PLAN_ORDER.find((p) => PLAN_ORDER.indexOf(p) > PLAN_ORDER.indexOf(plan) && PLANS[p].themesMax > PLANS[plan].themesMax) ?? null,
    error: `You’re following ${themes.length} of ${max ?? themes.length} themes on ${PLANS[plan].name}.`,
  });

  // Themes still being saved, by their temporary id, each ending in the saved row.
  const saving = useRef(new Map<string, Promise<ThemeRow | null>>());

  const addTheme = async (raw: string) => {
    const label = raw.trim().slice(0, 80);
    if (!label) return;
    if (themes.some((t) => t.label.toLowerCase() === label.toLowerCase())) { toast.info(`You already follow “${label}”`); return; }
    if (atCap) { upgrade(); return; }
    const tmp: ThemeRow = { id: `tmp-${label}`, label, created_at: new Date().toISOString() };
    themesApi.setData((d) => ({ themes: [...(d?.themes ?? []), tmp] }));
    const post = apiFetch<{ theme?: ThemeRow }>("/api/themes", { body: { label } });
    saving.current.set(tmp.id, post.then((r) => r.theme ?? null, () => null));
    try {
      const { theme } = await post;
      themesApi.setData((d) => ({ themes: (d?.themes ?? []).map((t) => (t.id === tmp.id && theme ? theme : t)) }));
      invalidate("/api/themes");
    } catch (err) {
      themesApi.setData((d) => ({ themes: (d?.themes ?? []).filter((t) => t.id !== tmp.id) }));
      if (err instanceof ApiError && err.status === 409) { void themesApi.refresh(); return; }
      if (!(err instanceof ApiError && err.isUpgrade)) toast.error(err instanceof Error ? err.message : "Couldn’t add that theme. Try again.");
    } finally {
      saving.current.delete(tmp.id);
    }
  };

  // The Undo action runs seconds later, so it must use the current list.
  const addThemeNow = useEvent((label: string) => addTheme(label));

  const removeTheme = async (chip: ThemeRow) => {
    themesApi.setData((d) => ({ themes: (d?.themes ?? []).filter((x) => x.id !== chip.id) }));
    // Still being saved, so the server has no row to remove yet.
    const pending = saving.current.get(chip.id);
    const t = pending ? await pending : chip;
    if (!t) return;
    try {
      await apiFetch("/api/themes", { method: "DELETE", body: { id: t.id } });
      invalidate("/api/themes");
      toast(`Stopped following “${t.label}”`, { action: { label: "Undo", run: () => void addThemeNow(t.label) } });
    } catch (err) {
      themesApi.setData((d) => ({ themes: [...(d?.themes ?? []), t] }));
      toast.error(err instanceof Error ? err.message : "Couldn’t remove that theme. Try again.");
    }
  };

  const voices = splitVoices(settingsApi.data?.settings?.voices);
  const loading = themesApi.loading && !themesApi.data;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!input.trim()) return;
    void addTheme(input);
    setInput("");
  };

  return (
    <Section title="Themes" sub={max != null && themesApi.data ? `${steers}. ${themes.length} of ${max} used.` : steers}>
      {loading ? (
        <div className={s.ruled}><Skeleton height={36} width="80%" /></div>
      ) : themesApi.error && !themesApi.data ? (
        <Callout tone="neg" icon={<CircleAlert />}>
          <strong>Couldn’t load your themes.</strong> {themesApi.error.message}
          <div className={s.calloutActions}><Button size="sm" onClick={() => void themesApi.refresh()}>Try again</Button></div>
        </Callout>
      ) : (
        <div className={s.ruled}>
          {themes.length > 0 && (
            <div className={s.chips} role="group" aria-label="Themes you follow">
              {themes.map((t) => <Chip key={t.id} pressed icon={<Check aria-hidden="true" />} onClick={() => void removeTheme(t)}>{t.label}</Chip>)}
            </div>
          )}
          {atCap ? (
            <p className={s.sentence}>That’s all {max} on {PLANS[plan].name}. Turn one off to swap it, or <button type="button" className={s.inline} onClick={upgrade}>see plans with more</button></p>
          ) : (
            <>
              <form className={s.addRow} onSubmit={submit}>
                <input
                  className="ui-input" placeholder="Add a theme, like grid storage" aria-label="Add a theme" maxLength={80} enterKeyHint="done"
                  value={input} onChange={(e) => setInput(e.target.value)}
                />
                <Button type="submit" disabled={!input.trim()}>Add</Button>
              </form>
              {suggestions.length > 0 && (
                <p className={s.suggest}>
                  <span>{themes.length ? "You might also like" : "Popular"}</span>
                  {suggestions.slice(0, themes.length ? 4 : 6).map((t) => <button key={t} type="button" aria-label={`Follow ${t}`} onClick={() => void addTheme(t)}><Plus aria-hidden="true" />{t}</button>)}
                </p>
              )}
            </>
          )}
        </div>
      )}

      {/* One editor for voices, in Account; here they are a summary and a way in. */}
      <button type="button" className={s.voices} onClick={() => app.navigate(paths.account("voices"))}>
        <span>
          <strong>Voices you follow</strong>
          <span>{voices.length ? `${voices.slice(0, 2).join(", ")}${voices.length > 2 ? ` and ${voices.length - 2} more` : ""}` : "Public analysts the nightly run checks. None yet."}</span>
        </span>
        <span className="section-action">{voices.length ? "Edit" : "Add"}</span>
      </button>
    </Section>
  );
}
