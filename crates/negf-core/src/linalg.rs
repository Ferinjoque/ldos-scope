//! Small helpers over faer for the dense complex blocks the solver works on.

use faer::linalg::solvers::DenseSolveCore;
use faer::{Mat, c64};

pub type CMat = Mat<c64>;

pub fn zeros(n: usize) -> CMat {
    Mat::zeros(n, n)
}

pub fn inv(a: &CMat) -> CMat {
    a.partial_piv_lu().inverse()
}

pub fn adj(a: &CMat) -> CMat {
    a.adjoint().to_owned()
}

/// `z I - h - extra`, where `extra` is an optional self-energy.
pub fn z_minus(z: c64, h: &CMat, extra: Option<&CMat>) -> CMat {
    let n = h.nrows();
    Mat::from_fn(n, n, |i, j| {
        let diag = if i == j { z } else { c64::new(0.0, 0.0) };
        let s = extra.map_or(c64::new(0.0, 0.0), |m| m[(i, j)]);
        diag - h[(i, j)] - s
    })
}

/// Broadening matrix `i (sigma - sigma^dagger)`.
pub fn gamma(sigma: &CMat) -> CMat {
    let n = sigma.nrows();
    Mat::from_fn(n, n, |i, j| {
        let d = sigma[(i, j)] - sigma[(j, i)].conj();
        c64::new(-d.im, d.re)
    })
}

pub fn max_abs(a: &CMat) -> f64 {
    let mut m = 0.0f64;
    for j in 0..a.ncols() {
        for i in 0..a.nrows() {
            m = m.max(a[(i, j)].norm());
        }
    }
    m
}

pub fn trace(a: &CMat) -> c64 {
    (0..a.nrows()).map(|i| a[(i, i)]).sum()
}
