# Bacon design system (v2)

Bacon is a morning brief about money. It should read like the front page of a
paper that respects your time: the day in one line, real prices, and a short
list you can act on. This guide is the contract every screen follows. Tokens and
primitives live in `app/globals.css`; React wrappers in `components/ui`; charts
in `components/charts`.

## The five rules

1. **Red and green belong to prices.** They mean down and up and nothing else:
   not errors-as-decoration, not buttons, not badges for a verdict, not a "done"
   tick. (A true error callout may use `--neg`.)
2. **Yolk marks now.** `--yolk` is the last price on a chart, the tab you're on,
   the row you're reading, today's headline, a thing you track. If it isn't
   "now", "yours" or the one thing to do, it isn't yolk. It is a fill, never a
   text colour on white.
3. **Numbers lead, with their date.** Anything that names a tradable thing shows
   its price and move (`useSeries`), and every price says when it is from
   (`asOfLabel`). Never print "today" next to a figure; label it from its date.
   Never invent, interpolate or carry forward a number. No price, no figure.
4. **Ruled, not boxed.** Lists are rows between hairlines under a 2px rule, on
   the page ground. A card is only for something you can pick up (an open
   dialog, a plan to choose). No card grids of text, no nested cards, no
   shadows except on things that float.
5. **One tap deeper, not one screen longer.** Rows are one or two lines. The
   detail opens (page, pane or sheet). If a list item needs three lines, cut it.

## Voice

- Plain, short, specific, sentence case. Write for a smart friend who doesn't
  work in finance. "Kills it: the route reopens."
- Verbs on buttons, and the button says what happens: "Open FRO", "Track",
  "Run full analysis". A toast repeats the verb: "Tracking FRO".
- No all-caps or letter-spaced labels, no "→" on buttons, no em dashes in UI
  copy, no exclamation marks, no emoji. Middle dots only between short facts of
  the same kind ("Reuters · 2h ago").
- Errors say what went wrong and what to do. Empty states say what will be here
  and offer the one action that fills it.
- One disclaimer per screen, at the foot, small: "Research, not investment
  advice."

## Type

One family, Archivo, used across its width axis. `t-num` on every figure
(tabular, 90% width). Headlines ~107% width, weight 750–780, tracking −0.02em.
Body 15–16px/1.5; long reading text 16–17.5px, max 62–68ch. Nothing under 12px.
Sizes: `--fs-xs 12 · sm 13.5 · md 15 · lg 17 · xl 20 · 2xl 25 · 3xl 31 · 4xl 37`.
Monospace is not used.

## Colour

Ground `--bg`, one quiet fill `--surface-2` ("plate": wells, selected rows,
tonal buttons), `--surface-3` deeper. Ink `--text --text-2 --text-3`. Lines
`--border --border-strong --rule`. Brand `--yolk --on-yolk`. Action `--accent`
(ink on light, yolk on dark) with `--text-on-accent`. Prices `--pos --neg`.
Charts `--chart-line --chart-cone --chart-grid --chart-mark`. Lens hues
`--lens-*`. Both themes are defined; never hard-code a colour. Don't put
`--text-3` on `--surface-3`.

## Layout

- Screen: `<div className="page">` → `<PageHeader title subtitle actions/>` →
  `<Section title sub action>`s. The shell owns width, gutters (`--gutter`), the
  mobile top bar and the tab bar; screens add no fixed bars.
- A list inside a section starts with `border-top: 2px solid var(--rule)` and
  rows end in `1px solid var(--border)` (or use `.ruled`, `List`/`Row`).
- Desktop (≥900px) uses its width: list + reading pane, or two columns of
  sections. Not one 1100px-wide column of text.
- Sections 28–34px apart; 4pt grid; touch targets ≥44px on touch; inputs 16px.

## Primitives (`components/ui`)

| Component | Use |
|---|---|
| `Button` (`primary` ink · `yolk` · `secondary` outline · `tonal` plate · `ghost` · `danger`) | One primary per region; at most one yolk per screen. |
| `IconButton` (`label` required) | Toolbar actions. |
| `Move` (`value`, `unit`) | Every signed change. Prints a true minus. |
| `PriceText` (`series`), `asOfLabel(series, clock)` | A price; when it is from. |
| `PageHeader`, `Section`, `List`/`Row`, `Switch`, `Segmented` | Scaffolding. |
| `Badge`, `Chip`, `Ticker` | Sparingly. A verdict is bold text, not a coloured pill. |
| `Callout`, `EmptyState`, `Skeleton`, `UsageMeter` | States. |
| `Sheet` (`dialog` · `wide` · `side`, `full`), `toast()` | Overlays, feedback. |

## Charts (`components/charts`)

- `Sparkline` (`points`, `from`): in rows. Ends in the yolk dot.
- `PriceChart` (`series`, `marks`, `height`, `range`): history, the yolk dot on
  the latest price, and the **cone**: where the name usually ends up within a
  month from its own past swings. It is a yardstick, not a forecast, and the
  caption says so. Marks are vertical rules (the day an idea was flagged).
- Other charts: thin ink line or bars on `--chart-grid`, direct labels instead of
  a legend where possible, yolk only for "now".

## Data

- Prices: `useSeries(symbols)` from `lib/client/market` (batched, cached; returns
  `get(symbol)`), `useMarket()` for the clock and tape. Ask for a whole screen's
  symbols once, at the top.
- Calls go through `apiFetch` / `apiStream` / `useApi`; they throw `ApiError`
  with a readable `message`; a 402 opens the paywall by itself.
- Routes use `requireUser()` / `readJson()` / `fail()`; paid work goes through
  `gate()` and refunds on failure.

## Shell contract (`useApp()`)

- `openName(symbol, cls)`: the page for any name. Free. **Every ticker in the
  app uses it.** `openAnalyze({ asset, cls, run: true })` spends a deep dive, so
  only an explicit "Run full analysis" button calls it.
- `navigate(paths.x())` for in-app moves; `openChat(ctx)`, `openSearch()`; `me`,
  `can(feature)`, `remaining(meter)`; `watchlist`, `isTracked`, `trackSymbol`,
  `untrackSymbol`.
- Screens receive `active` and stay mounted when hidden: refresh stale data on
  return, don't refetch on every show.

## Every screen handles

Loading (skeleton rows in the real layout) · empty · error with retry · offline ·
locked (say what it is, one way in) · over allowance · no price available ·
long names and 6-digit prices · both themes · 360px to 1440px.

## Accessibility

Labels on icon-only controls; lists of real buttons; `aria-current` on the
selected row; colour never the only signal (moves carry a sign); visible focus;
`prefers-reduced-motion` respected globally. Contrast is AA in both themes.
