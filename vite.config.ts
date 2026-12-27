/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function stripPlatformArtifactsPlugin(): Plugin {
  const cleanScratch = (includePublicScratch: boolean) => {
    const targets = [
      ...(includePublicScratch ? ['public/assets/aistudio'] : []),
      'dist/assets/aistudio',
      'bun.lock',
      'bun.lockb',
    ];
    for (const rel of targets) {
      try {
        fs.rmSync(path.resolve(__dirname, rel), { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    if (includePublicScratch) {
      try {
        fs.rmdirSync(path.resolve(__dirname, 'public/assets'));
      } catch {
        // ignore if missing or non-empty
      }
    }
  };
  let isBuild = false;
  return {
    name: 'asr-strip-platform-artifacts',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    buildStart() {
      cleanScratch(isBuild);
    },
    closeBundle() {
      cleanScratch(true);
    },
  };
}

const NO_WS_VITE_CLIENT_SHIM = `const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
`;

function disableHmrClientWsPlugin(): Plugin {
  return {
    name: 'asr-disable-hmr-ws',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const reqPath = (req.url || '').split('?')[0];
        if (reqPath === '/@vite/client') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(NO_WS_VITE_CLIENT_SHIM);
          return;
        }
        next();
      });
    },
    transformIndexHtml(html) {
      return html.replace(
        /<script type="module" src="\/@vite\/client"><\/script>/g,
        '',
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const hmrDisabled = process.env.DISABLE_HMR === 'true';
  const rawBase = process.env.VITE_BASE_PATH || env.VITE_BASE_PATH || '/';
  const basePath = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

  return {
    base: basePath,
    plugins: [
      stripPlatformArtifactsPlugin(),
      react(),
      tailwindcss(),
      ...(hmrDisabled ? [disableHmrClientWsPlugin()] : []),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'auto',
        devOptions: {
          enabled: false,
          type: 'module',
        },
        workbox: {
          cleanupOutdatedCaches: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          globIgnores: [
            '**/assets/aistudio/**',
            '**/posters/**',
            '**/*.mp4',
            '**/og/**',
            '**/data/**',
            '**/mapbox-vendor-*.js',
            '**/mapbox-vendor-*.css',
            '**/asr-data-*.js',
            '**/asr-data-compute-*.js',
            '**/fonts/*-latin-ext-*.woff2',
            '**/ASRSubmitModal-*.js',
            '**/SubmitChallengeForm-*.js',
            '**/SubmitChallengeForm-*.css',
            '**/SpotPinPicker-*.js',
            '**/SubmitConfirmation-*.js',
            '**/SubmitReceiptsSection-*.js',
            '**/ASRRatingSimulator-*.js',
            '**/ASRVideoModal-*.js',
            '**/StoryCardPreviewModal-*.js',
            '**/asr-story-card-*.js',
            '**/ASROnboarding-*.js',
            '**/ASRGlobalSearch-*.js',
            '**/ASRMap-*.js',
            '**/ASRMap-*.css',
            '**/map-mapbox-*.css',
            '**/SpotPinPicker-*.css',
            '**/MapSkillsView-*.js',
            '**/map-utils-*.js',
            '**/PlayerDetails-*.js',
            '**/SkillDetails-*.js',
            '**/TeamDetails-*.js',
            '**/RegionDetails-*.js',
            '**/ASRWeeklyActivityChart-*.js',
            '**/RankingsView-*.js',
            '**/404.html',
            '**/snapshot.json',
            '**/snapshot-directory.json',
            'players/**',
            'setters/**',
            'challenges/**',
            'gyms/**',
            'teams/**',
            'regions/**',
            'home/**',
            'map/**',
            'rankings/**',
            'stats/**',
            'hof/**',
            'submit/**',
          ],
          navigateFallbackDenylist: [
            /^\/api\//,
            /\/snapshot(?:-directory)?\.json$/,
            /\/data\/.*\.json$/,
            /\.(?:mp4|webm|mov|m4v)$/i,
          ],
          runtimeCaching: [
            {
              urlPattern: ({ url }) =>
                url.pathname === '/api/snapshot' ||
                url.pathname.endsWith('/snapshot.json') ||
                url.pathname.endsWith('/snapshot-directory.json'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'asr-snapshot-cache',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: ({ url }) =>
                /^\/api\/(?:players|challenges)\/[^/]+$/i.test(url.pathname) ||
                /\/data\/(?:players|challenges)\/[^/]+\.json$/i.test(url.pathname),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'asr-entity-detail-cache',
                expiration: { maxEntries: 160, maxAgeSeconds: 60 * 60 * 24 * 7 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: ({ url }) => /\/posters\/[^/]+\.webp$/i.test(url.pathname),
              handler: 'CacheFirst',
              options: {
                cacheName: 'asr-posters-v4-cache',
                expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 30 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: ({ url }) =>
                (url.hostname === 'api.mapbox.com' || url.hostname.endsWith('.tiles.mapbox.com')) &&
                !url.pathname.startsWith('/geocoding/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'asr-map-tiles-cache',
                expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 7 },
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              urlPattern: ({ url }) => /\/fonts\/[^/]+\.woff2$/i.test(url.pathname),
              handler: 'CacheFirst',
              options: {
                cacheName: 'asr-fonts-cache',
                expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && /^\/assets\/[^/]+\.(?:js|css)$/i.test(url.pathname),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'asr-lazy-chunks-cache',
                expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        manifest: false, // Manifest lives in /public/manifest.json
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            const norm = id.replace(/\\/g, '/');
            if (!norm.includes('/node_modules/')) return undefined;
            if (norm.includes('/node_modules/mapbox-gl/')) {
              return 'mapbox-vendor';
            }
            if (
              norm.includes('/node_modules/react/') ||
              norm.includes('/node_modules/react-dom/') ||
              norm.includes('/node_modules/scheduler/') ||
              norm.includes('/node_modules/react-router/') ||
              norm.includes('/node_modules/react-router-dom/') ||
              norm.includes('/node_modules/@remix-run/router/')
            ) {
              return 'react-vendor';
            }
            if (norm.includes('/node_modules/lucide-react/')) {
              return 'ui-vendor';
            }
            if (norm.includes('/node_modules/zustand/')) {
              return 'state-vendor';
            }
            return undefined;
          },
        },
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-router-dom',
        'lucide-react',
        'zustand',
        '@tanstack/react-virtual',
        'mapbox-gl',
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom', 'react-router-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: !hmrDisabled,
      ...(hmrDisabled ? { ws: false } : {}),
      allowedHosts: true,
    },
    test: {
      isolate: false,
    },
  };
});
