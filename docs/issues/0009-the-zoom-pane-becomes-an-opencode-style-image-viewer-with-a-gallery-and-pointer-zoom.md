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
- Head row: `name · i of N · esc`. Under the picture, one dim line of keys: `n: next p: prev f: fit/fill r: reset h: left j: down k: up l: right wheel zoom` where it fits the pane body, else `n: › p: ‹ f: ⤢ r: ↺ h: ← j: ↓ k: ↑ l: →` (39 columns).
- `n` and `p` move to the next and previous picture, wrapping, the view reset to fit. `f` toggles fit (the whole picture) and fill (covering the pane). `r` resets to fit. `h`, `j`, `k`, `l` pan a zoomed view. Escape closes.
- A wheel tick over the picture zooms by 1.25 in or out, from fit to 32, keeping the source pixel under the pointer still, as opencode's `zoomAt` does.
- A `Read` picture is cropped from its original decoded once (issue 0007); an MCP or pasted picture, from the drawn PNG.

- A second slice, after a spike: dragging the picture pans it as in Figma, by mouse and, where a phone terminal reports a finger's drag as a mouse drag, by touch; `←`/`→` move between pictures, `+`/`-` zoom at the centre, and the arrows pan a zoomed view, all through a `Client` laid over the picture.
- Out: a key list, a zoom notice, actual size, an external viewer, pinch-to-zoom (terminals report no pinch).

### Decision







