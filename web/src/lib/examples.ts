// Guided examples: a device, an energy and a view that show one effect,
// with a short note on what to look at.

import { defaults, MEASURE_DEFAULTS, type Kind, type Measure, type Params } from './device';

export type View = 'ldos' | 'current' | 'channel';

export interface Example {
  id: string;
  title: string;
  /** What to look at, two sentences at most. */
  note: string;
  kind: Kind;
  params: Partial<Params>;
  energy: number;
  measure?: Partial<Measure>;
  view?: View;
}

export const EXAMPLES: Example[] = [
  {
    id: 'steps',
    title: 'Conductance steps',
    note: 'With nothing to scatter off, every lead band open at an energy carries one unit of conductance. Drag the cursor up and T(E) climbs one step each time it crosses a band edge on the left.',
    kind: 'zigzag',
    params: { width: 6, length: 20 },
    energy: 0.9,
  },
  {
    id: 'edges',
    title: 'Edge states',
    note: 'Near zero energy a zigzag ribbon keeps its states on its two edges. Now switch to Current. The electrons that cross the ribbon mostly go through the middle, where the density is lowest.',
    kind: 'zigzag',
    params: { width: 14, length: 40 },
    energy: 0.05,
  },
  {
    id: 'tunnel',
    title: 'Tunnelling through a gate',
    note: 'The gate pushes the middle of this ribbon into its band gap, so the density fades across it and electrons tunnel through. Halve the gate length and T rises fifteenfold.',
    kind: 'armchair',
    params: { width: 16, length: 30, gate: 0.5, gateLength: 0.4 },
    energy: 0.5,
  },
  {
    id: 'vacancy',
    title: 'A single vacancy',
    note: 'Removing one carbon atom binds a state around the hole near zero energy. It shows as a dark patch, and T falls to 0 at E = 0. The row matters. Cut one from row 3, 6, 9, 12 or 15 instead and nothing binds and T stays at 1, because the wave is zero there.',
    kind: 'armchair',
    params: { width: 17, length: 30, gate: 0, removed: [15 * 34 + 8] },
    energy: 0.05,
  },
  {
    id: 'localisation',
    title: 'Anderson localisation',
    note: 'Random onsite energies make waves interfere until they die off along the wire. Averaged over 24 samples, the readout turns the mean of ln T into a localisation length.',
    kind: 'wire',
    params: { width: 4, height: 4, length: 60, disorder: 2.6 },
    energy: -4.6,
    measure: { samples: 24 },
  },
  {
    id: 'hall',
    title: 'Quantum Hall edges',
    note: 'A strong field bends electrons into Landau levels, and the current runs along one edge only. T stays at 1 until the next level opens near 1 eV. A ribbon this narrow needs 1,000 T for that. A wider one needs far less.',
    kind: 'zigzag',
    params: { width: 30, length: 40, field: 1000 },
    energy: 0.4,
    view: 'current',
  },
];

export function exampleState(x: Example): { params: Params; measure: Measure; view: View } {
  return {
    params: { ...defaults(x.kind), gate: 0, disorder: 0, ...x.params },
    measure: { ...MEASURE_DEFAULTS, ...x.measure },
    view: x.view ?? 'ldos',
  };
}
