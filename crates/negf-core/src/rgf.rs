//! Recursive Green's function sweep over the device cells.
//!
//! Forward pass builds the left-connected functions g_i and the corner block G_1N
//! (for transmission). The backward pass turns the g_i into the diagonal
//! blocks G_ii (for LDOS). Cost is linear in the number of cells and cubic
//! in the cell size.

use crate::lattice::Device;
use crate::lead::{LeadCache, self_energies};
use std::sync::Arc;
use crate::linalg::{CMat, adj, gamma, inv, trace, z_minus};
use faer::prelude::Solve;
use faer::{Mat, Side, c64};
use std::f64::consts::PI;

#[derive(Clone, Debug)]
pub struct EnergyPoint {
    pub energy: f64,
    pub transmission: f64,
    /// Total density of states of the device region, states per eV.
    pub dos: f64,
    /// Local density of states per atom, states per eV, device order.
    pub ldos: Vec<f64>,
    /// Transmission eigenvalues above 1e-6, largest first, in [0, 1].
    pub channels: Vec<f64>,
}

/// Currents and channel resolved density at one energy.
///
/// Normalisation: everything is the flux carried by a left-injected state,
/// so the current summed over the hoppings that cross any plane between two
/// cells equals T(E). Densities carry the usual 1 / (2 pi), so the
/// left-injected LDOS is `ldos_left` and the channel densities of all
/// channels add up to it.
#[derive(Clone, Debug)]
pub struct Detail {
    /// One entry per `device.bonds`, signed: positive flows from `bonds[k][0]`
    /// to `bonds[k][1]`. Bonds to a vacancy carry only the tiny current of
    /// its 1e5 eV stand-in, so continuity still holds.
    pub bond_current: Vec<f64>,
    /// Density of the scattering state of one channel per atom, states per
    /// eV. Empty when no channel was asked for, zeros when the index is
    /// beyond the channels the left lead can inject.
    pub channel_density: Vec<f64>,
    /// Transmission eigenvalues above 1e-6, largest first, in [0, 1].
    pub channels: Vec<f64>,
    /// Current through each plane between cell c and c + 1 over every hopping
    /// that crosses it, second neighbours included. Equals T(E).
    pub plane_current: Vec<f64>,
    /// Left-injected LDOS per atom, states per eV, vacancies 0.
    pub ldos_left: Vec<f64>,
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

/// How far [`off_round`] moves an energy, eV.
pub const ENERGY_SHIFT: f64 = 1e-4;

/// The energy to solve at when `energy` was asked for, 0.1 meV above it.
///
/// People and grids ask for round energies, and those are where a symmetric
/// lattice is singular: at exactly E = 0 a zigzag ribbon's flat band has no
/// velocity, and an isolated half of an armchair ribbon has a zero mode that
/// the recursion passes through. There T of a clean ribbon comes out below 1
/// and the LDOS loses its digits. The shift is a 250th of kT at room
/// temperature and far below the step of any plotted curve.
pub fn off_round(energy: f64) -> f64 {
    energy + ENERGY_SHIFT
}

/// Eigenvalues of Gamma below this fraction of the largest are noise.
const RANK_TOL: f64 = 1e-13;
/// Transmission eigenvalues below this are not reported as channels.
const CHANNEL_TOL: f64 = 1e-6;

/// Device blocks prepared once and reused for every energy.
pub struct Solver {
    blocks: Vec<CMat>,
    coupling: CMat,
    coupling_adj: CMat,
    /// Atoms of a cell that couple to the next cell (rows of H01) and atoms
    /// of the next cell they couple to (its columns), with the coupling
    /// restricted to them. Only these enter the recursions, so the sweep
    /// never multiplies by the full, mostly empty H01.
    right: Vec<usize>,
    left: Vec<usize>,
    /// Nonzero entries (k, l, t) of the restricted coupling: atom right[k]
    /// of a cell to atom left[l] of the next. About one per interface atom.
    t_nz: Vec<(usize, usize, c64)>,
    h00: CMat,
    h01: CMat,
    vacancy: Vec<bool>,
    bonds: Vec<[u32; 2]>,
    eta: f64,
    leads: Option<(Arc<LeadCache>, u64)>,
}

impl Solver {
    /// `eta` is the imaginary part of the energy in the device, eV. Use
    /// [`DEFAULT_ETA`] unless you know why not. The leads use at least
    /// [`LEAD_ETA`].
    pub fn new(device: &Device, eta: f64) -> Self {
        let h01 = &device.h01;
        let n = h01.nrows();
        let right: Vec<usize> = (0..n).filter(|&i| (0..n).any(|j| h01[(i, j)] != c64::new(0.0, 0.0))).collect();
        let left: Vec<usize> = (0..n).filter(|&j| (0..n).any(|i| h01[(i, j)] != c64::new(0.0, 0.0))).collect();
        let mut t_nz = Vec::new();
        for (k, &r) in right.iter().enumerate() {
            for (l, &c) in left.iter().enumerate() {
                if h01[(r, c)] != c64::new(0.0, 0.0) {
                    t_nz.push((k, l, h01[(r, c)]));
                }
            }
        }
        Self {
            t_nz,
            right,
            left,
            blocks: (0..device.n_cells).map(|c| device.slice_block(c)).collect(),
            coupling: device.h01.clone(),
            coupling_adj: adj(&device.h01),
            h00: device.h00.clone(),
            h01: device.h01.clone(),
            vacancy: device.vacancy.clone(),
            bonds: device.bonds.clone(),
            eta,
            leads: None,
        }
    }

