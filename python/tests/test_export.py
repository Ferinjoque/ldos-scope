import base64
import html
import json
import re
from pathlib import Path

import numpy as np
import pytest

from ldos_export import export_kwant, show, write_result


def unpack(text, dtype="<f4"):
    return np.frombuffer(base64.b64decode(text), dtype)


def small(path, **change):
    args = dict(positions=[[0, 0], [1, 0]], energies=[0, 1], curve=[0, 1], ldos=[[1, 2], [3, 4]], bonds=[[0, 1]])
    write_result(path, **{**args, **change})
    return json.loads(path.read_text(encoding="utf-8"))


def test_plain_arrays_survive_the_file(tmp_path):
    d = small(tmp_path / "a.json", title="Δ wire")
    assert d["title"] == "Δ wire"
    assert unpack(d["ldos"]).tolist() == [1, 2, 3, 4]
    assert unpack(d["positions"]).tolist() == [0, 0, 0, 1, 0, 0]
    assert unpack(d["bonds"], "<u4").tolist() == [0, 1]


@pytest.mark.parametrize(
    "change",
    [
        {"energies": [1, 0]},
        {"ldos": [[1, 2]]},
        {"curve": [0, float("nan")]},
        {"bonds": [[0, 2]]},
        {"current": [[1, 2], [3, 4]]},
        {"channels": [[1]]},
    ],
)
def test_bad_arrays_are_refused(tmp_path, change):
    with pytest.raises(ValueError):
        small(tmp_path / "a.json", **change)


def test_show_carries_the_file_and_its_text_cannot_leave_the_script(tmp_path):
    path = tmp_path / "a.json"
    small(path, title="</script><b>\"&amp;'Δ")
    markup = show(path, viewer="http://localhost:1/")._repr_html_()
    page = html.unescape(re.fullmatch(r'<iframe srcdoc="([^"]*)"[^>]*></iframe>', markup)[1])
    assert page.count("</script>") == 1
    assert json.loads(re.search(r"const text = (.*);\n", page)[1]) == path.read_text(encoding="utf-8")
    assert 'src="http://localhost:1/?embed=1&amp;data=parent"' in page
    path.write_text("{}")
    with pytest.raises(ValueError, match="not a result file"):
        show(path)


def test_the_tutorial_runs_and_its_text_is_true(tmp_path, monkeypatch):
    pytest.importorskip("kwant")
    notebook = Path(__file__).parents[1] / "examples" / "quantum_dot.ipynb"
    monkeypatch.chdir(tmp_path)
    names = {}
    for cell in json.loads(notebook.read_text(encoding="utf-8"))["cells"]:
        if cell["cell_type"] == "code":
            exec("".join(cell["source"]), names)

    def result(name):
        d = json.loads(Path(name).read_text(encoding="utf-8"))
        e, t = np.array(d["energies"]), np.array(d["curve"])
        along = unpack(d["ldos"]).reshape(len(e), -1)
        x = unpack(d["positions"]).reshape(-1, 3)[:, 0]
        return e, t, np.array([along[:, x == v].sum(axis=1) for v in np.unique(x)]).T

    def peaks(v):
        return [i for i in range(1, len(v) - 1) if v[i - 1] < v[i] >= v[i + 1]]

    e, t, density = result("dot.json")
    first, second = peaks(t)
    assert np.allclose(e[[first, second]], [0.132, 0.23], atol=1e-6)
    assert t[first] > 0.98 and t[second] > 0.98
    # One patch between the barriers at the first level, two at the second.
    inside = slice(13, 28)
    assert len(peaks(density[first][inside])) == 1
    assert len(peaks(density[second][inside])) == 2
    middle = (first + second) // 2
    assert t[middle] < 0.02
    assert density[middle][inside].max() < 0.1 * density[middle].max()

    alone = names["kwant"].smatrix(names["dot"], 0.132, params=dict(left=0.3, right=0))
    assert abs(alone.transmission(1, 0) - 0.1) < 0.01

    e, t, _ = result("uneven.json")
    assert len(peaks(t)) == 2 and t.max() < 0.8

    e, t, density = result("chain.json")
    k = np.arccos(-e / 2)
    assert np.allclose(t, 4 * np.sin(k) ** 2 / (4 * np.sin(k) ** 2 + 1))
    assert density.min() > 0


def test_a_bad_call_fails_before_the_solve(tmp_path):
    kwant = pytest.importorskip("kwant")
    syst = zigzag(kwant, 4, 4)
    path = tmp_path / "a.json"
    kwant_smatrix, kwant.smatrix = kwant.smatrix, None
    try:
        with pytest.raises(TypeError, match="finalized"):
            export_kwant(path, kwant.Builder(), [0, 1])
        with pytest.raises(TypeError, match="titel"):
            export_kwant(path, syst, [0, 1], titel="x")
        with pytest.raises(ValueError, match="increasing"):
            export_kwant(path, syst, [1, 0])
        with pytest.raises(ValueError, match="no lead 2"):
            export_kwant(path, syst, [0, 1], lead_out=2)
    finally:
        kwant.smatrix = kwant_smatrix


