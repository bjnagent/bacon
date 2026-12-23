# Bacon design system (v3)

Bacon is a short morning read about money for people who don't work in finance.
It should feel like a favourite app, not a terminal: a picture, a price, one
plain sentence, and the reasoning one tap away. Tokens and primitives live in
`app/globals.css`; React wrappers in `components/ui`; charts in
`components/charts`.

## The six rules

1. **Pictures before words.** Anything you can buy shows its tile
   (`AssetTile`), its price and its line (`AreaPicture`, `Sparkline`) before any
   prose. An idea on Today is a card with one sentence on it, not a paragraph.
2. **Say its name.** "Nike", not NKE; "Copper", not HG=F. The ticker is the small
   print beside it. Names come with the data (`company` from `lib/companyNames`)
   or from `shortName`/`shownName`; never print a provider code.
3. **White cards on a grey ground.** Screens are cards (`--surface`, `--r-xl`,
   `--pad`) on `--bg`. A list is one card with hairlines between its rows. No
   cards inside cards; a quiet well inside one is `--surface-2`.
4. **Red and green belong to prices**, and a move always carries its sign. Not
   buttons, not badges, not "right" and "wrong". (A true error may use `--neg`.)
5. **Yolk is the brand, and it marks now.** Today's headline, the last price on a
   chart, the Ask button, the one thing to do. It is a fill, never a text colour
   on white. One yolk button per screen at most.
6. **Every number has a date, or isn't shown.** Never print "today" next to a
   figure; label it from its date (`asOfLabel`). Never invent, interpolate or
   carry one forward. No price, no figure, no dash.

## Voice

- Write for a smart friend over breakfast. Short sentences, sentence case, no
  jargon a newspaper wouldn't use. "Wrong if: the route reopens."
- The words we use: **Follow / Following** (not track), **Full report** (not deep
  dive), **Right if / Wrong if** (not kill condition), **Pressure test**.
- Verbs on buttons, and the button says what happens. A toast repeats the verb.
- What something costs is said once, beside the button, as what is left:
  "7 left this month". Not on the button.
- No all-caps or letter-spaced labels, no "→" on buttons, no em dashes in UI
  copy, no exclamation marks, no emoji. Middle dots only between short facts of
  the same kind ("Reuters · 2h ago").
- Errors say what went wrong and what to do. Empty states say what will be here
  and offer the one action that fills it.
- One disclaimer per screen, at the foot, small: "Research, not investment
  advice."

## Type

**Gabarito** (`--font-display`) says it: headlines, names, prices, buttons.
**Figtree** (`--font-body`) explains it. `t-num` on every figure (tabular). Body
is 16px and long reading text 17–19px, at most 62–68 characters wide. Nothing
under 12.5px.
Sizes: `--fs-xs 12.5 · sm 14 · md 16 · lg 18 · xl 21 · 2xl 27 · 3xl 34 · 4xl 40`.

## Colour

Ground `--bg`; card `--surface`; well or quiet control `--surface-2`, deeper
`--surface-3`. Ink `--text --text-2 --text-3`. Lines `--border
--border-strong`. Brand `--yolk --on-yolk`. Action `--accent` (ink on light, yolk
on dark) with `--text-on-accent`. Prices `--pos --neg` for text, `--chart-up
--chart-down` for lines. Lens hues `--lens-*`. Both themes are defined; never
hard-code a colour. The one exception is `lib/assetLook.ts`, where each company
has its own tile colour; a test holds all of them to 4.5:1 under white.

## Layout

- Screen: `<div className="page">` → a title → `<Section title sub action>`s.
  The shell owns width, gutters (`--gutter`), the mobile top bar and the tab
  bar; screens add no fixed bars. On a phone the title shares its line with the
  account button.
- Desktop (≥900px) uses its width: a grid of cards, or a main column and a
  second one. Not one 1100px-wide column of text.
- A tapped thing opens a page (`openName`) or a sheet over the one you're on;
  from an idea you can step to the next without closing.
- 4pt grid; touch targets ≥44px on touch; inputs 16px.
- Shadows only on what floats: sheets, menus, toasts.

## Primitives (`components/ui`)

| Component | Use |
|---|---|
| `Button` (`primary` ink · `yolk` · `secondary` outline · `tonal` · `ghost` · `danger`) | One primary per region. Pills. |
| `IconButton` (`label` required) | Toolbar actions. |
| `AssetTile` (`symbol`, `cls`, `name`, `size`) | The coloured tile for a company or asset. Decorative: the name is always beside it. |
| `Move` (`value`, `unit`) | Every signed change. Prints a true minus. |
| `PriceText` (`series`), `asOfLabel(series, clock)` | A price; when it is from. |
| `Section`, `List`/`Row` (`stack` for a control under its label), `Switch`, `Segmented` | Scaffolding. |
| `Badge`, `Chip`, `Ticker` | Sparingly. A verdict is bold text, not a coloured pill. |
| `Callout`, `EmptyState`, `Skeleton`, `UsageMeter` | States. |
| `Sheet` (`dialog` · `wide` · `side`, `full`), `toast()` | Overlays, feedback. |

## Charts (`components/charts`)

- `Sparkline` (`points`, `from`): in rows. Green or red by where it ended.
- `AreaPicture` (`points`, `height`, `days`): the picture on a card. No axes and
  no hover; the price is written beside it.
- `PriceChart` (`series`, `marks`, `height`, `range`): history with a crosshair,
  the yolk dot on the latest price, and the **cone**: where the name usually ends
  up within a month from its own past swings. It is a yardstick, not a forecast,
  and the caption says so. Marks are vertical rules (the day an idea was flagged).
- Anything else: thin lines or bars on `--chart-grid`, one axis, direct labels
  instead of a legend where possible.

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
  app uses it.** `openAnalyze({ asset, cls, run: true })` spends a full report,
  so only an explicit "Get the report" button calls it.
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
