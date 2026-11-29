---
type: Issue
title: A zoom pane shows a drawn picture at full resolution, cropped and panned by key
description: A zoom pane opened from a button under a picture shows the original at full resolution, cropped and panned by key.
status: closed
timestamp: 2026-11-29T01:19:15Z
---

## 0007. A zoom pane shows a drawn picture at full resolution, cropped and panned by key

## What / Why

A picture under a tool row is drawn at most 60 columns wide, and a dense one (a diagram, a schema, a screenshot of a page) cannot be read there. The owner asked for a dialog that opens on a click and zooms in.

Evidence (2026-11-28, Linux, Ghostty inside herdr):

- `ImageProps` is a leaf with no `onPress`; `Button` children are strings or `Text` only; `$.ui.open` opens a `Pane` drawn by a `ui.render` hook for `component: "Pane"`, seated inline above the prompt or docked beside a fullscreen transcript at most 45% wide (`.claude-plugin/types/claude-code/index.d.ts`, `ImageProps`, `ButtonProps`, `PaneOpenArgs`).
- A click reaches a mod "in the fullscreen terminal" only (`PromptOrigin`, link press docs); the owner saw the pane open once from a fullscreen session and not from another.
- A first prototype scaled the transcript's picture by 1, 2 and 3 in the pane. On `/tmp/claude-1000/zoomdemo/der.png` (1568x2178 ER diagram) the owner found it not enough: the picture is the converted one, at most 1024 pixels on its longest side (`LONGEST_SIDE` in `hooks/convert.ts`), and the pane clips what passes its width, scrolling only vertically.

### Scope

- Under each picture a `⤢ zoom` `Button` opens the pane `image-zoom` with the keyboard and Escape closing it.
- For a `Read`, the pane decodes the original file once with `magick` (pinned coder from its leading bytes) to RGBA, at most 4096 pixels a side, and crops it in memory at each key, drawing an `{ rgba }` source sampled under its 2 MiB and 2048-pixel-a-side limits. Nothing leaves the machine.
- Levels `1`, `2`, `4`, `8`, and the wheel (up zooms in by 1.25, down out, from the whole picture to 16): level N shows a crop of 1/N of each side filling the pane. `h`, `j`, `k`, `l` move the crop by half its size, stopping at the picture's edges.
- Without a file (an MCP picture, whose bytes `fs.write` cannot store) or without `magick` (a Mac with only `sips`), the pane scales the row picture by the level instead; both are follow-ups if the owner wants them.
- A press that cannot open the pane shows a toast with the reason.
- The transcript row is unchanged apart from the button.

### Decision

- A `Button` under the picture opens a `Pane`, chosen by the owner on 2026-11-28. Not taken: a click on the picture itself (an `Image` takes no press, only a `Button` has `onPress`); a full-screen modal (the API has none); dropping the feature.
- Crop and pan the original by key, chosen by the owner on 2026-11-28. Not taken: only lifting the 1024-pixel cap and scaling (still clipped sideways); scaling the transcript's picture (the first prototype, too blurred).
- 2026-11-28: one `magick` run per key was too slow for the owner ("tem que ser bem fluido"), so the pane decodes the original once to RGBA (at most 4096 pixels a side, `-print '%w %h'` reporting the size) and crops it in memory at each key, drawing an `{ rgba }` source sampled under its 2 MiB limit. Not taken: a `magick -crop` per key (about 100 ms each plus a scratch read).

### Acceptance

- Tests (red first): a row with a picture draws `zoom-0`; pressing it opens the pane drawing the picture fitted; level and pan keys change the crop the pane draws; a refused open shows a toast.
  - 2026-11-28: 250 pass, 0 fail, including crops checked pixel by pixel, a key pressed during the decode, a 3000x170 picture, the refused-open toast, an edge pan, the wheel rule `zoomedBy` and pane body sizing.
- `claude plugin test .`, `claude plugin validate .`, `se-gates check` and `living-docs check` pass.
  - 2026-11-28: all pass locally; pull request #3 CI green.
- Demo: in a fullscreen session inside herdr the owner opens `der.png` in the pane and reads a column name at level 4.
  - 2026-11-28: the owner opened `der.png` in the pane inside herdr on Ghostty. The owner waived the pre-merge walkthrough replay on that demo, since a replay cannot drive a fullscreen click or kitty graphics.
- Follow-ups the review left, tracked here by the owner's choice on 2026-11-28 (not taken: closing them before the merge; holding the merge): no test drives the `ui.scroll` hook itself (the harness raises no person-origin scroll); no test reads a raster over 4 MiB in pieces, fails `magick` during the decode, or checks scratch removal after a decode; the optional global `Uint8ArrayConstructor.fromBase64` declaration in `hooks/raster.ts` may clash with a later lib that declares it.
