import { svelte } from '@sveltejs/vite-plugin-svelte'
import { svelteTesting } from '@testing-library/svelte/vite'
import { defineConfig } from 'vitest/config'
// @ts-expect-error -- plain ESM helper outside tsconfig.node.json
import { computeVersion } from './scripts/version.mjs'

export default defineConfig({
  base: '/',
  define: {
    __APP_VERSION__: JSON.stringify(computeVersion()),
  },
  plugins: [svelte()],
  build: {
    // Dependencies change less often than the app, so a separate chunk stays cached across releases.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'vendor', test: /node_modules/ }] } } },
  },
  test: {
    projects: [
      { extends: true, test: { name: 'unit', include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'], exclude: ['src/**/*.svelte.test.ts'] } },
      { extends: true, plugins: [svelteTesting()], test: { name: 'components', include: ['src/**/*.svelte.test.ts'], environment: 'jsdom' } },
    ],
  },
})
