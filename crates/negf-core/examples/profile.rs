//! Times the parts of one energy point for the default and largest devices
//! the web app allows. Run with `cargo run --release --example profile`.

use negf_core::lattice::{Device, UnitCell};
use negf_core::lead::self_energies;
use negf_core::potential::Potential;
use negf_core::rgf::{DEFAULT_ETA, Solver};
use faer::c64;
use std::time::Instant;

fn time<T>(reps: usize, mut f: impl FnMut() -> T) -> f64 {
    let t0 = Instant::now();
    for _ in 0..reps {
        std::hint::black_box(f());
    }
    t0.elapsed().as_secs_f64() * 1e3 / reps as f64
}

fn main() {
    let cases: Vec<(&str, UnitCell, usize)> = vec![
        ("zigzag 14 x 40 (default)", UnitCell::zigzag_ribbon(14, 1.42, -2.7), 40),
        ("armchair 17 x 24 (default)", UnitCell::armchair_ribbon(17, 1.42, -2.7), 24),
        ("wire 5x5 x 30 (default)", UnitCell::cubic_wire(5, 5, 2.5, -1.0), 30),
        ("zigzag 30 x 200 (max)", UnitCell::zigzag_ribbon(30, 1.42, -2.7), 200),
        ("armchair 40 x 200 (max)", UnitCell::armchair_ribbon(40, 1.42, -2.7), 200),
        ("wire 8x8 x 80 (max)", UnitCell::cubic_wire(8, 8, 2.5, -1.0), 80),
    ];
    println!("{:<28} {:>5} {:>7} {:>9} {:>9} {:>9} {:>9}", "device", "n", "atoms", "leads ms", "T ms", "solve ms", "241 E s");
    for (name, cell, cells) in cases {
        let pot = Potential { gate: None, disorder: 0.0, vacancy_fraction: 0.0, vacancies: vec![], edge_roughness: 0.0, seed: 1 };
        let dev = Device::new(cell, cells, &pot);
        let solver = Solver::new(&dev, DEFAULT_ETA);
        let n = dev.cell_size();
        let reps = if n * cells > 5000 { 2 } else { 10 };
        let e = 0.37;
        let leads = time(reps, || self_energies(c64::new(e, 1e-5), &dev.h00, &dev.h01));
        let t = time(reps, || solver.transmission(e));
        let s = time(reps, || solver.solve(e));
        let td = time(reps, || solver.transmission_dense(e));
        let sd = time(reps, || solver.solve_dense(e));
        println!("    dense before: T {td:.2} ms, solve {sd:.2} ms; now T x{:.1}, solve x{:.1}", td / t, sd / s);
        let (r, c) = interface(&dev.h01);
        println!("{:<28} {:>5} {:>7} {:>9.2} {:>9.2} {:>9.2} {:>9.2}  coupling rows {r} cols {c}", name, n, dev.n_atoms(), leads, t, s, s * 241.0 / 1e3);
    }
}

#[allow(dead_code)]
pub fn interface(h01: &negf_core::linalg::CMat) -> (usize, usize) {
    let n = h01.nrows();
    let rows = (0..n).filter(|&i| (0..n).any(|j| h01[(i, j)].norm() > 0.0)).count();
    let cols = (0..n).filter(|&j| (0..n).any(|i| h01[(i, j)].norm() > 0.0)).count();
    (rows, cols)
}