def zigzag(kwant, chains, cells, t=-2.7, barrier=0.0):
    lat = kwant.lattice.honeycomb(1, norbs=1)
    inside = lambda p: 0.5 < p[1] < chains * 3**0.5 / 2 + 0.1
    start = (0, 1 / 3**0.5)
    lead = kwant.Builder(kwant.TranslationalSymmetry((-1, 0)))
    lead[lat.shape(inside, start)] = 0
    lead[lat.neighbors()] = t
    s = kwant.Builder()
    s[lat.shape(lambda p: -0.1 < p[0] < cells - 0.4 and inside(p), start)] = (
        lambda site: barrier if cells / 3 < site.pos[0] < 2 * cells / 3 else 0
    )
    s[lat.neighbors()] = t
    s.attach_lead(lead)
    s.attach_lead(lead.reversed())
    return s.finalized()


def test_kwant_ribbon(tmp_path):
    kwant = pytest.importorskip("kwant")
    f = zigzag(kwant, 6, 20, barrier=0.4)
    energies = [0.5, 1.5, 2.5, 20.0]  # the last lies outside the band
    export_kwant(tmp_path / "r.json", f, energies)
    d = json.loads((tmp_path / "r.json").read_text(encoding="utf-8"))
    n = len(f.sites)
    ldos = unpack(d["ldos"]).reshape(4, n)
    pairs = unpack(d["bonds"], "<u4").reshape(-1, 2)
    flow = unpack(d["current"]).reshape(4, len(pairs))
    x = unpack(d["positions"]).reshape(n, 3)[:, 0]
    for k, e in enumerate(energies):
        t = kwant.smatrix(f, e).transmission(1, 0)
        assert d["curve"][k] == pytest.approx(t, abs=1e-9)
        assert sum(d["channels"][k]) == pytest.approx(t, abs=1e-9)
        np.testing.assert_allclose(ldos[k], kwant.ldos(f, e), atol=1e-5)
        for cut in (4.3, 10.3, 16.3):
            across = (x[pairs[:, 0]] - cut) * (x[pairs[:, 1]] - cut) < 0
            sign = np.where(x[pairs[:, 0]] < x[pairs[:, 1]], 1, -1)
            assert (flow[k] * sign)[across].sum() == pytest.approx(t, abs=1e-4)


def test_lattices_without_norbs_export_without_currents(tmp_path):
    kwant = pytest.importorskip("kwant")
    lat = kwant.lattice.square()
    s = kwant.Builder()
    s[(lat(x, y) for x in range(6) for y in range(3))] = 4
    s[lat.neighbors()] = -1
    lead = kwant.Builder(kwant.TranslationalSymmetry((-1, 0)))
    lead[(lat(0, y) for y in range(3))] = 4
    lead[lat.neighbors()] = -1
    s.attach_lead(lead)
    s.attach_lead(lead.reversed())
    f = s.finalized()
    with pytest.warns(UserWarning, match="norbs"):
        export_kwant(tmp_path / "r.json", f, [1.5, 2.1])
    d = json.loads((tmp_path / "r.json").read_text(encoding="utf-8"))
    assert "current" not in d
    np.testing.assert_allclose(unpack(d["ldos"]).reshape(2, 18)[0], kwant.ldos(f, 1.5), atol=1e-5)


def test_an_energy_kwant_cannot_solve_does_not_lose_the_sweep(tmp_path):
    kwant = pytest.importorskip("kwant")
    f = bilayer(kwant)
    with pytest.raises(np.linalg.LinAlgError):
        kwant.smatrix(f, 0.0)
    with pytest.warns(UserWarning, match="could not solve E = 0,"):
        export_kwant(tmp_path / "r.json", f, [-0.1, 0.0, 0.1])
    d = json.loads((tmp_path / "r.json").read_text(encoding="utf-8"))
    assert d["energies"] == [-0.1, 0, 0.1]
    assert d["curve"][1] == pytest.approx(kwant.smatrix(f, 1e-4).transmission(1, 0), abs=1e-6)


def test_kwant_stray_site_at_an_exact_energy(tmp_path):
    kwant = pytest.importorskip("kwant")
    s = square_wire(kwant)
    s[kwant.lattice.square(norbs=1, name="stray")(2, 9)] = 0.8
    with pytest.warns(UserWarning, match="could not solve E = 0.8"):
        export_kwant(tmp_path / "r.json", s.finalized(), [0.5, 0.8, 0.9])
    d = json.loads((tmp_path / "r.json").read_text(encoding="utf-8"))
    assert d["curve"][1] == pytest.approx(kwant.smatrix(square_wire(kwant).finalized(), 0.8).transmission(1, 0), abs=1e-2)


