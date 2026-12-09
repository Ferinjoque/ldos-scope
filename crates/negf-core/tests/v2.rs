//! Second-neighbour hopping, magnetic field, edge roughness, transmission
//! eigenchannels and bond currents.

use faer::{Mat, c64};
use negf_core::lead::self_energies;
use negf_core::linalg::{CMat, adj, gamma, inv};
use negf_core::{DEFAULT_ETA, Device, Gate, LEAD_ETA, Potential, Solver, UnitCell, bands};
use std::f64::consts::PI;

const ETA: f64 = DEFAULT_ETA;

fn clean(cell: UnitCell, n_cells: usize) -> Device {
    Device::new(cell, n_cells, &Potential::default())
}

fn zigzag(n: usize) -> UnitCell {
    UnitCell::zigzag_ribbon(n, 1.42, -2.7)
}

/// Field in tesla that puts `flux` flux quanta through one hexagon.
fn field_for_flux(flux: f64) -> f64 {
    let area = 3.0 * 3f64.sqrt() / 2.0 * 1.42 * 1.42;
    flux * 2.0 * PI / (1.519267e-5 * area)
}

/// Dense G of the whole device with the lead self-energies, plus the two
/// broadenings padded to full size.
fn dense_parts(device: &Device, energy: f64) -> (CMat, CMat, CMat) {
    let n = device.cell_size();
    let nc = device.n_cells;
    let big = n * nc;
    let z = c64::new(energy, ETA);
    let z_lead = c64::new(energy, ETA.max(LEAD_ETA));
    let (sl, sr) = self_energies(z_lead, &device.h00, &device.h01);
    let zero = c64::new(0.0, 0.0);
    let blocks: Vec<CMat> = (0..nc).map(|c| device.slice_block(c)).collect();
    let m = Mat::from_fn(big, big, |i, j| {
        let (ci, a) = (i / n, i % n);
        let (cj, b) = (j / n, j % n);
        let mut h = zero;
        if ci == cj {
            h = blocks[ci][(a, b)];
            if ci == 0 {
                h += sl[(a, b)];
            }
            if ci == nc - 1 {
                h += sr[(a, b)];
            }
        } else if cj == ci + 1 {
            h = device.h01[(a, b)];
        } else if ci == cj + 1 {
            h = device.h01[(b, a)].conj();
        }
        (if i == j { z } else { zero }) - h
    });
    let (gl, gr) = (gamma(&sl), gamma(&sr));
    let gl_big = Mat::from_fn(
        big,
        big,
        |i, j| {
            if i < n && j < n { gl[(i, j)] } else { zero }
        },
    );
    let gr_big = Mat::from_fn(big, big, |i, j| {
        if i >= big - n && j >= big - n {
            gr[(i - (big - n), j - (big - n))]
        } else {
            zero
        }
    });
    (inv(&m), gl_big, gr_big)
}

fn disordered_zigzag(field: f64, t2: f64) -> Device {
    let pot = Potential {
        disorder: 0.8,
        vacancy_fraction: 0.04,
        seed: 11,
        ..Default::default()
    };
    Device::with_field(zigzag(4).with_nnn(t2), 8, &pot, field)
}

// ---------------------------------------------------------------- off switches

#[test]
fn field_and_nnn_off_reproduce_old_results() {
    // Blocks are exactly real and identical with the new knobs at zero.
    for cell in [
        zigzag(5),
        UnitCell::armchair_ribbon(6, 1.42, -2.7),
        UnitCell::cubic_wire(2, 3, 1.0, -1.0),
    ] {
        let (a00, a01) = cell.blocks();
        let (b00, b01) = cell.clone().with_nnn(0.0).blocks_field(0.0);
        for i in 0..cell.len() {
            for j in 0..cell.len() {
                assert_eq!(a00[(i, j)], b00[(i, j)]);
                assert_eq!(a01[(i, j)], b01[(i, j)]);
                assert_eq!(a00[(i, j)].im, 0.0);
                assert_eq!(a01[(i, j)].im, 0.0);
            }
        }
    }
    // Values from physics.rs.
    let chain = Solver::new(&clean(UnitCell::cubic_wire(1, 1, 1.0, -1.0), 12), ETA);
    for e in [-1.0, 0.0, 0.7] {
        assert!((chain.solve(e).transmission - 1.0).abs() < 1e-4);
        assert_eq!(chain.solve(e).transmission, chain.transmission(e));
    }
    let zz = Solver::new(&clean(zigzag(6), 5), ETA);
    for e in [-0.3, 0.15, 0.4] {
        assert!((zz.solve(e).transmission - 1.0).abs() < 1e-4);
    }
    let ac5 = Solver::new(&clean(UnitCell::armchair_ribbon(5, 1.42, -2.7), 5), ETA);
    assert!((ac5.solve(0.1).transmission - 1.0).abs() < 1e-4);
    let ac7 = Solver::new(&clean(UnitCell::armchair_ribbon(7, 1.42, -2.7), 5), ETA);
    assert!(ac7.solve(0.1).transmission.abs() < 1e-4);
}

