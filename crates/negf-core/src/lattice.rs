//! Unit cells periodic along x and devices built from repeated cells.
//!
//! Hopping is nearest-neighbour by distance, so one search over the cell and
//! its image one period along x gives both the in-cell block H00 and the
//! coupling H01 from cell n to cell n + 1.

use crate::linalg::{CMat, zeros};
use crate::potential::Potential;
use faer::c64;

const TOL: f64 = 1e-3;

#[derive(Clone, Debug)]
pub struct UnitCell {
    /// Atom positions in angstrom, with x inside [0, period).
    pub atoms: Vec<[f64; 3]>,
    /// Cell length along the transport direction, angstrom.
    pub period: f64,
    /// Nearest-neighbour distance, angstrom.
    pub nn_dist: f64,
    /// Hopping energy in eV (negative for s or p_z orbitals).
    pub hopping: f64,
}

impl UnitCell {
    /// Simple-cubic wire with an `ny` by `nz` cross-section.
    pub fn cubic_wire(ny: usize, nz: usize, a: f64, hopping: f64) -> Self {
        let mut atoms = Vec::with_capacity(ny * nz);
        for iy in 0..ny {
            for iz in 0..nz {
                atoms.push([0.0, iy as f64 * a, iz as f64 * a]);
            }
        }
        Self {
            atoms,
            period: a,
            nn_dist: a,
            hopping,
        }
    }

    /// Zigzag graphene nanoribbon with `n` zigzag chains across its width.
    pub fn zigzag_ribbon(n: usize, acc: f64, hopping: f64) -> Self {
        let a = 3f64.sqrt() * acc;
        let mut atoms = Vec::with_capacity(2 * n);
        // Chain j holds A_j and B_{j-1} of the honeycomb with a2 = (a/2, 3acc/2).
        for j in 0..n {
            let jf = j as f64;
            atoms.push([jf * a / 2.0, 1.5 * jf * acc, 0.0]);
            atoms.push([(jf - 1.0) * a / 2.0, 1.5 * (jf - 1.0) * acc + acc, 0.0]);
        }
        Self::folded(atoms, a, acc, hopping)
    }

    /// Armchair graphene nanoribbon with `n` dimer lines across its width.
    pub fn armchair_ribbon(n: usize, acc: f64, hopping: f64) -> Self {
        let period = 3.0 * acc;
        let dy = 3f64.sqrt() * acc / 2.0;
        let mut atoms = Vec::with_capacity(2 * n);
        // Dimer line k sits at y = k dy. Along it the honeycomb repeats every
        // 3 acc with two atoms, shifted by 1.5 acc on odd lines.
        for k in 0..n {
            let shift = if k % 2 == 0 { 0.0 } else { 1.5 * acc };
            let y = k as f64 * dy;
            atoms.push([shift, y, 0.0]);
            atoms.push([shift + acc, y, 0.0]);
        }
        Self::folded(atoms, period, acc, hopping)
    }

    fn folded(mut atoms: Vec<[f64; 3]>, period: f64, nn_dist: f64, hopping: f64) -> Self {
        for p in &mut atoms {
            p[0] = p[0].rem_euclid(period);
            if (p[0] - period).abs() < TOL {
                p[0] = 0.0;
            }
        }
        let y0 = atoms.iter().map(|p| p[1]).fold(f64::INFINITY, f64::min);
        for p in &mut atoms {
            p[1] -= y0;
        }
        Self {
            atoms,
            period,
            nn_dist,
            hopping,
        }
    }

    pub fn len(&self) -> usize {
        self.atoms.len()
    }

    pub fn is_empty(&self) -> bool {
        self.atoms.is_empty()
    }

    fn is_bond(&self, a: [f64; 3], b: [f64; 3], shift: f64) -> bool {
        let d =
            ((b[0] + shift - a[0]).powi(2) + (b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt();
        (d - self.nn_dist).abs() < TOL * self.nn_dist.max(1.0)
    }

    /// In-cell Hamiltonian H00 and coupling H01 (cell n to cell n + 1).
    pub fn blocks(&self) -> (CMat, CMat) {
        let n = self.len();
        let t = c64::new(self.hopping, 0.0);
        let mut h00 = zeros(n);
        let mut h01 = zeros(n);
        for i in 0..n {
            for j in 0..n {
                if i != j && self.is_bond(self.atoms[i], self.atoms[j], 0.0) {
                    h00[(i, j)] = t;
                }
                if self.is_bond(self.atoms[i], self.atoms[j], self.period) {
                    h01[(i, j)] = t;
                }
            }
        }
        (h00, h01)
    }
}

/// A finite device of `n_cells` cells between two semi-infinite clean leads
/// made of the same cell.
#[derive(Clone, Debug)]
pub struct Device {
    pub cell: UnitCell,
    pub n_cells: usize,
    pub h00: CMat,
    pub h01: CMat,
    /// Onsite energy per atom, eV, cell-major.
    pub onsite: Vec<f64>,
    pub vacancy: Vec<bool>,
    pub positions: Vec<[f64; 3]>,
    /// Bonds between device atoms, as index pairs, for drawing.
    pub bonds: Vec<[u32; 2]>,
}

impl Device {
    pub fn new(cell: UnitCell, n_cells: usize, potential: &Potential) -> Self {
        assert!(n_cells > 0, "a device needs at least one cell");
        assert!(!cell.is_empty(), "a unit cell needs at least one atom");
        let (h00, h01) = cell.blocks();
        let n = cell.len();
        let mut positions = Vec::with_capacity(n * n_cells);
        for c in 0..n_cells {
            for p in &cell.atoms {
                positions.push([p[0] + c as f64 * cell.period, p[1], p[2]]);
            }
        }
        let length = n_cells as f64 * cell.period;
        let (onsite, vacancy) = potential.sample(&positions, length);

        let mut bonds = Vec::new();
        for c in 0..n_cells {
            for i in 0..n {
                for j in 0..n {
                    let gi = (c * n + i) as u32;
                    if i < j && h00[(i, j)].norm() > 0.0 {
                        bonds.push([gi, (c * n + j) as u32]);
                    }
                    if c + 1 < n_cells && h01[(i, j)].norm() > 0.0 {
                        bonds.push([gi, ((c + 1) * n + j) as u32]);
                    }
                }
            }
        }
        Self {
            cell,
            n_cells,
            h00,
            h01,
            onsite,
            vacancy,
            positions,
            bonds,
        }
    }

    pub fn n_atoms(&self) -> usize {
        self.positions.len()
    }

    pub fn cell_size(&self) -> usize {
        self.cell.len()
    }

    /// Onsite block of cell `c`: H00 plus that cell's potential on the diagonal.
    pub fn slice_block(&self, c: usize) -> CMat {
        let n = self.cell_size();
        let mut h = self.h00.clone();
        for i in 0..n {
            h[(i, i)] += c64::new(self.onsite[c * n + i], 0.0);
        }
        h
    }
}
