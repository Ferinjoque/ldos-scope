//! The device bond list, built from one cell's pattern, against the
//! all-pairs scan it replaced: same bonds, same order.

use negf_core::{Device, Potential, UnitCell};

fn scan(cell: &UnitCell, n_cells: usize) -> Vec<[u32; 2]> {
    let (nn00, nn01) = cell.nn_pattern();
    let n = cell.len();
    let mut bonds = Vec::new();
    for c in 0..n_cells {
        for i in 0..n {
            for j in 0..n {
                let gi = (c * n + i) as u32;
                if i < j && nn00[(i, j)].norm() > 0.0 {
                    bonds.push([gi, (c * n + j) as u32]);
                }
                if c + 1 < n_cells && nn01[(i, j)].norm() > 0.0 {
                    bonds.push([gi, ((c + 1) * n + j) as u32]);
                }
            }
        }
    }
    bonds
}

#[test]
fn bond_list_matches_the_all_pairs_scan() {
    let pot = Potential { gate: None, disorder: 0.0, vacancy_fraction: 0.0, vacancies: vec![], edge_roughness: 0.0, seed: 1 };
    let cells: Vec<UnitCell> = vec![
        UnitCell::zigzag_ribbon(2, 1.42, -2.7),
        UnitCell::zigzag_ribbon(14, 1.42, -2.7),
        UnitCell::armchair_ribbon(3, 1.42, -2.7),
        UnitCell::armchair_ribbon(17, 1.42, -2.7),
        UnitCell::armchair_ribbon(17, 1.42, -2.7).with_nnn(0.1),
        UnitCell::cubic_wire(1, 1, 2.5, -1.0),
        UnitCell::cubic_wire(5, 3, 2.5, -1.0),
    ];
    for cell in cells {
        for n_cells in [1, 2, 7] {
            let expected = scan(&cell, n_cells);
            let device = Device::with_field(cell.clone(), n_cells, &pot, 300.0);
            assert_eq!(device.bonds, expected, "{} atoms per cell, {n_cells} cells", cell.len());
        }
    }
}
