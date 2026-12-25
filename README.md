<h1><img src="web/brand/mark.svg" width="34" height="32" alt="" valign="middle"> ldos-scope</h1>

[![CI](https://github.com/Ferinjoque/ldos-scope/actions/workflows/ci.yml/badge.svg)](https://github.com/Ferinjoque/ldos-scope/actions/workflows/ci.yml)
[![PyPI](https://img.shields.io/pypi/v/ldos-export?label=PyPI&color=informational)](https://pypi.org/project/ldos-export/)
[![License](https://img.shields.io/badge/license-MIT-informational)](LICENSE.md)
[![Rust](https://img.shields.io/badge/Rust-2024%20edition-b7410e?logo=rust)](crates)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-SIMD-654ff0?logo=webassembly&logoColor=white)](crates/negf-wasm)

See where the electrons are. ldos-scope opens your [Kwant](https://kwant-project.org) results in the browser and links every energy to every site. Drag the cursor along the transmission curve and the device recolours by its local density of states at that energy.

**[Open the app](https://ferinjoque.github.io/ldos-scope/)** or go straight to the [Majorana nanowire](https://ferinjoque.github.io/ldos-scope/?data=majorana) below and the [Aharonov-Bohm ring](https://ferinjoque.github.io/ldos-scope/?data=ring).

**[Build a device in Kwant](https://ferinjoque.github.io/ldos-scope/try/)** without installing anything. It opens a notebook that runs Kwant inside your browser and shows each result in the viewer.

![A superconducting nanowire solved with Kwant. As the energy cursor crosses zero, the conductance climbs to 2e²/h and the density of states gathers at the two ends of the wire.](docs/media/majorana.gif)

It also has a solver of its own for graphene ribbons and nanowires, so a class can change a device and watch its transmission respond.

![A gated 6 by 6 nanowire turning in 3D while the energy cursor climbs through its subbands. The atoms recolour by their local density of states at each step.](docs/media/wire3d.gif)

There is no server and nothing to install. The solver runs in Web Workers next to the page, so a sweep of 241 energies over a 1,120-atom ribbon takes about 0.6 s, and you can change the device while you watch.

## What you can do with it

Every setting solves while you drag it. Pin a curve, raise the gate, pin again, add disorder, and the plot keeps all three to compare as the next one fills in.

![Pinning three transmission curves of an armchair ribbon while dragging the gate and disorder sliders. The live curve redraws as each slider moves.](docs/media/pins.gif)

Colour the device by bond current and you can watch quantum Hall physics happen. In a strong field the current on a zigzag ribbon runs along one edge only, and T(E) sits on a plateau of 1 until the next Landau level opens.

![The current view zoomed in on a zigzag ribbon in a 1,000 T field. Arrows run along the top edge while the bulk carries nothing, as the energy steps up across Landau levels.](docs/media/hall.gif)

Away from the field, the arrows show electrons flowing around a vacancy. Choose **Remove atoms** and click them, and each cut re-solves the device.

![The current view on an armchair ribbon with one atom removed. Arrows bend around the hole as the energy changes.](docs/media/current.gif)

![Removing atoms one by one from a narrow zigzag ribbon with the scissors tool. Its single channel closes as the cuts block it.](docs/media/cut.gif)

The Channels view splits the transmission into its eigenchannels and shows where each one travels. On a clean wire every open channel has T = 1, and each has its own pattern of nodes across the cross-section.

![Stepping through the first four transmission eigenchannels of a clean nanowire while turning it, each with a different density pattern across the wire.](docs/media/channels.gif)

The rest is in the panels and menus. You can add Anderson disorder, random vacancies, edge roughness, second-neighbour hopping and a perpendicular magnetic field. You can average over disorder samples to get a localisation length, or set a temperature and bias to read off the conductance, the current and the Fano factor. Undo takes back any change. Pin up to three curves to compare them, and export the plot as PNG or SVG and the curves or atoms as CSV. Six worked examples go from conductance steps to quantum Hall edges. The whole state lives in the URL, so a link reopens the same device at the same energy.

## Open your own Kwant results

`python/ldos_export.py` solves a finalized Kwant system over a list of energies and writes one file with its transmission, LDOS, bond currents and lead bands.

```sh
pip install ldos-export
```

```python
import numpy as np
from ldos_export import export_kwant, show

# syst is your kwant.Builder with its leads attached
export_kwant("ring.json", syst.finalized(), np.linspace(0.3, 1.5, 121),
             title="My ring", energy_unit="t", length_unit="a")
show("ring.json")  # opens it inside a notebook
```

![The viewer inside a Jupyter notebook. A quantum dot between two barriers, at the energy where its transmission peaks, has its density gathered in one patch in the middle.](docs/media/notebook.png)

The [quantum dot tutorial](python/examples/quantum_dot.ipynb) is a notebook that builds a small device in Kwant and reads its resonances this way. You can [run it in your browser](https://ferinjoque.github.io/ldos-scope/try/), where Kwant is compiled to WebAssembly. Loading it and running every cell takes under a minute, and Kwant there uses SciPy's solver, which is slower than an installed copy on large devices. `show` loads the page from the web and hands it your result inside the browser.

Without a notebook, drop the file on the page, or choose **Open a file** in the menu. It is read in your browser and never uploaded. If you host the file somewhere that allows cross-origin requests, `?data=https://example.edu/ring.json` opens it from a link, and `&embed=1` makes that link fit an iframe.

Set `OMP_NUM_THREADS=1` before you run the export. Devices this small lose time to extra threads. The Majorana example ran over 100 times slower with four of them, on an 8-core laptop under WSL.

**Examples** has two devices solved this way that the built-in solver can't do. One is a Majorana nanowire, with a zero-energy conductance peak of 2e²/h and its density at the two ends. The other is an Aharonov-Bohm ring. Their scripts are in `python/examples`. Opened results keep the colour scale of their first view at every energy, and a switch above the device rescales it at each one. Codes other than Kwant can call `write_result` with plain arrays, or write the [file format](docs/result-format.md) themselves.

## Quick start

You need Rust with the `wasm32-unknown-unknown` target, Node 22 or later and pnpm.

```sh
rustup target add wasm32-unknown-unknown
cd web
pnpm install
pnpm wasm        # builds the solver into web/src/wasm
pnpm dev         # opens on http://localhost:5173
```

`pnpm wasm` downloads the wasm-bindgen CLI that matches `Cargo.lock` into `tools/` on its first run.

### Hosting your own copy

`pnpm build` writes a static site to `web/dist` that any static host can serve, from GitHub Pages to a folder on a lab server. Tagged releases carry a ready-built zip of it. If you know the address it will live at, set it when you build so the page gets a canonical link and share cards with absolute URLs.

```sh
VITE_SITE_URL=https://example.edu/ldos-scope/ pnpm build
```

## How it works

Each device is an orthogonal tight-binding model with one orbital per atom. Atoms within the nearest-neighbour distance are coupled by a hopping t (−2.7 eV for graphene, −1 eV for the cubic wire), and an optional second-neighbour hopping t′ can be added. Both are entered as matrix elements, so graphene's t′ is about −0.1 eV here, while papers that write H with a minus sign in front quote it as +0.1 eV. The device sits between two clean semi-infinite leads made of the same unit cell. A magnetic field B along z enters through the Peierls phase, so the matrix element H<sub>ij</sub>, which takes an electron from atom j to atom i, picks up exp(iθ) with θ = −(e/ħ) B (y<sub>i</sub> + y<sub>j</sub>)/2 (x<sub>j</sub> − x<sub>i</sub>). The onsite energies add a smooth gate barrier, Anderson disorder drawn uniformly from [−W/2, W/2], and vacancies, which are modelled as a 10<sup>5</sup> eV onsite energy so every slice keeps its size.

For each energy the solver finds the retarded Green's function

$$G(E) = \left[(E + i\eta) I - H - \Sigma_L(E) - \Sigma_R(E)\right]^{-1}$$

with a recursive sweep along the device, one cell at a time, so the cost grows linearly with length and with the cube of the cell size. The lead self-energies come from Lopez Sancho decimation of the semi-infinite lead. From one sweep it reads off

$$T(E) = \mathrm{Tr}\left[\Gamma_L\, G\, \Gamma_R\, G^\dagger\right], \qquad \Gamma_{L,R} = i\left(\Sigma_{L,R} - \Sigma_{L,R}^\dagger\right), \qquad \rho_i(E) = -\frac{1}{\pi}\,\mathrm{Im}\, G_{ii}(E).$$

The device uses η = 10<sup>−9</sup> eV. The leads use at least 10<sup>−5</sup> eV, because decimation loses precision near commensurate energies when η is tiny. The app and the Python bindings solve 0.1 meV above the energy you ask for, since a symmetric lattice is singular at round energies such as E = 0. T comes from the corner block G<sub>1N</sub> as a product, so a tunnelling probability of 10<sup>−13</sup> keeps its digits. The lead bands on the left of the plot come from H(k) = H<sub>00</sub> + H<sub>01</sub>e<sup>ik</sup> + h.c.

Bond currents and eigenchannels come from a second pass at the energy under the cursor. Currents are normalised to the flux of a state injected from the left lead, so they sum to T(E) across any plane through the device. Transmission eigenvalues are the eigenvalues of the transmission matrix t<sup>†</sup>t, which add up to T(E), and each channel's density is the density of its scattering state. The measures follow from T(E) and the channels. The conductance is G = (2e²/h) ∫ T(E) (−∂f/∂E) dE, the current at bias V is I = (2e/h) ∫ T(E) [f(E − μ − eV/2) − f(E − μ + eV/2)] dE using the zero-bias T(E), the Fano factor is Σ T<sub>n</sub>(1 − T<sub>n</sub>) / Σ T<sub>n</sub>, and the localisation length ξ comes from ⟨ln T⟩ = −2L/ξ averaged over disorder samples. Some papers define ξ without the 2, which halves it.

The model leaves out spin and the interactions between electrons, and a bias doesn't bend the potential inside the device. T counts one spin, and the factor 2 in the conductance adds the other. With nearest-neighbour hopping every third armchair width is metallic, while [first-principles calculations](https://arxiv.org/abs/cond-mat/0611602) find a small gap in all of them.

The methods follow [López Sancho et al. (1985)](https://doi.org/10.1088/0305-4608/15/4/009) for the leads and [Lewenkopf and Mucciolo (2013)](https://arxiv.org/abs/1304.3934) for the recursive sweep.

The solver is pure Rust on [faer](https://github.com/sarah-quinones/faer-rs) and builds unchanged for native targets and for WebAssembly with SIMD. The page splits the energies of a sweep across one worker per spare core and solves the energy under the cursor first. Each worker caches the lead self-energies, so changing a gate or cutting an atom only re-runs the device sweep.

## Benchmarks

These come from `pnpm bench`, which drives a production build in headless Chrome the way a visitor would. They were measured on an Intel Core Ultra 7 258V laptop with 8 cores and its built-in Arc 140V GPU. Each sweep is 241 energies.

| Device | Atoms | Full sweep | Re-sweep after a gate change |
| --- | ---: | ---: | ---: |
| Zigzag ribbon, default | 1,120 | 0.6 s | 0.2 s |
| Armchair ribbon, default | 816 | 0.6 s | 0.1 s |
| Nanowire, default | 750 | 0.5 s | 0.1 s |
| Zigzag ribbon, largest | 12,000 | 5.8 s | 6.0 s |
| Armchair ribbon, largest | 16,000 | 17.2 s | 9.7 s |
| Nanowire, largest | 5,120 | 8.4 s | 5.5 s |

The page never blocks while it solves. Dragging a slider, scrubbing the energy or turning the view on the largest devices holds 60 frames per second, with a 95th-percentile frame of 16.8 ms and no main-thread task over 50 ms. Exporting the plot as SVG takes about 0.1 s and as PNG about 0.3 s. A native benchmark of the solver alone runs with `cargo run --release -p negf-core --example bench`.

## Tests

The solver tests in `crates/negf-core/tests` check results with known answers. A 1D chain has T = 1 inside its band and 0 outside. A clean wire's T(E) counts its open transverse modes exactly. A zigzag ribbon carries one channel near E = 0, armchair ribbons fall into their metallic and gapped width families, and a mirrored device has the same T. In a strong field a zigzag ribbon shows the first quantum Hall plateau, and two-terminal transmission is even in B. A square barrier follows the exact tunnelling formula down to T = 10<sup>−24</sup>.

I also rebuilt 11 devices in Kwant from their atom positions, with disorder, gates, vacancies, rough edges, fields and second-neighbour hopping, and compared T, the LDOS, every bond current and the channels at 33 energies. T agrees to within 5 × 10<sup>−5</sup> and tunnelling probabilities of 10<sup>−13</sup> agree to 0.1%. The exception is E = 0, where the lead broadening shows. T is off by up to 0.0014 there and the LDOS of an edge state by up to 16%.

Two more groups compare the fast solver with brute force. One inverts the whole device Hamiltonian as a dense matrix and checks T and the LDOS against the recursive sweep with disorder, gates, vacancies, fields and second-neighbour hopping switched on. The other checks the interface-only sweep the app uses against the dense sweep it replaced, on 360 random devices. Current is conserved through every plane, and the channel densities add up to the left-injected LDOS.

```sh
cargo test --release
cargo clippy --all-targets -- -D warnings
cd web
pnpm check && pnpm test
pnpm smoke http://localhost:5173/   # headless browser test, with pnpm dev running
```

The web unit tests run the built solver on the settings the app sends and hold the notes of the worked examples to its numbers. The smoke test loads the page and goes through every feature, from the introduction and the energy keys to pinning, exports, cutting atoms, disorder averaging and the embed mode. CI runs all of this on every push and once a day.

## Python bindings

`crates/negf-py` wraps the same solver for Python with PyO3, for scripted sweeps and plots. Install it into a virtual environment with `pip install ./crates/negf-py`, which builds it with maturin.

```python
import ldos_scope as ls

sim = ls.Simulation("armchair", width=17, cells=24, gate=0.6, disorder=0.3, seed=1)
energies = [-1 + 2 * i / 200 for i in range(201)]
t = sim.transmission_sweep(energies)   # runs on every core

point = sim.solve(0.4)                 # dict with transmission, dos, ldos and channels
detail = sim.detail(0.4, channel=0)    # bond currents and one channel's density
```

The exporter has its own tests in `python/tests`, which check its transmission, LDOS and currents against Kwant's own functions and run the tutorial. `pnpm smoke:results` opens results in a headless browser.

## Layout

`crates/negf-core` holds the lattices, potentials, lead self-energies, the recursive Green's function solver and the lead bands. `crates/negf-wasm` exposes it to JavaScript as a `Simulation` class, and `crates/negf-py` does the same for Python. `python` holds the exporter for Kwant and other codes. `try` builds the notebook page with [JupyterLite](https://github.com/jupyterlite/jupyterlite) and the Kwant package from [emscripten-forge](https://github.com/emscripten-forge/recipes). `web` is the app, built with Vite, Svelte 5 and three.js.

## Roadmap

Next is reading TBtrans output through h5wasm, so results from SIESTA calculations open in the same viewer. Replacing Lopez Sancho decimation with lead Bloch modes from a generalized eigenproblem would remove the η floor in the leads. Further out are multi-orbital models, more than two leads, and prebuilt Python wheels.

## Contributing

Reports from people who use Kwant help the most. If your system doesn't export, looks wrong or needs something the viewer lacks, [open an issue](https://github.com/Ferinjoque/ldos-scope/issues/new/choose). [CONTRIBUTING.md](CONTRIBUTING.md) explains how to build and test a change.

## License

ldos-scope is released under the [MIT License](LICENSE.md).
