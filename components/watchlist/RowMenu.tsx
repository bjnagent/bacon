"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Ellipsis } from "lucide-react";
import s from "./RowMenu.module.css";

export interface MenuItem { id: string; label: string; hint?: string; icon: ReactNode; run: () => void; disabled?: boolean }

const ITEM_H = 50;

/**
 * Everything you can do to a row besides open it, behind one button. A real
 * menu: arrow keys move, Escape closes and returns focus, and a tap outside
 * only closes it (it never lands on the row underneath).
 */
export default function RowMenu({ label, items, disabled }: { label: string; items: MenuItem[]; disabled?: boolean }) {
  const [open, setOpen] = useState<"down" | "up" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = useCallback((refocus = true) => {
    setOpen(null);
    if (refocus) trigger.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")?.focus({ preventScroll: true });
  }, [open]);

  const show = () => {
    // Near the bottom of the screen it opens upwards, clear of the tab bar.
    const r = trigger.current?.getBoundingClientRect();
    const room = window.innerHeight - (r?.bottom ?? 0) - 84;
    setOpen(room < items.length * ITEM_H ? "up" : "down");
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); close(); return; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const all = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (at + step! + all.length) % all.length;
    all[to]?.focus({ preventScroll: true });
  };

  return (
    <div className={s.root}>
      <button
        ref={trigger} type="button" className={`ui-iconbtn ${s.trigger}`} disabled={disabled}
        aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!open} aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : show())}
      >
        <Ellipsis aria-hidden="true" />
      </button>
      {open && (
        <>
          <div className={s.shade} onClick={() => close()} aria-hidden="true" />
          <div ref={menu} id={id} role="menu" aria-label={label} className={s.menu} data-side={open} onKeyDown={onKeyDown}>
            {items.map((it) => (
              <button key={it.id} type="button" role="menuitem" tabIndex={-1} className={s.item} disabled={it.disabled} onClick={() => { close(); it.run(); }}>
                <span className={s.icon} aria-hidden="true">{it.icon}</span>
                <span className={s.text}>{it.label}{it.hint && <span className={s.hint}>{it.hint}</span>}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