    /// Takes lead self-energies from `cache`, shared with other solvers of
    /// devices on the same leads.
    pub fn with_lead_cache(mut self, cache: Arc<LeadCache>) -> Self {
        let key = LeadCache::fingerprint(&self.h00, &self.h01);
        self.leads = Some((cache, key));
        self
    }

    /// Retarded lead self-energies at the lead energy `z`.
    fn sigmas(&self, z: c64) -> Arc<(CMat, CMat)> {
        match &self.leads {
            Some((cache, key)) => cache.self_energies(*key, z, &self.h00, &self.h01),
            None => Arc::new(self_energies(z, &self.h00, &self.h01)),
        }
    }

    /// Left-connected functions g_i and the products t^dag g_i, for
    /// g_i = (z - H_ii - Sigma_i - t^dag g_{i-1} t)^-1.
    fn forward(&self, z: c64, sigma_l: &CMat, sigma_r: &CMat) -> (Vec<CMat>, Vec<CMat>) {
        let n_cells = self.blocks.len();
        let t = &self.coupling;
        let td = &self.coupling_adj;
        let mut g_left: Vec<CMat> = Vec::with_capacity(n_cells);
        let mut td_g: Vec<CMat> = Vec::with_capacity(n_cells.saturating_sub(1));
        for i in 0..n_cells {
            let mut sigma = if i == 0 {
                sigma_l.clone()
            } else {
                &td_g[i - 1] * t
            };
            if i == n_cells - 1 {
                sigma = &sigma + sigma_r;
            }
            let g = inv(&z_minus(z, &self.blocks[i], Some(&sigma)));
            if i + 1 < n_cells {
                td_g.push(td * &g);
            }
            g_left.push(g);
        }
        (g_left, td_g)
    }

    /// T = Tr[Gamma_L G_1N Gamma_R G_1N^dag] from the corner block of G.
    /// Every term is a product, so a T of 1e-13 keeps its digits. Taking T
    /// from G_NN instead means subtracting two numbers of order one, which
    /// loses everything below about 1e-8.
    fn t_from_corner(corner: &CMat, gl: &CMat, gr: &CMat) -> f64 {
        trace(&(&(&(gl * corner) * gr) * &adj(corner))).re.max(0.0)
    }

    /// Gamma_L and Gamma_R on the interface atoms, the only ones they touch.
    fn interface_gammas(&self, sigma_l: &CMat, sigma_r: &CMat) -> (CMat, CMat) {
        (
            Self::rows_cols(&gamma(sigma_l), &self.left, &self.left),
            Self::rows_cols(&gamma(sigma_r), &self.right, &self.right),
        )
    }

    /// Extends the corner block by one cell, G_1,i = G_1,i-1 t g_i, from the
    /// left rows and right columns of g_i. `None` starts it at the first cell.
    fn extend_corner(&self, corner: Option<CMat>, g_lr: CMat) -> CMat {
        match corner {
            Some(c) => &self.times_t(&c) * &g_lr,
            None => g_lr,
        }
    }

