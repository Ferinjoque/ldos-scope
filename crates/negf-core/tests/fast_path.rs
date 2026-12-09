//! The interface-only sweep in `Solver::solve` and `Solver::transmission`
//! against the dense reference it replaced, over many random devices.

use negf_core::{Device, Gate, Potential, Solver, UnitCell, DEFAULT_ETA};

/// xorshift64*, so every run draws the same devices.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    }
    fn int(&mut self, lo: usize, hi: usize) -> usize {
        lo + (self.next() * (hi - lo + 1) as f64) as usize % (hi - lo + 1)
    }
    fn pick(&mut self, p: f64) -> bool {
        self.next() < p
    }
}

struct Case {
    label: String,
    device: Device,
}

fn random_case(rng: &mut Rng) -> Case {
    let kind = rng.int(0, 2);
    let (mut cell, name, width) = match kind {
        0 => {
            let w = rng.int(2, 9);
            (UnitCell::zigzag_ribbon(w, 1.42, -2.7), "zigzag", w)
        }
        1 => {
            let w = rng.int(3, 11);
            (UnitCell::armchair_ribbon(w, 1.42, -2.7), "armchair", w)
        }
        _ => {
            let w = rng.int(1, 4);
            (UnitCell::cubic_wire(w, rng.int(1, 4), 2.5, -1.0), "wire", w)
        }
    };
    let nnn = if rng.pick(0.3) { (rng.next() - 0.5) * 0.6 } else { 0.0 };
    if nnn != 0.0 {
        cell = cell.with_nnn(nnn);
    }
    // One and two cells are the edge cases of both sweeps.
    let cells = match rng.int(0, 5) {
        0 => 1,
        1 => 2,
        _ => rng.int(3, 14),
    };
    let atoms = cell.len() * cells;
    let gate = rng.pick(0.5).then(|| Gate {
        start: 0.3,
        end: 0.7,
        height: (rng.next() - 0.3) * 1.5,
        smoothing: 2.0,
    });
    let vacancies: Vec<usize> = if rng.pick(0.3) {
        (0..rng.int(1, 3)).map(|_| rng.int(0, atoms - 1)).collect()
    } else {
        vec![]
    };
    let pot = Potential {
        gate,
        disorder: if rng.pick(0.5) { rng.next() * 2.0 } else { 0.0 },
        vacancy_fraction: if rng.pick(0.25) { rng.next() * 0.08 } else { 0.0 },
        vacancies,
        edge_roughness: if kind < 2 && rng.pick(0.25) { rng.next() * 0.4 } else { 0.0 },
        seed: rng.int(1, 9999) as u64,
    };
    let field = if rng.pick(0.35) { (rng.next() - 0.5) * 3000.0 } else { 0.0 };
    let label = format!(
        "{name} w{width} x{cells} nnn {nnn:.2} field {field:.0} gate {:?} W {:.2} vac {:.3}/{:?} rough {:.2}",
        pot.gate.as_ref().map(|g| g.height),
        pot.disorder,
        pot.vacancy_fraction,
        pot.vacancies,
        pot.edge_roughness
    );
    Case {
        label,
        device: Device::with_field(cell, cells, &pot, field),
    }
}

fn close(a: f64, b: f64, scale: f64) -> bool {
    (a - b).abs() <= 1e-9 * scale.max(1.0)
}

#[test]
fn fast_solve_matches_the_dense_reference() {
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let mut checked = 0;
    for _ in 0..120 {
        let case = random_case(&mut rng);
        let solver = Solver::new(&case.device, DEFAULT_ETA);
        for _ in 0..3 {
            // Energies anywhere in the bands, gaps and edges included.
            let e = (rng.next() - 0.5) * 7.0;
            let fast = solver.solve(e);
            let dense = solver.solve_dense(e);
            let scale = dense.ldos.iter().cloned().fold(0.0, f64::max);
            assert!(
                close(fast.transmission, dense.transmission, 1.0),
                "T {} vs {} at {e} for {}",
                fast.transmission,
                dense.transmission,
                case.label
            );
            assert!(close(fast.dos, dense.dos, dense.dos.abs()), "DOS at {e} for {}", case.label);
            for (k, (a, b)) in fast.ldos.iter().zip(&dense.ldos).enumerate() {
                assert!(close(*a, *b, scale), "LDOS[{k}] {a} vs {b} at {e} for {}", case.label);
            }
            assert_eq!(fast.channels.len(), dense.channels.len(), "channel count at {e} for {}", case.label);
            for (a, b) in fast.channels.iter().zip(&dense.channels) {
                assert!(close(*a, *b, 1.0), "channel {a} vs {b} at {e} for {}", case.label);
            }
            let t = solver.transmission(e);
            let t_dense = solver.transmission_dense(e);
            assert!(close(t, t_dense, 1.0), "transmission() {t} vs {t_dense} at {e} for {}", case.label);
            assert!(close(t, fast.transmission, 1.0), "transmission() vs solve() at {e} for {}", case.label);
            checked += 1;
        }
    }
    assert_eq!(checked, 360);
}

#[test]
fn fast_solve_handles_every_device_the_app_offers_at_its_limits() {
    // The largest of each kind the web app allows, one energy each, against
    // the reference. Slow in debug builds, so the sizes stay at the limits
    // the app caps them to rather than above.
    let pot = Potential {
        gate: Some(Gate { start: 0.35, end: 0.65, height: 0.4, smoothing: 2.0 }),
        disorder: 0.5,
        vacancy_fraction: 0.01,
        vacancies: vec![3, 77],
        edge_roughness: 0.1,
        seed: 7,
    };
    for (cell, cells) in [
        (UnitCell::zigzag_ribbon(30, 1.42, -2.7), 6),
        (UnitCell::armchair_ribbon(40, 1.42, -2.7), 6),
        (UnitCell::cubic_wire(8, 8, 2.5, -1.0), 6),
    ] {
        let device = Device::with_field(cell, cells, &pot, 400.0);
        let solver = Solver::new(&device, DEFAULT_ETA);
        for e in [-1.3, 0.0, 0.41] {
            let fast = solver.solve(e);
            let dense = solver.solve_dense(e);
            let scale = dense.ldos.iter().cloned().fold(0.0, f64::max);
            assert!(close(fast.transmission, dense.transmission, 1.0));
            for (a, b) in fast.ldos.iter().zip(&dense.ldos) {
                assert!(close(*a, *b, scale));
            }
        }
    }
}
