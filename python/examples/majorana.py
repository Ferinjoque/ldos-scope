"""Rashba nanowire on a superconductor, tuned so Majorana states sit at its two ends."""

import sys

import kwant
import numpy as np

from ldos_export import export_kwant

s0, sx, sy, sz = np.eye(2), np.array([[0, 1], [1, 0]]), np.array([[0, -1j], [1j, 0]]), np.diag([1, -1])

# Energies in units of the pairing gap.
T, ALPHA, DELTA, ZEEMAN = 8.0, 6.0, 1.0, 2.0
WIDTH, LENGTH, BARRIER = 3, 80, 14.0
MU = 2 * T * (1 - np.cos(np.pi / (WIDTH + 1)))  # energy of the lowest subband at k = 0


def make(zeeman=ZEEMAN, leads=True):
    lat = kwant.lattice.square(norbs=4)
    normal = (4 * T - MU) * np.kron(sz, s0) + zeeman * np.kron(s0, sx)
    along = -T * np.kron(sz, s0) + 0.5j * ALPHA * np.kron(sz, sy)
    across = -T * np.kron(sz, s0)
    s = kwant.Builder()
    s[(lat(x, y) for x in range(LENGTH) for y in range(WIDTH))] = normal + DELTA * np.kron(sx, s0)
    s[kwant.builder.HoppingKind((1, 0), lat)] = along
    s[kwant.builder.HoppingKind((0, 1), lat)] = across
    if leads:
        # One tunnel barrier at each end, then a normal lead.
        s[(lat(x, y) for x in (-1, LENGTH) for y in range(WIDTH))] = normal + BARRIER * np.kron(sz, s0)
        s[kwant.builder.HoppingKind((1, 0), lat)] = along
        s[kwant.builder.HoppingKind((0, 1), lat)] = across
        for direction in (-1, 1):
            # Electrons and holes are told apart by the conserved charge.
            lead = kwant.Builder(kwant.TranslationalSymmetry((direction, 0)), conservation_law=-np.kron(sz, s0))
            lead[(lat(0, y) for y in range(WIDTH))] = normal
            lead[kwant.builder.HoppingKind((1, 0), lat)] = along
            lead[kwant.builder.HoppingKind((0, 1), lat)] = across
            s.attach_lead(lead)
    return s.finalized()


def conductance(s):
    """Left lead, in e^2/h: electrons in, minus electrons reflected, plus holes reflected."""
    return s.submatrix((0, 0), (0, 0)).shape[0] - s.transmission((0, 0), (0, 0)) + s.transmission((0, 1), (0, 0))


if __name__ == "__main__":
    export_kwant(
        sys.argv[1],
        make(),
        np.linspace(-1.2, 1.2, 121),
        curve=conductance,
        currents=False,
        title="Majorana nanowire",
        note="A Rashba nanowire on a superconductor in a strong Zeeman field. At zero energy the density gathers at the two ends and the conductance from the left lead peaks at 2e²/h. Move the energy into the gap and both ends fade. Ordinary bound states can give a similar peak, so experiments need more than this one curve.",
        curve_label="Conductance",
        curve_symbol="G",
        curve_unit="e²/h",
        energy_unit="Δ",
        length_unit="a",
        start=0.0,
    )
