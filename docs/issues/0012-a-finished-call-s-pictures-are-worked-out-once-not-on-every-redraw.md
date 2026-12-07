---
type: Issue
title: A finished call's pictures are worked out once, not on every redraw
description: A finished tool call's drawn pictures are held by its tool_use_id, so a redraw (every wheel tick and key of the zoom pane redraws every row) no longer converts them again and blocks the shared hooks worker.
status: closed
timestamp: 2026-12-07T15:50:38Z
---

## 0012. A finished call's pictures are worked out once, not on every redraw

## What / Why

A finished tool call's pictures are worked out again on every redraw of its row: `hooks/register.tsx` › register calls `drawablePictures` each time the engine renders the `ToolUse` or `ToolGroup` row, and a picture that needs converting is converted each time. The zoom pane calls `$.ui.invalidate('ui.render')` on every wheel tick and key, and every redraw re-renders every row through one hooks worker shared by every mod, so the conversions pile up.

Evidence, the owner's live demo on 2026-12-07 (`/tmp/claude-1000/demo/viewer-debug.log`, two picture rows, the pre-core build): 108 conversions (`sips` then `magick`) in one session, bunched with the wheel ticks (24 in the second before the first failure at 14:08:13, 16 before those at 14:08:29); other mods' renders settled in up to 1.18 s; 27 renders failed (`hook failed: image-render+codemode+mermaid-render+token-usage … errorChars=51 (ui.render; skipped)`), so the engine drew its own row or pane in their place. With the WebAssembly core one conversion costs 40 to 45 ms of synchronous worker time (median of 7, a 1600x1200 16-bit PNG and a 1568x2178 PNG, `hooks/core.wasm`), so each redraw costs about 45 ms per converted picture in the transcript and blocks every mod meanwhile.

### Scope

- A finished call's drawable pictures are worked out once and reused on every later redraw of any row that shows that call: its own `ToolUse` row, a collapsed `ToolGroup`, the fullscreen transcript.
- A call that is still running, errored or interrupted is not held; a call that finishes later is worked out once then.
- Out: caching across sessions or processes; the zoom pane's own decode (issue 0011 S2).

### Decision

- 2026-12-07, session: the pictures are held per call, keyed by the call's `tool_use_id` (on `ToolUse` and `ToolGroupCall`; a group call without one is worked out on each redraw, as today), since a finished call's answer, once it carries a picture, never changes. Not taken: a key from the picture's bytes, which costs a hash of up to megabytes per redraw.
- 2026-12-07, session: a held entry keeps the drawn PNG, which the gallery already keeps for the same call, so the hold adds little memory.
- 2026-12-07, session, after review: a call's answer, an empty one included, is held only when every host call made while working it out succeeded. A failed host call (`fs.stat`, `fs.read`, `env.get`, `wasm.compile`, or one the host fails after its 30-second hook budget) is caught below the row hook and looks like "no picture", so holding it would hide the picture until the plugin reloads; such a call is worked out again on the next redraw, as before this issue. The row hook watches the host it passes down, so `hooks/saved.ts`, `hooks/convert.ts` and `hooks/core.ts` stay unchanged. A picture the core refuses (over its limits, not a picture) makes no failed host call and is held, so it is not converted again.
- 2026-12-07, session: the watched host spells out the environment variables the picture path reads (`TMPDIR`, `CLAUDE_CONFIG_DIR`, `HOME`), since the hooks loader accepts `$.env.get` only with a literal name; any other name rejects, so a later change that reads a new variable must add it there, and until it does that call is never held.
- 2026-12-07, session, after the live demo: the watched host's `compile` always calls `$.wasm.compile('./core.wasm')`. A forward of a variable (`$.wasm.compile(source)`) passed every test, but the live host loads a `.wasm` file only from a literal at the call site, so no picture that needs the core was drawn; `$.wasm` passed as a value fails the hooks loader. `claude plugin validate .` shows the fault as a `wasm: bytes made at run time` line, which is gone now.
- 2026-12-07, session, after the live demo (`hc read t109`, log `/tmp/claude-1000/demo/s3-debug.log`): an empty answer is never held; only an answer with at least one picture, worked out with no failed host call, is held. Live, a fresh session's Read rows drew nothing, a forced redraw (ctrl+l) still drew nothing, a reload of the module drew both, and a new Read after the reload drew nothing again: the first render that sees a call finished has no picture to draw yet, and holding that empty answer hid the picture for good. The tests passed because the harness mounts a finished call with its output already in place. Cost: a call with no drawable picture is worked out on every redraw, which is free for a call with no picture and converts a refused picture again each time, as before this issue. This replaces the earlier bullets' holding of an empty answer.
- 2026-12-07, session (review of the empty-answer fix): a render that finds another render's answer for the same call still pending waits for it, and works the call out itself when that answer comes back empty, so two overlapping renders of one call never leave the newer one drawing nothing.

### Acceptance

- Tests (red first): a finished Read whose picture needs converting, drawn ten times, converts once; the same call drawn in a group and in its own row converts once; a Read drawn while running and again finished converts once, after it finishes; two different calls convert once each.
- `claude plugin test .`, `claude plugin validate .`, `se-gates check` and `living-docs check` pass.
- Demo: in herdr, wheel zooming in the viewer with picture rows in the transcript leaves the debug log with no `hook failed` for `ui.render`.
