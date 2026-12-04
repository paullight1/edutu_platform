import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { resolve } from 'path';
import { randomUUID } from 'node:crypto';
import { validateLocalClerkPublishableKey } from './src/lib/clerkEnvironment';

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// https://vitejs.dev/config/
export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const clerkConfigurationError = validateLocalClerkPublishableKey(
    env.VITE_CLERK_PUBLISHABLE_KEY,
    command === 'serve',
  );
  if (clerkConfigurationError) {
    throw new Error(clerkConfigurationError);
  }

  const configuredApiUrl =
    env.VITE_API_URL || env.VITE_API_BASE_URL || 'https://backend.edutu.org';
  let apiOrigin: string;
  try {
    apiOrigin = new URL(configuredApiUrl).origin;
  } catch {
    throw new Error(`VITE_API_URL must be an absolute URL. Received: ${configuredApiUrl}`);
  }

  // RegExp patterns are embedded directly into the generated service worker,
  // unlike callback patterns which are stringified and cannot safely close over
  // build-time variables. Query strings are intentionally allowed.
  const backendBase = env.VITE_BACKEND_URL?.replace(/\/$/, '') || configuredApiUrl.replace(/\/$/, '');
  const publicApiBase = /^https?:\/\//i.test(backendBase) ? backendBase : apiOrigin;
  const publicApiCachePattern = new RegExp(
    `^${escapeRegExp(publicApiBase)}/(?:` +
      'blog(?:/[^?]*)?|' +
      'events(?:/[^?]*)?|' +
      'roadmaps/templates|' +
      'opportunities(?:/catalog/archive|/search|/(?!search(?:/|$)|preferences(?:/|$)|match-scores(?:/|$)|signals(?:/|$)|sync(?:/|$)|admin(?:/|$)|apify-sync(?:/|$))[^/?]+(?:/share-pdf)?)?' +
      ')(?:\\?.*)?$',
  );

  const release = randomUUID();
  const offlineAssets = new Set<string>();
  return {
    define: { __APP_RELEASE__: JSON.stringify(release) },
    plugins: [
      react(),
      {
        name: 'release-version',
        generateBundle(_options, bundle) {
          const include = (name: string) => {
            if (offlineAssets.has(name)) return;
            offlineAssets.add(name);
            const item = bundle[name];
            if (item?.type !== 'chunk') return;
            item.imports.forEach(include);
            item.viteMetadata?.importedCss.forEach(css => offlineAssets.add(css));
          };
          for (const item of Object.values(bundle)) {
            if (item.type === 'chunk' && (item.isEntry ||
                /\/i18n\/locales\/[^/]+\.json$/.test(item.facadeModuleId ?? '') ||
                /\/(PublicOpportunitiesArchivePage|OpportunityDetailFetcher|OpportunityDetail)\.tsx$/.test(item.facadeModuleId ?? ''))) {
              include(item.fileName);
            }
          }
          this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: release }) });
        },
      },
      VitePWA({
        registerType: 'prompt',
        includeAssets: ['favicon-16x16.png', 'favicon-32x32.png', 'apple-touch-icon.png', 'edutu-logo.webp', 'edutu-logo-mark-small.webp', 'icons/*.png', 'data/opportunities.json'],
        manifest: {
          name: 'Edutu | AI Opportunity Coach',
          short_name: 'Edutu',
          description: 'Discover scholarships, internships, grants and career opportunities, then turn them into personalized goals, roadmaps and applications with AI guidance.',
          theme_color: '#146ef5',
          background_color: '#0c0f1a',
          display: 'standalone',
          orientation: 'portrait-primary',
          scope: '/',
          start_url: '/dashboard',
          icons: [
            {
              src: 'icons/icon-192x192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: 'icons/icon-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['index.html', 'assets/*.{js,css,woff2}', '*.{ico,png,svg}', 'icons/*.png'],
          manifestTransforms: [async entries => ({
            manifest: entries.filter(entry => !/^assets\/.*\.(js|css)$/.test(entry.url) || offlineAssets.has(entry.url)),
            warnings: [],
          })],
          globIgnores: [
            'edutu-logo.png',
            'edutu-logo-mark.png',
            'og/*',
            '**/og/*',
            // Editorial and campaign media is large and optional for the app
            // shell. Cache it on first use rather than making every install
            // download the full image library before it can go offline.
            'illustrations/**',
            '**/illustrations/**',
            'images/**',
            '**/images/**',
            'advertising/**',
            '**/advertising/**',
            'community/**',
            '**/community/**',
            'reports/**',
            '**/reports/**',
            '**/pdf.worker*.mjs',
          ],
          importScripts: ['sw-custom.js'],
          runtimeCaching: [
            {
              urlPattern: ({ url, sameOrigin }) => sameOrigin &&
                /^\/assets\/[^/]+-[\w-]+\.(js|css|mjs)$/.test(url.pathname),
              handler: 'CacheFirst',
              options: { cacheName: 'edutu-feature-assets', expiration: { maxEntries: 100, maxAgeSeconds: 2592000 } },
            },
            {
              // Only public catalogue/content reads are cacheable here. The API
              // origin is derived from the build environment so preview/staging
              // builds cannot accidentally route cache policy to production.
              // User-scoped routes are deliberately excluded by the pattern.
              urlPattern: backendBase === '/__api'
                ? ({ url, sameOrigin }) => sameOrigin && /^\/__api\/(?:opportunities(?:\/catalog\/archive|\/search|\/[a-f\d-]{36})?|blog(?:\/[^/]+)?|events(?:\/[^/]+)?|roadmaps\/templates)$/.test(url.pathname)
                : publicApiCachePattern,
              handler: 'NetworkFirst',
              method: 'GET',
              options: {
                cacheName: 'edutu-catalog',
                networkTimeoutSeconds: 8,
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 60 * 60 * 24,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: ({ url }) => url.pathname === '/data/opportunities.json',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'edutu-snapshot',
                expiration: {
                  maxEntries: 4,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              // Cache same-origin editorial images after they are viewed. The
              // browser downloads the image on its first visit; subsequent
              // visits, including offline ones, can use this bounded cache.
              urlPattern: ({ request, sameOrigin, url }) =>
                sameOrigin &&
                request.destination === 'image' &&
                /^\/(illustrations|images|advertising|community)\//.test(url.pathname),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'edutu-static-images',
                expiration: {
                  maxEntries: 80,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/images\.(pexels|unsplash)\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'edutu-images',
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              },
            },
          ],
          skipWaiting: false,
          clientsClaim: true,
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    optimizeDeps: {
      exclude: ['lucide-react'],
    },
    resolve: {
      alias: {
        '@': resolve(__dirname, './src'),
        '@edutu/ux-state': resolve(__dirname, '../packages/ux-state/src'),
      },
    },
    server: {
      fs: {
        allow: [resolve(__dirname, '.'), resolve(__dirname, '../packages/ux-state')],
      },
      proxy: env.VITE_LOCAL_API_PROXY_TARGET
        ? {
            '/__api': {
              target: env.VITE_LOCAL_API_PROXY_TARGET,
              changeOrigin: true,
              rewrite: (path) => path.replace(/^\/__api/, ''),
            },
          }
        : undefined,
    },
    build: {
      rollupOptions: {
        output: {
          minify: {
            compress: { dropConsole: true, dropDebugger: true },
            mangle: true,
            codegen: true,
          },
          manualChunks(id: string) {
            if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/') || id.includes('node_modules/react-router-dom')) return 'react-vendor';
            if (id.includes('node_modules/framer-motion') || id.includes('node_modules/lucide-react')) return 'ui-vendor';
            if (id.includes('node_modules/@supabase/supabase-js')) return 'supabase-vendor';
          },
        },
      },
      chunkSizeWarningLimit: 1000,
      sourcemap: false,
    },
  };
});
