//! The lead self-energy cache must change speed only, never results.

use negf_core::lead::LeadCache;
use negf_core::{Device, Gate, Potential, Solver, UnitCell, DEFAULT_ETA};
use std::sync::Arc;

fn pot(gate: f64, disorder: f64, seed: u64) -> Potential {
    Potential {
        gate: Some(Gate { start: 0.3, end: 0.7, height: gate, smoothing: 2.0 }),
        disorder,
        vacancy_fraction: 0.0,
        vacancies: vec![],
        edge_roughness: 0.0,
        seed,
    }
}

const ENERGIES: [f64; 5] = [-1.1, -0.2, 0.0, 0.35, 1.7];

#[test]
fn cached_and_uncached_solves_agree_bit_for_bit() {
    let cache = Arc::new(LeadCache::new(64 << 20));
    for (gate, disorder) in [(0.0, 0.0), (0.5, 0.0), (0.5, 1.2), (-0.3, 0.4)] {
        let dev = Device::new(UnitCell::armchair_ribbon(9, 1.42, -2.7), 8, &pot(gate, disorder, 3));
        let plain = Solver::new(&dev, DEFAULT_ETA);
        let cached = Solver::new(&dev, DEFAULT_ETA).with_lead_cache(cache.clone());
        for e in ENERGIES {
            let (a, b) = (plain.solve(e), cached.solve(e));
            assert_eq!(a.transmission.to_bits(), b.transmission.to_bits());
            assert_eq!(a.ldos, b.ldos);
            assert_eq!(plain.transmission(e).to_bits(), cached.transmission(e).to_bits());
            let (da, db) = (plain.detail(e, Some(0)), cached.detail(e, Some(0)));
            assert_eq!(da.bond_current, db.bond_current);
        }
    }
}

#[test]
fn changing_only_the_device_reuses_the_leads() {
    let cache = Arc::new(LeadCache::new(64 << 20));
    for (k, gate) in [0.0, 0.2, 0.4, 0.6].into_iter().enumerate() {
        let dev = Device::new(UnitCell::zigzag_ribbon(6, 1.42, -2.7), 10, &pot(gate, 0.3, k as u64));
        let s = Solver::new(&dev, DEFAULT_ETA).with_lead_cache(cache.clone());
        for e in ENERGIES {
            s.transmission(e);
        }
    }
    let (hits, misses) = cache.stats();
    // Five energies computed once, then reused by the three later devices.
    assert_eq!(misses, 5);
    assert_eq!(hits, 15);
}

#[test]
fn different_leads_never_share_an_entry() {
    let cache = Arc::new(LeadCache::new(64 << 20));
    let p = pot(0.0, 0.0, 1);
    for field in [0.0, 500.0, -500.0] {
        let dev = Device::with_field(UnitCell::zigzag_ribbon(8, 1.42, -2.7), 6, &p, field);
        let cached = Solver::new(&dev, DEFAULT_ETA).with_lead_cache(cache.clone());
        let plain = Solver::new(&dev, DEFAULT_ETA);
        for e in ENERGIES {
            assert_eq!(cached.transmission(e).to_bits(), plain.transmission(e).to_bits(), "field {field}, E {e}");
        }
    }
    let (_, misses) = cache.stats();
    assert_eq!(misses, 15, "every (field, energy) pair is its own entry");
    // t' changes the lead as well.
    let dev = Device::new(UnitCell::zigzag_ribbon(8, 1.42, -2.7).with_nnn(0.1), 6, &p);
    let cached = Solver::new(&dev, DEFAULT_ETA).with_lead_cache(cache.clone());
    let plain = Solver::new(&dev, DEFAULT_ETA);
    assert_eq!(cached.transmission(0.35).to_bits(), plain.transmission(0.35).to_bits());
}

#[test]
fn the_byte_budget_holds_across_leads_of_different_sizes() {
    // Room for a few entries only, filled by two lead sizes in turn.
    let budget = 3 * 2 * 34 * 34 * 16;
    let cache = Arc::new(LeadCache::new(budget));
    for round in 0..3 {
        for w in [5usize, 17] {
            let dev = Device::new(UnitCell::armchair_ribbon(w, 1.42, -2.7), 4, &pot(0.0, 0.0, 1));
            let s = Solver::new(&dev, DEFAULT_ETA).with_lead_cache(cache.clone());
            for e in ENERGIES {
                s.transmission(e + round as f64 * 0.01);
                assert!(cache.bytes() <= budget, "{} > {budget}", cache.bytes());
            }
        }
    }
    // An entry larger than the whole budget is computed and not stored.
    let tiny = Arc::new(LeadCache::new(64));
    let dev = Device::new(UnitCell::armchair_ribbon(9, 1.42, -2.7), 4, &pot(0.0, 0.0, 1));
    let s = Solver::new(&dev, DEFAULT_ETA).with_lead_cache(tiny.clone());
    s.transmission(0.2);
    assert_eq!(tiny.bytes(), 0);
}
