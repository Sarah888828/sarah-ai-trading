---
version: alpha
name: Closing Ledger
description: Market Studio design system. A read-only Korean market dashboard set like the stock tables of a printed financial page, with one jade accent and Korean rise and fall colors.
colors:
  primary: "#0B6B58"
  on-primary: "#FFFFFF"
  primary-soft: "#E1F0EB"
  rise: "#C4262F"
  rise-soft: "#FCE9EA"
  fall: "#1A5BC4"
  fall-soft: "#E7EEFB"
  warn: "#8A5300"
  warn-soft: "#FDF1DC"
  surface: "#F2F4F5"
  surface-card: "#FFFFFF"
  surface-low: "#E9EDEF"
  on-surface: "#11181C"
  on-surface-muted: "#45525A"
  on-surface-subtle: "#56636B"
  outline: "#DCE1E4"
  outline-strong: "#B9C2C7"
  dark:
    primary: "#4FC4A6"
    on-primary: "#06211B"
    primary-soft: "#173A33"
    rise: "#FF7B80"
    rise-soft: "#3A1E22"
    fall: "#7DB0FF"
    fall-soft: "#1A2840"
    warn: "#F0B35A"
    warn-soft: "#33280F"
    surface: "#0D1215"
    surface-card: "#151C20"
    surface-low: "#1C252A"
    on-surface: "#E4EAED"
    on-surface-muted: "#AEBAC1"
    on-surface-subtle: "#93A1A9"
    outline: "#26323A"
    outline-strong: "#3A4952"
typography:
  display:
    fontFamily: Pretendard Variable
    fontSize: 32px
    fontWeight: 750
    lineHeight: 1.15
    letterSpacing: -0.03em
  figure-hero:
    fontFamily: Pretendard Variable
    fontSize: 48px
    fontWeight: 750
    lineHeight: 1.05
    letterSpacing: -0.03em
    fontFeature: '"tnum" 1'
  figure:
    fontFamily: Pretendard Variable
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: -0.02em
    fontFeature: '"tnum" 1'
  title:
    fontFamily: Pretendard Variable
    fontSize: 17px
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: -0.01em
  body:
    fontFamily: Pretendard Variable
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.55
    fontFeature: '"tnum" 1'
  label:
    fontFamily: Pretendard Variable
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.4
    fontFeature: '"tnum" 1'
  caption:
    fontFamily: Pretendard Variable
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: '"tnum" 1'
rounded:
  sm: 6px
  md: 10px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  xxl: 32px
  gutter: 16px
  phone-margin: 16px
motion:
  state-change:
    duration: 140ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  view-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  view-exit:
    duration: 140ms
    delay: 0ms
    timingFunction: cubic-bezier(0.4, 0, 1, 1)
components:
  page:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body}"
  page-dark:
    backgroundColor: "{colors.dark.surface}"
    textColor: "{colors.dark.on-surface}"
  well:
    backgroundColor: "{colors.surface-low}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
  well-dark:
    backgroundColor: "{colors.dark.surface-low}"
    textColor: "{colors.dark.on-surface-muted}"
  divider:
    backgroundColor: "{colors.outline}"
    height: 1px
  divider-dark:
    backgroundColor: "{colors.dark.outline}"
    height: 1px
  input-border:
    backgroundColor: "{colors.outline-strong}"
    width: 1px
  input-border-dark:
    backgroundColor: "{colors.dark.outline-strong}"
    width: 1px
  card:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    padding: 24px
  card-dark:
    backgroundColor: "{colors.dark.surface-card}"
    textColor: "{colors.dark.on-surface}"
    rounded: "{rounded.md}"
  card-caption:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.on-surface-subtle}"
    typography: "{typography.caption}"
  card-caption-dark:
    backgroundColor: "{colors.dark.surface-card}"
    textColor: "{colors.dark.on-surface-subtle}"
    typography: "{typography.caption}"
  nav-link:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label}"
  nav-link-active:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
  nav-link-active-dark:
    backgroundColor: "{colors.dark.surface-card}"
    textColor: "{colors.dark.primary}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    height: 36px
    padding: 0 14px
  button-primary-dark:
    backgroundColor: "{colors.dark.primary}"
    textColor: "{colors.dark.on-primary}"
  button-quiet:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    height: 36px
    padding: 0 12px
  button-quiet-dark:
    backgroundColor: "{colors.dark.primary-soft}"
    textColor: "{colors.dark.primary}"
  segmented-selected:
    backgroundColor: "{colors.on-surface}"
    textColor: "{colors.surface-card}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
  segmented-selected-dark:
    backgroundColor: "{colors.dark.on-surface}"
    textColor: "{colors.dark.surface-card}"
  input-field:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: 36px
    padding: 0 10px
  data-table-header:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label}"
  change-rise:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.rise}"
    typography: "{typography.label}"
  change-rise-dark:
    backgroundColor: "{colors.dark.surface-card}"
    textColor: "{colors.dark.rise}"
  change-fall:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.fall}"
    typography: "{typography.label}"
  change-fall-dark:
    backgroundColor: "{colors.dark.surface-card}"
    textColor: "{colors.dark.fall}"
  trade-buy:
    backgroundColor: "{colors.rise-soft}"
    textColor: "{colors.rise}"
    rounded: "{rounded.sm}"
  trade-sell:
    backgroundColor: "{colors.fall-soft}"
    textColor: "{colors.fall}"
    rounded: "{rounded.sm}"
  trade-buy-dark:
    backgroundColor: "{colors.dark.rise-soft}"
    textColor: "{colors.dark.rise}"
  trade-sell-dark:
    backgroundColor: "{colors.dark.fall-soft}"
    textColor: "{colors.dark.fall}"
  notice-warn:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
  notice-warn-dark:
    backgroundColor: "{colors.dark.warn-soft}"
    textColor: "{colors.dark.warn}"
