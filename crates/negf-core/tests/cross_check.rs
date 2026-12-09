//! Cross-check of the recursive solver against a brute-force dense inversion
//! of the whole device Hamiltonian with the same lead self-energies.

use faer::{Mat, c64};
use negf_core::lead::self_energies;
use negf_core::linalg::{CMat, adj, gamma, inv, trace};
use negf_core::{DEFAULT_ETA, Device, Gate, LEAD_ETA, Potential, Solver, UnitCell};
use std::f64::consts::PI;

struct Dense {
    transmission: f64,
    ldos: Vec<f64>,
}

fn dense_solve(device: &Device, eta: f64, energy: f64) -> Dense {
    let n = device.cell_size();
    let nc = device.n_cells;
    let big = n * nc;
    let z = c64::new(energy, eta);
    let z_lead = c64::new(energy, eta.max(LEAD_ETA));
    let (sigma_l, sigma_r) = self_energies(z_lead, &device.h00, &device.h01);
    let zero = c64::new(0.0, 0.0);

    let blocks: Vec<CMat> = (0..nc).map(|c| device.slice_block(c)).collect();
    // M = z I - H - Sigma
    let m = Mat::from_fn(big, big, |i, j| {
        let (ci, a) = (i / n, i % n);
        let (cj, b) = (j / n, j % n);
        let mut h = zero;
        if ci == cj {
            h = blocks[ci][(a, b)];
            if ci == 0 {
                h += sigma_l[(a, b)];
            }
            if ci == nc - 1 {
                h += sigma_r[(a, b)];
            }
        } else if cj == ci + 1 {
            h = device.h01[(a, b)];
        } else if ci == cj + 1 {
            h = device.h01[(b, a)].conj();
        }
        let d = if i == j { z } else { zero };
        d - h
    });
    let g = inv(&m);
    let g_1n = Mat::from_fn(n, n, |a, b| g[(a, (nc - 1) * n + b)]);
    let gl = gamma(&sigma_l);
    let gr = gamma(&sigma_r);
    let prod = &(&(&gl * &g_1n) * &gr) * &adj(&g_1n);
    let ldos = (0..big).map(|j| -g[(j, j)].im / PI).collect();
    Dense {
        transmission: trace(&prod).re,
        ldos,
    }
}

fn rel_close(a: f64, b: f64, scale: f64) -> bool {
    (a - b).abs() <= 1e-6 * scale.max(1e-3)
}

fn compare(name: &str, device: &Device, energies: &[f64]) {
    let solver = Solver::new(device, DEFAULT_ETA);
    for &e in energies {
        let p = solver.solve(e);
        let d = dense_solve(device, DEFAULT_ETA, e);
        assert!(
            rel_close(p.transmission, d.transmission, d.transmission.abs().max(1.0)),
            "{name} E={e}: T rgf {} dense {}",
            p.transmission,
            d.transmission
        );
        let scale = d.ldos.iter().cloned().fold(0.0, f64::max);
        for (j, (&a, &b)) in p.ldos.iter().zip(&d.ldos).enumerate() {
            if device.vacancy[j] {
                assert_eq!(a, 0.0, "{name} E={e}: vacancy {j} should have zero LDOS");
                continue;
            }
            assert!(
                rel_close(a, b, scale),
                "{name} E={e} atom {j}: ldos rgf {a} dense {b}"
            );
        }
    }
}

#[test]
fn zigzag_with_disorder_and_vacancies_matches_dense() {
    let pot = Potential {
        disorder: 0.8,
        vacancy_fraction: 0.05,
        vacancies: vec![3],
        seed: 7,
        ..Default::default()
    };
    let dev = Device::new(UnitCell::zigzag_ribbon(4, 1.42, -2.7), 6, &pot);
    assert!(dev.vacancy.iter().any(|&v| v), "test needs vacancies");
    compare("zigzag", &dev, &[-3.1, -1.3, -0.05, 0.0, 0.4, 1.0, 2.69, 2.7, 3.5]);
}

#[test]
fn armchair_with_gate_matches_dense() {
    let pot = Potential {
        gate: Some(Gate {
            start: 0.3,
            end: 0.7,
            height: 0.6,
            smoothing: 2.0,
        }),
        disorder: 0.2,
        seed: 3,
        ..Default::default()
    };
    let dev = Device::new(UnitCell::armchair_ribbon(5, 1.42, -2.7), 5, &pot);
    compare("armchair", &dev, &[-2.0, -0.7, -0.01, 0.0, 0.3, 0.9, 1.6, 2.95]);
}

#[test]
fn cubic_wire_with_disorder_matches_dense() {
    let pot = Potential {
        disorder: 1.2,
        seed: 2,
        ..Default::default()
    };
    let dev = Device::new(UnitCell::cubic_wire(2, 3, 1.0, -1.0), 7, &pot);
    // Band edges of the 2x3 wire cross-section sit near +-(2 + 2cos(pi/3)..) .
    compare("wire", &dev, &[-5.0, -3.99, -1.0, 0.0, 0.5, 2.0, 3.0, 3.99, 4.01]);
}

#[test]
fn clean_transmission_is_independent_of_cell_count() {
    let cell = UnitCell::zigzag_ribbon(3, 1.42, -2.7);
    let energies = [-2.0, -0.5, 0.3, 0.8, 2.2];
    let reference: Vec<f64> = {
        let dev = Device::new(cell.clone(), 1, &Potential::default());
        let s = Solver::new(&dev, DEFAULT_ETA);
        energies.iter().map(|&e| s.solve(e).transmission).collect()
    };
    for n_cells in [2, 5, 17] {
        let dev = Device::new(cell.clone(), n_cells, &Potential::default());
        let s = Solver::new(&dev, DEFAULT_ETA);
        for (&e, &t0) in energies.iter().zip(&reference) {
            let t = s.solve(e).transmission;
            assert!((t - t0).abs() < 1e-6, "cells={n_cells} E={e}: {t} vs {t0}");
        }
    }
}

#[test]
fn single_cell_device_works() {
    let pot = Potential {
        disorder: 0.5,
        seed: 5,
        ..Default::default()
    };
    let dev = Device::new(UnitCell::zigzag_ribbon(3, 1.42, -2.7), 1, &pot);
    compare("single cell", &dev, &[-2.0, -0.4, 0.0, 0.9, 2.5]);
    let s = Solver::new(&dev, DEFAULT_ETA);
    for e in [-2.0, 0.0, 1.0] {
        let p = s.solve(e);
        assert!(p.transmission.is_finite() && p.transmission >= -1e-9);
        assert_eq!(p.ldos.len(), dev.n_atoms());
    }
}
