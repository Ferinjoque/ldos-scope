"""Aharonov-Bohm ring: a flux through the hole shifts the interference of the two arms."""

import cmath
import sys

import kwant
import numpy as np

from ldos_export import export_kwant

INNER, OUTER, HALF = 7, 12, 2
FLUX = 0.3  # flux quanta h/e through the hole


def make():
    lat = kwant.lattice.square(norbs=1)
    s = kwant.Builder()
    s[lat.shape(lambda p: INNER**2 < p[0] ** 2 + p[1] ** 2 < OUTER**2, (0, INNER + 2))] = 4
    s[lat.neighbors()] = -1
    # The flux enters as a phase on every bond crossing a cut through the lower arm.
    for a, b in list(s.hoppings()):
        if a.pos[1] < 0 and {a.pos[0], b.pos[0]} == {0, 1}:
            s[a, b] = -cmath.exp(2j * cmath.pi * FLUX * (a.pos[0] - b.pos[0]))
    lead = kwant.Builder(kwant.TranslationalSymmetry((-1, 0)))
    lead[(lat(0, y) for y in range(-HALF, HALF + 1))] = 4
    lead[lat.neighbors()] = -1
    s.attach_lead(lead)
    s.attach_lead(lead.reversed())
    return s.finalized()


if __name__ == "__main__":
    export_kwant(
        sys.argv[1],
        make(),
        np.linspace(0.3, 1.5, 121),
        title="Aharonov-Bohm ring",
        note="A ring threaded by 0.3 flux quanta. Electrons take both arms and interfere at the far lead. The flux shifts the phase between the arms, and T(E) swings as the wavelength changes. Colour by current to see how the two arms share it.",
        energy_unit="t",
        length_unit="a",
        start=0.9,
    )
