//! Recursive Green's function sweep over the device cells.
//!
//! Forward pass builds the left-connected functions g_i. The backward pass
//! turns them into the diagonal blocks G_ii (for LDOS) and the corner block
//! G_1N (for transmission). Cost is linear in the number of cells and cubic
//! in the cell size.

use crate::lattice::Device;
use crate::lead::self_energies;
use crate::linalg::{CMat, adj, gamma, inv, trace, z_minus};
use faer::c64;
use std::f64::consts::PI;

#[derive(Clone, Debug)]
pub struct EnergyPoint {
    pub energy: f64,
    pub transmission: f64,
    /// Total density of states of the device region, states per eV.
    pub dos: f64,
    /// Local density of states per atom, states per eV, device order.
    pub ldos: Vec<f64>,
}

/// Imaginary part of the energy inside the device, eV. Any absorption here
/// damps waves along the device, worst near band edges where they are slow,
/// so it stays tiny. The leads already broaden the device states.
pub const DEFAULT_ETA: f64 = 1e-9;

/// Smallest imaginary part used for the leads, eV. Lopez Sancho decimation
/// loses precision at energies where k doubles onto a band edge (E = 0 in a
/// chain is one) once eta drops much below this: at 1e-9 the chain surface
/// function at E = 0 comes out 13 times too small. At 1e-5 it matches the
/// exact result to 1e-6, far below thermal broadening.
pub const LEAD_ETA: f64 = 1e-5;

/// Device blocks prepared once and reused for every energy.
pub struct Solver {
    blocks: Vec<CMat>,
    coupling: CMat,
    coupling_adj: CMat,
    h00: CMat,
    h01: CMat,
    vacancy: Vec<bool>,
    eta: f64,
}

impl Solver {
    /// `eta` is the imaginary part of the energy in the device, eV. Use
    /// [`DEFAULT_ETA`] unless you know why not. The leads use at least
    /// [`LEAD_ETA`].
    pub fn new(device: &Device, eta: f64) -> Self {
        Self {
            blocks: (0..device.n_cells).map(|c| device.slice_block(c)).collect(),
            coupling: device.h01.clone(),
            coupling_adj: adj(&device.h01),
            h00: device.h00.clone(),
            h01: device.h01.clone(),
            vacancy: device.vacancy.clone(),
            eta,
        }
    }

    pub fn solve(&self, energy: f64) -> EnergyPoint {
        let z = c64::new(energy, self.eta);
        let n_cells = self.blocks.len();
        let n = self.h00.nrows();
        let z_lead = c64::new(energy, self.eta.max(LEAD_ETA));
        let (sigma_l, sigma_r) = self_energies(z_lead, &self.h00, &self.h01);
        let t = &self.coupling;
        let td = &self.coupling_adj;

        // Forward: g_i = (z - H_ii - Sigma_i - t^dag g_{i-1} t)^-1. The
        // products t^dag g_i are kept for the backward pass.
        let mut g_left: Vec<CMat> = Vec::with_capacity(n_cells);
        let mut td_g: Vec<CMat> = Vec::with_capacity(n_cells.saturating_sub(1));
        for i in 0..n_cells {
            let mut sigma = if i == 0 {
                sigma_l.clone()
            } else {
                &td_g[i - 1] * t
            };
            if i == n_cells - 1 {
                sigma = &sigma + &sigma_r;
            }
            let g = inv(&z_minus(z, &self.blocks[i], Some(&sigma)));
            if i + 1 < n_cells {
                td_g.push(td * &g);
            }
            g_left.push(g);
        }

        // The last left-connected function already sees both leads, so it is
        // the full G_NN. With A = G (Gamma_L + Gamma_R) G^dag on that cell,
        // T = Tr[Gamma_R G Gamma_L G^dag] = Tr[Gamma_R A] - Tr[Gamma_R G Gamma_R G^dag].
        let g_nn = &g_left[n_cells - 1];
        let gr = gamma(&sigma_r);
        let spectral = gamma(g_nn);
        let back = &(&(&gr * g_nn) * &gr) * &adj(g_nn);
        let transmission = trace(&(&gr * &spectral)).re - trace(&back).re;

        // Backward: G_ii = g_i + (g_i t) G_{i+1,i+1} (t^dag g_i).
        let mut ldos = vec![0.0; n_cells * n];
        let mut g_diag = g_nn.clone();
        write_ldos(&mut ldos[(n_cells - 1) * n..], &g_diag);
        for i in (0..n_cells - 1).rev() {
            let gt = &g_left[i] * t;
            let next = &(&gt * &g_diag) * &td_g[i];
            g_diag = &g_left[i] + &next;
            write_ldos(&mut ldos[i * n..(i + 1) * n], &g_diag);
        }
        // A vacancy is a removed atom, so it reports no states at all.
        for (v, &gone) in ldos.iter_mut().zip(&self.vacancy) {
            if gone {
                *v = 0.0;
            }
        }
        let dos = ldos.iter().sum();
        EnergyPoint {
            energy,
            transmission,
            dos,
            ldos,
        }
    }
}

fn write_ldos(out: &mut [f64], g: &CMat) {
    for (j, v) in out.iter_mut().enumerate() {
        *v = -g[(j, j)].im / PI;
    }
}