    /// Transmission with dense products throughout. The reference the fast
    /// path is tested against; not used by the app.
    #[doc(hidden)]
    pub fn transmission_dense(&self, energy: f64) -> f64 {
        let z = c64::new(energy, self.eta);
        let z_lead = c64::new(energy, self.eta.max(LEAD_ETA));
        let leads = self.sigmas(z_lead);
        let (sigma_l, sigma_r) = (&leads.0, &leads.1);
        let (g_left, _) = self.forward(z, sigma_l, sigma_r);
        Self::t_from_corner(&self.corner_dense(&g_left), &gamma(sigma_l), &gamma(sigma_r))
    }

    /// Full G_1N = g_1 t g_2 t ... g_N.
    fn corner_dense(&self, g_left: &[CMat]) -> CMat {
        let mut c = g_left[0].clone();
        for g in &g_left[1..] {
            c = &(&c * &self.coupling) * g;
        }
        c
    }

    /// [`Solver::solve`] with dense products throughout. The reference the
    /// fast path is tested against; not used by the app.
    #[doc(hidden)]
    pub fn solve_dense(&self, energy: f64) -> EnergyPoint {
        let z = c64::new(energy, self.eta);
        let n_cells = self.blocks.len();
        let n = self.h00.nrows();
        let z_lead = c64::new(energy, self.eta.max(LEAD_ETA));
        let leads = self.sigmas(z_lead);
        let (sigma_l, sigma_r) = (&leads.0, &leads.1);
        let t = &self.coupling;

        let (g_left, td_g) = self.forward(z, sigma_l, sigma_r);

        // The last left-connected function already sees both leads, so it is
        // the full G_NN.
        let g_nn = &g_left[n_cells - 1];
        let corner = self.corner_dense(&g_left);
        let (gl, gr) = (gamma(sigma_l), gamma(sigma_r));
        let transmission = Self::t_from_corner(&corner, &gl, &gr);
        let channels = channels_from(&corner, &gl, &gr);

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
            channels,
        }
    }

    /// `z - H_ii - Sigma_i` for cell `i`, where the interior self-energy
    /// `t^dag g_{i-1} t` lives on the left-interface block only and the
    /// leads add theirs at the two ends.
    fn cell_matrix(&self, i: usize, z: c64, sigma_l: &CMat, sigma_r: &CMat, inner: Option<&CMat>) -> CMat {
        let last = self.blocks.len() - 1;
        let ends = match (i == 0, i == last) {
            (true, true) => Some(sigma_l + sigma_r),
            (true, false) => Some(sigma_l.clone()),
            (false, true) => Some(sigma_r.clone()),
            (false, false) => None,
        };
        let mut a = z_minus(z, &self.blocks[i], ends.as_ref());
        if let Some(s) = inner {
            for (k, &ck) in self.left.iter().enumerate() {
                for (l, &cl) in self.left.iter().enumerate() {
                    a[(ck, cl)] -= s[(k, l)];
                }
            }
        }
        a
    }

    /// `t^dag g t` on the left-interface block of the next cell, from the
    /// right-interface block of g.
    fn inner_sigma(&self, g_rr: &CMat) -> CMat {
        let m = self.left.len();
        let mut s = CMat::zeros(m, m);
        for &(k1, l1, v1) in &self.t_nz {
            let v1 = v1.conj();
            for &(k2, l2, v2) in &self.t_nz {
                s[(l1, l2)] += v1 * g_rr[(k1, k2)] * v2;
            }
        }
        s
    }

    /// `cols t` for `cols` holding columns `right` of some n x n matrix:
    /// n x m_c, one column operation per coupling entry.
    fn times_t(&self, cols: &CMat) -> CMat {
        let n = cols.nrows();
        let mut out = CMat::zeros(n, self.left.len());
        for &(k, l, v) in &self.t_nz {
            let src = cols.col_as_slice(k);
            let dst = out.col_as_slice_mut(l);
            for a in 0..n {
                dst[a] += src[a] * v;
            }
        }
        out
    }

    /// `(t^dag rows)^T` for `rows_t` holding rows `right` of some n x n
    /// matrix, transposed (n x m_r): n x m_c.
    fn t_adj_times_t(&self, rows_t: &CMat) -> CMat {
        let n = rows_t.nrows();
        let mut out = CMat::zeros(n, self.left.len());
        for &(k, l, v) in &self.t_nz {
            let v = v.conj();
            let src = rows_t.col_as_slice(k);
            let dst = out.col_as_slice_mut(l);
            for a in 0..n {
                dst[a] += src[a] * v;
            }
        }
        out
    }

