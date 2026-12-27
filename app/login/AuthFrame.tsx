import Link from "next/link";
import type { ReactNode } from "react";
import BaconMark from "@/components/BaconMark";
import m from "@/components/marketing/Marketing.module.css";
import s from "./login.module.css";

// The frame around signing in, signing up and choosing a new password: the
// form, and on wide screens the same yolk field the landing page opens with.
// Phones get the form alone, so the keyboard never pushes it off screen.
export default function AuthFrame({ terms, children }: { terms?: boolean; children: ReactNode }) {
  return (
    <div className={s.page}>
      <main className={s.main}>
        <Link href="/welcome" className={s.brand} aria-label="Bacon home">
          <BaconMark size={32} />
          <span>Bacon</span>
        </Link>
        <div className={s.col}>{children}</div>
        <p className={s.legal}>
          {terms && <>By continuing you agree to the <Link href="/legal/terms">Terms</Link> and <Link href="/legal/privacy">Privacy Policy</Link>. </>}
          Bacon is a research tool, not investment advice.
        </p>
      </main>
      <aside className={`${m.yolk} ${s.aside}`}>
        <p className={s.big}>Wake up to the market, already read.</p>
        <p className={s.small}>
          One short page every day, before the US market opens: what mattered overnight, and three to five ideas, each with
          what would prove it wrong.
        </p>
      </aside>
    </div>
  );
}