#[test]
fn bonds_stay_nearest_neighbour_with_nnn() {
    let a = clean(zigzag(4), 5);
    let b = clean(zigzag(4).with_nnn(0.3), 5);
    assert_eq!(a.bonds, b.bonds);
    let c = clean(UnitCell::cubic_wire(2, 2, 1.0, -1.0).with_nnn(0.1), 4);
    let d = clean(UnitCell::cubic_wire(2, 2, 1.0, -1.0), 4);
    assert_eq!(c.bonds, d.bonds);
}

#[test]
fn nnn_adds_the_right_number_of_hops() {
    // Graphene: every atom has 6 second neighbours in the bulk.
    let cell = zigzag(6).with_nnn(0.1);
    let (h00, h01) = cell.blocks();
    let n = cell.len();
    let nn = cell.nn_pattern();
    for i in 0..n {
        let mut z = 0;
        for j in 0..n {
            for (m, base) in [(&h00, &nn.0), (&h01, &nn.1)] {
                let on = m[(i, j)].norm() > 0.0 && base[(i, j)].norm() == 0.0;
                z += on as usize;
            }
            z += (h01[(j, i)].norm() > 0.0 && nn.1[(j, i)].norm() == 0.0) as usize;
        }
        assert!((2..=6).contains(&z), "atom {i} has {z} second neighbours");
    }
}

// ------------------------------------------------------------------- symmetry

#[test]
fn onsager_two_terminal_transmission_is_even_in_field() {
    let b = field_for_flux(0.01);
    let plus = Solver::new(&disordered_zigzag(b, 0.0), ETA);
    let minus = Solver::new(&disordered_zigzag(-b, 0.0), ETA);
    let mut differ_from_zero_field = false;
    let zero = Solver::new(&disordered_zigzag(0.0, 0.0), ETA);
    for e in [-1.4, -0.35, 0.2, 0.9, 1.7] {
        let (tp, tm) = (plus.solve(e).transmission, minus.solve(e).transmission);
        assert!((tp - tm).abs() < 1e-8, "E={e}: T(B)={tp} T(-B)={tm}");
        differ_from_zero_field |= (tp - zero.solve(e).transmission).abs() > 1e-3;
    }
    assert!(
        differ_from_zero_field,
        "the field should change T somewhere"
    );
}

#[test]
fn shifting_y_is_a_gauge_change() {
    let b = field_for_flux(0.01);
    let pot = Potential {
        disorder: 0.6,
        seed: 4,
        ..Default::default()
    };
    let base = zigzag(4);
    let mut moved = base.clone();
    for p in &mut moved.atoms {
        p[1] += 37.3;
    }
    let a = Solver::new(&Device::with_field(base, 7, &pot, b), ETA);
    let m = Solver::new(&Device::with_field(moved, 7, &pot, b), ETA);
    for e in [-1.0, -0.2, 0.3, 1.2] {
        let (ta, tm) = (a.solve(e).transmission, m.solve(e).transmission);
        assert!((ta - tm).abs() < 1e-7, "E={e}: {ta} vs {tm}");
    }
}

#[test]
fn nnn_breaks_electron_hole_symmetry_of_the_bands() {
    let asym = |t2: f64| {
        let cell = zigzag(6).with_nnn(t2);
        let (h00, h01) = cell.blocks();
        let (_, es) = bands(&h00, &h01, 41);
        let mut worst = 0.0f64;
        for e in &es {
            let n = e.len();
            for i in 0..n {
                worst = worst.max((e[i] + e[n - 1 - i]).abs());
            }
        }
        worst
    };
    assert!(asym(0.0) < 1e-9);
    assert!(asym(0.1) > 0.05, "asymmetry {}", asym(0.1));
}