    fn rows_cols(g: &CMat, rows: &[usize], cols: &[usize]) -> CMat {
        Mat::from_fn(rows.len(), cols.len(), |k, l| g[(rows[k], cols[l])])
    }

    /// Transmission only: no backward pass, no LDOS. Each interior cell
    /// needs just the right-interface block of its g, so it solves for those
    /// columns instead of inverting.
    pub fn transmission(&self, energy: f64) -> f64 {
        let z = c64::new(energy, self.eta);
        let z_lead = c64::new(energy, self.eta.max(LEAD_ETA));
        let leads = self.sigmas(z_lead);
        let (sigma_l, sigma_r) = (&leads.0, &leads.1);
        let n_cells = self.blocks.len();
        let n = self.h00.nrows();
        let (gl, gr) = self.interface_gammas(sigma_l, sigma_r);
        let mut inner: Option<CMat> = None;
        let mut corner: Option<CMat> = None;
        for i in 0..n_cells {
            let a = self.cell_matrix(i, z, sigma_l, sigma_r, inner.as_ref());
            let rhs = Mat::from_fn(n, self.right.len(), |r, k| {
                if r == self.right[k] { c64::new(1.0, 0.0) } else { c64::new(0.0, 0.0) }
            });
            let cols = a.partial_piv_lu().solve(&rhs);
            let pick = |rows: &[usize]| Mat::from_fn(rows.len(), self.right.len(), |k, l| cols[(rows[k], l)]);
            let c = self.extend_corner(corner.take(), pick(&self.left));
            if i == n_cells - 1 {
                return Self::t_from_corner(&c, &gl, &gr);
            }
            corner = Some(c);
            let g_rr = pick(&self.right);
            inner = Some(self.inner_sigma(&g_rr));
        }
        unreachable!("a device has at least one cell")
    }

    /// T, LDOS and transmission eigenvalues at one energy.
    ///
    /// The forward pass inverts each cell once. Going back,
    /// G_ii = g_i + (g_i t) G_{i+1,i+1} (t^dag g_i) is only ever needed on
    /// its diagonal (the LDOS) and on the left-interface block (the next
    /// step), so it is built entry by entry from the interface columns and
    /// rows of g_i: O(n m^2) per cell instead of two dense n^3 products.
    pub fn solve(&self, energy: f64) -> EnergyPoint {
        let z = c64::new(energy, self.eta);
        let n_cells = self.blocks.len();
        let n = self.h00.nrows();
        let z_lead = c64::new(energy, self.eta.max(LEAD_ETA));
        let leads = self.sigmas(z_lead);
        let (sigma_l, sigma_r) = (&leads.0, &leads.1);
        let (rgt, lft) = (&self.right, &self.left);

        // Forward. Keep, per cell, g's right-interface columns (n x m) and
        // rows (stored transposed, n x m) and its diagonal; the last cell
        // keeps all of g.
        let mut cols_of: Vec<CMat> = Vec::with_capacity(n_cells);
        let mut rows_of: Vec<CMat> = Vec::with_capacity(n_cells);
        let mut diag_of: Vec<Vec<c64>> = Vec::with_capacity(n_cells);
        let mut gcc_of: Vec<CMat> = Vec::with_capacity(n_cells);
        let mut inner: Option<CMat> = None;
        let mut g_nn = CMat::zeros(n, n);
        let mut corner: Option<CMat> = None;
        let all: Vec<usize> = (0..n).collect();
        for i in 0..n_cells {
            let g = inv(&self.cell_matrix(i, z, sigma_l, sigma_r, inner.as_ref()));
            corner = Some(self.extend_corner(corner.take(), Self::rows_cols(&g, lft, rgt)));
            if i == n_cells - 1 {
                g_nn = g;
                break;
            }
            inner = Some(self.inner_sigma(&Self::rows_cols(&g, rgt, rgt)));
            gcc_of.push(Self::rows_cols(&g, lft, lft));
            cols_of.push(Self::rows_cols(&g, &all, rgt));
            rows_of.push(Mat::from_fn(n, rgt.len(), |a, k| g[(rgt[k], a)]));
            diag_of.push((0..n).map(|a| g[(a, a)]).collect());
        }

        let (gl, gr) = self.interface_gammas(sigma_l, sigma_r);
        let corner = corner.expect("a device has at least one cell");
        let transmission = Self::t_from_corner(&corner, &gl, &gr);
        let channels = channels_from(&corner, &gl, &gr);

        // Backward, carrying only X = G_{i+1,i+1} on the left interface.
        let mut ldos = vec![0.0; n_cells * n];
        write_ldos(&mut ldos[(n_cells - 1) * n..], &g_nn);
        let mut x = Self::rows_cols(&g_nn, lft, lft);
        for i in (0..n_cells - 1).rev() {
            // P = g_i t (n x m_c) and M^T = (X t^dag g_i)^T (n x m_c), so
            // G_ii[a, b] = g_i[a, b] + sum_q P[a, q] M^T[b, q].
            let p = self.times_t(&cols_of[i]);
            let mt = &self.t_adj_times_t(&rows_of[i]) * x.transpose();
            let mut diag = diag_of[i].clone();
            for q in 0..lft.len() {
                let (pc, mc) = (p.col_as_slice(q), mt.col_as_slice(q));
                for a in 0..n {
                    diag[a] += pc[a] * mc[a];
                }
            }
            for (o, v) in ldos[i * n..(i + 1) * n].iter_mut().zip(&diag) {
                *o = -v.im / PI;
            }
            if i > 0 {
                // G_ii on the left interface, for the step to cell i - 1.
                let p_c = Self::rows_cols(&p, lft, &(0..lft.len()).collect::<Vec<_>>());
                let mt_c = Self::rows_cols(&mt, lft, &(0..lft.len()).collect::<Vec<_>>());
                x = &gcc_of[i] + &p_c * mt_c.transpose();
            }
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
            channels,
        }
    }

