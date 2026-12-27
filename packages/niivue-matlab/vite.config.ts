import preact from '@preact/preset-vite'
import { resolve } from 'path'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import virtual from 'vite-plugin-virtual'
import { dcm2niixWorkerModule } from '../niivue-react/vite/dcm2niix-worker'

export default defineConfig({
  plugins: [
    preact(),
    virtual({
      'dcm2niix-worker': dcm2niixWorkerModule(),
    }),
    viteSingleFile({
      useRecommendedBuildConfig: true,
      removeViteModuleLoader: true,
    }),
  ],
  build: {
    target: 'esnext',
    assetsInlineLimit: 100000000, // Inline all assets
    cssCodeSplit: false,
    outDir: 'dist',
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
  base: './',
  resolve: {
    alias: {
      // Source, so the build does not need the packages built first
      '@niivue/react': resolve(__dirname, '../niivue-react/src'),
      '@niivue/viewer-protocol': resolve(__dirname, '../viewer-protocol/src'),
    },
  },
})
