//! Python bindings for the negf-core solver.
//!
//! `Simulation` builds a tight-binding device (graphene ribbon or cubic wire)
//! with optional gate, disorder, vacancies, edge roughness, next-nearest
//! hopping and magnetic field, then computes transmission, local density of
//! states, bond currents and lead bands. Energies are in eV, lengths in
//! angstrom.

use std::thread;

use negf_core::{DEFAULT_ETA, Device, Gate, Potential, Solver, UnitCell, bands, off_round};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::PyDict;

const C_C: f64 = 1.42;
const GRAPHENE_T: f64 = -2.7;
const CUBIC_A: f64 = 2.5;
const CUBIC_T: f64 = -1.0;
/// Lead self-energies shared by every Simulation in the process, so a scan
/// over gate, disorder or removed atoms computes the leads once per energy.
fn lead_cache() -> std::sync::Arc<negf_core::lead::LeadCache> {
    static CACHE: std::sync::OnceLock<std::sync::Arc<negf_core::lead::LeadCache>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Arc::new(negf_core::lead::LeadCache::new(128 << 20))).clone()
}

const MAX_CELL: usize = 400;
const MAX_CELLS: usize = 2000;

/// A device and its solver.
///
/// kind: "zigzag", "armchair" or "wire" (alias "cubic").
/// width: zigzag chains, dimer lines, or wire width in atoms.
/// cells: unit cells along the transport direction (1 to 2000).
/// gate: gate height in eV, 0 for no gate. The gate is centred in the
///     device and gate_length is its length as a fraction of the device.
/// disorder: onsite disorder strength, eV.
/// vacancies: random vacancy fraction, 0 to 1.
/// edge_roughness: fraction of edge atoms removed, 0 to 1.
/// nnn_hopping: next-nearest-neighbour hopping, eV.
/// field: perpendicular magnetic field, tesla.
/// removed: atom indices to remove.
/// height: wire height in atoms (wire only).
/// eta: lead broadening, eV; None uses the solver default.
#[pyclass(module = "ldos_scope")]
struct Simulation {
    device: Device,
    solver: Solver,
    eta: f64,
}

fn bad(msg: String) -> PyErr {
    PyValueError::new_err(msg)
}

