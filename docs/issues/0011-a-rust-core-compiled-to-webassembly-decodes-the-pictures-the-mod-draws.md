---
type: Issue
title: A Rust core compiled to WebAssembly decodes the pictures the mod draws
description: A Rust core compiled to WebAssembly and loaded with $.wasm.compile decodes the pictures, behind a TypeScript shim.
status: open
timestamp: 2026-12-07T12:30:21Z
---

## 0011. A Rust core compiled to WebAssembly decodes the pictures the mod draws

## What / Why

The mod decodes and converts pictures by running `sips` or `magick` through `$.process.run` with scratch files under TMPDIR (`hooks/convert.ts`). A Mac with only `sips` gets no full-resolution crop, SVG needs another tool (issue 0008), and each open spawns a process. On 2026-12-07 the owner asked to move the core to Rust behind a thin shim.

Evidence (2026-12-07): the mods API compiles a WebAssembly binary the plugin ships, up to 64 MiB, in the hooks' own environment, with no imports but what the module is handed (`.claude-plugin/types/claude-code/index.d.ts`, `wasm.compile`, line 4887). The plugin installs from the repository itself (`.claude-plugin/marketplace.json`, `"source": "./"`), so the binary is committed.

### Scope

- Spike first: a Rust crate compiled to `wasm32-unknown-unknown` decodes PNG, JPEG, GIF and WebP to RGBA, loaded by the shim with `$.wasm.compile`; prove it loads under `claude plugin test .` and measure the decode of `/tmp/claude-1000/zoomdemo/der.png` (1568x2178).
- Then the migration: the core takes decode, resize, crop, sampling and PNG encoding; the shim keeps the hooks, the JSX, the gallery and the view geometry. `sips`, `magick` and the scratch files leave.

### Decision

- 2026-12-07, owner: the core is Rust compiled to WebAssembly, loaded with `$.wasm.compile`, behind a TypeScript shim. Not taken: keeping TypeScript with `magick` and `sips`; a native Rust binary run by `$.process.run`, one per platform and one process per call, which issue 0007 found too slow per key.
- 2026-12-07, session: the view geometry and the gallery stay in the shim: pure arithmetic per key gains nothing from a crossing into WebAssembly.
- 2026-12-07, session: an ADR is written once the spike proves the module loads in the test harness and decodes fast enough; until then the decision lives here.
- 2026-12-07, owner: CI rebuilds the `.wasm` with the pinned toolchain and fails when it differs from the committed one only on release and on manual dispatch, following the rule that heavy jobs run on dispatch. Not taken: on every pull request. Risk kept: a pull request may merge a stale `.wasm` until the next release or dispatch.
- 2026-12-07, owner: issue 0009's viewer runs in parallel with this issue, in its own worktree; this issue's first slice keeps the `decodeRaster(host, path)` and `convertedPng(host, output, input)` signatures, so the viewer keeps decoding through them, and the zoom decode moves to the core only after both land. Not taken: one after the other.
- 2026-12-07, session (two review rounds and an advisor on the core): every input inside the core's limits returns a status, never a trap. Root cause of the traps: `Limits::max_alloc` charges only the decoder's output buffer (`image` 0.25 `ImageReader::decode`), while zune-jpeg also allocates an `i16` coefficient store per component at coded resolution, copies the input again, and a CMYK JPEG reports `Rgb8`; so a JPEG peaks near 2 × input + 11 B per pixel. A refused allocation cannot become a status on wasm32-unknown-unknown with rustc 1.99.1 (`set_alloc_error_hook` and `#[alloc_error_handler]` unstable, panic strategy abort). Chosen: one derived knob, `max_alloc` 94 MiB: a 4-component 4:4:4 JPEG measured 11.04 B per pixel, so 96 MiB came to 481.4 MiB against a 480 MiB budget (the 512 MiB maximum less 32 MiB for allocator overhead the native count does not see), and 94 MiB leaves headroom; proved by a native peak test (a counting allocator in tests) over the decoder paths and by boundary tests on the built core. Not taken: a cost table per format checked before decoding (admits more, but mirrors third-party internals and holds only for the pinned lock); raising the memory maximum.
- 2026-12-07, session (review): a JPEG counts as truncated only when no end-of-image marker follows its last start-of-scan segment, so a phone's trailer after the end marker (a Samsung trailer, a motion photo's video) no longer refuses the picture. The check walks the marker stream from SOI, skipping each length-prefixed segment and the entropy data after each SOS, and stops at the first end-of-image marker, so bytes after it are never read as markers.
- 2026-12-07, session: the 512 MiB memory cap is linked by `core/build.rs` (`cargo::rustc-link-arg-cdylib`), since cargo reads `.cargo/config.toml` only from the working directory and the rebuild runs from the repository root.
- 2026-12-07, owner (third review round, the loop closed): one last round. The marker walk, which already visits every segment, adds up the APP1 and APP2 payload bytes and refuses a JPEG with over-limits above 8 MiB of them, since zune-jpeg keeps one extra copy of every ICC (APP2) segment and two of extended XMP (APP1) (zune-jpeg-0.5.15 headers.rs:589-593, 628-633; decoder.rs:372-378) and 62.5 MiB of them trapped; a real ICC profile is kilobytes and real XMP under 1 MiB. Fallback, binding: if the next review finds another class of trap inside the limits, this Decision changes to "a trap is contained by the shim and renders `next(e)`" and the core lands without another round. Not taken: accepting the contained trap now; lowering the file cap from 64 to 16 MiB.
- 2026-12-07, session, applying the owner's fallback: the closing review found another class of trap inside the limits (the marker walk and zune-jpeg disagree on segment boundaries: FF 01, FF D0 to D7 and a second FF D8 before the first scan are length-prefixed to zune-jpeg and not to the walk, so APP2 segments hidden behind them escape the sum; 62.5 MiB of them trap the built core). So the rule now reads: the core returns a status for every input it measures, and a trap on a crafted file is contained by the shim, which renders `next(e)`; the core lands without another round. Known and open: crafted files of many tiny extended-XMP segments cost zune-jpeg quadratic time (40000 segments, 3 MiB, 37 s; 8.4 MiB, 221 s), a hang rather than a trap; a cap on the count of APP1 segments in the walk would bound it, an owner decision.

