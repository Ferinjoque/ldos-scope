#!/usr/bin/env bash
# Builds a static Jupyter page that runs Kwant in the browser and opens the tutorial.
# Run it inside build-environment.yml: try/build.sh web/dist/try
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
out=$(cd "$1" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir "$work/files"
cp "$here/environment.yml" "$work/"
cp "$here/../python/ldos_export.py" "$here/../python/examples/quantum_dot.ipynb" "$work/files/"
cd "$work"
jupyter lite build --contents files --output-dir built
find built -name '*.map' -delete
# The start page goes to the tutorial. Its settings block has to stay, every other page reads it.
sed -i "s|await import('./config-utils.js');|location.replace('notebooks/index.html?path=quantum_dot.ipynb');|" built/index.html
grep -q quantum_dot.ipynb built/index.html
# The kernel's worker falls back on setImmediate, which no browser has. WebKit without
# requestAnimationFrame in workers stops there, so it gets a timer.
sed -i 's/requestAnimationFrame:setImmediate/requestAnimationFrame:(f=>setTimeout(f,0))/g' built/extensions/@jupyterlite/xeus-extension/static/*.js
cp -r built/. "$out/"