// ---------------------------------------------------------------- dense check

#[test]
fn rgf_matches_dense_with_field_and_nnn() {
    let cases = [
        (
            "zigzag",
            disordered_zigzag(field_for_flux(0.02), 0.1),
            vec![-1.1, 0.05, 0.8],
        ),
        (
            "cubic",
            Device::with_field(
                UnitCell::cubic_wire(2, 3, 1.0, -1.0).with_nnn(0.2),
                6,
                &Potential {
                    disorder: 0.7,
                    seed: 9,
                    ..Default::default()
                },
                field_for_flux(0.05) * 40.0,
            ),
            vec![-3.0, -0.4, 1.3],
        ),
    ];
    for (name, dev, energies) in cases {
        let s = Solver::new(&dev, ETA);
        for e in energies {
            let p = s.solve(e);
            let (g, gl, gr) = dense_parts(&dev, e);
            let n = dev.cell_size();
            let big = dev.n_atoms();
            let prod = &(&(&gr * &g) * &gl) * &adj(&g);
            let t: f64 = (0..big).map(|i| prod[(i, i)].re).sum();
            assert!(
                (p.transmission - t).abs() < 1e-6 * t.abs().max(1.0),
                "{name} E={e}: {} vs {t}",
                p.transmission
            );
            let _ = n;
            for j in 0..big {
                if dev.vacancy[j] {
                    continue;
                }
                let d = -g[(j, j)].im / PI;
                assert!(
                    (p.ldos[j] - d).abs() < 1e-6 * d.abs().max(1.0),
                    "{name} atom {j}"
                );
            }
        }
    }
}

// ------------------------------------------------------ current conservation

fn check_currents(name: &str, dev: &Device, energies: &[f64], nn_only: bool) {
    let s = Solver::new(dev, ETA);
    let n = dev.cell_size();
    for &e in energies {
        let t = s.solve(e).transmission;
        let d = s.detail(e, None);
        assert!(
            t > 1e-3,
            "{name} E={e}: pick an energy that transmits (T={t})"
        );
        assert_eq!(d.plane_current.len(), dev.n_cells - 1);
        assert_eq!(d.bond_current.len(), dev.bonds.len());
        for (c, &pc) in d.plane_current.iter().enumerate() {
            assert!(
                (pc - t).abs() <= 1e-6 * t,
                "{name} E={e} plane {c}: current {pc} vs T {t}"
            );
        }
        if nn_only {
            let mut planes = vec![0.0; dev.n_cells - 1];
            let mut net = vec![0.0; dev.n_atoms()];
            for (k, b) in dev.bonds.iter().enumerate() {
                let (u, v) = (b[0] as usize, b[1] as usize);
                let (cu, cv) = (u / n, v / n);
                if cu != cv {
                    planes[cu] += d.bond_current[k];
                }
                net[u] += d.bond_current[k];
                net[v] -= d.bond_current[k];
            }
            for (c, &p) in planes.iter().enumerate() {
                assert!(
                    (p - t).abs() <= 1e-6 * t,
                    "{name} E={e} bonds across plane {c}: {p} vs {t}"
                );
            }
            // Continuity at every atom away from the contacts.
            for (i, &flow) in net.iter().enumerate().take(dev.n_atoms() - n).skip(n) {
                assert!(flow.abs() <= 1e-6 * t, "{name} E={e} atom {i}: net {flow}");
            }
        }
    }
}

#[test]
fn current_is_conserved_zigzag_with_disorder_and_vacancies() {
    let pot = Potential {
        disorder: 0.5,
        vacancy_fraction: 0.05,
        seed: 21,
        ..Default::default()
    };
    let dev = Device::new(zigzag(5), 10, &pot);
    assert!(dev.vacancy.iter().any(|&v| v));
    check_currents("zigzag", &dev, &[-0.9, -0.1, 0.25, 0.7], true);
}

