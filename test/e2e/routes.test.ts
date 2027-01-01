import { fileURLToPath } from 'node:url'
import {
  clearServerLogs,
  fetch,
  getServerLogs,
  setup,
} from '@nuxt/test-utils/e2e'
import { afterAll, beforeEach, expect, test } from 'vitest'
import { databasePool } from '../../server/database/pool'

await setup({
  build: false,
  dev: false,
  env: { NUXT_EVOLUTION_WEBHOOK_ENABLED: 'true' },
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

test('o webhook confirma a entrega do Evolution GO e registra o conteúdo com credenciais ocultas', async () => {
  clearServerLogs()
  const payload = {
    event: 'Message',
    instanceId: 'instancia-de-teste',
    instanceName: 'astolfo-teste',
    instanceToken: 'segredo-ficticio-da-instancia',
    data: {
      Info: { Chat: '120363000000000000@g.us' },
      Message: { conversation: 'Olá, Astolfo!' },
      apiKey: 'chave-ficticia',
    },
  }
  const response = await fetch('/api/v1/webhooks/evolution', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ received: true })
  const loggedPayload = {
    ...payload,
    instanceToken: '[redacted]',
    data: { ...payload.data, apiKey: '[redacted]' },
  }
  await expect
    .poll(getServerLogs)
    .toContain(`[Evolution GO] ${JSON.stringify(loggedPayload)}`)
  expect(getServerLogs().join('\n')).not.toMatch(
    /segredo-ficticio-da-instancia|chave-ficticia/,
  )
})

test('o webhook oculta as credenciais de pareamento de uma entrega do Evolution GO', async () => {
  clearServerLogs()
  const response = await fetch('/api/v1/webhooks/evolution', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      event: 'QRCode',
      data: {
        qrcode: 'imagem-ficticia-de-pareamento',
        code: 'codigo-ficticio-de-pareamento',
      },
    }),
  })

  expect(response.status).toBe(200)
  await expect
    .poll(getServerLogs)
    .toContain(
      '[Evolution GO] {"event":"QRCode","data":{"qrcode":"[redacted]","code":"[redacted]"}}',
    )
  expect(getServerLogs().join('\n')).not.toMatch(
    /imagem-ficticia-de-pareamento|codigo-ficticio-de-pareamento/,
  )
})

test.each([
  { contentType: 'application/json', body: '{', status: 400 },
  { contentType: 'application/json', body: '[]', status: 400 },
  { contentType: 'text/plain', body: '{}', status: 415 },
])(
  'o webhook rejeita uma entrega inválida com HTTP $status',
  async ({ contentType, body, status }) => {
    const response = await fetch('/api/v1/webhooks/evolution', {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
    })

    expect(response.status).toBe(status)
  },
)
