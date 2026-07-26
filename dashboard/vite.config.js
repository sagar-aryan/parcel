import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
    plugins: [
        react(),
        VitePWA({
            // injectManifest (not generateSW) because we ship our own service worker
            // with Web Push handlers for alarm alerts.
            strategies: 'injectManifest',
            srcDir: 'src',
            filename: 'sw.ts',
            registerType: 'autoUpdate',
            injectRegister: 'auto',
            includeAssets: ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png'],
            manifest: {
                name: 'Parcel Locker',
                short_name: 'Locker',
                description: 'Smart parcel locker — live status, access codes, cameras and alerts.',
                theme_color: '#0B1220',
                background_color: '#F4F5F7',
                display: 'standalone',
                orientation: 'portrait',
                start_url: '/',
                scope: '/',
                categories: ['utilities', 'productivity'],
                icons: [
                    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
                    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
                    { src: 'icon-192-maskable.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
                    { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
                ],
                // Long-press the installed icon to jump straight to a task.
                shortcuts: [
                    {
                        name: 'New access code', short_name: 'New code', url: '/otp',
                        icons: [{ src: 'icon-192.png', sizes: '192x192' }],
                    },
                    {
                        name: 'Live camera', short_name: 'Camera', url: '/camera',
                        icons: [{ src: 'icon-192.png', sizes: '192x192' }],
                    },
                    {
                        name: 'Activity', short_name: 'Activity', url: '/activity',
                        icons: [{ src: 'icon-192.png', sizes: '192x192' }],
                    },
                ],
            },
            injectManifest: {
                globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
            },
            devOptions: { enabled: false },
        }),
    ],
    build: {
        // Split the vendor libs so an app-code change doesn't invalidate the whole
        // cached bundle on the next visit.
        rollupOptions: {
            output: {
                manualChunks: {
                    react: ['react', 'react-dom', 'react-router-dom'],
                    supabase: ['@supabase/supabase-js'],
                },
            },
        },
    },
});