#[test]
fn current_is_conserved_armchair_with_gate() {
    let pot = Potential {
        gate: Some(Gate {
            start: 0.3,
            end: 0.7,
            height: 0.4,
            smoothing: 3.0,
        }),
        disorder: 0.1,
        seed: 5,
        ..Default::default()
    };
    let dev = Device::new(UnitCell::armchair_ribbon(8, 1.42, -2.7), 8, &pot);
    check_currents("armchair", &dev, &[-1.5, -0.8, 0.9, 1.6], true);
}

#[test]
fn current_is_conserved_cubic_in_a_field() {
    let pot = Potential {
        disorder: 0.4,
        seed: 6,
        ..Default::default()
    };
    let dev = Device::with_field(UnitCell::cubic_wire(3, 3, 1.0, -1.0), 8, &pot, 4000.0);
    check_currents("cubic", &dev, &[-2.5, -1.0, 0.3, 1.8], true);
}

#[test]
fn current_is_conserved_with_nnn_and_field() {
    let dev = disordered_zigzag(field_for_flux(0.01), 0.1);
    check_currents("nnn+field", &dev, &[-0.6, 0.4, 1.0], false);
    let cubic = Device::with_field(
        UnitCell::cubic_wire(2, 3, 1.0, -1.0).with_nnn(0.15),
        6,
        &Potential {
            disorder: 0.3,
            seed: 2,
            ..Default::default()
        },
        2000.0,
    );
    check_currents("cubic nnn", &cubic, &[-1.5, 0.2, 1.4], false);
}

// -------------------------------------------------------------------- channels

#[test]
fn channels_sum_to_transmission() {
    for dev in [
        disordered_zigzag(0.0, 0.0),
        disordered_zigzag(field_for_flux(0.01), 0.1),
    ] {
        let s = Solver::new(&dev, ETA);
        for e in [-1.2, -0.3, 0.1, 0.6, 1.5] {
            let p = s.solve(e);
            let sum: f64 = p.channels.iter().sum();
            assert!(
                (sum - p.transmission).abs() < 1e-8,
                "E={e}: {sum} vs {}",
                p.transmission
            );
            assert!(p.channels.iter().all(|&c| (0.0..=1.0).contains(&c)));
            assert!(p.channels.windows(2).all(|w| w[0] >= w[1]));
            let d = s.detail(e, None);
            assert_eq!(d.channels.len(), p.channels.len());
            for (a, b) in d.channels.iter().zip(&p.channels) {
                assert!(
                    (a - b).abs() < 1e-6,
                    "E={e}: {:?} vs {:?}",
                    d.channels,
                    p.channels
                );
            }
            assert!((s.transmission(e) - p.transmission).abs() < 1e-12);
        }
    }
}

#[test]
fn clean_zigzag_has_one_open_channel_near_zero() {
    let s = Solver::new(&clean(zigzag(6), 6), ETA);
    let p = s.solve(0.1);
    assert_eq!(p.channels.len(), 1, "{:?}", p.channels);
    assert!((p.channels[0] - 1.0).abs() < 1e-4);
}

#[test]
fn clean_wire_channel_count_matches_rounded_transmission() {
    let s = Solver::new(&clean(UnitCell::cubic_wire(3, 4, 1.0, -1.0), 5), ETA);
    let mut e = -5.9;
    let mut seen = 0;
    while e < 5.9 {
        let p = s.solve(e);
        let near_edge = (p.transmission - p.transmission.round()).abs() > 0.05;
        if !near_edge {
            let open = p.channels.iter().filter(|&&c| c > 0.5).count();
            assert_eq!(open as f64, p.transmission.round(), "E={e:.3}");
            seen += 1;
        }
        e += 0.173;
    }
    assert!(seen > 40);
}

