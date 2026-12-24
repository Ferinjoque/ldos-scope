//! Quantum transport for tight-binding devices: lattice builders, onsite
//! potentials, lead self-energies and a recursive Green's function solver.
//! Energies are in eV and lengths in angstrom.

pub mod lattice;
pub mod lead;
pub mod linalg;
pub mod potential;
pub mod rgf;

pub use lattice::{Device, UnitCell};
pub use lead::{LeadSide, bands};
pub use potential::{Gate, Potential};
pub use rgf::{DEFAULT_ETA, Detail, EnergyPoint, ENERGY_SHIFT, LEAD_ETA, Solver, off_round};
