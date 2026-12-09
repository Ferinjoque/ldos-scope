//! Browser bindings. A page builds one `Simulation` per Web Worker from the
//! same config, so every worker holds the identical device (disorder is
//! seeded) and solves its own share of the energies.

use negf_core::{DEFAULT_ETA, Device, Gate, Potential, Solver, UnitCell, bands};
use serde::Deserialize;
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum LatticeConfig {
    /// Zigzag graphene ribbon, `width` zigzag chains.
    Zigzag {
        width: usize,
        #[serde(default = "graphene_t")]
        hopping: f64,
    },
    /// Armchair graphene ribbon, `width` dimer lines.
    Armchair {
        width: usize,
        #[serde(default = "graphene_t")]
        hopping: f64,
    },
    /// Simple-cubic wire with a `width` by `height` cross-section.
    Cubic {
        width: usize,
        height: usize,
        #[serde(default = "cubic_t")]
        hopping: f64,
        #[serde(default = "cubic_a")]
        spacing: f64,
    },
}

fn graphene_t() -> f64 {
    -2.7
}
fn cubic_t() -> f64 {
    -1.0
}
fn cubic_a() -> f64 {
    2.5
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GateConfig {
    start: f64,
    end: f64,
    height: f64,
    #[serde(default)]
    smoothing: f64,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct PotentialConfig {
    gate: Option<GateConfig>,
    disorder: f64,
    vacancy_fraction: f64,
    vacancies: Vec<usize>,
    seed: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    lattice: LatticeConfig,
    cells: usize,
    #[serde(default)]
    potential: PotentialConfig,
    eta: Option<f64>,
}

const C_C: f64 = 1.42;
const MAX_CELL: usize = 400;
const MAX_CELLS: usize = 2000;

#[wasm_bindgen]
pub struct Simulation {
    device: Device,
    solver: Solver,
}

#[wasm_bindgen]
impl Simulation {
    /// Builds the device from a plain JS object. Throws on a bad config.
    #[wasm_bindgen(constructor)]
    pub fn new(config: JsValue) -> Result<Simulation, JsError> {
        let cfg: Config = serde_wasm_bindgen::from_value(config)?;
        let cell = match cfg.lattice {
            LatticeConfig::Zigzag { width, hopping } => {
                UnitCell::zigzag_ribbon(width, C_C, hopping)
            }
            LatticeConfig::Armchair { width, hopping } => {
                UnitCell::armchair_ribbon(width, C_C, hopping)
            }
            LatticeConfig::Cubic {
                width,
                height,
                hopping,
                spacing,
            } => UnitCell::cubic_wire(width, height, spacing, hopping),
        };
        if cell.is_empty() || cell.len() > MAX_CELL {
            return Err(JsError::new(&format!(
                "a unit cell needs 1 to {MAX_CELL} atoms, this one has {}",
                cell.len()
            )));
        }
        if cfg.cells == 0 || cfg.cells > MAX_CELLS {
            return Err(JsError::new(&format!("cells must be 1 to {MAX_CELLS}")));
        }
        let p = cfg.potential;
        let potential = Potential {
            gate: p.gate.map(|g| Gate {
                start: g.start,
                end: g.end,
                height: g.height,
                smoothing: g.smoothing,
            }),
            disorder: p.disorder,
            vacancy_fraction: p.vacancy_fraction,
            vacancies: p.vacancies,
            seed: p.seed,
        };
        let device = Device::new(cell, cfg.cells, &potential);
        let solver = Solver::new(&device, cfg.eta.unwrap_or(DEFAULT_ETA));
        Ok(Simulation { device, solver })
    }

    #[wasm_bindgen(getter, js_name = atomCount)]
    pub fn atom_count(&self) -> usize {
        self.device.n_atoms()
    }

    #[wasm_bindgen(getter, js_name = cellSize)]
    pub fn cell_size(&self) -> usize {
        self.device.cell_size()
    }

    #[wasm_bindgen(getter, js_name = cellCount)]
    pub fn cell_count(&self) -> usize {
        self.device.n_cells
    }

    /// Atom positions as x, y, z triples, angstrom.
    pub fn positions(&self) -> Vec<f32> {
        self.device
            .positions
            .iter()
            .flat_map(|p| p.map(|v| v as f32))
            .collect()
    }

    /// Bonds as pairs of atom indices.
    pub fn bonds(&self) -> Vec<u32> {
        self.device.bonds.iter().flatten().copied().collect()
    }

    /// 1 for removed atoms, 0 otherwise.
    pub fn vacancies(&self) -> Vec<u8> {
        self.device.vacancy.iter().map(|&v| v as u8).collect()
    }

    /// Onsite potential per atom, eV. Vacancies report 0.
    pub fn onsite(&self) -> Vec<f32> {
        self.device
            .onsite
            .iter()
            .zip(&self.device.vacancy)
            .map(|(&v, &gone)| if gone { 0.0 } else { v as f32 })
            .collect()
    }

    /// Lead bands at `nk` k points in [-pi, pi], row-major (k, band).
    pub fn bands(&self, nk: usize) -> Vec<f64> {
        let (_, es) = bands(&self.device.h00, &self.device.h01, nk);
        es.into_iter().flatten().collect()
    }

    pub fn solve(&self, energy: f64) -> Point {
        let p = self.solver.solve(energy);
        Point {
            energy: p.energy,
            transmission: p.transmission,
            dos: p.dos,
            ldos: p.ldos.into_iter().map(|v| v as f32).collect(),
        }
    }
}

#[wasm_bindgen]
pub struct Point {
    pub energy: f64,
    pub transmission: f64,
    pub dos: f64,
    ldos: Vec<f32>,
}

#[wasm_bindgen]
impl Point {
    /// LDOS per atom, states per eV. Moves the buffer out, so call it once.
    #[wasm_bindgen(js_name = takeLdos)]
    pub fn take_ldos(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.ldos)
    }
}
