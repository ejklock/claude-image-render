---
type: Issue
title: The zoom pane becomes an opencode-style image viewer with a gallery and pointer zoom
description: "The zoom pane follows opencode's viewer: a gallery over the session's pictures on n and p, pointer zoom on the wheel, fit and fill on f."
status: open
blocked_by: []
timestamp: 2026-12-07T12:10:31Z
---

## 0009. The zoom pane becomes an opencode-style image viewer with a gallery and pointer zoom

## What / Why

The zoom pane of issue 0007 left the owner unsatisfied (2026-12-07): it is too small, its keys and buttons are odd, it cannot move between pictures, and the wheel does not zoom where the pointer is. The owner asked to follow the opencode viewer.

Evidence (2026-12-07):

- opencode's viewer (`packages/tui/src/component/media/viewer.tsx` and `media/zoom.ts` in `anomalyco/opencode`, branch `dev`) covers the whole terminal on an opaque background, heads it with the name, `1 of N` and `esc`, fits the picture, moves between the session's pictures with left and right, zooms by 1.25 on the wheel keeping the source pixel under the pointer still, cycles fit, fill and actual size on `f`, resets on `r`, and pans by drag.
- The mods API has no full-terminal overlay: a `Pane` docks beside a fullscreen transcript at most 45% of the columns, or sits inline above the prompt (`.claude-plugin/types/claude-code/index.d.ts`, `PaneOpenArgs.columns`, `Pane.placement`).
- A `hotkey` is one digit or one lowercase letter (`ButtonProps.hotkey`); arrows, `+`, `-`, `?` and drag do not reach a mod. The wheel reaches it with the pointer's `column` and `row` (`UiScrollPointer`).

### Scope

- The `⤢ zoom` button under a picture opens the pane `image-zoom` on that picture, inside a gallery of every picture the mod has drawn in this session (`Read`, MCP, and issue 0010's pasted ones), in transcript order.
- The pane asks for the most room it can get: `rows` the viewport less the frame inline; `columns` the 45% ceiling docked.
- Head row: the picture's name, `i of N`, `esc`. Under the picture, one dim line: `n/p · f fit/fill · r reset · h/j/k/l · wheel zoom`.
- `n` and `p` move to the next and previous picture, wrapping, the view reset to fit. `f` toggles fit (the whole picture) and fill (covering the pane). `r` resets to fit. `h`, `j`, `k`, `l` pan a zoomed view. Escape closes.
- A wheel tick over the picture zooms by 1.25 in or out, from fit to 32, keeping the source pixel under the pointer still, as opencode's `zoomAt` does.
- A `Read` picture is cropped from its original decoded once (issue 0007); an MCP or pasted picture, from the drawn PNG.
- Out: drag, arrow keys, `+`/`-`, a key list, a zoom notice, an external viewer.

### Decision

- 2026-12-07, owner: the viewer stays a `Pane` drawn in the opencode style. Not taken: a pane plus a key opening the original in the system viewer (`xdg-open`); the system viewer alone.
- 2026-12-07, owner: it brings from opencode the gallery over the session's pictures on `n` and `p` with `1 of N`, the wheel zooming at the pointer, and `f` with `r` resetting to fit. Not taken: `i` and `o` zooming with a brief `Zoom 150%` notice.
- 2026-12-07, owner: `f` toggles fit and fill only. Not taken: a third, actual-size step estimated from an assumed cell width, since the API reports no cell size in pixels (no `cell pixel`, `pixelWidth` or `cellPixels` in `.claude-plugin/types/claude-code/index.d.ts`).
- 2026-12-07, owner: the pane accepts the API's ceiling and always asks for the most room: docked at most 45% of the columns in fullscreen, full width and the viewport's rows inline. Not taken: a key opening the original in the system viewer, the only true full screen. Risk kept: in fullscreen the pane stays narrow.
- 2026-12-07, owner: the pane heads with `name · 1 of N · esc` and one dim line of keys (`n/p · f · r · h/j/k/l · wheel`); the level buttons `fit`, `2×`, `4×`, `8×` and the arrow buttons go. `h`, `j`, `k`, `l` still pan, since a drag never reaches a mod. Not taken: keeping the level buttons and adding the gallery.
- 2026-12-07, session: the view geometry ports opencode's `media/zoom.ts` (`layoutView`, `zoomAt`, `panBy`, `fillZoom`, MIT), a known algorithm, instead of growing `cropOf` and `zoomedBy`.
- 2026-12-07, session: the gallery holds the pictures in the order the mod first draws them, which on a fresh or resumed session is transcript order.
- 2026-12-07, owner: this issue runs in parallel with issue 0011 (Rust WebAssembly core, ADR 0001), in its own worktree. The viewer decodes through `decodeRaster(host, path)` as today (a Read's file) and scales a picture with no file; issue 0011's second slice moves that decode into the core, pictures with no file included. Not taken: decoding bytes through magick's `inline:` coder; waiting for issue 0011.
- 2026-12-07, owner: this issue lands before issue 0010, whose thumbnails open this gallery.

### Acceptance

- Tests (red first): the zoom button opens the pane at the pressed picture with `i of N`; `n` and `p` move and wrap; `f` toggles fit and fill; `r` resets; a wheel tick keeps the source pixel under the pointer still (pure geometry test); the level buttons are gone.
- `claude plugin test .`, `claude plugin validate .`, `se-gates check` and `living-docs check` pass.
- Demo: inside herdr the owner opens a picture, moves with `n` and `p`, and zooms at the pointer with the wheel.

### Plan

- S1: the opencode-style viewer pane (gallery n/p with i of N, f fit/fill, r reset, wheel zoom at the pointer, h/j/k/l pan) | files: hooks/view.ts, hooks/gallery.ts, hooks/zoom.tsx, hooks/register.tsx, tests/view.test.ts, tests/render.test.tsx | after: none
