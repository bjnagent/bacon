// Morning-brief email delivery (server-only), via Resend's plain HTTP API.
// Opt-in per user (settings.brief_email_enabled) AND a plan with `email_brief`
// — the crons check both. Silently disabled when RESEND_API_KEY or BRIEF_EMAIL_FROM is unset so the
// sweep never fails on email.
//
// Every value interpolated into the HTML is model-written (names, theses, kill
// reasons from web search), so it is escaped: text from the open web must not
// be able to add markup — a link, an image, a fake "sign in" button — to a
// message sent under our name. Sends are bounded in time: the sweep awaits
// them inside a worker slot.

import { shortName, tickerTag } from "./displayName";
import { closeAt, formatMove, formatPrice, movePct, type DailyBrief, type Idea, type PriceSeries } from "./marketTypes";

const KEY = process.env.RESEND_API_KEY;
const FROM = process.env.BRIEF_EMAIL_FROM;
const SEND_TIMEOUT_MS = 10_000;

/** Both are needed: without an address of our own, Resend delivers to nobody but the account's owner. */
export function emailEnabled(): boolean {
  return !!KEY && !!FROM;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** HTML-escape untrusted text. */
export function esc(v: unknown): string {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
}

export interface Email { subject: string; html: string; text: string }

/** Prices for the ideas in the email, keyed by Idea.symbol. */
export type PriceMap = Record<string, PriceSeries>;

function siteUrl(): string | null {
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
  return /^https?:\/\//.test(site) ? site : null;
}

async function send(to: string, mail: Email): Promise<boolean> {
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [to], subject: mail.subject, html: mail.html, text: mail.text }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ---------- the frame ----------
// Inline styles and tables because that is what mail clients keep. The palette
// is app/globals.css, light; these are the only copies outside the app.

const C = { ink: "#15191C", ink2: "#475157", ink3: "#5E6A71", line: "#E5E9EB", plate: "#F2F4F5", yolk: "#FFCB2E", pos: "#08774D", neg: "#C62B28" };
const FONT = "font-family:Figtree,-apple-system,'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif";
const p = (style: string, html: string) => `<p style="margin:0;${FONT};${style}">${html}</p>`;
const link = (href: string, label: string) => `<a href="${esc(href)}" style="color:${C.ink3};text-decoration:underline">${label}</a>`;

/** Subject lines come from model text: one line, no control characters, a sane length. */
function subjectLine(t: string): string {
  const s = t.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return s.length > 110 ? `${s.slice(0, 107).trimEnd()}...` : s;
}

function frame({ preview, date, title, lead, body, cta, path }: {
  preview: string; date: string; title: string; lead: string; body: string; cta: string; path: string;
}): string {
  const site = siteUrl();
  const button = site ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:24px"><tr><td style="background:${C.ink};border-radius:10px">
      <a href="${esc(site + path)}" style="display:inline-block;padding:13px 22px;${FONT};font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none">${esc(cta)}</a></td></tr></table>` : "";
  const settings = site ? ` ${link(`${site}/account`, "Change or stop these emails")}.` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#FFFFFF">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFFFF"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
  <tr><td style="background:${C.yolk};padding:26px 24px 28px">
    ${p(`font-size:14px;font-weight:700;color:${C.ink}`, `Bacon &nbsp;<span style="font-weight:400">${esc(date)}</span>`)}
    <h1 style="margin:12px 0 0;${FONT};font-size:29px;line-height:1.12;font-weight:800;letter-spacing:-0.5px;color:${C.ink}">${esc(title)}</h1>
    ${lead ? p(`margin-top:12px;font-size:16px;line-height:1.5;color:${C.ink}`, esc(lead)) : ""}
  </td></tr>
  <tr><td style="padding:22px 24px 34px">
    ${body}
    ${button}
    ${p(`margin-top:28px;font-size:12.5px;line-height:1.55;color:${C.ink3}`, `Research, not investment advice. Check anything that matters before you act on it.${settings}`)}
  </td></tr>
</table></td></tr></table></body></html>`;
}

// ---------- the morning brief ----------

interface Quote { price: string; move: string; pct: number; since: boolean }

/** The price line: since it was flagged for a standing idea, the last session for a new one. */
function quoteOf(idea: Idea, prices: PriceMap): Quote | null {
  const s = idea.symbol ? prices[idea.symbol] : undefined;
  if (!s) return null;
  const from = idea.status === "new" ? null : closeAt(s.points, idea.firstFlagged);
  const since = from && from.d < s.points[s.points.length - 1].d ? movePct(from.c, s.last) : null;
  const pct = since ?? s.changePct;
  if (pct == null) return null;
  return { price: formatPrice(s.last, s.unit, s.decimals), move: formatMove(pct), pct, since: since != null };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function changesLine(brief: DailyBrief): string {
  const c = brief.changes;
  if (!c) return "";
  const parts: string[] = [];
  for (const k of c.killed.slice(0, 2)) parts.push(`${shortName(k.symbol ?? k.ticker)} looks wrong now.`);
  const n = [c.newCount ? plural(c.newCount, "new idea") : "", c.standingCount ? `${c.standingCount} still standing` : ""].filter(Boolean).join(", ");
  if (n) parts.push(`${n}.`);
  if (c.dropped.length) parts.push(`Dropped ${c.dropped.slice(0, 3).map((d) => d.name || d.ticker).join(", ")}.`);
  return parts.join(" ");
}

export function briefEmail(brief: DailyBrief, dateLabel: string, prices: PriceMap = {}): Email {
  const title = brief.headline || "Today’s brief";
  const changes = changesLine(brief);
  const names = brief.items.map((o) => o.name || o.ticker).join(", ");

  const rows = brief.items.map((o) => {
    const q = quoteOf(o, prices);
    const price = q ? `<td align="right" valign="top" style="padding:16px 0 0 14px;white-space:nowrap;${FONT};font-size:15px;font-weight:700;color:${C.ink}">${esc(q.price)}<br>
      <span style="font-size:14px;color:${q.pct < 0 ? C.neg : C.pos}">${esc(q.move)}</span>${q.since ? `<span style="font-size:12.5px;font-weight:400;color:${C.ink3}"> since flagged</span>` : ""}</td>` : "";
    return `<tr><td valign="top" style="padding:16px 0 0">
      ${p(`font-size:17px;font-weight:700;color:${C.ink}`, `${esc(o.name || o.ticker)}${tickerTag(o.ticker, o.name) ? ` <span style="font-weight:400;color:${C.ink3}">${esc(tickerTag(o.ticker, o.name))}</span>` : ""}`)}
      </td>${price}</tr>
      <tr><td colspan="2" style="padding:5px 0 16px;border-bottom:1px solid ${C.line}">
      ${p(`font-size:15px;line-height:1.5;color:${C.ink}`, `${o.verb ? `<strong>${esc(o.verb)}.</strong> ` : ""}${esc(o.thesis)}`)}
      ${o.kill ? p(`margin-top:6px;font-size:14px;line-height:1.5;color:${C.ink2}`, `Wrong if: ${esc(o.kill)}`) : ""}
      </td></tr>`;
  }).join("");

  const html = frame({
    preview: [changes, names].filter(Boolean).join(" "), date: dateLabel, title, lead: brief.read ?? "", cta: "Open today’s brief", path: "/",
    body: `${changes ? p(`font-size:15px;line-height:1.5;color:${C.ink2}`, esc(changes)) : ""}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:${changes ? 14 : 0}px;border-top:2px solid ${C.ink}">${rows}</table>`,
  });

  const site = siteUrl();
  const text = [
    `Bacon, ${dateLabel}`, "", title, brief.read ?? "", changes, "",
    ...brief.items.flatMap((o) => {
      const q = quoteOf(o, prices);
      return [
        `${o.name || o.ticker}${tickerTag(o.ticker, o.name) ? ` (${tickerTag(o.ticker, o.name)})` : ""}${q ? `, ${q.price}, ${q.move}${q.since ? " since flagged" : ""}` : ""}`,
        `${o.verb ? `${o.verb}. ` : ""}${o.thesis}`, o.kill ? `Wrong if: ${o.kill}` : "", "",
      ];
    }),
    site ? `Open today's brief: ${site}/` : "", "Research, not investment advice.", site ? `Change or stop these emails: ${site}/account` : "",
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim();

  // The day's read IS the subject: the reader learns something before opening.
  return { subject: subjectLine(brief.headline || `Today’s brief: ${names}`), html, text };
}

export async function sendBriefEmail(to: string, brief: DailyBrief, dateLabel: string, prices: PriceMap = {}): Promise<boolean> {
  if (!emailEnabled() || !to || !brief.items.length) return false;
  return send(to, briefEmail(brief, dateLabel, prices));
}

// ---------- the kill-condition alert ----------

export interface KillAlert { ticker: string; name?: string; why: string }

export function killEmail(alerts: KillAlert[], dateLabel: string): Email {
  const label = (a: KillAlert) => ((a.ticker !== "—" && shortName(a.ticker)) || a.name || "An idea");
  const one = alerts.length === 1;
  const title = one ? `${label(alerts[0])} looks wrong now` : `${alerts.length} ideas look wrong now`;
  const lead = `Bacon named ${one ? "this condition" : "these conditions"} in advance as the reason to drop the idea. Check ${one ? "it" : "them"} before relying on the call.`;
  const rows = alerts.map((a) => `<tr><td style="padding:15px 0;border-bottom:1px solid ${C.line}">
      ${p(`font-size:17px;font-weight:700;color:${C.ink}`, esc(label(a)))}
      ${p(`margin-top:4px;font-size:15px;line-height:1.5;color:${C.ink}`, esc(a.why))}</td></tr>`).join("");
  const html = frame({
    preview: alerts.map((a) => a.why).join(" "), date: dateLabel, title, lead, cta: "See it in Bacon", path: "/track-record",
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:2px solid ${C.ink}">${rows}</table>
    ${p(`margin-top:14px;font-size:14px;line-height:1.5;color:${C.ink2}`, "Read from public reporting, so it can be wrong or early.")}`,
  });
  const site = siteUrl();
  const text = [`Bacon, ${dateLabel}`, "", title, lead, "", ...alerts.flatMap((a) => [`${label(a)}: ${a.why}`, ""]), site ? `See it in Bacon: ${site}/track-record` : "", "Research, not investment advice."].join("\n").trim();
  return { subject: subjectLine(title), html, text };
}

export async function sendKillAlertEmail(to: string, alerts: KillAlert[], dateLabel: string): Promise<boolean> {
  if (!emailEnabled() || !to || !alerts.length) return false;
  return send(to, killEmail(alerts, dateLabel));
}
