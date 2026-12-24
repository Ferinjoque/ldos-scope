//! Checks against results with known answers.

use negf_core::{DEFAULT_ETA, Device, Gate, Potential, Solver, UnitCell, bands, off_round};
use std::f64::consts::PI;

const ETA: f64 = DEFAULT_ETA;
// Lead broadening of 1e-5 eV keeps results within about 1e-5 of eta -> 0.
const TOL: f64 = 1e-4;
const T: f64 = -1.0;

fn clean(cell: UnitCell, n_cells: usize) -> Device {
    Device::new(cell, n_cells, &Potential::default())
}

#[test]
fn chain_transmits_fully_inside_band_and_not_outside() {
    let s = Solver::new(&clean(UnitCell::cubic_wire(1, 1, 1.0, T), 12), ETA);
    for e in [-1.9, -1.0, -0.3, 0.0, 0.7, 1.95] {
        let p = s.solve(e);
        assert!(
            (p.transmission - 1.0).abs() < TOL,
            "E={e} T={}",
            p.transmission
        );
    }
    for e in [-2.5, 2.2, 3.0] {
        assert!(s.solve(e).transmission.abs() < TOL, "E={e}");
    }
}

#[test]
fn chain_ldos_matches_bulk_formula() {
    let s = Solver::new(&clean(UnitCell::cubic_wire(1, 1, 1.0, T), 8), ETA);
    for e in [-1.5, -0.4, 0.0, 1.2] {
        let p = s.solve(e);
        let exact = 1.0 / (PI * (4.0 * T * T - e * e).sqrt());
        for (i, v) in p.ldos.iter().enumerate() {
            assert!((v - exact).abs() < TOL, "E={e} site {i}: {v} vs {exact}");
        }
        assert!((p.dos - 8.0 * exact).abs() < 8.0 * TOL);
    }
}

#[test]
fn clean_wire_transmission_counts_open_modes() {
    let (ny, nz) = (3, 4);
    let s = Solver::new(&clean(UnitCell::cubic_wire(ny, nz, 1.0, T), 6), ETA);
    let mut modes = Vec::new();
    for p in 1..=ny {
        for q in 1..=nz {
            let cy = (p as f64 * PI / (ny + 1) as f64).cos();
            let cz = (q as f64 * PI / (nz + 1) as f64).cos();
            modes.push(2.0 * T * (cy + cz));
        }
    }
    let mut checked = 0;
    let mut e = -5.9;
    while e < 5.9 {
        let near_edge = modes.iter().any(|m| ((e - m).abs() - 2.0).abs() < 0.03);
        if !near_edge {
            let open = modes.iter().filter(|m| (e - *m).abs() < 2.0).count() as f64;
            let t = s.solve(e).transmission;
            assert!((t - open).abs() < TOL, "E={e:.3} T={t} open={open}");
            checked += 1;
        }
        e += 0.137;
    }
    assert!(checked > 60);
}

#[test]
fn zigzag_ribbon_has_one_channel_near_zero() {
    let cell = UnitCell::zigzag_ribbon(6, 1.42, -2.7);
    assert_eq!(cell.len(), 12);
    let s = Solver::new(&clean(cell, 5), ETA);
    for e in [-0.3, 0.15, 0.4] {
        let t = s.solve(e).transmission;
        assert!((t - 1.0).abs() < TOL, "E={e} T={t}");
    }
}

#[test]
fn armchair_ribbon_metallic_and_gapped_families() {
    // In nearest-neighbour TB, N = 3p + 2 armchair ribbons are metallic.
    let metallic = Solver::new(&clean(UnitCell::armchair_ribbon(5, 1.42, -2.7), 5), ETA);
    let t = metallic.solve(0.1).transmission;
    assert!((t - 1.0).abs() < TOL, "N=5 T={t}");
    let gapped = Solver::new(&clean(UnitCell::armchair_ribbon(7, 1.42, -2.7), 5), ETA);
    let t = gapped.solve(0.1).transmission;
    assert!(t.abs() < TOL, "N=7 T={t}");
}

#[test]
fn every_atom_has_honeycomb_coordination() {
    for cell in [
        UnitCell::zigzag_ribbon(5, 1.42, -2.7),
        UnitCell::armchair_ribbon(6, 1.42, -2.7),
    ] {
        let (h00, h01) = cell.blocks();
        let n = cell.len();
        for i in 0..n {
            let mut z = 0;
            for j in 0..n {
                z += (h00[(i, j)].norm() > 0.0) as usize;
                z += (h01[(i, j)].norm() > 0.0) as usize;
                z += (h01[(j, i)].norm() > 0.0) as usize;
            }
            assert!(z == 2 || z == 3, "atom {i} has {z} neighbours");
        }
    }
}