def test_kwant_band_edge_of_a_lead(tmp_path):
    """The graphene leads of Kwant's tutorial, where E = -0.1 falls on the edge of a flat band."""
    kwant = pytest.importorskip("kwant")
    graphene = kwant.lattice.general([(1, 0), (0.5, 3**0.5 / 2)], [(0, 0), (0, 1 / 3**0.5)], norbs=1)
    syst = kwant.Builder()
    syst[graphene.shape(lambda p: abs(p[0]) < 4 and abs(p[1]) < 4, (0, 0))] = -0.1
    syst[graphene.neighbors()] = -1
    lead = kwant.Builder(kwant.TranslationalSymmetry((-1, 0)))
    lead[graphene.shape(lambda p: abs(p[1]) < 4, (0, 0))] = -0.1
    lead[graphene.neighbors()] = -1
    syst.attach_lead(lead)
    syst.attach_lead(lead.reversed())
    energies = np.linspace(-0.5, 0.5, 41)
    with pytest.warns(UserWarning, match="could not solve"):
        export_kwant(tmp_path / "edge.json", syst.finalized(), energies)
    curve = json.loads((tmp_path / "edge.json").read_text())["curve"]
    assert len(curve) == 41 and np.isfinite(curve).all()


def test_kwant_one_lead_with_a_curve(tmp_path):
    kwant = pytest.importorskip("kwant")
    s = square_wire(kwant)
    del s.leads[1]
    f = s.finalized()
    with pytest.raises(ValueError, match="curve="):
        export_kwant(tmp_path / "r.json", f, [0.5, 1.0])
    export_kwant(tmp_path / "r.json", f, [0.5, 1.0], curve=lambda smatrix: smatrix.transmission(0, 0))
    d = json.loads((tmp_path / "r.json").read_text(encoding="utf-8"))
    assert d["curve"] == pytest.approx([kwant.smatrix(f, e).num_propagating(0) for e in (0.5, 1.0)])


def test_kwant_leads_that_cannot_be_exported(tmp_path):
    kwant = pytest.importorskip("kwant")
    s = square_wire(kwant)
    with pytest.raises(TypeError, match="infinite"):
        export_kwant(tmp_path / "r.json", s.leads[0].finalized(), [0.5, 1.0])
    s.leads[1] = kwant.builder.SelfEnergyLead(lambda energy, params=None: -1j * np.eye(5), s.leads[1].interface, ())
    with pytest.raises(ValueError, match="self-energy"):
        export_kwant(tmp_path / "r.json", s.finalized(), [0.5, 1.0])


def square_wire(kwant):
    lat = kwant.lattice.square(norbs=1)
    s = kwant.Builder()
    s[(lat(x, y) for x in range(8) for y in range(5))] = 4
    s[lat.neighbors()] = -1
    lead = kwant.Builder(kwant.TranslationalSymmetry((-1, 0)))
    lead[(lat(0, y) for y in range(5))] = 4
    lead[lat.neighbors()] = -1
    s.attach_lead(lead)
    s.attach_lead(lead.reversed())
    return s


def bilayer(kwant):
    r = 3**0.5
    lat = kwant.lattice.general(
        [(1, 0, 0), (0.5, r / 2, 0)], [(0, 0, 0), (0, 1 / r, 0), (0, 0, 1.4), (0, 1 / r, 1.4)], norbs=1
    )
    a, b, c, d = lat.sublattices

    def build(symmetry, inside):
        s = kwant.Builder(symmetry)
        s[lat.shape(inside, (0, 0, 0))] = 0
        for u, v in ((a, b), (c, d)):
            for cell in ((0, 0), (0, 1), (-1, 1)):
                s[kwant.builder.HoppingKind(cell, u, v)] = -1
        s[kwant.builder.HoppingKind((0, 0), a, c)] = -0.2
        return s

    s = build(None, lambda p: abs(p[0]) < 8 and abs(p[1]) < 4)
    lead = build(kwant.TranslationalSymmetry((-1, 0, 0)), lambda p: abs(p[1]) < 4)
    s.attach_lead(lead)
    s.attach_lead(lead.reversed())
    return s.finalized()


def test_kwant_orbitals_are_summed_per_site(tmp_path):
    kwant = pytest.importorskip("kwant")
    lat = kwant.lattice.chain(norbs=2)
    s = kwant.Builder()
    s[(lat(i) for i in range(5))] = np.diag([0.0, 0.3])
    s[lat.neighbors()] = -np.eye(2)
    lead = kwant.Builder(kwant.TranslationalSymmetry((-1,)))
    lead[lat(0)] = np.diag([0.0, 0.3])
    lead[lat.neighbors()] = -np.eye(2)
    s.attach_lead(lead)
    s.attach_lead(lead.reversed())
    f = s.finalized()
    export_kwant(tmp_path / "r.json", f, [0.1, 0.2])
    d = json.loads((tmp_path / "r.json").read_text(encoding="utf-8"))
    want = kwant.ldos(f, 0.1).reshape(5, 2).sum(axis=1)
    np.testing.assert_allclose(unpack(d["ldos"]).reshape(2, 5)[0], want, rtol=1e-5)
