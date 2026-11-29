---
type: Issue
title: A large PNG that Read hands back as a JPEG is drawn on Linux
description: Claude Code hands a shrunk PNG back as image/jpeg, and magick refuses the PNG under a jpeg coder, so no picture is drawn on Linux.
status: closed
timestamp: 2026-11-29T01:13:14Z
---

## 0006. A large PNG that Read hands back as a JPEG is drawn on Linux

## What / Why

On Linux a `Read` of a large PNG draws no picture. Claude Code shrinks the image and hands the output back as `image/jpeg`, while the file on disk is still a PNG. `convertedPng` in `hooks/convert.ts` takes the format from that MIME type; `sips` is absent off macOS, so the fallback runs `magick 'jpeg:<path>[0]'`, which refuses the PNG.

Evidence (2026-11-28, Linux, Ghostty inside herdr, working copy on `7a0b3d6` plus the zoom prototype):

- The session log `~/.claude/projects/-Volumes-Developer-www-klock-tecnologia-claude-image-mod/*.jsonl` records the `Read` of `/tmp/claude-1000/zoomdemo/der.png` (1568x2178, 284953 bytes) as `toolUseResult.file.type: image/jpeg`, `displayWidth: 1440`, `displayHeight: 2000`.
- `magick 'jpeg:der.png[0]' -resize '1024x1024>' png:out.png` exits 1 with `Not a JPEG file: starts with 0x89 0x50`; the same command with `png:` exits 0.
- The same session draws `assets/icon.png` (512x512, handed back as `image/png`) with no conversion.
- On macOS `sips` reads the file whatever the MIME says, so the defect shows only where `magick` runs; that macOS is unaffected is an inference from `sipsArgv`.

### Scope

- `magick` gets the coder of the file's real format, read from its leading bytes (PNG, JPEG, GIF, WebP signatures); a file whose bytes match none of them is not converted.
- The explicit coder prefix stays, so `magick` never picks a coder by content on its own.
- `sips`, the size limits and every other path are unchanged.

### Decision

- Pick the `magick` coder from the file's signature, chosen by the owner on 2026-11-28. Not taken: recording the defect and deferring it (the zoom prototype could then be tried only on small images); dropping the coder prefix (lets `magick` choose a coder by content, such as SVG or MSL).

### Acceptance

- Test (red first): a `Read` whose output says `image/jpeg` for a file that is a PNG over the size limit draws the converted PNG on a host without `sips`.
  - 2026-11-28: `a PNG that Read hands back as a JPEG reaches magick with the PNG coder` and `a file whose leading bytes are no known picture never reaches magick` ran red against the working copy, then green.
- `claude plugin test .`, `claude plugin validate .`, `se-gates check` and `living-docs check` pass.
  - 2026-11-28: 250 pass, 0 fail; all gates pass; pull request #3 CI green.
- Demo: the owner sees `der.png` drawn under its `Read` row inside herdr.
  - 2026-11-28: the owner's screenshot shows `der.png` drawn under `Read(/tmp/claude-1000/zoomdemo/der.png)`.
