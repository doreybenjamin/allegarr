# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

TypeScript, Hono, React with Vite, SQLite, Docker. Strict CSP: no inline script or style.

## Users

People who self-host a media library with Radarr, Sonarr and Prowlarr, starting with its author. The tool may be shared with others, so the user is not assumed to know its internals, even if they already know Radarr and Sonarr. They open it from time to time, mostly on a computer, sometimes on a phone.

## Product Purpose

Know how much the library weighs and recover space without checking every title by hand. Allegarr finds the titles available in a lighter version according to the rules already defined in Radarr and Sonarr, offers up to 3 choices per title, and starts the replacement in one click.

Success: opening it after several weeks, you immediately see the space to gain, then the replacements that bring it back.

## Positioning

Allegarr replaces neither Radarr nor Sonarr and re-encodes nothing: it reuses their rules, their indexers and their import, and adds what they lack, a search oriented toward weight.

## Operating Context

- Runs in a Docker container on the server, next to Radarr and Sonarr, behind a reverse proxy.
- Progressive scan at night, in batches: the results are already there when you open the tool. Progress stays visible.
- An action can start a real download and replace a file.

## Capabilities and Constraints

- Screens: Overview (read-only), Replacements (where you replace), Cleanup (qBittorrent torrents), Library (watched or poorly rated Arr titles), Activity (the scan and the history), Log (everything that happened), Settings.
- Each choice shows: indexer, release, size, gain, score and current score, quality, language, seeders, age, scan date.
- Vocabulary: release, indexer, score (custom format score), batch, run, replacement.
- A score lower than the current one is flagged and needs a confirmation.
- Interface in English. Other languages remain an open decision.
- One account per installation. No re-encoding and no automatic replacement.

## Brand Commitments

Allegarr reads as a dense network console in the spirit of EdgeOS (UniFi EdgeRouter): a thin icon rail, a top bar with the counters, a column of figures on the left, thin-bordered panels, compact tables, pill filters. Dark theme by default, light following the system. Action and focus in blue, green/red/amber reserved for states. Inter for text, system monospace for release names. Neither an iOS idiom, nor the Sanity look (black and orange), nor a file manager with rounded cards (UniFi Drive, abandoned). One filled blue button per decision. The Overview never starts anything: an action that touches a file is taken on the Replacements page.

## Evidence on Hand

No real data is recorded yet. Demo examples must be marked as fictional. There are no adoption figures or testimonials.

## Product Principles

1. The gain first: every screen answers “how much do I recover, and where”.
2. The user's rules are authoritative: Allegarr does not contradict them without saying so.
3. An action that touches a file is always explicit, and its state stays visible to the end.
4. The tool can sleep for weeks: it must be readable again without relearning.

## Accessibility & Inclusion

Usable by keyboard, with loading, empty and error states on every screen.