- 2026-12-07, owner: the viewer stays a `Pane` drawn in the opencode style. Not taken: a pane plus a key opening the original in the system viewer (`xdg-open`); the system viewer alone.
- 2026-12-07, owner: it brings from opencode the gallery over the session's pictures on `n` and `p` with `1 of N`, the wheel zooming at the pointer, and `f` with `r` resetting to fit. Not taken: `i` and `o` zooming with a brief `Zoom 150%` notice.
- 2026-12-07, owner: `f` toggles fit and fill only. Not taken: a third, actual-size step estimated from an assumed cell width, since the API reports no cell size in pixels (no `cell pixel`, `pixelWidth` or `cellPixels` in `.claude-plugin/types/claude-code/index.d.ts`).
- 2026-12-07, owner: the pane asks for the most room it can get. The installed build now offers `placement: "full"`, the whole terminal window while the person is in it (`PaneOpenArgs.placement`, `.claude-plugin/types/claude-code/index.d.ts`), so the pane opens full, as opencode's viewer does, and falls back to its ordinary seat (docked at most 45% in fullscreen, inline otherwise) when the person leaves it or a dialog shows. Not taken: a key opening the original in the system viewer.
- 2026-12-07, owner: the pane heads with `name · 1 of N · esc` and one dim line of keys; the level buttons `fit`, `2×`, `4×`, `8×` and the arrow buttons go. Not taken: keeping the level buttons and adding the gallery.
- 2026-12-07, session: the view geometry ports opencode's `media/zoom.ts` (`layoutView`, `zoomAt`, `panBy`, `fillZoom`, MIT), a known algorithm, instead of growing `cropOf` and `zoomedBy`.
- 2026-12-07, session: the gallery holds the pictures in the order the mod first draws them, which on a fresh or resumed session is transcript order.
- 2026-12-07, owner: this issue runs in parallel with issue 0011 (Rust WebAssembly core, ADR 0001), in its own worktree. The viewer decodes through `decodeRaster(host, path)` as today (a Read's file) and scales a picture with no file; issue 0011's second slice moves that decode into the core, pictures with no file included. Not taken: decoding bytes through magick's `inline:` coder; waiting for issue 0011.
- 2026-12-07, owner: this issue lands before issue 0010, whose thumbnails open this gallery.
- 2026-12-07, owner: drag-to-pan as in Figma comes in a second slice after a spike; the first slice runs on as briefed. Correction of an earlier claim: a drag does reach a mod, through a `Client`, whose `surface.onPointer` gets `down`, `move` while held and `up`, captured past the region's edges (`ClientPointerEvent`, `.claude-plugin/types/claude-code/index.d.ts`); a `Client` cannot draw an `Image` (`ClientElements`), so it lies over the picture the pane hook draws and posts its moves to the hook (`surface.post`, `ui.message`). Not taken: stopping the first slice to fold the drag in before the spike.
- 2026-12-07, owner: with the `Client` holding the keys (`surface.onKey`, `ClientKeyEvent`), `←`/`→` move to the previous and next picture, `+`/`-` zoom at the centre, and the arrows pan a zoomed view, as opencode does; `n`/`p` and `h`/`j`/`k`/`l` stay.
- 2026-12-07, owner: touch on a phone terminal is wanted where the terminal reports a finger's drag as a mouse drag; the spike checks it. Pinch-to-zoom is out: terminals report no pinch (inference, to confirm in the spike).
- 2026-12-07, owner: the key line is responsive: full labels (`n: next`, `p: prev`, …) where they fit the pane's width, short labels in a narrower pane, one glyph saying what each key does, since a plain Button draws `hotkey: label` (`n: › p: ‹ f: ⤢ r: ↺ h: ← j: ↓ k: ↑ l: →`, 39 columns), so no key is clipped down to 39 columns; below that the right-hand keys still clip, a limit the drag slice revisits when it adds its keys. Not taken: a Text line with hidden Buttons.
- 2026-12-07, session (review of the first slice): the gallery keys each picture by its call's `tool_use_id` and the picture's index within that call, not by the row's `requestId` and position, which named different pictures as parallel Reads finished out of order and counted a picture twice when the same call was drawn in a group and in its own row.
- 2026-12-07, session: the wheel keeps the source pixel under the pointer still on every axis the picture is already cropped on; from fit, the first ticks grow the picture to the pane's width and the pixel drifts on that axis. This is opencode's `zoomAt`, kept as ported; the Acceptance item on the wheel holds for a zoomed view.
- 2026-12-07, session (drag spike, measured): a drag swaps the picture with `$.ui.blit` on a keyed `Image`, at half resolution while the pointer moves and full resolution on release, cut by whole-row copies and native `toBase64`. Measured in herdr, 3 s per arm, interleaved, two rounds: the old per-pixel crop plus JS base64 plus redraw drew 4 to 8 fps (crop 70 to 107 ms); the fast crop with `blit` 21 to 32 fps at full resolution, bound by the bytes (pure transport 18 to 21 fps that round), and 66 fps at half. Not taken: cached tiles moved by a redraw, about 10 fps, since every redraw passes through every loaded mod (50 to 60 ms) though the hook took 0.7 ms; `{ file }` and `{ shm }` sources, which herdr drops (research 0001). The owner dragged the spike in herdr and confirmed it fluid; its log shows 352 drag messages settling in 8 ms on average against 132 ms before, and 14 pane redraws against 336.

- 2026-12-07, session (owner: "ainda tá bem lento, tem que ser muito eficiente"; demo log `/tmp/claude-1000/demo/held3-debug.log`): with the pane open, a wheel tick redraws every row, and the shared hooks worker settled 1130 renders at p50 344 ms, p95 1.19 s, max 1.81 s. Each tick costs a full `ui.render` through every mod, plus `cropRaster`'s per-pixel `subarray`/`set` over up to 524288 pixels and a `String.fromCharCode` + `btoa` encode. Decision: the pane's picture is one keyed `Image` the size of the stage, with the view's crop letterboxed inside it by transparent pixels, so its size never changes with the zoom. A wheel tick, a pan key, `f` and `r` swap it with `$.ui.blit` and redraw nothing. While the wheel is turning the swap is at half resolution; about 150 ms after the last tick (`$.clock.after`), one full-resolution swap follows. The crop uses whole-row copies at full resolution, a 32-bit read per pixel when sampled, and native `toBase64`, as in the drag spike. Only opening, `n`/`p`, a resize and a denied blit redraw. Fermi: today ≥ 1 redraw per tick (p50 344 ms observed); after, 0 redraws, and per tick a half-resolution crop of ≤ 131072 pixels plus its encode, a few ms (inference from the spike's 66 frames a second).