#[test]
fn channel_densities_add_up_to_the_left_injected_ldos() {
    let dev = disordered_zigzag(field_for_flux(0.01), 0.1);
    let s = Solver::new(&dev, ETA);
    let n_atoms = dev.n_atoms();
    for e in [-0.7, 0.3, 1.1] {
        let d = s.detail(e, None);
        assert!(d.channel_density.is_empty());
        let mut sum = vec![0.0; n_atoms];
        let mut k = 0;
        loop {
            let c = s.detail(e, Some(k)).channel_density;
            assert_eq!(c.len(), n_atoms);
            if c.iter().all(|&v| v == 0.0) {
                break;
            }
            for (a, b) in sum.iter_mut().zip(&c) {
                *a += b;
            }
            k += 1;
        }
        assert!(k > 0);
        // Dense reference for the left- and right-injected LDOS.
        let (g, gl, gr) = dense_parts(&dev, e);
        let al = &(&g * &gl) * &adj(&g);
        let ar = &(&g * &gr) * &adj(&g);
        let p = s.solve(e);
        for j in 0..n_atoms {
            if dev.vacancy[j] {
                continue;
            }
            let (l, r) = (al[(j, j)].re / (2.0 * PI), ar[(j, j)].re / (2.0 * PI));
            let tol = 1e-7 * (1.0 + l.abs());
            assert!(
                (sum[j] - l).abs() < tol,
                "E={e} atom {j}: channels {} dense {l}",
                sum[j]
            );
            assert!((d.ldos_left[j] - l).abs() < tol, "E={e} atom {j}");
            assert!(
                (l + r - p.ldos[j]).abs() < 1e-6 * (1.0 + p.ldos[j]),
                "E={e} atom {j}"
            );
        }
    }
}

// ------------------------------------------------------------------- roughness

#[test]
fn roughness_removes_only_flagged_edge_atoms() {
    for (cell, per_cell_edges) in [
        (zigzag(5), 2),
        (UnitCell::armchair_ribbon(6, 1.42, -2.7), 4),
        (UnitCell::cubic_wire(3, 3, 1.0, -1.0), 8),
    ] {
        let n_cells = 12;
        let make = |r: f64| {
            Device::new(
                cell.clone(),
                n_cells,
                &Potential {
                    disorder: 0.3,
                    edge_roughness: r,
                    seed: 8,
                    ..Default::default()
                },
            )
        };
        let none = make(0.0);
        assert_eq!(
            none.edge.iter().filter(|&&e| e).count(),
            per_cell_edges * n_cells
        );
        assert!(none.vacancy.iter().all(|&v| !v));
        let all = make(1.0);
        assert_eq!(all.vacancy, all.edge);
        let half = make(0.5);
        let gone = half.vacancy.iter().filter(|&&v| v).count();
        assert!(gone > 0 && gone < per_cell_edges * n_cells, "{gone}");
        for (v, e) in half.vacancy.iter().zip(&half.edge) {
            assert!(!*v || *e);
        }
        // The disorder stream is untouched.
        for i in 0..none.n_atoms() {
            if !half.vacancy[i] {
                assert_eq!(half.onsite[i], none.onsite[i]);
            }
        }
        // Same seed, same removals.
        assert_eq!(make(0.5).vacancy, half.vacancy);
    }
}

// ---------------------------------------------------------------------- Landau

#[test]
fn zigzag_in_strong_field_shows_the_first_hall_plateau() {
    let b = field_for_flux(0.02);
    let n = 40;
    let dev = Device::with_field(zigzag(n), 16, &Potential::default(), b);
    let s = Solver::new(&dev, ETA);
    let per = dev.cell_size();
    for e in [0.2, 0.4, 0.6] {
        let p = s.solve(e);
        assert!(
            (p.transmission - 1.0).abs() < 1e-2,
            "E={e}: T={} channels {:?}",
            p.transmission,
            p.channels
        );
        // Middle cell: atoms near the edges against atoms in the middle.
        let c = dev.n_cells / 2;
        let ys: Vec<f64> = (0..per).map(|i| dev.positions[c * per + i][1]).collect();
        let (lo, hi) = ys
            .iter()
            .fold((f64::MAX, f64::MIN), |(a, b), &y| (a.min(y), b.max(y)));
        let w = hi - lo;
        let (mut edge, mut mid, mut ne, mut nm) = (0.0, 0.0, 0, 0);
        for i in 0..per {
            let f = (ys[i] - lo) / w;
            let l = p.ldos[c * per + i];
            if !(0.15..=0.85).contains(&f) {
                edge += l;
                ne += 1;
            } else if (0.35..=0.65).contains(&f) {
                mid += l;
                nm += 1;
            }
        }
        let (edge, mid) = (edge / ne as f64, mid / nm as f64);
        assert!(edge > 5.0 * mid, "E={e}: edge {edge} mid {mid}");
    }
}
