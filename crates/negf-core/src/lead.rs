//! Semi-infinite leads: surface Green's functions and band structure.

use crate::linalg::{CMat, adj, inv, max_abs, z_minus};
use faer::{Mat, Side, c64};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LeadSide {
    /// Lead extends to negative x and attaches to the first device cell.
    Left,
    /// Lead extends to positive x and attaches to the last device cell.
    Right,
}

const MAX_ITER: usize = 200;
const CONVERGED: f64 = 1e-14;

/// Surface Green's functions of the lead, as (left, right): the surface of a
/// lead extending to negative x and of one extending to positive x. Lopez
/// Sancho decimation gives both from the same passes. Each pass doubles the
/// effective cell, so convergence takes about log2(1 / eta) passes.
pub fn surface_greens(z: c64, h00: &CMat, h01: &CMat) -> (CMat, CMat) {
    // alpha couples a cell to the next one in +x, beta to the next in -x.
    let mut alpha = h01.clone();
    let mut beta = adj(h01);
    let mut eps = h00.clone();
    let mut eps_r = h00.clone();
    let mut eps_l = h00.clone();
    for _ in 0..MAX_ITER {
        let g = inv(&z_minus(z, &eps, None));
        let ag = &alpha * &g;
        let bg = &beta * &g;
        let agb = &ag * &beta;
        let bga = &bg * &alpha;
        eps = &eps + &agb + &bga;
        eps_r = &eps_r + &agb;
        eps_l = &eps_l + &bga;
        alpha = &ag * &alpha;
        beta = &bg * &beta;
        if max_abs(&alpha) < CONVERGED && max_abs(&beta) < CONVERGED {
            break;
        }
    }
    (
        inv(&z_minus(z, &eps_l, None)),
        inv(&z_minus(z, &eps_r, None)),
    )
}

/// Surface Green's function of one lead. See [`surface_greens`].
pub fn surface_green(z: c64, h00: &CMat, h01: &CMat, side: LeadSide) -> CMat {
    let (l, r) = surface_greens(z, h00, h01);
    match side {
        LeadSide::Left => l,
        LeadSide::Right => r,
    }
}

/// Retarded self-energies (left, right) the leads add to the first and last
/// device cells. Cell 0 couples to the left surface through H01^dagger.
pub fn self_energies(z: c64, h00: &CMat, h01: &CMat) -> (CMat, CMat) {
    let (gl, gr) = surface_greens(z, h00, h01);
    let h10 = adj(h01);
    (&(&h10 * &gl) * h01, &(h01 * &gr) * &h10)
}

/// Bands of the periodic lead, H(k) = H00 + H01 e^{ik} + H01^dagger e^{-ik},
/// at `nk` points of k in [-pi, pi]. Row `i` holds the sorted energies at k_i.
pub fn bands(h00: &CMat, h01: &CMat, nk: usize) -> (Vec<f64>, Vec<Vec<f64>>) {
    let n = h00.nrows();
    let nk = nk.max(2);
    let mut ks = Vec::with_capacity(nk);
    let mut es = Vec::with_capacity(nk);
    for ik in 0..nk {
        let k = -std::f64::consts::PI + 2.0 * std::f64::consts::PI * ik as f64 / (nk - 1) as f64;
        let ph = c64::new(k.cos(), k.sin());
        let hk = Mat::from_fn(n, n, |i, j| {
            h00[(i, j)] + h01[(i, j)] * ph + h01[(j, i)].conj() * ph.conj()
        });
        let ev = hk
            .self_adjoint_eigenvalues(Side::Lower)
            .expect("H(k) is Hermitian, so its eigenvalues converge");
        ks.push(k);
        es.push(ev);
    }
    (ks, es)
}

/// Lead self-energies kept between solves, keyed by the lead Hamiltonian
/// and the complex energy. The leads do not see the gate, disorder,
/// vacancies or edits inside the device, so while those change the same
/// pairs are asked for again and again; this turns those repeats into a
/// lookup. Entries leave first in, first out once the byte budget is spent.
pub struct LeadCache {
    budget: usize,
    inner: std::sync::Mutex<CacheInner>,
}

/// (lead fingerprint, energy bits, eta bits).
type Key = (u64, u64, u64);
/// Both self-energies and the bytes they take.
type Entry = (std::sync::Arc<(CMat, CMat)>, usize);

#[derive(Default)]
struct CacheInner {
    map: std::collections::HashMap<Key, Entry>,
    order: std::collections::VecDeque<Key>,
    bytes: usize,
    hits: u64,
    misses: u64,
}

impl LeadCache {
    pub fn new(budget_bytes: usize) -> Self {
        Self { budget: budget_bytes, inner: Default::default() }
    }

    /// A key for a lead: every entry of H00 and H01, bit for bit.
    pub fn fingerprint(h00: &CMat, h01: &CMat) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        for m in [h00, h01] {
            (m.nrows(), m.ncols()).hash(&mut h);
            for j in 0..m.ncols() {
                for i in 0..m.nrows() {
                    m[(i, j)].re.to_bits().hash(&mut h);
                    m[(i, j)].im.to_bits().hash(&mut h);
                }
            }
        }
        h.finish()
    }

    /// [`self_energies`] for the lead with this fingerprint, from the cache
    /// when it holds them.
    pub fn self_energies(&self, lead: u64, z: c64, h00: &CMat, h01: &CMat) -> std::sync::Arc<(CMat, CMat)> {
        let key = (lead, z.re.to_bits(), z.im.to_bits());
        {
            let mut c = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((v, _)) = c.map.get(&key).cloned() {
                c.hits += 1;
                return v;
            }
            c.misses += 1;
        }
        let value = std::sync::Arc::new(self_energies(z, h00, h01));
        let size = 2 * h00.nrows() * h00.ncols() * std::mem::size_of::<c64>();
        let mut c = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if size <= self.budget && !c.map.contains_key(&key) {
            while c.bytes + size > self.budget {
                let Some(old) = c.order.pop_front() else { break };
                if let Some((_, freed)) = c.map.remove(&old) {
                    c.bytes -= freed;
                }
            }
            c.map.insert(key, (value.clone(), size));
            c.order.push_back(key);
            c.bytes += size;
        }
        value
    }

    /// (hits, misses) since the cache was made.
    pub fn stats(&self) -> (u64, u64) {
        let c = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        (c.hits, c.misses)
    }

    /// Bytes held.
    pub fn bytes(&self) -> usize {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).bytes
    }
}