#[test]
fn barrier_tunnelling_decays_with_length() {
    let gate = |frac: f64| Potential {
        gate: Some(Gate {
            start: 0.5 - frac / 2.0,
            end: 0.5 + frac / 2.0,
            height: 3.0,
            smoothing: 0.0,
        }),
        ..Default::default()
    };
    let mut last = 1.0;
    for frac in [0.1, 0.2, 0.3, 0.4] {
        let d = Device::new(UnitCell::cubic_wire(1, 1, 1.0, T), 40, &gate(frac));
        let t = Solver::new(&d, ETA).solve(0.5).transmission;
        assert!(t > 0.0 && t < last, "frac={frac} T={t} previous={last}");
        last = t;
    }
}

#[test]
fn mirrored_disorder_gives_the_same_transmission() {
    let n_cells = 10;
    let cell = UnitCell::cubic_wire(2, 3, 1.0, T);
    let per = cell.len();
    let d = Device::new(
        cell.clone(),
        n_cells,
        &Potential {
            disorder: 1.5,
            seed: 7,
            ..Default::default()
        },
    );
    // Mirror x only: cell c goes to n_cells - 1 - c, cross-section unchanged.
    let mut mirrored = d.clone();
    for c in 0..n_cells {
        for i in 0..per {
            mirrored.onsite[c * per + i] = d.onsite[(n_cells - 1 - c) * per + i];
        }
    }
    let (a, b) = (Solver::new(&d, ETA), Solver::new(&mirrored, ETA));
    for e in [-2.0, -0.5, 0.8, 2.6] {
        let (ta, tb) = (a.solve(e).transmission, b.solve(e).transmission);
        assert!((ta - tb).abs() < 1e-7, "E={e} {ta} vs {tb}");
        assert!(ta > -1e-9 && ta <= 6.0 + 1e-9);
    }
}

#[test]
fn ldos_is_never_negative_with_vacancies() {
    let p = Potential {
        vacancy_fraction: 0.1,
        disorder: 0.5,
        seed: 3,
        ..Default::default()
    };
    let d = Device::new(UnitCell::zigzag_ribbon(4, 1.42, -2.7), 8, &p);
    assert!(d.vacancy.iter().any(|&v| v));
    let s = Solver::new(&d, ETA);
    for e in [-1.0, 0.05, 2.0] {
        let pt = s.solve(e);
        assert!(pt.ldos.iter().all(|&v| v > -1e-9), "E={e}");
        for (v, gone) in pt.ldos.iter().zip(&d.vacancy) {
            if *gone {
                assert_eq!(*v, 0.0);
            }
        }
    }
}

#[test]
fn chain_band_is_cosine() {
    let cell = UnitCell::cubic_wire(1, 1, 1.0, T);
    let (h00, h01) = cell.blocks();
    let (ks, es) = bands(&h00, &h01, 33);
    for (k, e) in ks.iter().zip(&es) {
        assert!((e[0] - 2.0 * T * k.cos()).abs() < 1e-12);
    }
}

#[test]
fn deep_tunnelling_matches_the_exact_barrier_formula() {
    // Square barrier of height u over m sites of a chain, solved exactly by
    // matching plane waves outside to growing and decaying ones inside. The
    // smallest T here is below 1e-20, far under double precision's 1e-16.
    let (n, e, u) = (60usize, 0.5f64, 3.4f64);
    for m in [6usize, 18, 30] {
        let start = (n - m) / 2;
        let mut d = clean(UnitCell::cubic_wire(1, 1, 1.0, T), n);
        for v in &mut d.onsite[start..start + m] {
            *v = u;
        }
        // Outside E = -2 cos k. Inside E = u - 2 cosh q.
        let k = (-e / 2.0).acos();
        let q = ((u - e) / 2.0).acosh();
        let r = ((u / 2.0) * ((m as f64) * q).sinh() / (k.sin() * q.sinh())).powi(2);
        let exact = 1.0 / (1.0 + r);
        let s = Solver::new(&d, ETA);
        for t in [s.solve(e).transmission, s.transmission(e)] {
            assert!((t / exact - 1.0).abs() < 1e-3, "m={m} T={t:e} exact={exact:e}");
        }
    }
}

#[test]
fn round_energies_solve_cleanly_once_shifted() {
    // E = 0 is where these lattices are singular. See `off_round`.
    let zigzag = Solver::new(&clean(UnitCell::zigzag_ribbon(14, 1.42, -2.7), 40), ETA);
    let t = zigzag.solve(off_round(0.0)).transmission;
    assert!((t - 1.0).abs() < 1e-3, "zigzag T={t}");
    let armchair = Solver::new(&clean(UnitCell::armchair_ribbon(17, 1.42, -2.7), 24), ETA);
    let p = armchair.solve(off_round(0.0));
    let low = p.ldos.iter().copied().fold(f64::INFINITY, f64::min);
    assert!((p.transmission - 1.0).abs() < 1e-3 && low > -1e-6, "armchair T={} lowest LDOS={low:e}", p.transmission);
}