- 2026-12-07, session (review of the blit slice): the transparent margins share the `{ rgba }` source's 2 MiB with the picture, so at fit a picture whose shape differs from the stage gets fewer pixels than before (measured: 4096x200 in a 200x60 stage, 10.2 to 4.1 source pixels per column; 2100x300 in a 40x20 stage, 26.3 to 17.5). Zoomed in, the crop fills the stage and nothing is lost. Accepted for now: the Image stretches its source to fill its cells, so the frame must have the stage's shape. Remedies, if the owner finds fit too soft: a `{ png }` frame, whose transparent margins compress to almost nothing, or a redraw at fit only.

- 2026-12-07, session: closing the pane cancels the pending full-resolution swap (`hooks/zoom.tsx`, the `ui.close` hook), but no test proves it: the test kit cannot raise `ui.close` (no `$.ui.close` on the test engine, `unmount()` raises none, and a test hook may not call `$.ui.close` since the mod never does). Accepted as a known gap rather than adding a production call for tests' sake; a regression would show as one stray transcript redraw about 150 ms after esc. The cancel on a view key and on `n`/`p` is proved (each test fails with its cancel removed).

- 2026-12-07, session (owner after the blit slice: "agora sim... só o arrastar que não faz nada ainda"; log `/tmp/claude-1000/demo/fresh-debug.log`: 242 wheel events, 417 renders in the whole session, render p50 57.9 ms against 344 ms before, no `hook failed`): the drag is a `Client` over the stage (`hooks/viewer-client.ts`), not focused, so the pane's keys and the wheel keep reaching their hooks; the Client's pointer events carry no wheel. On a left `down` it holds the pointer, and posts each `move` and the `up` with the start cell and the current cell, sub-cell where the terminal reports pixels; a lost message never loses where the drag began. The `ui.message` hook pans with `panBy` from the view the drag began at, swaps at half resolution per move and at full resolution on `up`, through the blit slice's swap and its rest-timer cancel. On a phone the same pointer events come from touch (an inference from the Client contract; unverified on a device). The arrow keys and +/- move to a later slice.

- 2026-12-07, session (review of the drag slice): a move with no button after a left `down` ends the drag, since the Client contract says a held move carries its button, so a lost `up` never leaves a hover panning. A wheel tick or a view key during a held drag rebases the drag at the pointer's current cell, so the next move pans from the new view without a jump. Changing picture (`n`/`p`, opening, closing) ends any drag, because the Client leaves the tree while the next picture decodes and its drag count starts again.

- 2026-12-07, session (drag repair): the drag's base is keyed by drag number alone, since every picture change ends the drag and a picture-key check could never fail a test. A buttonless move makes the Client post `end`, and the hook ends the drag and swaps the current view once at full resolution, so a lost `up` never leaves a half-resolution picture. `parseCell` keeps its finite-number check as boundary parsing though a post's JSON cannot carry a non-finite number, so no test proves it.

### Acceptance

- Tests (red first): the zoom button opens the pane at the pressed picture with `i of N`; `n` and `p` move and wrap; `f` toggles fit and fill; `r` resets; a wheel tick keeps the source pixel under the pointer still (pure geometry test); the level buttons are gone.
- `claude plugin test .`, `claude plugin validate .`, `se-gates check` and `living-docs check` pass.
- Demo: inside herdr the owner opens a picture, moves with `n` and `p`, and zooms at the pointer with the wheel.

### Plan

- S1: the opencode-style viewer pane (gallery n/p with i of N, f fit/fill, r reset, wheel zoom at the pointer, h/j/k/l pan) | files: hooks/view.ts, hooks/gallery.ts, hooks/zoom.tsx, hooks/register.tsx, tests/view.test.ts, tests/zoom.test.tsx | after: none
- S3: a wheel tick or a view key swaps the pane's picture with a blit and redraws nothing | files: hooks/raster.ts, hooks/zoom.tsx, tests/zoom.test.tsx | after: S1, the drag spike
- S2: a Client over the picture pans it on drag (mouse, and touch where the surface sends it) | files: hooks/zoom.tsx, hooks/viewer-client.ts, tests/zoom.test.tsx | after: S3
- S4: the arrow keys and +/- in the pane | files: hooks/zoom.tsx, tests/zoom.test.tsx | after: S2
