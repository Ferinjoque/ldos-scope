import { defineConfig, loadEnv, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { licenses } from './scripts/licenses.mjs';

/**
 * Share tags need the address the page is hosted at, which only whoever
 * hosts it knows. With VITE_SITE_URL set, %SITE% becomes that address;
 * without it, the canonical and og:url tags are dropped and images stay
 * relative to the page.
 */
function siteUrl(url: string): Plugin {
  const base = url && !url.endsWith('/') ? `${url}/` : url;
  return {
    name: 'site-url',
    transformIndexHtml(html) {
      if (!base) html = html.replace(/^.*(rel="canonical"|property="og:url"|"url": ).*\n/gm, '');
      return html.replaceAll('%SITE%', base);
    },
  };
}

/** Lists the built files for sw.js, without the solved examples, which are large and optional. */
function precache(): Plugin {
  return {
    name: 'precache',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => f.startsWith('assets/') && !f.endsWith('.json'));
      this.emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify(files) });
    },
  };
}

/** The notices that the licences of the bundled libraries ask for. */
function notices(): Plugin {
  return {
    name: 'notices',
    apply: 'build',
    generateBundle(_, bundle) {
      const ids = Object.values(bundle).flatMap((f) => (f.type === 'chunk' ? Object.keys(f.modules) : []));
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: licenses(ids) });
    },
  };
}

/** What the built page may load. Results can come from any address, so fetches stay open. */
const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline' https://api.fontshare.com https://fonts.googleapis.com",
  "font-src https://cdn.fontshare.com https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  'connect-src http: https:',
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');
function policy(): Plugin {
  return {
    name: 'policy',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${POLICY}" />`),
  };
}

export default defineConfig(({ mode }) => ({
  // Relative paths, so the build runs from any folder of a host.
  base: './',
  plugins: [svelte(), siteUrl(loadEnv(mode, '.', 'VITE_').VITE_SITE_URL ?? ''), precache(), notices(), policy()],
  worker: { format: 'es' },
  build: { target: 'es2022' },
}));
