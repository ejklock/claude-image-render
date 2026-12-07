//! Caps the module's linear memory at 512 MiB, since the engine caps none.
//! A build script rather than a cargo config file, because cargo reads a config from the working directory only, so a build started from the repository root would miss `core/.cargo/config.toml`.

fn main() {
    println!("cargo::rustc-link-arg-cdylib=--max-memory=536870912");
}
