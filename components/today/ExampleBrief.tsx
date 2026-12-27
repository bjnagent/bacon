"use client";

import { useEffect, useState } from "react";
import { Button, Section } from "@/components/ui";
import { track } from "@/lib/track";
import Ideas from "./Ideas";
import { SAMPLE_IDEAS } from "./sampleBrief";
import s from "./Today.module.css";

// Shown to an account with no brief at all, when there is no shared one to read
// either. `GET /api/brief` returns the latest brief with no date filter, so an
// empty response means "never had one", not "none today": a first-run surface,
// not something a returning reader meets.
//
// The example says so in its heading and on every card, because the one thing
// worse than a blank page on a financial product is a persuasive brief the
// reader thinks is theirs. The ideas carry no price, no call and no actions.

export function ExampleTop({ cost, onBuild }: { cost: string; onBuild: () => void }) {
  return (
    <section className={s.exampleTop} aria-label="Your first brief">
      <h1>Let’s write your first brief</h1>
      <p>Bacon reads the news, the markets and company filings, then picks the few ideas worth your time. It takes about a minute. {cost}</p>
      <Button variant="primary" size="lg" onClick={onBuild}>Write my brief</Button>
    </section>
  );
}

export function ExampleIdeas() {
  useEffect(() => { track("view", "sample-brief"); }, []);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <Section title="What you’ll get" sub="An example, with made-up companies.">
      <Ideas items={SAMPLE_IDEAS} get={() => null} clock={null} selected={selected} onSelect={setSelected} tag="Example" />
    </Section>
  );
}
