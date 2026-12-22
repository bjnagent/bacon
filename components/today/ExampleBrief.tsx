"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Section } from "@/components/ui";
import { track } from "@/lib/track";
import Ideas from "./Ideas";
import { SAMPLE_IDEAS } from "./sampleBrief";
import s from "./Today.module.css";

// Shown to an account with no brief at all. `GET /api/brief` returns the latest
// brief with no date filter, so an empty response means "never had one", not
// "none today" — a first-run surface, not something a returning reader meets.
//
// The example is marked in the block above it, on the section and on every
// idea ("Example" where a real one says New), because the one thing worse than
// a blank page on a financial product is a persuasive brief the reader thinks
// is theirs. The ideas carry no price, no call and no actions.
export default function ExampleBrief({ onBuild }: { onBuild: () => void }) {
  useEffect(() => { track("view", "sample-brief"); }, []);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <section className={s.example} aria-label="Example brief">
      <div className={s.exampleTop}>
        <h1>Your first brief takes about a minute to write</h1>
        <p>
          Bacon reads the movers, the filings and the macro data, and writes up only the places where more than one
          signal agrees. Each idea names what would confirm it and what would kill it. Then it keeps score.
        </p>
        {/* No busy state: building unmounts this in favour of the streaming view. */}
        <Button variant="primary" size="lg" onClick={onBuild}>Write my first brief</Button>
      </div>
      <Section title="What you’ll get" sub="An example with made-up companies" action={<Badge tone="outline">Example, not your data</Badge>}>
        <Ideas items={SAMPLE_IDEAS} get={() => null} clock={null} selected={selected} onSelect={setSelected} inert tag="Example" />
      </Section>
    </section>
  );
}
