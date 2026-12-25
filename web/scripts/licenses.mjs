// Collects the licences of everything inside the built site, for licenses.txt.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '../..');
const cargo = (...args) => execFileSync('cargo', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });

/** The licence files of a package folder. */
function texts(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[cs]e|copying|notice)/i.test(f.name))
    .map((f) => readFileSync(join(dir, f.name), 'utf8').replaceAll('\r\n', '\n').trim());
}

/** Crates compiled into the solver. Macros and build tools run at build time and leave nothing in it. */
function crates() {
  const target = 'wasm32-unknown-unknown';
  const used = new Set(
    cargo('tree', '--locked', '-p', 'negf-wasm', '-e', 'normal,no-proc-macro', '--target', target, '--prefix', 'none', '-f', '{p}')
      .split('\n')
      .map((l) => l.split(' ').slice(0, 2).join(' ')),
  );
  return JSON.parse(cargo('metadata', '--locked', '--format-version', '1', '--filter-platform', target))
    .packages.filter((p) => p.source && used.has(`${p.name} v${p.version}`))
    .map((p) => ({ name: p.name, version: p.version, license: p.license, url: p.repository, texts: texts(dirname(p.manifest_path)) }));
}

/** npm packages whose code ended up in the bundle. */
function modules(ids) {
  const dirs = new Set();
  for (const id of ids) {
    const at = id.replaceAll('\\', '/').match(/^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (at && existsSync(join(at[1], 'package.json'))) dirs.add(at[1]);
  }
  return [...dirs].map((dir) => {
    const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return { name: p.name, version: p.version, license: p.license, url: p.repository?.url ?? p.repository, texts: texts(dir) };
  });
}

export function licenses(ids) {
  const all = [...modules(ids), ...crates()].sort((a, b) => a.name.localeCompare(b.name));
  // Many packages carry the same text, so each one is printed once under every name.
  const groups = new Map();
  for (const p of all) for (const t of p.texts.length ? p.texts : ['']) groups.set(t, [...(groups.get(t) ?? []), p]);
  const line = '-'.repeat(78);
  const title = (p) => `${p.name} ${p.version}, ${p.license}${p.url ? `, ${String(p.url).replace(/^git\+/, '')}` : ''}`;
  return [
    `ldos-scope\n\n${readFileSync(join(root, 'LICENSE.md'), 'utf8').replaceAll('\r\n', '\n').trim()}`,
    'The built page also contains the libraries below, and the Rust standard library, under MIT or Apache-2.0, https://github.com/rust-lang/rust',
    ...[...groups].map(([text, list]) => `${list.map(title).join('\n')}${text ? `\n\n${text}` : '\n\nThe package has no licence file of its own.'}`),
  ].join(`\n\n${line}\n\n`) + '\n';
}
