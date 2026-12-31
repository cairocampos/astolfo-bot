import { fileURLToPath } from 'node:url'
import { fetch, setup } from '@nuxt/test-utils/e2e'
import postgres from 'postgres'
import { afterAll, beforeEach, expect, test } from 'vitest'

const database = postgres({
  host: process.env.PGHOST ?? '127.0.0.1',
  database: process.env.POSTGRES_DB,
  username: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  connect_timeout: 3,
})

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

beforeEach(async () => {
  await database`select 1`
})

afterAll(async () => {
  await database.end({ timeout: 3 })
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

test('o status informa a hora atual e as métricas do PostgreSQL em execução', async () => {
  const idleConnection = await database.reserve()

  try {
    await idleConnection`select 1`
    const [{ server_version }] = await database`show server_version`
    const [{ max_connections }] = await database`show max_connections`
    const maxConnections = Number(max_connections)

    const requestStartedAt = Date.now()
    const response = await fetch('/api/v1/status')

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')

    const status = await response.json()
    const timestamp = new Date(status.timestamp)

    expect(timestamp.toISOString()).toBe(status.timestamp)
    expect(timestamp.getTime()).toBeGreaterThanOrEqual(requestStartedAt)
    expect(timestamp.getTime()).toBeLessThanOrEqual(Date.now())
    expect(status.database.version).toBe(server_version)
    expect(status.database.maxConnections).toBe(maxConnections)
    expect(Number.isInteger(status.database.openConnections)).toBe(true)
    // As duas conexões do teste e a conexão da própria requisição.
    expect(status.database.openConnections).toBeGreaterThanOrEqual(3)
    expect(status.database.openConnections).toBeLessThanOrEqual(maxConnections)
  } finally {
    idleConnection.release()
  }
})

test('consulta o status na demonstração do lint', async () => {
  const response = await fetch('/api/v1/status')

  await response.json()
})
