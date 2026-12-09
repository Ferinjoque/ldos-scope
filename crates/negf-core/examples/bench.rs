//! Times energy sweeps on device sizes the browser demo will use.

use negf_core::{DEFAULT_ETA, Device, Gate, Potential, Solver, UnitCell};
use std::time::Instant;

fn run(name: &str, cell: UnitCell, n_cells: usize, n_e: usize, range: (f64, f64)) {
    let p = Potential {
        gate: Some(Gate {
            start: 0.4,
            end: 0.6,
            height: 0.3,
            smoothing: 2.0,
        }),
        disorder: 0.2,
        seed: 1,
        ..Default::default()
    };
    let d = Device::new(cell, n_cells, &p);
    let s = Solver::new(&d, DEFAULT_ETA);
    let t0 = Instant::now();
    let mut acc = 0.0;
    for i in 0..n_e {
        let e = range.0 + (range.1 - range.0) * i as f64 / (n_e - 1) as f64;
        acc += s.solve(e).transmission;
    }
    let dt = t0.elapsed().as_secs_f64();
    println!(
        "{name}: {} atoms ({} per cell), {n_e} energies in {:.2} s, {:.1} ms each (sum T {acc:.1})",
        d.n_atoms(),
        d.cell_size(),
        dt,
        1e3 * dt / n_e as f64
    );
}

fn main() {
    run(
        "zigzag N=20 x 100",
        UnitCell::zigzag_ribbon(20, 1.42, -2.7),
        100,
        200,
        (-3.0, 3.0),
    );
    run(
        "armchair N=32 x 60",
        UnitCell::armchair_ribbon(32, 1.42, -2.7),
        60,
        200,
        (-3.0, 3.0),
    );
    run(
        "cubic 10x10 x 50",
        UnitCell::cubic_wire(10, 10, 2.5, -1.0),
        50,
        100,
        (-6.0, 6.0),
    );
}
