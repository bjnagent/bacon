"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import s from "../login.module.css";

// A plain form post, so it works before (or without) our JavaScript. The state
// only stops a second tap: the link works once, and the second would fail.
export default function ConfirmForm({ link, cta }: { link: Record<string, string>; cta: string }) {
  const [sent, setSent] = useState(false);
  return (
    <form className={s.form} method="post" action="/api/auth/confirm" onSubmit={() => setSent(true)}>
      {Object.entries(link).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <Button type="submit" variant="primary" size="lg" block loading={sent}>{cta}</Button>
    </form>
  );
}
