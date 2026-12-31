import { fileURLToPath } from 'node:url'
import { fetch, setup } from '@nuxt/test-utils/e2e'
import { expect, test } from 'vitest'

await setup({
  build: false,
  dev: false,
  nuxtConfig: {
    nitro: {
      output: {
        dir: fileURLToPath(new URL('../../.output/', import.meta.url)),
      },
    },
  },
})

test('a Home responde com HTTP 200 e exibe Astolfo Bot', async () => {
  const response = await fetch('/', { redirect: 'manual' })

  expect(response.status).toBe(200)
  expect(await response.text()).toMatch(/<h1\b[^>]*>\s*Astolfo Bot\s*<\/h1>/)
})

test('uma rota inexistente responde com HTTP 404', async () => {
  const response = await fetch('/endereco-inexistente', { redirect: 'manual' })

  expect(response.status).toBe(404)
})