#[pymethods]
impl Simulation {
    #[new]
    #[pyo3(signature = (kind, width=14, cells=40, gate=0.6, gate_length=0.3, disorder=0.0,
        vacancies=0.0, edge_roughness=0.0, nnn_hopping=0.0, field=0.0, removed=Vec::new(),
        seed=1, height=1, eta=None))]
    #[allow(clippy::too_many_arguments)]
    fn new(
        kind: &str,
        width: usize,
        cells: usize,
        gate: f64,
        gate_length: f64,
        disorder: f64,
        vacancies: f64,
        edge_roughness: f64,
        nnn_hopping: f64,
        field: f64,
        removed: Vec<usize>,
        seed: u64,
        height: usize,
        eta: Option<f64>,
    ) -> PyResult<Self> {
        if width == 0 || height == 0 {
            return Err(bad("width and height must be at least 1".into()));
        }
        // Check the size before building, so a huge request cannot allocate.
        let cell_atoms = match kind {
            "zigzag" | "armchair" => width.saturating_mul(2),
            "wire" | "cubic" => width.saturating_mul(height),
            _ => {
                return Err(bad(format!(
                    "unknown kind {kind:?}, expected \"zigzag\", \"armchair\" or \"wire\""
                )));
            }
        };
        if cell_atoms > MAX_CELL * 2 {
            return Err(bad(format!(
                "a unit cell needs 1 to {MAX_CELL} atoms, width {width} is too large"
            )));
        }
        let cell = match kind {
            "zigzag" => UnitCell::zigzag_ribbon(width, C_C, GRAPHENE_T),
            "armchair" => UnitCell::armchair_ribbon(width, C_C, GRAPHENE_T),
            _ => UnitCell::cubic_wire(width, height, CUBIC_A, CUBIC_T),
        }
        .with_nnn(nnn_hopping);
        if cell.is_empty() || cell.len() > MAX_CELL {
            return Err(bad(format!(
                "a unit cell needs 1 to {MAX_CELL} atoms, this one has {}",
                cell.len()
            )));
        }
        if cells == 0 || cells > MAX_CELLS {
            return Err(bad(format!("cells must be 1 to {MAX_CELLS}")));
        }
        if !(0.0..=1.0).contains(&vacancies) {
            return Err(bad("vacancies must be a fraction from 0 to 1".into()));
        }
        if !(0.0..=1.0).contains(&edge_roughness) {
            return Err(bad("edge_roughness must be a fraction from 0 to 1".into()));
        }
        if !(0.0..=1.0).contains(&gate_length) {
            return Err(bad("gate_length must be a fraction from 0 to 1".into()));
        }
        let potential = Potential {
            gate: (gate != 0.0).then(|| Gate {
                start: 0.5 - gate_length / 2.0,
                end: 0.5 + gate_length / 2.0,
                height: gate,
                smoothing: 2.0,
            }),
            disorder,
            vacancy_fraction: vacancies,
            vacancies: removed,
            seed,
            edge_roughness,
        };
        let device = Device::with_field(cell, cells, &potential, field);
        let eta = eta.unwrap_or(DEFAULT_ETA);
        let solver = Solver::new(&device, eta).with_lead_cache(lead_cache());
        Ok(Self { device, solver, eta })
    }

    /// Number of atoms in the device.
    #[getter]
    fn atom_count(&self) -> usize {
        self.device.n_atoms()
    }

    /// Number of atoms in one unit cell.
    #[getter]
    fn cell_size(&self) -> usize {
        self.device.cell_size()
    }

    /// Number of unit cells along the device.
    #[getter]
    fn cell_count(&self) -> usize {
        self.device.n_cells
    }

    /// Lead broadening used by the solver, eV.
    #[getter]
    fn eta(&self) -> f64 {
        self.eta
    }

    /// Atom positions as (x, y, z) tuples, angstrom.
    fn positions(&self) -> Vec<(f64, f64, f64)> {
        self.device.positions.iter().map(|p| (p[0], p[1], p[2])).collect()
    }

    /// Bonds as (i, j) atom index pairs.
    fn bonds(&self) -> Vec<(u32, u32)> {
        self.device.bonds.iter().map(|b| (b[0], b[1])).collect()
    }

    /// True for each removed atom.
    fn vacancies(&self) -> Vec<bool> {
        self.device.vacancy.clone()
    }

    /// Lead bands at nk values of k from -pi to pi: nk rows of cell_size
    /// energies, eV.
    fn bands(&self, nk: usize) -> Vec<Vec<f64>> {
        bands(&self.device.h00, &self.device.h01, nk).1
    }

    /// Solve at one energy. Returns a dict with energy, transmission, dos,
    /// ldos (per atom, states per eV) and channels (transmission
    /// eigenvalues above 1e-6, largest first).
    fn solve<'py>(&self, py: Python<'py>, e: f64) -> PyResult<Bound<'py, PyDict>> {
        let p = py.detach(|| self.solver.solve(off_round(e)));
        let d = PyDict::new(py);
        d.set_item("energy", e)?;
        d.set_item("transmission", p.transmission)?;
        d.set_item("dos", p.dos)?;
        d.set_item("ldos", p.ldos)?;
        d.set_item("channels", p.channels)?;
        Ok(d)
    }

    /// Transmission at one energy. Skips the LDOS pass.
    fn transmission(&self, py: Python<'_>, e: f64) -> f64 {
        py.detach(|| self.solver.transmission(off_round(e)))
    }

    /// Transmission at each energy, computed on all available cores.
    fn transmission_sweep(&self, py: Python<'_>, energies: Vec<f64>) -> Vec<f64> {
        py.detach(|| {
            let n = thread::available_parallelism().map_or(1, |n| n.get());
            let chunk = energies.len().div_ceil(n).max(1);
            let solver = &self.solver;
            thread::scope(|s| {
                let handles: Vec<_> = energies
                    .chunks(chunk)
                    .map(|part| {
                        s.spawn(move || {
                            part.iter().map(|&e| solver.transmission(off_round(e))).collect::<Vec<_>>()
                        })
                    })
                    .collect();
                handles
                    .into_iter()
                    .flat_map(|h| h.join().expect("solver thread panicked"))
                    .collect()
            })
        })
    }

    /// Bond currents and one eigenchannel density at energy e. Returns a
    /// dict with bond_current (per bond, in bonds() order, positive from the
    /// first atom to the second), channel_density (per atom, empty when
    /// channel is None) and channels (transmission eigenvalues, largest
    /// first). channel counts from the largest eigenvalue.
    #[pyo3(signature = (e, channel=None))]
    fn detail<'py>(
        &self,
        py: Python<'py>,
        e: f64,
        channel: Option<usize>,
    ) -> PyResult<Bound<'py, PyDict>> {
        let r = py.detach(|| self.solver.detail(off_round(e), channel));
        let d = PyDict::new(py);
        d.set_item("bond_current", r.bond_current)?;
        d.set_item("channel_density", r.channel_density)?;
        d.set_item("channels", r.channels)?;
        Ok(d)
    }
}

/// Tight-binding quantum transport for graphene ribbons and cubic wires.
#[pymodule]
fn ldos_scope(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<Simulation>()?;
    Ok(())
}