    /// Bond currents, left-injected LDOS and the density of one transmission
    /// eigenchannel at `energy`. `channel` counts from the largest
    /// eigenvalue. Costs about two to three solves.
    pub fn detail(&self, energy: f64, channel: Option<usize>) -> Detail {
        let z = c64::new(energy, self.eta);
        let n_cells = self.blocks.len();
        let n = self.h00.nrows();
        let z_lead = c64::new(energy, self.eta.max(LEAD_ETA));
        let leads = self.sigmas(z_lead);
        let (sigma_l, sigma_r) = (&leads.0, &leads.1);
        let t = &self.coupling;
        let td = &self.coupling_adj;

        // Right-connected functions, gR_i = (z - H_ii - t gR_{i+1} t^dag)^-1,
        // with both lead self-energies folded in at the ends. gR_0 is G_11.
        let mut g_right: Vec<CMat> = Vec::with_capacity(n_cells);
        for i in (0..n_cells).rev() {
            let mut sigma = match g_right.last() {
                Some(g) => &(t * g) * td,
                None => sigma_r.clone(),
            };
            if i == 0 {
                sigma = &sigma + sigma_l;
            }
            g_right.push(inv(&z_minus(z, &self.blocks[i], Some(&sigma))));
        }
        g_right.reverse();

        // First block column G_{i,1}: G_{i+1,1} = gR_{i+1} t^dag G_{i,1}.
        let mut col: Vec<CMat> = Vec::with_capacity(n_cells);
        col.push(g_right[0].clone());
        for i in 1..n_cells {
            let next = &(&g_right[i] * td) * &col[i - 1];
            col.push(next);
        }

        // Left-injected correlation A^L_ij = Y_i Y_j^dag with Y = G_{:,1} W_L.
        let w_l = psd_factor(&gamma(sigma_l));
        let w_r = psd_factor(&gamma(sigma_r));
        let k = w_l.ncols();
        let y: Vec<CMat> = col.iter().map(|c| c * &w_l).collect();
        let a_el = |ci: usize, i: usize, cj: usize, j: usize| -> c64 {
            let mut s = c64::new(0.0, 0.0);
            for m in 0..k {
                s += y[ci][(i, m)] * y[cj][(j, m)].conj();
            }
            s
        };
        // Flux from atom a to atom b through hopping h = H_ab, with
        // A_ba = psi_b psi_a^*: -2 Im(H_ab A_ba). It sums to T over a plane.
        let flux = |h: c64, a_ba: c64| -> f64 { -2.0 * (h * a_ba).im };

        let bond_current = self
            .bonds
            .iter()
            .map(|&[u, v]| {
                let (u, v) = (u as usize, v as usize);
                let (cu, iu, cv, iv) = (u / n, u % n, v / n, v % n);
                let h = if cu == cv {
                    self.h00[(iu, iv)]
                } else {
                    self.h01[(iu, iv)]
                };
                flux(h, a_el(cv, iv, cu, iu))
            })
            .collect();

        let mut plane_current = Vec::with_capacity(n_cells.saturating_sub(1));
        for c in 0..n_cells.saturating_sub(1) {
            let mut sum = 0.0;
            for a in 0..n {
                for b in 0..n {
                    let h = self.h01[(a, b)];
                    if h.norm() > 0.0 {
                        sum += flux(h, a_el(c + 1, b, c, a));
                    }
                }
            }
            plane_current.push(sum);
        }

        let mut ldos_left = vec![0.0; n_cells * n];
        for (c, yc) in y.iter().enumerate() {
            for a in 0..n {
                let mut s = 0.0;
                for m in 0..k {
                    s += yc[(a, m)].norm_sqr();
                }
                ldos_left[c * n + a] = s / (2.0 * PI);
            }
        }
        for (v, &gone) in ldos_left.iter_mut().zip(&self.vacancy) {
            if gone {
                *v = 0.0;
            }
        }

        // t~ = W_R^dag G_N1 W_L has the same nonzero singular values as
        // Gamma_R^{1/2} G_N1 Gamma_L^{1/2}. Its right singular vectors u
        // give the scattering states psi = G_{:,1} W_L u.
        let mut channels = Vec::new();
        let mut channel_density = Vec::new();
        if channel.is_some() {
            channel_density = vec![0.0; n_cells * n];
        }
        if k > 0 && w_r.ncols() > 0 {
            let tt = &adj(&w_r) * &y[n_cells - 1];
            let m = &adj(&tt) * &tt;
            let eig = m
                .self_adjoint_eigen(Side::Lower)
                .expect("t^dag t is Hermitian, so its eigendecomposition converges");
            let s = eig.S().column_vector();
            channels = clean_channels((0..k).rev().map(|i| s[i].re));
            if let Some(ch) = channel.filter(|&ch| ch < k) {
                let col_u = k - 1 - ch;
                let u = eig.U();
                for (c, yc) in y.iter().enumerate() {
                    for a in 0..n {
                        let mut psi = c64::new(0.0, 0.0);
                        for q in 0..k {
                            psi += yc[(a, q)] * u[(q, col_u)];
                        }
                        channel_density[c * n + a] = psi.norm_sqr() / (2.0 * PI);
                    }
                }
                for (v, &gone) in channel_density.iter_mut().zip(&self.vacancy) {
                    if gone {
                        *v = 0.0;
                    }
                }
            }
        }
        Detail {
            bond_current,
            channel_density,
            channels,
            plane_current,
            ldos_left,
        }
    }
}

