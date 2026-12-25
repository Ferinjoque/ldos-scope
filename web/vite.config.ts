import { defineConfig, loadEnv, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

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

export default defineConfig(({ mode }) => ({
  // Relative paths, so the build runs from any folder of a host.
  base: './',
  plugins: [svelte(), siteUrl(loadEnv(mode, '.', 'VITE_').VITE_SITE_URL ?? ''), precache()],
  worker: { format: 'es' },
  build: { target: 'es2022' },
}));