### Acceptance

- Spike (2026-12-07, done): a crate on `image` 0.25 (features `png`, `jpeg`, `gif`, `webp`, no default features), `opt-level = 3`, `lto`, `panic = "abort"`, built with `cargo build --release --target wasm32-unknown-unknown` on rustc 1.99.1, gives a 642526-byte `.wasm`. A throwaway mod loading it with `$.wasm.compile('./core.wasm')` passed under `claude plugin test .`: compile 16 ms, decode of `der.png` (1568x2178) to 13660416 RGBA bytes in 47 ms. In Node the same decode takes about 27 ms, a JPEG of it about 50 ms, and a 4704x6534 PNG shrunk to 4096 about 280 ms; `magick 'png:der.png[0]' -resize '4096x4096>' -depth 8 rgba:out` takes about 210 ms. Under the 300 ms threshold: the migration goes ahead.
- S1: a `Read` of a JPEG, GIF or WebP, a PNG `Read` over 2 MiB, and a saved MCP picture are converted by the core, shrunk to 1024 pixels on the longest side, with no process run; bytes that are no picture, a truncated file or a header past the core's limits render exactly `next(e)`; the committed `hooks/core.wasm` matches a `--locked` rebuild with the pinned toolchain, and no hook names `sips`.
- S2: the zoom decode runs in the core for every picture, with no `magick` and no scratch file.
- S3: CI rebuilds and compares the `.wasm` on release and manual dispatch; the README asks for no external tool.

### Plan

- S1: every conversion runs in the core: a Read of a JPEG, GIF or WebP, a PNG over 2 MiB, and a saved MCP file are decoded, shrunk to 1024 pixels a side and encoded as PNG by the WebAssembly core; no `sips`, `magick` or scratch for conversion | files: core/Cargo.toml, core/Cargo.lock, core/build.rs, core/src/lib.rs, rust-toolchain.toml, hooks/core.wasm, hooks/core.ts, hooks/convert.ts, hooks/saved.ts, tests/core.test.tsx, tests/fixtures.ts, tests/render.test.tsx | after: none
- S2: the zoom decode runs in the core, for a Read's file and for a picture with no file; `magick`, `throughScratch` and the scratch files leave | files: hooks/core.ts, hooks/convert.ts, hooks/zoom.tsx, core/src/lib.rs, hooks/core.wasm, tests/core.test.tsx, tests/render.test.tsx | after: S1, issue 0009 S1
- S3: CI rebuilds the `.wasm` on release and manual dispatch and fails on a difference, and runs the core's native `cargo test` (the only guard that tells a trap from a status, since a mounted row renders `next(e)` for both); the README drops `sips` and `magick` | files: .github/workflows/ci.yml, .github/workflows/release.yml, README.md | after: S2
