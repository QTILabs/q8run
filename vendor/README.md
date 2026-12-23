# vendor/zen-engine

`zen-engine` 2.1.8 (crates.io) with `rquickjs` raised from 0.10 to 0.15 and the code adapted to its API
(`async_with!` returns `Result<_, JobError>`, loader `attributes` parameter, `Type::Proxy`).
Reason: `rquickjs-sys < 0.15` vendors quickjs-ng with use-after-free bugs (RUSTSEC-2026-0709), and no
released `zen-engine` allows `rquickjs >= 0.11`. Wired in via `[patch.crates-io]` in the root `Cargo.toml`.
Drop this directory once upstream `zen-engine` depends on `rquickjs >= 0.15`.
