# ldos-scope

Quantum transport through graphene nanoribbons and nanowires, solved in the browser. Pick a device and the page computes its transmission T(E) and the local density of states on every atom. Drag the energy cursor and the atoms recolour to show where the electrons sit at that energy.

The solver is Rust compiled to WebAssembly and runs in Web Workers in the tab. There is no server and nothing to install.

## What it computes

The model is orthogonal tight-binding with one orbital per atom and nearest-neighbour hopping. The devices are a zigzag ribbon, an armchair ribbon and a simple-cubic wire, each between two clean semi-infinite leads. On top of that you can add a smooth gate barrier, Anderson disorder with a seed, and vacancies.

For each energy the solver runs a recursive Green's function sweep along the device. Lead self-energies come from Lopez Sancho decimation. One sweep gives the transmission, the total DOS and the LDOS on every atom. The lead bands come from H(k) = H00 + H01 e^{ik} + h.c.

Decimation loses precision where a lead band is flat or folds at a commensurate energy (E = 0 in a chain) if the broadening is tiny. The leads therefore use eta = 1e-5 eV while the device uses 1e-9.

## Speed

One energy on a 4,000-atom zigzag ribbon takes 17.5 ms natively and 38 ms in WebAssembly with SIMD on one thread. A 5,000-atom cubic wire with 100 atoms per cell takes 115 ms and 400 ms, because the cost grows with the cube of the cell size. The page spreads the 241 energies of a sweep across one worker per spare core, and the energy under the cursor is solved first.

## Tests

`crates/negf-core/tests/physics.rs` checks results with known answers:

- a 1D chain has T = 1 inside the band and 0 outside, and its LDOS matches the bulk formula;
- a clean wire's T(E) counts the open transverse modes;
- a zigzag ribbon has one channel near E = 0;
- armchair ribbons follow the metallic and gapped width families;
- a mirrored device has the same T.

`crates/negf-core/tests/cross_check.rs` builds the whole device Hamiltonian as one dense matrix, inverts it directly and compares T and the LDOS with the recursive solver, with disorder, gates and vacancies switched on. They agree to 1e-6 relative.

The web app has unit tests (Vitest) and a headless smoke test that loads the page, steps the energy, switches devices and restores a shared URL.

## Build

You need Rust with the `wasm32-unknown-unknown` target, Node 22 and pnpm.

```sh
cargo test -p negf-core            # solver tests
cargo run --release -p negf-core --example bench

cd web
pnpm install
pnpm wasm                          # builds the solver into web/src/wasm
pnpm dev                           # http://localhost:5173
pnpm test && pnpm check
pnpm smoke http://localhost:5173/  # with the dev server running
```

`pnpm wasm` downloads the wasm-bindgen CLI that matches `Cargo.lock` into `tools/` on its first run.

## Layout

`crates/negf-core` holds the lattices, potentials, lead self-energies, the recursive Green's function solver and the lead bands, in pure Rust on faer. `crates/negf-wasm` exposes it to JavaScript as a `Simulation` class. `web` is Vite, Svelte 5 and three.js. The device state lives in the URL, so a link reopens the same device at the same energy.

## Next

Energy-resolved bond currents, TBtrans import, and Python wheels of the same core.
