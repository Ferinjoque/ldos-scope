"""Write transport results as files that open in ldos-scope.

`export_kwant` solves a finalized Kwant system over a list of energies and
saves the result. `write_result` saves arrays from any other code. `show` opens
a saved result inside a notebook. The file is JSON, described in
docs/result-format.md.
"""

import base64
import html
import json
import warnings

import numpy as np

FORMAT = "ldos-scope-result"
VERSION = 1
MAX_SITES = 50_000
VIEWER = "https://ferinjoque.github.io/ldos-scope/"
LABELS = {"title", "note", "source", "curve_label", "curve_symbol", "curve_unit", "energy_unit", "length_unit", "start"}


def _pack(array, dtype):
    return base64.b64encode(np.ascontiguousarray(array, dtype=dtype).tobytes()).decode("ascii")


def _energies(values):
    e = np.asarray(values, dtype=float)
    if e.ndim != 1 or not 2 <= len(e) <= 5000 or not np.all(np.diff(e) > 0):
        raise ValueError("energies must be 2 to 5,000 increasing values")
    return e


def write_result(
    path,
    *,
    positions,
    energies,
    curve,
    ldos,
    bonds=(),
    current=None,
    channels=None,
    onsite=None,
    bands=None,
    title="Untitled result",
    note="",
    source="",
    curve_label="Transmission",
    curve_symbol="T",
    curve_unit="",
    energy_unit="eV",
    length_unit="Å",
    start=None,
):
    """Save a result for ldos-scope.

    positions  (sites, 1 to 3) coordinates
    energies   (energies,) strictly increasing
    curve      (energies,) the quantity plotted against energy
    ldos       (energies, sites) states per energy unit
    bonds      (bonds, 2) site pairs, drawn as lines
    current    (energies, bonds) positive from the first site to the second
    channels   one list of transmission eigenvalues per energy
    onsite     (sites,)
    bands      (k points, bands) lead energies at even steps of k from 0 to pi
    start      energy selected when the file opens, which also sets the colour scale
    """
    pos = np.asarray(positions, dtype=float)
    if pos.ndim != 2 or not 1 <= pos.shape[1] <= 3 or len(pos) == 0:
        raise ValueError("positions must have shape (sites, 1 to 3)")
    pos = np.pad(pos, ((0, 0), (0, 3 - pos.shape[1])))
    n = len(pos)
    if n > MAX_SITES:
        raise ValueError(f"{n:,} sites, more than the {MAX_SITES:,} the page draws")
    e = _energies(energies)
    pairs = np.asarray(bonds, dtype=int).reshape(-1, 2)
    if len(pairs) and (pairs.min() < 0 or pairs.max() >= n):
        raise ValueError("bonds refer to sites that do not exist")

    def checked(name, value, shape):
        a = np.asarray(value, dtype=float)
        if a.shape != shape:
            raise ValueError(f"{name} must have shape {shape}, got {a.shape}")
        if not np.all(np.isfinite(a)):
            raise ValueError(f"{name} has values that are not finite")
        return a

    checked("positions", pos, (n, 3))
    out = {
        "format": FORMAT,
        "version": VERSION,
        "title": title,
        "note": note,
        "source": source,
        "energyUnit": energy_unit,
        "lengthUnit": length_unit,
        "curveLabel": curve_label,
        "curveSymbol": curve_symbol,
        "curveUnit": curve_unit,
        "energies": e.tolist(),
        "curve": checked("curve", curve, (len(e),)).tolist(),
        "positions": _pack(pos, "<f4"),
        "bonds": _pack(pairs, "<u4"),
        "ldos": _pack(checked("ldos", ldos, (len(e), n)), "<f4"),
    }
    if start is not None:
        out["start"] = float(start)
    if onsite is not None:
        out["onsite"] = _pack(checked("onsite", onsite, (n,)), "<f4")
    if current is not None:
        out["current"] = _pack(checked("current", current, (len(e), len(pairs))), "<f4")
    if channels is not None:
        if len(channels) != len(e):
            raise ValueError("channels must have one list per energy")
        out["channels"] = [[float(t) for t in row] for row in channels]
    if bands is not None:
        b = np.asarray(bands, dtype=float)
        if b.ndim != 2 or len(b) < 2:
            raise ValueError("bands must have shape (k points, bands)")
        out["bands"] = {"nk": len(b), "values": _pack(checked("bands", b, b.shape), "<f4")}
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def _solve(kwant, syst, energy, shift, params):
    """The scattering matrix and wave functions at one energy.

    Kwant can hit a singular matrix at an exact energy, such as E = 0 in bilayer
    graphene or the onsite energy of a stray site. At a band edge of a lead it
    can also find a mode that doesn't move and give up. A small shift gets past
    both, so one point doesn't lose the sweep.
    """
    for e in (energy, energy + shift):
        try:
            solved = kwant.smatrix(syst, e, params=params), kwant.wave_function(syst, e, params=params)
        except (np.linalg.LinAlgError, RuntimeError) as err:
            # MUMPS and SciPy report a singular matrix as a RuntimeError, and Kwant a mode that doesn't move.
            known = ("singular", "zero velocity", "flat band")
            if not isinstance(err, np.linalg.LinAlgError) and not any(k in str(err).lower() for k in known):
                raise
            failure = err
            continue
        if e != energy:
            warnings.warn(f"Kwant could not solve E = {energy:g}, so that point was solved at {e:.9g}", stacklevel=3)
        return solved
    raise RuntimeError(f"Kwant could not solve E = {energy:g}. Leave that energy out.") from failure