---

# Market Studio design system

The tokens above are the source of truth. `index.html` copies them into `:root`
CSS custom properties with the same names (`--primary`, `--surface-card`,
`--text-body` and so on) and swaps the dark group in under
`prefers-color-scheme: dark`.

## Overview

Market Studio is a private, read-only dashboard for one person who checks
Korean and US markets, their own balances and backtests on a desktop and on a
phone over Tailscale. The look borrows from the stock tables of a printed
financial page: cool paper, dark ink, hairline rules and columns of figures
that line up. It should feel calm and exact, never like a trading floor that
pushes the reader to act. Every screen opens straight into data; there is no
hero banner.

## Colors

Colour carries meaning in a market screen, so the palette stays quiet and lets
rise and fall speak.

- **Jade (`primary`, #0B6B58):** the single accent. Active navigation, primary
  buttons, focus rings and links. Green is neither rise nor fall in Korean
  markets, so the accent never reads as a price move.
- **Rise red (`rise`, #C4262F) and fall blue (`fall`, #1A5BC4):** Korean
  convention, up is red and down is blue. Used only for price and profit
  direction, always next to a sign (▲, ▼, +, −) so colour is not the only cue.
- **Amber (`warn`, #8A5300):** the only other status colour, for "mock data",
  "practice only" and stale-data notices.
- **Neutrals:** cool stone page (`surface`), white cards (`surface-card`), a
  tinted well (`surface-low`), ink text (`on-surface`), muted text
  (`on-surface-muted`, 8:1) and subtle captions (`on-surface-subtle`, 6:1). No
  beige, no purple glow.
- **Dark mode:** an after-hours graphite (`dark.surface` #0D1215) with lifted
  jade, coral red and sky blue so every pair keeps WCAG AA (4.5:1) on cards.

## Typography

One family, **Pretendard Variable**, which covers Hangul and Latin with matching
proportions. Every figure uses tabular numbers (`"tnum"`) so columns of prices
line up without a monospace font.

- **Display (32px):** the one `h1` per tab.
- **Figure hero (48px):** only the total-assets figure on 내 자산.
- **Body scale, four steps:** `figure` 24px for index and KPI values, `title`
  17px for section headings, `body` 14px for prose and table cells, `label` and
  `caption` 13px for column headers, notes and timestamps. Nothing on the page
  is smaller than 13px except labels drawn inside charts and heatmap tiles.
- Hierarchy inside a step comes from weight (400, 600, 700) and colour, not
  from extra sizes. Labels use sentence case; no tracked capitals.

## Layout

A fluid grid up to 1600px wide with a 3% side margin on desktop and 16px on
phones. Cards sit 16px apart. Index cards use an auto-fit grid (at least 190px
each), two-column sections drop to one column under 900px, and wide tables
scroll inside their card instead of the page. Navigation stays on one line at
every width and scrolls sideways on a phone.

## Elevation & Depth

Flat. Cards separate from the page by tone (white on stone, graphite on
near-black) and a 1px `outline` border, never by drop shadow. Only floating
layers (search results, the asset-trend tooltip, the toast) get a soft shadow.
The header turns into a solid bar with a hairline once content scrolls under
it.

## Shapes

Two radii. Cards use `md` (10px); buttons, inputs, segmented controls and
notices use `sm` (6px). Pills (`full`) are only for removable stock chips in
the strategy lab. Heatmap tiles keep their 3px corners.

## Motion & Micro-interaction

Motion is brief and only confirms a change. Switching tabs runs a same-document
view transition: the old view fades out in 140ms and the new one rises 8px and
fades in over 220ms, while the header stays still. Hover and pressed states
change colour in 140ms. Data views scroll natively with no scroll-linked
effects. With `prefers-reduced-motion: reduce` the tab switch is instant and
nothing translates.

## Voice & Content Strategy

- **Tone:** plain, factual Korean. Say where a value comes from and when
  (기준 거래일, 수신 시각). No hype, no exclamation marks.
- **Labels:** verbs for actions (다시 조회, 실행, 일지에 저장); sentence case for
  any Latin text.
- **Numbers:** tabular figures, thousands separators, a sign on every change
  (+1.56%, −0.42%), Korean units (억, 조, 만 원).
- **States:** loading says what is being fetched; errors say what failed and,
  where possible, what to try next. Mock or practice screens always say so.

## Components

- **Card:** white surface, 1px outline, 10px radius, 24px padding (17px on a
  phone). One `h2` in `title` style opens each card.
- **Navigation link:** muted text; the active tab turns jade and gains a 2px
  jade underline so colour is not the only signal.
- **Buttons:** `button-primary` (solid jade) for the one main action of a
  form; `button-quiet` (jade on tint) for secondary actions. Mode choices use a
  segmented control (`segmented-selected` is ink on card).
- **Data table:** 14px cells, 13px muted headers, hairline row rules, right
  aligned numbers, sticky header in long lists.
- **Change text:** `change-rise` and `change-fall` for every signed value.
- **Trade buttons:** `trade-buy` (red tint) and `trade-sell` (blue tint) in the
  replay drill, matching the rise and fall colours.
- **Notice:** `notice-warn` for mock data, practice-only and stale-data lines.

## Do's and Don'ts

- Do use rise red and fall blue only for direction, always with a sign.
- Do keep figures in tabular numbers and right aligned in tables.
- Do keep muted text at 4.5:1 or more in both themes.
- Don't add a second accent colour or decorative chips and badges.
- Don't animate charts or tables on scroll; keep data views still.
- Don't add sizes between the four body steps; use weight or colour instead.
