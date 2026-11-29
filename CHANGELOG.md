# Changelog

## Unreleased

- Add a `⤢ zoom` button under each picture that opens it in a pane: `1`, `2`, `4`, `8` and the mouse wheel zoom, `h`, `j`, `k`, `l` move, `q` or Escape close. For a `Read` the pane crops the original file at full resolution, decoded once with `magick`.
- Draw a large PNG that Claude Code shrinks and hands back as a JPEG on Linux: `magick` now reads the file under the format its first bytes name, not the returned media type.

## 0.1.1

- Draw the pictures of a `Read` or MCP call that the transcript folds into a tool group line such as `Read 1 file`, under that line, in the order of the group's calls.

## 0.1.0

- Draw the PNG that a `Read` returns inline under its tool row, at most 60 columns wide (narrower on a narrow or short terminal), on kitty-graphics terminals.
- Draw a JPEG, GIF or WebP that a `Read` returns, converted to a PNG with `sips` on macOS or `magick`.
- Draw the PNG image blocks that an MCP tool returns, such as a browser screenshot, one picture per block.
- Draw the pictures that Claude Code saved in its own `tool-results` folders and named in `[Image: source: <path>]` lines, which covers screenshots routed through the codemode tool; a path such a line names outside those folders is never read.
- Shrink a PNG over 2 MiB to at most 1024 pixels on its longer side from its file, for MCP pictures and for a `Read`.
- Leave every other file, image block and tool as Claude Code draws it.
