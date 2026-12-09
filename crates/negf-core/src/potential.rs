//! Onsite energies: a smooth gate barrier, Anderson disorder and vacancies.

/// Onsite energy that takes an atom out of the conduction path. It shifts each
/// neighbour by about t^2 / U, under 0.1 meV for graphene, and keeps the
/// blocks well conditioned in double precision.
pub const VACANCY_ONSITE: f64 = 1.0e5;

#[derive(Clone, Debug, Default)]
pub struct Gate {
    /// Start and end of the gated region as fractions of the device length.
    pub start: f64,
    pub end: f64,
    /// Barrier height, eV. Negative values make a well.
    pub height: f64,
    /// Edge width, angstrom. Zero gives a sharp step.
    pub smoothing: f64,
}

#[derive(Clone, Debug, Default)]
pub struct Potential {
    pub gate: Option<Gate>,
    /// Anderson disorder strength W, eV. Onsite energies are uniform in [-W/2, W/2].
    pub disorder: f64,
    /// Fraction of atoms removed at random.
    pub vacancy_fraction: f64,
    /// Atoms removed by index, on top of the random ones.
    pub vacancies: Vec<usize>,
    pub seed: u64,
    /// Probability, 0 to 1, that each edge atom is removed. Uses its own
    /// random stream, so it never changes the disorder or random vacancies.
    pub edge_roughness: f64,
}

impl Potential {
    /// Onsite energy and vacancy flag for each position in a device of
    /// length `length` along x, with no edge atoms.
    pub fn sample(&self, positions: &[[f64; 3]], length: f64) -> (Vec<f64>, Vec<bool>) {
        self.sample_with_edges(positions, length, &[])
    }

    /// Like [`Potential::sample`], where `edge[i]` marks atoms that edge
    /// roughness may remove. An empty slice means no edge atoms.
    pub fn sample_with_edges(
        &self,
        positions: &[[f64; 3]],
        length: f64,
        edge: &[bool],
    ) -> (Vec<f64>, Vec<bool>) {
        let mut rng = SplitMix64(self.seed ^ 0x9E37_79B9_7F4A_7C15);
        let mut onsite = Vec::with_capacity(positions.len());
        let mut vacancy = vec![false; positions.len()];
        for (i, p) in positions.iter().enumerate() {
            let mut v = 0.0;
            if let Some(g) = &self.gate {
                v += g.at(p[0], length);
            }
            if self.disorder > 0.0 {
                v += self.disorder * (rng.next_f64() - 0.5);
            }
            if self.vacancy_fraction > 0.0 && rng.next_f64() < self.vacancy_fraction {
                vacancy[i] = true;
            }
            onsite.push(v);
        }
        if self.edge_roughness > 0.0 {
            let mut rng = SplitMix64(self.seed ^ 0xD1B5_4A32_D192_ED03);
            for (i, v) in vacancy.iter_mut().enumerate() {
                let draw = rng.next_f64();
                if edge.get(i).copied().unwrap_or(false) && draw < self.edge_roughness {
                    *v = true;
                }
            }
        }
        for &i in &self.vacancies {
            if i < vacancy.len() {
                vacancy[i] = true;
            }
        }
        for (v, &gone) in onsite.iter_mut().zip(&vacancy) {
            if gone {
                *v = VACANCY_ONSITE;
            }
        }
        (onsite, vacancy)
    }
}

impl Gate {
    pub fn at(&self, x: f64, length: f64) -> f64 {
        let (x0, x1) = (self.start * length, self.end * length);
        if self.smoothing <= 0.0 {
            return if x >= x0 && x <= x1 { self.height } else { 0.0 };
        }
        let s = self.smoothing;
        0.5 * self.height * (((x - x0) / s).tanh() - ((x - x1) / s).tanh())
    }
}

/// Small, seedable generator so runs repeat exactly on every platform.
struct SplitMix64(u64);

impl SplitMix64 {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 * (1.0 / (1u64 << 53) as f64)
    }
}
