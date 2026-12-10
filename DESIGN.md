---
name: Allegarr
description: Reclaim library space from Radarr and Sonarr, one explicit replacement at a time.
colors:
  bg-dark: "#0e0f11"
  sidebar-dark: "#141518"
  panel-dark: "#1a1b1f"
  line-dark: "#2a2c32"
  text-dark: "#eceef2"
  text-muted-dark: "#a8aebb"
  primary-dark: "#0a68f0"
  accent-dark: "#6aa8ff"
  bg-light: "#f4f5f7"
  sidebar-light: "#ffffff"
  panel-light: "#ffffff"
  line-light: "#e2e5ea"
  text-light: "#1a1d23"
  text-muted-light: "#545b67"
  primary-light: "#006fff"
  accent-light: "#0a5bd0"
  ok-fill: "#2fb457"
  bad-fill: "#e5484d"
  warn-fill: "#f0a020"
  kind-film: "#006fff"
  kind-series: "#7c5cf0"
typography:
  title:
    fontFamily: "'Inter Variable', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    letterSpacing: "-0.01em"
  figure:
    fontFamily: "'Inter Variable', system-ui, sans-serif"
    fontSize: "clamp(3rem, 6vw, 4.5rem)"
    fontWeight: 600
    letterSpacing: "-0.04em"
  body:
    fontFamily: "'Inter Variable', system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "'Inter Variable', system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
  mono:
    fontFamily: "ui-monospace, 'SF Mono', 'Cascadia Mono', Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
rounded:
  control: "4px"
  card: "4px"
  chip: "3px"
  bar: "2px"
  count: "3px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "24px"
  "6": "32px"
  "7": "48px"
components:
  button:
    backgroundColor: "{colors.panel-dark}"
    textColor: "{colors.text-dark}"
    rounded: "{rounded.control}"
    padding: "4px 12px"
    height: "30px"
  button-primary:
    backgroundColor: "{colors.primary-dark}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "4px 12px"
    height: "30px"
  card:
    backgroundColor: "{colors.panel-dark}"
    rounded: "{rounded.card}"
    padding: "12px 16px 16px"
  nav-link-current:
    backgroundColor: "rgb(0 111 255 / 0.09)"
    textColor: "{colors.accent-dark}"
    rounded: "{rounded.control}"
    height: "44px"
---

# Design System: Allegarr

## Overview

**Creative North Star: "The Console"**

Allegarr reads as a network console in the manner of UniFi EdgeOS: a 44px icon rail with a blue brand tile, a slim top bar carrying the name, the library gauge and the scan state like a router's meters, a narrow column of figures on the left, bordered panels and compact tables on the right, pill filters with the selected one filled blue. Charcoal surfaces, 4px radii, 13px text, no shadows. It follows the system's light or dark preference, dark being the reference. The confirmed rejections are the Sanity world (black with an orange rail), the earlier file-manager look (UniFi Drive: white sidebar, large rounded cards), and any iOS idiom.

Blue is the action, the focus and the running step. Green, red and amber mean state only, with words beside a dot. Films and series take a blue and a violet that never mean a state. One filled blue button belongs to each decision. The overview never starts a replacement, an import, or an abandon.

## Colors

All tokens live in `tokens.css`, defined for light and overridden in a `prefers-color-scheme: dark` block. Surfaces step page, card, raised; a 1px hairline separates them. A state has two forms: a bright fill for dots and bars, and a text-safe colour for words. Role chips (gain, note, quality, indexer, language) are flat tints with no border.

- **Action blue**: `primary` (UniFi blue, fill, white text), `accent` (links, focus, running step, current page).
- **State**: `ok`, `bad`, `warn`, each with a `-fill`, `-wash` and `-line`.
- **Neutrals**: `bg`, `sidebar`, `panel`, `panel-head`, `panel-raised`, `fill`, `track`, `line`, `row-line`, `line-strong`; text `text`, `text-muted`, `text-dim`.

## Typography

Inter Variable, self-hosted, for everything. System monospace only for release names and commands. Hierarchy comes from size and weight 500 to 650; there is no uppercase or tracked label.

- **Title** (600, 1.125rem): the page h1. **Section** (400 to 600, 1 to 1.25rem): h2 and h3.
- **Figure** (600, up to 4.5rem, -0.04em): the recoverable space. Other stat figures 1.5 to 2rem; the gain on a choice up to 3.75rem.
- **Body** 0.8125rem, line height 1.45. **Field label** 0.75rem at 600, sentence case.

