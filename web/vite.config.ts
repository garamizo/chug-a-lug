import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { withPwa } from '@vite-pwa/sveltekit';
import { defineConfig } from 'vitest/config';

function localOnly(port: number | undefined) {
  if (process.env.VITEST) return;
  const { PB_URL, PUBLIC_PB_URL } = process.env;
  if (!PB_URL || !['18089', '18093', '18097'].some(p => PB_URL === 'http://127.0.0.1:' + p)
    || PUBLIC_PB_URL !== PB_URL || [3000, 3100, 8090, 8190].includes(port ?? 0)) {
    throw new Error('Use npm run dev with an isolated local PocketBase.');
  }
}

export default defineConfig({
  server: {
    // Compile route modules at dev-server start, not on the first visit: the first e2e test to open
    // the editor or Live otherwise pays several seconds of on-demand compile.
    warmup: { clientFiles: ['./src/routes/**/+page.svelte', './src/routes/**/+layout.svelte'] }
  },
  plugins: [
    {
      // Both local servers (dev and preview) run the app's server code, Closing Time watcher included.
      name: 'local-pocketbase-only',
      configureServer(server) { localOnly(server.config.server.port); },
      configurePreviewServer(server) { localOnly(server.config.preview.port); }
    },
    withPwa({
      alias: { '$lib': 'src/lib' }, adapter: adapter({ out: 'build' }), preprocess: vitePreprocess(),
      // The service worker answers every navigation with the `/` shell, so its asset URLs must not
      // depend on the page's depth: relative ones blank any full load two segments deep (/crew/access).
      paths: { relative: false }
    }, {
      // The layout requests activation on the next safe navigation after any sends finish.
      registerType: 'prompt',
      injectRegister: false,
      // SSR is off and adapter-node serves the shell at /. Include that HTML with the build's
      // revision as well as the bundles, so a navigation in a tunnel can boot the application.
      kit: { spa: true, adapterFallback: '/' },
      generateSW: {
        // The Kit plugin always adds a prerendered HTML glob. This SPA has no prerendered pages.
        globStrict: false,
        globPatterns: ['client/**/*.{js,css,ico,png,svg,webp,woff,woff2}'],
        runtimeCaching: [
          {
            urlPattern: ({ url, request }) => request.cache !== 'no-store' && url.pathname.startsWith('/api/metra/'),
            handler: 'NetworkFirst',
            options: { cacheName: 'metra', expiration: { maxEntries: 40, maxAgeSeconds: 86_400 }, networkTimeoutSeconds: 4 }
          },
          {
            // The live route uses its timestamped IDB mirror; other record reads can use this cache.
            urlPattern: ({ url, request }) => request.cache !== 'no-store' && url.pathname.startsWith('/api/collections/') && url.pathname.endsWith('/records'),
            handler: 'NetworkFirst',
            options: { cacheName: 'records', expiration: { maxEntries: 60, maxAgeSeconds: 86_400 }, networkTimeoutSeconds: 4 }
          }
        ]
      },
      manifest: {
        name: 'Chug-a-Lug Choo-Choo',
        short_name: 'Chugalug',
        start_url: '/',
        display: 'standalone',
        background_color: '#111111',
        theme_color: '#111111',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }
        ]
      }
    })
  ],
  test: { include: ['tests/**/*.test.ts'], environment: 'node' }
});
