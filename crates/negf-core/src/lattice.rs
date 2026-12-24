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
    /// Second-neighbour distance, angstrom.
    pub nnn_dist: f64,
    /// Second-neighbour hopping t' in eV. Zero switches it off.
    pub nnn_hopping: f64,
    /// Nearest-neighbour count of an atom deep in the bulk lattice. Atoms
    /// with fewer neighbours in the infinite ribbon are edge atoms.
    pub bulk_coord: usize,
}

/// e / hbar in 1 / (tesla angstrom^2): a hop of length dx at mean height y
/// picks up the Peierls phase -(e/hbar) B y dx.
pub const E_OVER_HBAR: f64 = 1.519267e-5;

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
            nnn_dist: 2f64.sqrt() * a,
            nnn_hopping: 0.0,
            bulk_coord: 6,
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
            nnn_dist: 3f64.sqrt() * nn_dist,
            nnn_hopping: 0.0,
            bulk_coord: 3,
        }
    }

    /// The same cell with second-neighbour hopping `t2` eV.
    pub fn with_nnn(mut self, t2: f64) -> Self {
        self.nnn_hopping = t2;
        self
    }

    pub fn len(&self) -> usize {
        self.atoms.len()
    }

    pub fn is_empty(&self) -> bool {
        self.atoms.is_empty()
    }

    fn is_dist(&self, a: [f64; 3], b: [f64; 3], shift: f64, target: f64) -> bool {
        let d =
            ((b[0] + shift - a[0]).powi(2) + (b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt();
        (d - target).abs() < TOL * target.max(1.0)
    }

    /// In-cell Hamiltonian H00 and coupling H01 (cell n to cell n + 1) with
    /// no magnetic field.
    pub fn blocks(&self) -> (CMat, CMat) {
        self.blocks_field(0.0)
    }

    /// H00 and H01 in a perpendicular field of `field` tesla, Landau gauge
    /// A = (-B y, 0, 0). The element H_ij, which takes an electron from j
    /// to i, carries exp(i theta) with
    /// theta = -(e/hbar) B (y_i + y_j)/2 (x_j - x_i), x_j including the cell
    /// shift. Includes second-neighbour hopping when `nnn_hopping` is not 0.
    pub fn blocks_field(&self, field: f64) -> (CMat, CMat) {
        self.build(field, true)
    }

    /// Nearest-neighbour pattern only, for drawing and edge detection.
    fn nn_blocks(&self) -> (CMat, CMat) {
        self.build(0.0, false)
    }

    fn build(&self, field: f64, with_nnn: bool) -> (CMat, CMat) {
        let n = self.len();
        let use_nnn = with_nnn && self.nnn_hopping != 0.0;
        // Only adjacent cells may couple: nothing sits at a hop distance two
        // periods away.
        for a in &self.atoms {
            for b in &self.atoms {
                let s = 2.0 * self.period;
                assert!(
                    !self.is_dist(*a, *b, s, self.nn_dist)
                        && !(use_nnn && self.is_dist(*a, *b, s, self.nnn_dist)),
                    "hopping reaches beyond the adjacent cell"
                );
            }
        }
        let mut h00 = zeros(n);
        let mut h01 = zeros(n);
        let hop = |i: usize, j: usize, shift: f64| -> Option<c64> {
            let (a, b) = (self.atoms[i], self.atoms[j]);
            let t = if self.is_dist(a, b, shift, self.nn_dist) {
                self.hopping
            } else if use_nnn && self.is_dist(a, b, shift, self.nnn_dist) {
                self.nnn_hopping
            } else {
                return None;
            };
            let theta = -E_OVER_HBAR * field * 0.5 * (a[1] + b[1]) * (b[0] + shift - a[0]);
            Some(c64::new(t * theta.cos(), t * theta.sin()))
        };
        for i in 0..n {
            for j in 0..n {
                if i != j
                    && let Some(h) = hop(i, j, 0.0)
                {
                    h00[(i, j)] = h;
                }
                if let Some(h) = hop(i, j, self.period) {
                    h01[(i, j)] = h;
                }
            }
        }
        (h00, h01)
    }

    /// True for atoms with fewer than `bulk_coord` nearest neighbours in the
    /// infinite ribbon, counting both neighbouring cells.
    pub fn edge_flags(&self) -> Vec<bool> {
        let (h00, h01) = self.nn_blocks();
        let n = self.len();
        (0..n)
            .map(|i| {
                let z: usize = (0..n)
                    .map(|j| {
                        (h00[(i, j)].norm() > 0.0) as usize
                            + (h01[(i, j)].norm() > 0.0) as usize
                            + (h01[(j, i)].norm() > 0.0) as usize
                    })
                    .sum();
                z < self.bulk_coord
            })
            .collect()
    }

    /// Nearest-neighbour hopping pattern (H00, H01), no field, no t'.
    pub fn nn_pattern(&self) -> (CMat, CMat) {
        self.nn_blocks()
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
    /// Edge candidates: atoms under-coordinated in the infinite ribbon.
    pub edge: Vec<bool>,
    pub positions: Vec<[f64; 3]>,
    /// Nearest-neighbour bonds between device atoms, as index pairs, for
    /// drawing. Second-neighbour hops are not listed.
    pub bonds: Vec<[u32; 2]>,
    /// Perpendicular magnetic field, tesla.
    pub field: f64,
}

impl Device {
    pub fn new(cell: UnitCell, n_cells: usize, potential: &Potential) -> Self {
        Self::with_field(cell, n_cells, potential, 0.0)
    }

    /// Device in a perpendicular magnetic field of `field` tesla.
    pub fn with_field(cell: UnitCell, n_cells: usize, potential: &Potential, field: f64) -> Self {
        assert!(n_cells > 0, "a device needs at least one cell");
        assert!(!cell.is_empty(), "a unit cell needs at least one atom");
        let (h00, h01) = cell.blocks_field(field);
        let (nn00, nn01) = cell.nn_pattern();
        let n = cell.len();
        let mut positions = Vec::with_capacity(n * n_cells);
        for c in 0..n_cells {
            for p in &cell.atoms {
                positions.push([p[0] + c as f64 * cell.period, p[1], p[2]]);
            }
        }
        let length = n_cells as f64 * cell.period;
        let cell_edge = cell.edge_flags();
        let edge: Vec<bool> = (0..n_cells)
            .flat_map(|_| cell_edge.iter().copied())
            .collect();
        let (onsite, vacancy) = potential.sample_with_edges(&positions, length, &edge);

        // The bond pattern is the same in every cell: find it once, then
        // repeat it, in the order a per-cell scan gives.
        let zero = c64::new(0.0, 0.0);
        let mut pattern = Vec::new();
        for i in 0..n {
            for j in 0..n {
                if i < j && nn00[(i, j)] != zero {
                    pattern.push((i, j, true));
                }
                if nn01[(i, j)] != zero {
                    pattern.push((i, j, false));
                }
            }
        }
        let mut bonds = Vec::with_capacity(n_cells * pattern.len());
        for c in 0..n_cells {
            for &(i, j, same) in &pattern {
                let gi = (c * n + i) as u32;
                if same {
                    bonds.push([gi, (c * n + j) as u32]);
                } else if c + 1 < n_cells {
                    bonds.push([gi, ((c + 1) * n + j) as u32]);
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
            edge,
            positions,
            bonds,
            field,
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
