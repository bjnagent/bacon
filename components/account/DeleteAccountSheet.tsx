"use client";

import { useId, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Button, Callout, Sheet } from "@/components/ui";
import { apiFetch } from "@/lib/client/api";
import { SUPPORT_EMAIL, supportMailto } from "./constants";
import { forgetPerson } from "@/lib/client/forget";
import { DELETE_WORD, deleteConfirmed } from "./validation";
import s from "./Account.module.css";

/**
 * Account deletion (App Store Guideline 5.1.1(v): an app with sign-up must let
 * people delete their account from inside it). Typing a word, not tapping a
 * second button, because this is the one action here that can't be undone.
 */
export default function DeleteAccountSheet({ open, onClose, appStoreSubscriber }: {
  open: boolean;
  onClose: () => void;
  /** Their plan is billed by Apple, which we cannot cancel for them. */
  appStoreSubscriber: boolean;
}) {
  const [stillBilled, setStillBilled] = useState(false);
  return (
    <Sheet open={open} onClose={stillBilled ? leave : onClose} title={stillBilled ? "Account deleted" : "Delete account"} initialFocus="sheet">
      {open && (stillBilled ? <StillBilled /> : <DeleteForm appStoreSubscriber={appStoreSubscriber} onStillBilled={() => setStillBilled(true)} />)}
    </Sheet>
  );
}

// A full navigation, not navigate() or the router: the session is gone, and
// every in-memory cache of this account's data must go with it.
function leave() {
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload is the point
  window.location.assign("/welcome?deleted=1");
}

function StillBilled() {
  return (
    <div className={s.form}>
      <Callout tone="warn" icon={<TriangleAlert />}>
        <strong>We couldn&apos;t cancel your subscription.</strong> Your account is gone, but you could still be charged. Email{" "}
        <a href={supportMailto("Cancel my subscription")}>{SUPPORT_EMAIL}</a> from the address you signed up with and we&apos;ll cancel it.
      </Callout>
      <Button size="lg" block onClick={leave}>Done</Button>
    </div>
  );
}

function DeleteForm({ appStoreSubscriber, onStillBilled }: { appStoreSubscriber: boolean; onStillBilled: () => void }) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ready = deleteConfirmed(typed);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setErr(null);
    try {
      // The route re-checks the typed word, so a stray DELETE can't erase an account.
      const { stillBilled } = await apiFetch<{ ok: true; stillBilled?: boolean }>("/api/account", { method: "DELETE", body: { confirm: DELETE_WORD }, paywall: false });
      forgetPerson();
      if (stillBilled) onStillBilled();
      else leave();
    } catch (error) {
      setBusy(false);
      setErr(error instanceof Error ? error.message : "Couldn't delete your account. Please try again.");
    }
  };

  return (
    <form className={s.form} onSubmit={submit} noValidate>
      <p className={s.sheetIntro}>This permanently erases your Bacon account. It can&apos;t be undone.</p>
      <ul className={s.erased}>
        <li>Your watchlist, themes and tracked voices</li>
        <li>Every brief, report and chat</li>
        <li>Your personal track record and settings</li>
        <li>Your sign-in. This email can sign up again as a new account</li>
      </ul>
      <Callout tone="warn" icon={<TriangleAlert />}>
        <strong>Do you use Sona, our other app?</strong> It shares this sign-in, so your Sona account goes too.
      </Callout>
      <Callout tone={appStoreSubscriber ? "warn" : "neutral"} icon={<TriangleAlert />}>
        {appStoreSubscriber
          ? <><strong>Your subscription is billed by Apple.</strong> Deleting your account doesn&apos;t cancel it. Do that in iOS Settings, under your name, then Subscriptions.</>
          : <>A subscription bought on the web is cancelled with your account. One bought in the iOS app is billed by Apple, so cancel it in iOS Settings, under your name, then Subscriptions.</>}
      </Callout>
      <div className="ui-field">
        <label className="ui-label" htmlFor={`${id}-confirm`}>Type {DELETE_WORD} to confirm</label>
        <input
          id={`${id}-confirm`} className="ui-input" value={typed} onChange={(e) => setTyped(e.target.value)}
          autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false}
        />
      </div>
      {err && <Callout tone="neg">{err}</Callout>}
      <Button type="submit" variant="danger" size="lg" block disabled={!ready} loading={busy}>Delete my account</Button>
    </form>
  );
}
