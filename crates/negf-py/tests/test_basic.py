import math

import pytest

import ldos_scope as ls


def test_clean_zigzag_transmission_is_one():
    sim = ls.Simulation("zigzag", width=6, cells=20, gate=0.0)
    assert sim.transmission(0.5) == pytest.approx(1.0, abs=1e-6)


def test_clean_wire_transmission_is_integer():
    sim = ls.Simulation("wire", width=3, height=3, cells=12, gate=0.0)
    t = sim.transmission(-1.5)
    assert t > 0.5
    assert abs(t - round(t)) < 1e-6


def test_sweep_matches_pointwise():
    sim = ls.Simulation("zigzag", width=6, cells=20, gate=0.4, disorder=0.3, seed=3)
    es = [-1.0 + 2.0 * i / 49 for i in range(50)]
    sweep = sim.transmission_sweep(es)
    assert len(sweep) == 50
    for e, t in zip(es, sweep):
        assert t == pytest.approx(sim.transmission(e), abs=1e-12)


def test_ldos_sums_to_dos():
    sim = ls.Simulation("armchair", width=9, cells=15)
    p = sim.solve(0.3)
    assert len(p["ldos"]) == sim.atom_count
    assert sum(p["ldos"]) == pytest.approx(p["dos"], rel=1e-9, abs=1e-9)
    assert p["transmission"] == pytest.approx(sim.transmission(0.3), abs=1e-9)


def test_bond_current_across_midplane_equals_transmission():
    sim = ls.Simulation("zigzag", width=6, cells=20, gate=0.5, disorder=0.2, seed=2)
    e = 0.4
    t = sim.transmission(e)
    pos = sim.positions()
    bonds = sim.bonds()
    cur = sim.detail(e)["bond_current"]
    assert len(cur) == len(bonds)
    xs = [p[0] for p in pos]
    mid = (min(xs) + max(xs)) / 2
    total = 0.0
    for (i, j), c in zip(bonds, cur):
        if (xs[i] - mid) * (xs[j] - mid) < 0:
            # Orient the signed current left to right.
            total += c if xs[i] < xs[j] else -c
    assert total == pytest.approx(t, abs=1e-6)


def test_shapes():
    sim = ls.Simulation("zigzag", width=4, cells=5)
    assert sim.cell_size == 8 and sim.cell_count == 5 and sim.atom_count == 40
    b = sim.bands(11)
    assert len(b) == 11 and all(len(r) == 8 for r in b)
    assert len(sim.vacancies()) == 40
    d = sim.detail(0.3, channel=0)
    assert len(d["channel_density"]) == 40


def test_bad_arguments():
    with pytest.raises(ValueError):
        ls.Simulation("foo")
    with pytest.raises(ValueError):
        ls.Simulation("zigzag", cells=0)
    with pytest.raises(ValueError):
        ls.Simulation("zigzag", width=100000)
    assert math.isfinite(ls.Simulation("cubic", width=2, height=2, cells=3).transmission(-1.0))
