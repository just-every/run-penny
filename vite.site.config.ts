import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import { docsSite } from './src/core/features/docs/build/plugin'
import { publicBranding } from './scripts/public-branding'

export default defineConfig({
  plugins: [publicBranding(), docsSite(), react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
})