/// W with Gamma = W W^dag, keeping only the numerically nonzero part.
fn psd_factor(g: &CMat) -> CMat {
    let n = g.nrows();
    let eig = g
        .self_adjoint_eigen(Side::Lower)
        .expect("Gamma is Hermitian, so its eigendecomposition converges");
    let s = eig.S().column_vector();
    let u = eig.U();
    let top = (0..n).map(|i| s[i].re).fold(0.0, f64::max);
    let keep: Vec<usize> = (0..n)
        .filter(|&i| s[i].re > RANK_TOL * top && s[i].re > 0.0)
        .collect();
    Mat::from_fn(n, keep.len(), |i, m| u[(i, keep[m])] * s[keep[m]].re.sqrt())
}

/// Transmission eigenvalues: those of t^dag t with t = W_L^dag G_1N W_R and
/// Gamma = W W^dag on each side.
fn channels_from(corner: &CMat, gl: &CMat, gr: &CMat) -> Vec<f64> {
    let (wl, wr) = (psd_factor(gl), psd_factor(gr));
    if wl.ncols() == 0 || wr.ncols() == 0 {
        return Vec::new();
    }
    let t = &(&adj(&wl) * corner) * &wr;
    let ev = (&adj(&t) * &t)
        .self_adjoint_eigenvalues(Side::Lower)
        .expect("t^dag t is Hermitian, so its eigenvalues converge");
    clean_channels(ev.into_iter().rev())
}

/// Keep eigenvalues above the channel threshold, clamped to [0, 1]. Input is
/// largest first.
fn clean_channels(ev: impl Iterator<Item = f64>) -> Vec<f64> {
    ev.filter(|&v| v > CHANNEL_TOL)
        .map(|v| v.min(1.0))
        .collect()
}

fn write_ldos(out: &mut [f64], g: &CMat) {
    for (j, v) in out.iter_mut().enumerate() {
        *v = -g[(j, j)].im / PI;
    }
}
