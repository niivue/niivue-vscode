import preact from '@preact/preset-vite'
import { resolve } from 'path'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'child_process'
import virtual from 'vite-plugin-virtual'
import { dcm2niixWorkerModule } from '../../packages/niivue-react/vite/dcm2niix-worker'
import { freeBrowseChunks, freeBrowseLicenses } from '../../packages/niivue-react/vite/freebrowse'

function getGitRepoUrl() {
  try {
    const remoteUrl = execSync('git remote get-url origin').toString().trim()
    if (remoteUrl.startsWith('https://')) {
      return remoteUrl.replace(/\.git$/, '')
    }
    if (remoteUrl.startsWith('git@')) {
      return `https://${remoteUrl
        .slice(4)
        .replace(/:/, '/')
        .replace(/\.git$/, '')}`
    }
  } catch (error) {
    console.warn('Could not get git remote URL', error)
    return ''
  }
  return ''
}

const gitHash = execSync('git rev-parse --short HEAD').toString().trim()
const buildDate = new Date().toISOString()
const gitRepoUrl = getGitRepoUrl()
const isProd = process.env.NODE_ENV === 'production'
// Support PR previews with PR_NUMBER environment variable
const prNumber = process.env.PR_NUMBER
const baseUrl = isProd
  ? (prNumber ? `/niivue-vscode/pr-${prNumber}/` : '/niivue-vscode/')
  : '/'

// Experimental and off by default, so not kept for offline use.
const freeBrowseFiles = new Set<string>()

// https://vitejs.dev/config/
export default defineConfig({
  define: {
    __GIT_HASH__: JSON.stringify(gitHash),
    __BUILD_DATE__: JSON.stringify(buildDate),
    __GIT_REPO_URL__: JSON.stringify(gitRepoUrl),
  },
  optimizeDeps: {
    include: ['@niivue/niivue', '@preact/signals', 'preact'],
    exclude: ['@niivue/react'], // Exclude local package from pre-bundling
  },
  resolve: {
    alias: {
      // Point directly to source files for hot reload
      '@niivue/react': resolve(__dirname, '../../packages/niivue-react/src'),
      // viewer-protocol is consumed transitively via @niivue/react (above);
      // alias it to source too so it resolves without a dist build. v1 uses it
      // type-only (erased at build), but the alias keeps any future runtime use
      // working in dev and the E2E production build.
      '@niivue/viewer-protocol': resolve(__dirname, '../../packages/viewer-protocol/src'),
    },
    // Resolve packages through their ESM "module" entry; a CommonJS "main"
    // entry can pull in the CJS build of preact
    mainFields: ['module'],
  },
  server: {
    host: '0.0.0.0', // Allow connections from any host
    port: 4000,
    open: false,
    cors: true,
    watch: {
      // Watch for changes in the React package
      ignored: ['!../../packages/niivue-react/src/**'],
      usePolling: true, // Use polling for better cross-platform compatibility
      interval: 100, // Check every 100ms
    },
    fs: {
      // Allow serving files from the monorepo
      allow: ['../..'],
    },
  },
  plugins: [
    preact(),
    freeBrowseLicenses(),
    freeBrowseChunks(freeBrowseFiles),
    virtual({
      'dcm2niix-worker': dcm2niixWorkerModule(),
    }),
    VitePWA({
      disable: !!prNumber, // Disable service worker for PR previews (temporary, no offline needed)
      registerType: 'prompt',
      // Auto-generates PWA icons from public/logo.png via pwa-assets.config.ts
      // and injects them into the manifest. Experimental API (since
      // vite-plugin-pwa v0.19), may need adjustment on a future minor bump.
      pwaAssets: {
        config: true,
        overrideManifestIcons: true,
      },
      includeAssets: ['favicon.ico', '*.png'],
      workbox: {
        // The main chunk inlines the dcm2niix worker and its WASM. Files above
        // this limit are left out of the precache, so the app would not start
        // offline.
        maximumFileSizeToCacheInBytes: 4000000,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm}'],
        manifestTransforms: [
          (entries) => ({ manifest: entries.filter(({ url }) => !freeBrowseFiles.has(url)) }),
        ],
        // Don't intercept navigations that aren't part of the PWA. `/pr-N/`
        // is the per-PR PWA preview; `/coverage/` is the Istanbul report,
        // which has its own index.html and must not be served the PWA shell.
        navigateFallbackDenylist: [/\/pr-\d+\//, /\/coverage\//],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/niivue\.github\.io\//,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'external-images',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
              },
            },
          },
        ],
      },
      manifest: {
        name: 'NiiVue Medical Image Viewer',
        short_name: 'NiiVue',
        description: 'Advanced web-based medical image viewer for NIfTI and DICOM files',
        start_url: baseUrl,
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#2563eb',
        orientation: 'any',
        categories: ['medical', 'productivity', 'utilities'],
        // icons[] is injected by pwaAssets above (overrideManifestIcons: true).
        shortcuts: [
          {
            name: 'Open Example Image',
            short_name: 'Example',
            description: 'Load MNI152 example image',
            url: `${baseUrl}?images=https://niivue.github.io/niivue-demo-images/mni152.nii.gz`,
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }],
          },
        ],
        file_handlers: [
          {
            action: baseUrl,
            accept: {
              'image/*': [
                '.nii',
                '.nii.gz',
                '.dcm',
                '.mha',
                '.mhd',
                '.nhdr',
                '.nrrd',
                '.mgh',
                '.npy',
                '.npz',
                '.mgz',
                '.v',
                '.v16',
                '.vmr',
                '.gii',
                '.mz3',
                '.pial',
                '.white',
                '.inflated',
                '.sphere',
                '.smoothwm',
                '.qsphere',
                '.mif',
                '.mif.gz',
                '.mnc',
                '.mnc.gz',
                '.tif',
                '.tiff',
                '.lsm',
              ],
              'application/x-niivue-document': ['.nvd'],
            },
          },
        ],
      },
    }),
  ],
  build: {
    outDir: 'build',
    sourcemap: true,
    chunkSizeWarningLimit: 1000, // Increase threshold for medical imaging libs that include compression algorithms
    rollupOptions: {
      external: [],
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
        // Rolldown (Vite 8) requires manualChunks to be a function, not an object
        manualChunks: (id) => {
          if (id.includes('/preact/') || id.includes('/@preact/signals')) {
            return 'vendor'
          }
        },
      },
      // Ensure virtual modules are properly handled
      onwarn: (warning, warn) => {
        // Suppress warnings about virtual modules
        if (warning.code === 'UNRESOLVED_IMPORT' && warning.message?.includes('dcm2niix-worker')) {
          return
        }
        warn(warning)
      },
    },
    target: 'esnext',
    minify: 'terser',
  },
  // Use /niivue-vscode/ for production (GitHub Pages), but / for development/testing
  base: baseUrl,
})
