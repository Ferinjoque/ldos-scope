# ldos-export

Look inside a [Kwant](https://kwant-project.org) device at every energy you solved. This package saves a transport result as one file and opens it in [ldos-scope](https://ferinjoque.github.io/ldos-scope/), a viewer that runs in the browser. Drag the cursor along the transmission curve and the device recolours by its local density of states at that energy.

![The viewer inside a Jupyter notebook, showing a quantum dot at its first resonance.](https://raw.githubusercontent.com/Ferinjoque/ldos-scope/main/docs/media/notebook.png)

```sh
pip install ldos-export
```

It works with Kwant 1.4 and 1.5. Kwant is easiest to install from conda-forge, with `conda install -c conda-forge kwant`. Then, in a notebook:

```python
import numpy as np
from ldos_export import export_kwant, show

# syst is your kwant.Builder with its leads attached
export_kwant("wire.json", syst.finalized(), np.linspace(0.3, 1.5, 121),
             title="My wire", energy_unit="t", length_unit="a")
show("wire.json")
```

The page itself loads from the web, so `show` needs a connection. Your result goes from the notebook to that page inside your browser and is not uploaded. Outside a notebook, drop the file on the [ldos-scope page](https://ferinjoque.github.io/ldos-scope/).

The [quantum dot tutorial](https://github.com/Ferinjoque/ldos-scope/blob/main/python/examples/quantum_dot.ipynb) builds a device from nothing and reads its resonances.

## What it saves

`export_kwant(path, syst, energies)` takes a finalized system and solves it at each energy. The file holds the transmission from lead 0 to lead 1, the local density of states of the scattering states, the bond currents, the transmission channels and the lead bands. These arguments change that.

| Argument | What it does |
| --- | --- |
| `params` | parameters of the system, passed to Kwant |
| `lead_in`, `lead_out` | the pair of leads for the transmission |
| `curve` | a function of the scattering matrix to plot in place of the transmission. A system with one lead needs it |
| `currents=False` | leaves out bond currents, which superconductors need. They are also left out when a lattice was made without `norbs` |
| `title`, `note` | text shown with the result |
| `energy_unit`, `length_unit` | labels for the axes, `eV` and `Å` by default |
| `start` | the energy selected when the file opens |

Bound states that no lead reaches are left out of the density. Set `OMP_NUM_THREADS=1` before you import Kwant if the device is small, because extra threads slow it down.

Codes other than Kwant can call `write_result` with plain arrays, or write the [file format](https://github.com/Ferinjoque/ldos-scope/blob/main/docs/result-format.md) themselves. A result can have up to 50,000 sites and 5,000 energies.

Released under the MIT License.
