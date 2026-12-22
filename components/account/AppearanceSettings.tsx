"use client";

import { useSyncExternalStore } from "react";
import { List, Row, Segmented } from "@/components/ui";
import { applyTheme, readTheme, serverTheme, subscribeTheme, type ThemePref } from "./theme";

const OPTIONS: { value: ThemePref; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export default function AppearanceSettings() {
  const pref = useSyncExternalStore(subscribeTheme, readTheme, serverTheme);
  return (
    <List>
      <Row
        stack
        title="Theme"
        sub="Saved on this device. System follows your phone or computer."
        trailing={<Segmented<ThemePref> label="Theme" value={pref} onChange={applyTheme} options={OPTIONS} />}
      />
    </List>
  );
}
