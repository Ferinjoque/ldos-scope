// Files the page can hand over: the curves and the atom values as CSV, the
// plot as SVG or PNG.

export function download(data: Blob | string, name: string) {
  const url = typeof data === 'string' ? data : URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  if (typeof data !== 'string') setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Small values keep their digits: a tunnelling T of 1e-13 is not 0.000000. */
const num = (v: number, d = 6) => (!Number.isFinite(v) ? '' : v === 0 || Math.abs(v) >= 0.01 ? v.toFixed(d) : v.toExponential(5));

export interface Column {
  name: string;
  values: ArrayLike<number>;
}

/** One row per energy. Unsolved values are left empty. */
export function curvesCsv(energies: Float64Array, columns: Column[], header: string[], energyUnit = 'eV'): string {
  const lines = header.map((h) => `# ${h}`);
  lines.push([`energy_${energyUnit}`, ...columns.map((c) => c.name)].join(','));
  for (let i = 0; i < energies.length; i++) {
    lines.push([num(energies[i]), ...columns.map((c) => num(c.values[i]))].join(','));
  }
  return lines.join('\n') + '\n';
}

/** One row per atom: position, onsite energy and any per-atom values. */
export function atomsCsv(positions: Float32Array, onsite: Float32Array, columns: Column[], header: string[], units = { length: 'A', energy: 'eV', scale: 1 }): string {
  const lines = header.map((h) => `# ${h}`);
  const at = (k: number) => num(positions[k] * units.scale, 3);
  lines.push(['atom', ...['x', 'y', 'z'].map((c) => `${c}_${units.length}`), `onsite_${units.energy}`, ...columns.map((c) => c.name)].join(','));
  const n = onsite.length;
  for (let i = 0; i < n; i++) {
    lines.push(
      [i, at(3 * i), at(3 * i + 1), at(3 * i + 2), num(onsite[i], 4),
        ...columns.map((c) => num(c.values[i], 8))].join(','),
    );
  }
  return lines.join('\n') + '\n';
}

const STYLE_PROPS = [
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'opacity',
  'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-anchor', 'dominant-baseline',
  'paint-order', 'stroke-linejoin', 'stroke-linecap',
] as const;

/**
 * A standalone copy of an SVG on screen: computed styles are written inline,
 * so the file draws the same without the page's stylesheet.
 */
export function standaloneSvg(svg: SVGSVGElement, background: string): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const src = [svg, ...svg.querySelectorAll('*')];
  const dst = [copy, ...copy.querySelectorAll('*')];
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const out = dst[i] as SVGElement;
    out.removeAttribute('class');
    if (cs.display === 'none' || cs.visibility === 'hidden') {
      out.remove();
      return;
    }
    const style = STYLE_PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';');
    out.setAttribute('style', `${style};transform:${cs.transform === 'none' ? '' : cs.transform}`);
  });
  const box = svg.getBoundingClientRect();
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', String(Math.round(box.width)));
  copy.setAttribute('height', String(Math.round(box.height)));
  copy.removeAttribute('role');
  copy.removeAttribute('tabindex');
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', background);
  copy.insertBefore(bg, copy.firstChild);
  return new XMLSerializer().serializeToString(copy);
}

/** Rasterise an SVG string at twice its size. */
export async function svgToPng(svg: string, width: number, height: number): Promise<Blob> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.drawImage(img, 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png'));
}

/** A short, file-safe name for the current device. */
export function fileStem(kind: string, energy: number, unit = 'eV'): string {
  return `ldos-scope-${kind}-${energy.toFixed(2).replace('-', 'm').replace('.', 'p')}${unit}`;
}
