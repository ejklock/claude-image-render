---
type: Issue
title: An SVG that Read returns is rasterized locally and drawn
description: A Read of an SVG is rasterized locally by rsvg-convert and drawn under its row.
status: open
timestamp: 2026-11-29T01:19:15Z
---

## 0008. An SVG that Read returns is rasterized locally and drawn

## What / Why

The owner asked for SVG pictures to be drawn too. A `Read` of an `.svg` file returns text, not an image block, so the plugin draws nothing for it today; that the output is text is an inference from the `Read` tool, to confirm against a session log before the work starts.

### Scope

- A finished `Read` of a file whose name ends in `.svg` is rasterized by `rsvg-convert` to a PNG within the size limits and drawn under the row, as a converted JPEG is.
- `rsvg-convert` runs locally and is given no network; where it is absent the row renders exactly what `next(e)` returns (hard rule 3).
- The tool output is never rewritten (hard rule 1).

### Decision

- Rasterize with `rsvg-convert`, chosen by the owner on 2026-11-28. Not taken: `magick` (its SVG coder has a history of severe flaws, and the plugin pins coders to avoid them); deferring SVG.
- `rsvg-convert` is not installed on the owner's Linux machine (`command -v rsvg-convert` printed nothing on 2026-11-28); the install route is open.

### Acceptance

- Tests (red first): a `Read` of an `.svg` draws the PNG `rsvg-convert` writes; a missing `rsvg-convert` or a failing run renders exactly `next(e)`.
- `claude plugin test .`, `claude plugin validate .`, `se-gates check` and `living-docs check` pass.
- Demo: the owner sees an SVG drawn under its `Read` row inside herdr.
