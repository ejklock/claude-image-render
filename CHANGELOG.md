# Changelog

## Unreleased

- Open a drawn picture in an image viewer after opencode's: the mouse wheel zooms around the pointer up to 32 times, a left-button drag pans the picture like a canvas, `n` and `p` move through every picture of the session (`2 of 5` in the viewer's head), `f` toggles fit and fill, `r` resets, `h`, `j`, `k`, `l` pan by half the view and Escape closes. On a narrow pane the key line turns into short glyphs.
- Keep the viewer fluid: a wheel tick, a key or a drag swaps only the viewer's picture, at half resolution while moving and full resolution once it rests, and redraws nothing else in the transcript.
- Convert JPEG, GIF and WebP pictures and shrink PNGs over 2 MiB with a Rust core compiled to WebAssembly, under a fixed memory budget; `sips` and `magick` are no longer needed for the transcript. `magick`, when present, still gives the viewer its full-resolution crop of a `Read`.
- Work out a finished call's pictures once and reuse them on every redraw, so zooming in the viewer no longer converts every picture in the transcript again.
- Draw a large PNG that Claude Code shrinks and hands back as a JPEG on Linux, read under the format its first bytes name.

## 0.1.1

- Draw the pictures of a `Read` or MCP call that the transcript folds into a tool group line such as `Read 1 file`, under that line, in the order of the group's calls.

## 0.1.0

- Draw the PNG that a `Read` returns inline under its tool row, at most 60 columns wide (narrower on a narrow or short terminal), on kitty-graphics terminals.
- Draw a JPEG, GIF or WebP that a `Read` returns, converted to a PNG with `sips` on macOS or `magick`.
- Draw the PNG image blocks that an MCP tool returns, such as a browser screenshot, one picture per block.
- Draw the pictures that Claude Code saved in its own `tool-results` folders and named in `[Image: source: <path>]` lines, which covers screenshots routed through the codemode tool; a path such a line names outside those folders is never read.
- Shrink a PNG over 2 MiB to at most 1024 pixels on its longer side from its file, for MCP pictures and for a `Read`.
- Leave every other file, image block and tool as Claude Code draws it.
