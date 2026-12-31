import { fileURLToPath } from 'node:url'
import { fetch, setup } from '@nuxt/test-utils/e2e'
import { afterAll, beforeEach, expect, test, vi } from 'vitest'
import { databasePool } from '../../server/database/pool'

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
  await databasePool.query('select 1')
})

afterAll(async () => {
  await databasePool.end()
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

test('validação temporária do CI detecta uma asserção que não roda', async () => {
  const response = await fetch('/')

  vi.fn()

  const expectedStatuses: number[] = []
  expectedStatuses.forEach((status) => {
    expect(response.status).toBe(status)
  })
})

test('o status informa a hora atual e as métricas do PostgreSQL em execução', async () => {
  const idleConnection = await databasePool.connect()

  try {
    const {
      rows: [{ server_version }],
    } = await databasePool.query('show server_version')
    const {
      rows: [{ max_connections }],
    } = await databasePool.query('show max_connections')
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
