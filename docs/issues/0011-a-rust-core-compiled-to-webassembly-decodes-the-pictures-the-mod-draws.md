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

### Acceptance

- Spike (2026-12-07, done): a crate on `image` 0.25 (features `png`, `jpeg`, `gif`, `webp`, no default features), `opt-level = 3`, `lto`, `panic = "abort"`, built with `cargo build --release --target wasm32-unknown-unknown` on rustc 1.99.1, gives a 642526-byte `.wasm`. A throwaway mod loading it with `$.wasm.compile('./core.wasm')` passed under `claude plugin test .`: compile 16 ms, decode of `der.png` (1568x2178) to 13660416 RGBA bytes in 47 ms. In Node the same decode takes about 27 ms, a JPEG of it about 50 ms, and a 4704x6534 PNG shrunk to 4096 about 280 ms; `magick 'png:der.png[0]' -resize '4096x4096>' -depth 8 rgba:out` takes about 210 ms. Under the 300 ms threshold: the migration goes ahead.
- S1: a `Read` of a JPEG, GIF or WebP, a PNG `Read` over 2 MiB, and a saved MCP picture are converted by the core, shrunk to 1024 pixels on the longest side, with no process run; bytes that are no picture, a truncated file or a header past the core's limits render exactly `next(e)`; the committed `hooks/core.wasm` matches a `--locked` rebuild with the pinned toolchain, and no hook names `sips`.
- S2: the zoom decode runs in the core for every picture, with no `magick` and no scratch file.
- S3: CI rebuilds and compares the `.wasm` on release and manual dispatch; the README asks for no external tool.

### Plan

- S1: every conversion runs in the core: a Read of a JPEG, GIF or WebP, a PNG over 2 MiB, and a saved MCP file are decoded, shrunk to 1024 pixels a side and encoded as PNG by the WebAssembly core; no `sips`, `magick` or scratch for conversion | files: core/Cargo.toml, core/Cargo.lock, core/src/lib.rs, rust-toolchain.toml, hooks/core.wasm, hooks/core.ts, hooks/convert.ts, hooks/saved.ts, tests/core.test.tsx, tests/render.test.tsx | after: none
- S2: the zoom decode runs in the core, for a Read's file and for a picture with no file; `magick`, `throughScratch` and the scratch files leave | files: hooks/core.ts, hooks/convert.ts, hooks/zoom.tsx, core/src/lib.rs, hooks/core.wasm, tests/core.test.tsx, tests/render.test.tsx | after: S1, issue 0009 S1
- S3: CI rebuilds the `.wasm` on release and manual dispatch and fails on a difference; the README drops `sips` and `magick` | files: .github/workflows/ci.yml, .github/workflows/release.yml, README.md | after: S2