def export_kwant(
    path,
    syst,
    energies,
    *,
    params=None,
    lead_in=0,
    lead_out=1,
    curve=None,
    currents=True,
    band_points=81,
    **labels,
):
    """Solve a finalized Kwant system at each energy and save the result.

    The curve is the transmission from `lead_in` to `lead_out`, or
    `curve(smatrix)` when a function is given, which also works with one lead.
    The LDOS sums the scattering states of every lead over the orbitals of each
    site, so it leaves out bound states that no lead reaches. Bond currents come
    from the states of `lead_in`; turn them off for superconductors, where charge current is not
    conserved. They need lattices made with `norbs` and are left out without it.
    `labels` go to `write_result`.
    """
    import kwant

    # A sweep can take hours, so what would fail at the end is checked first.
    if not hasattr(syst, "graph"):
        raise TypeError("export_kwant needs a finalized system. Pass syst.finalized().")
    if not hasattr(syst, "leads"):
        raise TypeError("export_kwant needs a system with leads attached, and this one is infinite")
    energies = _energies(energies)
    unknown = set(labels) - LABELS
    if unknown:
        raise TypeError(f"unknown argument: {', '.join(sorted(unknown))}")
    n = syst.graph.num_nodes
    if n > MAX_SITES:
        raise ValueError(f"the system has {n:,} sites, more than the {MAX_SITES:,} the page draws")
    for lead in (lead_in, lead_out) if curve is None else (lead_in,):
        if not 0 <= lead < len(syst.leads):
            hint = " Pass curve= to plot something else, such as a reflection." if len(syst.leads) == 1 else ""
            raise ValueError(f"there is no lead {lead}, the system has {len(syst.leads)}.{hint}")
    if not all(hasattr(lead, "modes") for lead in syst.leads):
        raise ValueError("every lead must be a kwant.Builder, because a self-energy lead has no scattering states")
    pairs = [(i, j) for i, j in syst.graph if i < j]
    blocks = [np.atleast_2d(syst.hamiltonian(i, i, params=params)) for i in range(n)]
    offsets = np.cumsum([0] + [len(b) for b in blocks])[:-1]
    # Kwant reads a hopping (a, b) as going from b to a.
    operator = None
    if currents and any(family.norbs is None for family in {site.family for site in syst.sites}):
        warnings.warn("bond currents are left out, because they need lattices made with norbs, such as "
                      "kwant.lattice.square(norbs=1)", stacklevel=2)
        currents = False
    if currents and pairs:
        # Kwant 1.4 only takes sites here, not their numbers.
        operator = kwant.operator.Current(syst, where=[(syst.sites[j], syst.sites[i]) for i, j in pairs])
        operator = operator.bind(params=params)

    shift = 1e-3 * np.diff(energies).min()
    values, ldos, flow, channels = [], [], [], []
    for energy in energies:
        s, states = _solve(kwant, syst, energy, shift, params)
        if curve is None:
            values.append(s.transmission(lead_out, lead_in))
            t = s.submatrix(lead_out, lead_in)
            channels.append(np.linalg.svd(t, compute_uv=False) ** 2 if t.size else [])
        else:
            values.append(curve(s))
        density = np.zeros(n)
        for lead in range(len(syst.leads)):
            psi = states(lead)
            if len(psi):
                density += np.add.reduceat((np.abs(psi) ** 2).sum(axis=0), offsets)
        ldos.append(density / (2 * np.pi))
        if operator is not None:
            flow.append(sum((operator(p) for p in states(lead_in)), np.zeros(len(pairs))))

    spectrum = kwant.physics.Bands(syst.leads[lead_in], params=params)
    labels.setdefault("source", f"Kwant {kwant.__version__}")
    write_result(
        path,
        positions=[syst.pos(i) for i in range(n)],
        energies=energies,
        curve=values,
        ldos=ldos,
        bonds=pairs,
        current=flow if operator is not None else None,
        channels=channels if curve is None else None,
        onsite=[np.trace(b).real / len(b) for b in blocks],
        bands=[spectrum(k) for k in np.linspace(0, np.pi, band_points)],
        **labels,
    )


class _View:
    """What a notebook draws for `show`."""

    def __init__(self, markup):
        self._markup = markup

    def _repr_html_(self):
        return self._markup

    def __repr__(self):
        return "ldos-scope view, drawn in notebooks"


def show(path, *, height=600, viewer=VIEWER):
    """Open a saved result inside a notebook. Make it the last line of a cell.

    The page comes from `viewer`, which can be your own copy of the app. The
    result goes from the notebook to that page in your browser and is not
    uploaded. The cell's output holds a copy of the file, so it adds the
    file's size to the notebook.
    """
    with open(path, encoding="utf-8") as f:
        text = f.read()
    if json.loads(text).get("format") != FORMAT:
        raise ValueError(f"{path} is not a result file")
    # "<" is escaped so that no title or note can close the script.
    data = json.dumps(text).replace("<", "\\u003c")
    inner = f"""<!doctype html><meta charset="utf-8">
<style>html, body {{ margin: 0; height: 100% }} iframe {{ display: block; width: 100%; height: 100%; border: 0 }}</style>
<script>
const text = {data};
addEventListener("message", (ev) => {{
  const view = document.querySelector("iframe");
  if (ev.source === view?.contentWindow && ev.data?.type === "ldos-scope-ready")
    ev.source.postMessage({{ type: "ldos-scope-result", text }}, "*");
}});
</script>
<iframe src="{html.escape(viewer)}?embed=1&amp;data=parent" title="ldos-scope" allow="fullscreen"></iframe>"""
    return _View(f'<iframe srcdoc="{html.escape(inner)}" title="ldos-scope" style="width: 100%; height: {int(height)}px; border: 0"></iframe>')
