---
type: ADR
title: The image core is Rust compiled to WebAssembly behind a TypeScript shim
description: The image core (decode, resize, crop, sample, PNG encode) is a Rust crate compiled to WebAssembly and loaded with $.wasm.compile behind a TypeScript shim.
owner: Klock Tecnologia
status: Accepted
timestamp: 2026-12-07T12:32:16Z
---

# 0001. The image core is Rust compiled to WebAssembly behind a TypeScript shim

## Context

The mod decoded and converted pictures by running `sips` or `magick` through `$.process.run`, with scratch files under TMPDIR (`hooks/convert.ts`). That tied full-resolution zoom to an installed `magick`, left SVG to yet another tool (issue 0008), and spawned a process per open; issue 0007 already found a process per key too slow. The mods API compiles a WebAssembly binary the plugin ships, up to 64 MiB, in the hooks' own environment, with no imports but what the module is handed (`.claude-plugin/types/claude-code/index.d.ts`, `wasm.compile`).

## Decision

The image core is a Rust crate compiled to `wasm32-unknown-unknown` and committed as a binary the shim loads with `$.wasm.compile`: decoding, resizing, cropping, sampling and PNG encoding. A TypeScript shim keeps the hooks, the JSX, the gallery and the view geometry, and hands the core bytes; the core touches no host call. Chosen by the owner on 2026-12-07, after a spike proved the module compiles and decodes under `claude plugin test .` (issue 0011).

## Options considered

- Rust compiled to WebAssembly behind a TypeScript shim (chosen): no external tool, no process, no scratch file; one binary for every platform.
- Keep TypeScript with `sips` and `magick` (the existing pattern): nothing to build, but zoom and conversion depend on what the machine has installed.
- A native Rust binary run by `$.process.run`: one binary per platform and a process per call.

## Consequences

- The repository commits the built `.wasm`, since the plugin installs from the repository itself; the toolchain is pinned so a rebuild reproduces it.
- Tests drive the real core inside `claude plugin test .` instead of mocking `sips` and `magick` processes.
- Fitness functions: the `der.png` decode stays under 300 ms in the test harness; the committed `.wasm` matches a rebuild from the pinned toolchain; no hook runs `sips` or `magick` (`grep` of `hooks/`).
- The README no longer asks for `sips` or `magick`.