## Layout

A sticky icon rail, 2.75rem wide: the blue brand tile, then the pages as icons, the current one marked; the page name shows beside the icon on hover and focus. A top bar of 2.75rem over the page column carries the name and version, the library gauge, the scan chip, the connections and the account, separated by hairlines. Under 75em it takes two rows (the name and the account, then the meters); under 47.5em the rail becomes a fixed bottom tab bar with a short word under each icon, in two rows of four under 32em. The page column goes up to 120rem, padded 16px; blocks stack with 12px. The overview opens on one bordered row of figures (recoverable space, what was gained, the library, the free space when qBittorrent reports it), then the library map, the replacements in progress, the best replacements as two slabs, films and series, and the gain curve. In Settings, the services sit in two columns when the page is wide.

## Elevation & Depth

A hairline and no shadow: `--shadow-card` is `none` in both themes. `--shadow-raised` exists for the rare floating thing. Focus is a 2px accent outline at 2px offset; a field pulls it onto its border. Motion is limited to 140ms colour changes, the breathing running dot, and the confirmation unfolding from a choice, all off under reduced motion.

## Shapes

Controls, cards and lists 4px, chips and counts 3px, bars 2px. Pill filters, tabs, switches, the scan capsule and the dot are fully round. Icons are 24-unit line SVGs, stroke 1.8, always beside a text label.

## Components

- **Buttons**: 30px min (28px small, 44px on a touch screen), 4px radius, weight 500. Primary is the blue fill; the rest are a quiet grey fill; ghost has no fill.
- **Navigation**: rail icons 2.75rem square, the current page tinted with the accent; the count of possible replacements is a blue capsule on its icon.
- **Widgets (`.stat`)**: a cell of the figures row, with a small title, a figure, a detail line. The lead widget carries a blue tint. The library widget draws films and series as an SVG split bar (widths as attributes, because the CSP forbids inline style) with a dot legend.
- **Tabs and pill filters**: plain text, the selected one filled blue; Radix gives the keyboard and the aria wiring.
- **Lists**: hairline rows in a rounded panel, a thumbnail tile (glyph in the colour of its kind, no poster) before each title, header 0.75rem at 600. The overview's best replacements are rows: tile, title, size change, gain in green, a link.
- **Search**: an icon inside a rounded field, label kept for the screen reader.
- **Replacement card**: the lead choice shows the gain at figure size on the left, the tile, the title, kind chip and the one blue button on the right; further choices are rows under it.
- **Confirm**: its own block with an amber wash, a blue confirm button and a bordered cancel.

## Do's and Don'ts

### Do:
- Keep one filled blue button per decision.
- Pair every state dot with words; keep green, red and amber for state.
- Write every colour in tokens.css; size text in rem; write breakpoints in em.
- Give every screen a loading, empty and error state.
- Build every control and layout from the shadcn components in `src/web/components/ui` and Tailwind utilities, tuned to the sizes above. There is no hand-written CSS: `tokens.css` holds the variables and `shadcn.css` the Tailwind theme and the base layer. A test fails if another stylesheet appears. Tailwind's spacing is on a 4px base: the old space-5, space-6 and space-7 are `6`, `8` and `12`.
- Radix backs Checkbox, Switch, Tabs and `asChild`. They set a few style attributes from script (the hidden form input of a Checkbox or Switch, `animation-duration: 0s` on the first tab panel, `outline: none` on the tab list). The CSP does not block those, which a real browser confirmed with no violation; the tests forbid every other style attribute, and `tests/web/helpers.ts` lists exactly these three. Keep Radix's Checkbox Indicator out (it sets one more), and keep Dialog, Select, Dropdown Menu and Popover out: they inject a `<style>` element, which `style-src 'self'` blocks.
- Tailwind's preflight is on: a `<button>` needs `border-0` when it must have no border. Tests find elements through `data-slot` attributes, never through styling classes.

### Don't:
- Don't restore the Sanity look (orange rail, mono uppercase labels), the UniFi Drive file-manager look (large rounded cards, thumbnail grids) or add iOS idioms.
- Don't use state colours as decoration or an action fill.
- Don't add a control on the overview that starts a replacement, an import, or an abandon.
- Don't use a heavy drop shadow; a surface gets at most `--shadow-card`.
- Don't render a release name or an indexer name as HTML.
