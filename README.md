# image-render: inline images and an image viewer for Claude Code

[![CI](https://github.com/ejklock/claude-image-render/actions/workflows/ci.yml/badge.svg)](https://github.com/ejklock/claude-image-render/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ejklock/claude-image-render)](https://github.com/ejklock/claude-image-render/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)](https://docs.claude.com/en/docs/claude-code/plugins)

**image-render** is a Claude Code plugin that shows the images Claude Code
reads as inline image previews, right under the tool row in the terminal
transcript. A `Read` of a PNG, JPEG, GIF or WebP, and a screenshot that an MCP
tool such as Playwright returns, show up as pictures instead of a file name or
a line of alt text. A click opens any of them in a zoomable, draggable image
viewer with a gallery of every picture in the session.

It uses the mods API's `ui.Image` on terminals that speak the kitty graphics
protocol (Ghostty, kitty, WezTerm), and converts pictures with a small Rust
core compiled to WebAssembly, so it needs no image tool on the machine.

![A terminal session in which Claude Code takes a Playwright screenshot and reads a JPEG, and the plugin draws both pictures inline under their tool rows](docs/media/demo.gif)

## Quick install

In Claude Code, run:

```
/plugin marketplace add ejklock/claude-image-render
/plugin install image-render@image-render
```

Or in one line:

```
/plugin install image-render --marketplace ejklock/claude-image-render
```

**Requirements:** Claude Code with the mods API (tested on 2.1.335) and a
terminal that speaks the kitty graphics protocol. ImageMagick's `magick` is
optional: with it, the viewer crops the original file of a `Read` at full
resolution; without it, the viewer shows the transcript's picture.

## What it draws

Every picture is at most 60 columns wide, narrower on a narrow or short
terminal, and sits under Claude Code's own tool row, which stays as it is,
with a `⤢ zoom` button under it.

| Where | What | How it is drawn |
| --- | --- | --- |
| `Read` of a PNG | The image the tool returned | From the returned bytes |
| `Read` of a JPEG, GIF or WebP | The image the tool returned | Converted to a PNG by the plugin's WebAssembly core, then drawn |
| An MCP tool's result (a browser screenshot, say) | Each PNG image block, one picture per block | From the block's bytes |
| The codemode tool, or any result that names a saved picture in an `[Image: source: <path>]` line | The picture Claude Code saved in its own `tool-results` folders | From the saved file: a `.png` as it is, a `.jpg`, `.jpeg`, `.gif` or `.webp` converted; a file with another extension is left as Claude Code draws it |
| A PNG over 2 MiB, such as a full-page screenshot | The saved file of an MCP picture, or the image of a `Read` | Shrunk by the core to a PNG at most 1024 pixels on its longer side, then drawn |

When the core cannot read a picture (bytes that are no picture, a truncated
file, or one past its memory limits), the row renders as Claude Code draws it.
Other files, other image blocks and other tools render exactly what Claude Code
draws. A finished call's pictures are worked out once and reused on every
redraw.

Two `Read` calls, a diagram and a dashboard screenshot, folded into one
`Read 2 files` line, each picture with its `⤢ zoom` button:

![Claude Code in kitty reading a PNG diagram and a dashboard screenshot, with both images drawn inline under the Read 2 files line and a zoom button under each](docs/media/inline-pictures.png)

A screenshot from a browser MCP tool:

![A Playwright screenshot drawn inline under its tool row](docs/media/playwright-screenshot.png)

A JPEG that `Read` returned:

![A JPEG file drawn inline under the Read row that returned it](docs/media/read-jpeg.png)

## Image viewer

A click on `⤢ zoom` under a picture opens it in a viewer pane, after
opencode's image viewer. Its head shows the picture's name, its place among
every picture drawn in the session (`2 of 5`) and `esc`. The click reaches
the plugin when Claude Code runs fullscreen. In the viewer:

| Input | What it does |
| --- | --- |
| Mouse wheel | Zoom in or out around the pointer, from the whole picture to 32 times |
| Drag with the left button | Pan the picture under the pointer, like a canvas |
| `n`, `p` | Next or previous picture of the session |
| `f` | Toggle between fit (the whole picture) and fill (the pane covered) |
| `r` | Reset to the whole picture |
| `h`, `j`, `k`, `l` | Pan left, down, up, right by half the view, stopping at the edges |
| Escape | Close the viewer |

On a narrow pane the key line turns into short glyphs (`› ‹ ⤢ ↺ ← ↓ ↑ →`).

![The image viewer zooming into a dashboard's revenue chart with the mouse wheel, then panning it by dragging with the left button](docs/media/viewer.gif)

Zoomed in on the chart, the viewer crops the original file at full
resolution, so small labels stay sharp:

![The image viewer zoomed in on a dashboard's revenue chart, with the file name, its place in the gallery (2 of 2) and the key line](docs/media/viewer-zoom.png)

A wheel tick, a key or a drag swaps only the viewer's picture (`$.ui.blit`):
nothing else in the transcript is redrawn, at half resolution while you move
and at full resolution once you stop. For a `Read`, the viewer decodes the
original file once with `magick` and crops it in memory, so small text in a
dense diagram stays sharp. A picture with no file (an MCP image block) or a
machine without `magick` gets the transcript's picture scaled instead.

## Terminals

- **Ghostty, kitty and WezTerm** speak the kitty graphics protocol and draw the
  pictures.
- **herdr** identifies itself as libghostty, so Claude Code does not detect
  kitty graphics there and draws only the alt text. Start Claude Code with
  `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1`:

  ```sh
  CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1 claude
  ```

  The plugin sends each picture as data, not as a file name, which herdr
  forwards.
- **Any other terminal** renders exactly what Claude Code draws.

## What it never does

- It rewrites nothing that the model, the session log or the prompt sees: it
  only adds a picture to what the terminal shows.
- It uses no network, and no image data leaves the machine.
- It reads a path named by an `[Image: source: <path>]` line only when the path
  lands, symbolic links resolved, in Claude Code's own `tool-results` folders
  (`<config dir>/projects/<project>/<session>/tool-results/`); a relative path,
  a `..` segment or a symbolic link out of the folder is refused. Beyond those
  it reads only the file a `Read` already read (for the viewer's full-resolution
  crop) and its own scratch file under `$TMPDIR/image-render/`
  (`/tmp/image-render/` when `TMPDIR` is unset), which it removes.
- It draws from bytes, never from a file name.

## How it works

The plugin is a Claude Code mods hook module
([hooks/register.tsx](hooks/register.tsx)). It hooks `ui.render` for
`ToolUse`, and for a finished `Read` or MCP call that yields a picture it
renders the engine's own row followed by a `ui.Image` of the PNG bytes. A call
that the transcript folds into a `ToolGroup` count line (`Read 1 file`) draws
its picture under that line instead; an expanded group is left to its rows.

Pictures are decoded and re-encoded by a Rust core
([core/src/lib.rs](core/src/lib.rs)) built for `wasm32-unknown-unknown` and
loaded with `$.wasm.compile`: one instance per picture, under a fixed memory
budget, so a hostile file returns a status instead of a crash. The viewer
([hooks/zoom.tsx](hooks/zoom.tsx), [hooks/view.ts](hooks/view.ts)) is a pane
with a keyed `Image` that it swaps with `$.ui.blit`, and a `Client`
([hooks/viewer-client.ts](hooks/viewer-client.ts)) over the picture that
reports drags.

## Development

```sh
npm ci
claude plugin validate .
claude plugin test .
claude --plugin-dir .  # try the working copy in a session
```

The built core, `hooks/core.wasm`, is committed. To rebuild and test it (Rust
from `rust-toolchain.toml`, target `wasm32-unknown-unknown`):

```sh
cargo build --manifest-path core/Cargo.toml --release --target wasm32-unknown-unknown --locked
cp core/target/wasm32-unknown-unknown/release/image_core.wasm hooks/core.wasm
cargo test --manifest-path core/Cargo.toml --locked --release -- --test-threads=1
node core/tests/boundary.mjs
```

## License

MIT, see [LICENSE](LICENSE).
