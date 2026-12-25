# Contributing

Questions, bug reports and results that look wrong are all welcome as [issues](https://github.com/Ferinjoque/ldos-scope/issues/new/choose). You don't need to send code.

## If your Kwant system doesn't work

Open an issue with the shortest script that builds the system and the message you got. If the export worked and the picture looks wrong, attach the result file and say what you expected. Leave out anything you can't share, because issues are public.

## If you want to change the code

Open an issue first for anything larger than a fix, so we can agree on it before you spend time.

You need Rust with the `wasm32-unknown-unknown` target, Node 22 or later and pnpm. The README has the commands that build and start the app. Run the checks for the part you changed.

| Part | Checks |
| --- | --- |
| Solver, in `crates` | `cargo test --release` and `cargo clippy --all-targets -- -D warnings` |
| App, in `web` | `pnpm check`, `pnpm test`, then `pnpm build`, `pnpm preview` and `pnpm smoke http://localhost:4173/` |
| Exporter, in `python` | `python -m pytest tests` with Kwant installed and `PYTHONPATH=.` |

A change to the physics needs a test against a known answer or against Kwant. A change to the result file has to keep version 1 files opening, and belongs in `docs/result-format.md`.
