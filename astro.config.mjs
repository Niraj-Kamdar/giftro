// @ts-check
import { defineConfig } from 'astro/config'
import cloudflare from '@astrojs/cloudflare'
import react from '@astrojs/react'
import tailwindcss from '@tailwindcss/vite'

// `output` stays 'static' (the default). Routes that need the Worker at request
// time opt in individually with `export const prerender = false` — the landing
// page ships as static HTML, sheets and the API render per request.
export default defineConfig({
  adapter: cloudflare(),
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
  },
})
