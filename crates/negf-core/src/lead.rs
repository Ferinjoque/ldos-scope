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
