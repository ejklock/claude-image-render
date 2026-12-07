---
type: Issue
title: An SVG that Read returns is rasterized locally and drawn
description: A Read of an SVG is rasterized locally by the resvg crate inside the WebAssembly core and drawn under its row.
status: open
blocked_by: [issue/0011]
timestamp: 2026-11-29T01:19:15Z
---

## 0008. An SVG that Read returns is rasterized locally and drawn

## What / Why

The owner asked for SVG pictures to be drawn too. A `Read` of an `.svg` file returns text, not an image block, so the plugin draws nothing for it today; that the output is text is an inference from the `Read` tool, to confirm against a session log before the work starts.

### Scope

- A finished `Read` of a file whose name ends in `.svg` is rasterized by the WebAssembly core with `resvg` to a PNG within the size limits and drawn under the row, as a converted JPEG is.
- Nothing is fetched: no network, no external file (hard rule 4); an SVG the core cannot parse renders exactly what `next(e)` returns (hard rule 3).
- The tool output is never rewritten (hard rule 1).

### Decision

- Rasterize with the `resvg` crate inside the Rust WebAssembly core of ADR 0001, chosen by the owner on 2026-12-07; it waits for issue 0011. Not taken: `rsvg-convert` (the owner's choice of 2026-11-28, replaced: not installed on the owner's Linux machine, `command -v rsvg-convert` printed nothing on 2026-11-28); `magick` (its SVG coder has a history of severe flaws); deferring SVG.
- `resvg` is given the SVG text alone: no font or image is fetched, so an `<image>` with an external `href` is not drawn (hard rule 4).

### Acceptance

- Tests (red first): a `Read` of an `.svg` draws the PNG the core rasterizes; an SVG the core cannot parse renders exactly `next(e)`; the `.wasm` size after `resvg` is recorded here.
- `claude plugin test .`, `claude plugin validate .`, `se-gates check` and `living-docs check` pass.
- Demo: the owner sees an SVG drawn under its `Read` row inside herdr.
