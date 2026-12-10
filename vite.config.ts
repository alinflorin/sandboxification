import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    VitePWA({
      // Prompt the user to reload on a new version instead of silently swapping builds.
      registerType: 'prompt',
      // Keep the service worker out of `pnpm dev`; it only exists in production builds.
      devOptions: { enabled: false },
      includeAssets: ['icon.svg', 'favicon.ico', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'sandboxification',
        short_name: 'sandbox',
        description: 'A modern WebGPU falling-sand sandbox.',
        theme_color: '#0d0d14',
        background_color: '#0d0d14',
        display: 'fullscreen',
        display_override: ['fullscreen', 'standalone'],
        orientation: 'any',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache everything needed for full offline play, including the Havok WASM.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,wasm,wgsl,json,webmanifest}'],
        // Babylon's chunk is several MB; the default 2 MiB limit would silently skip it.
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
      },
    }),
  ],
})
