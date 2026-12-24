# Result file format, version 1

A result is one JSON object. Large arrays are base64 strings of little-endian 32-bit values in row-major order, written `f32` (float) or `u32` (unsigned integer) below. Every value must be finite. With N sites, B bonds and E energies:

| Key | Content | Required |
| --- | --- | --- |
| `format` | `"ldos-scope-result"` | yes |
| `version` | `1` | yes |
| `energies` | list of E increasing numbers, 2 to 5,000 | yes |
| `curve` | list of E numbers, plotted against energy | yes |
| `positions` | `f32`, N × 3. At most 50,000 sites | yes |
| `ldos` | `f32`, E × N, states per energy unit | yes |
| `bonds` | `u32`, B × 2, site indices from 0 | no |
| `current` | `f32`, E × B, positive from the first site of a bond to the second | no |
| `channels` | E lists of transmission eigenvalues | no |
| `onsite` | `f32`, N | no |
| `bands` | `{"nk": K, "values": f32}`, K × bands, at even steps of k from 0 to π | no |
| `start` | energy selected when the file opens. It also sets the fixed colour scale | no |
| `title`, `note`, `source` | plain text | no |
| `energyUnit`, `lengthUnit` | default `eV` and `Å` | no |
| `curveLabel`, `curveSymbol` | default `Transmission` and `T` | no |
| `curveUnit` | shown after the curve's value, such as `e²/h`. Left out for a pure number | no |

A device whose sites share one z is drawn flat. Any other is drawn in 3D.
