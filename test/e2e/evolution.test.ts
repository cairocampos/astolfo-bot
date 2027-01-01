import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import {
  clearServerLogs,
  createTestContext,
  fetch,
  getServerLogs,
  startServer,
  stopServer,
  useTestContext,
} from '@nuxt/test-utils/e2e'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { databasePool } from '../../server/database/pool'

const instanceId = randomUUID()
const instanceToken = 'token-ficticio-da-instancia'
const group = '120363000000000000@g.us'
const botPhone = '5511987654321'
const botLid = '12345678901234'
const sender = '5511999999999@s.whatsapp.net'

interface EvolutionCall {
  path: string | undefined
  apiKey: string | string[] | undefined
  body: Record<string, unknown>
}

const calls: EvolutionCall[] = []
let evolutionStatus: (
  call: EvolutionCall,
) => number | { status: number; error: string } | undefined
const evolution = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const call = {
    path: request.url,
    apiKey: request.headers.apikey,
    body: JSON.parse(Buffer.concat(chunks).toString()),
  }
  calls.push(call)
  const outcome = evolutionStatus(call)
  if (outcome === undefined) return

  const status = typeof outcome === 'number' ? outcome : outcome.status
  const error =
    typeof outcome === 'number'
      ? 'falha simulada pelo Evolution'
      : outcome.error
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(
    JSON.stringify(
      status === 200
        ? { message: 'success', data: { Info: { ID: 'OUT' } } }
        : { error },
    ),
  )
})

createTestContext({
  dev: false,
  nuxtConfig: {
    nitro: {
      output: {
        dir: fileURLToPath(new URL('../../.output/', import.meta.url)),
      },
    },
  },
})

async function startNuxt(options: Record<string, string> = {}) {
  const address = evolution.address()
  if (!address || typeof address === 'string')
    throw new Error('Evolution HTTP server unavailable')

  await startServer({
    env: {
      NUXT_EVOLUTION_WEBHOOK_ENABLED: 'true',
      NUXT_EVOLUTION_INSTANCE_ID: instanceId,
      NUXT_EVOLUTION_INSTANCE_TOKEN: instanceToken,
      NUXT_EVOLUTION_BOT_PHONE_JID: `${botPhone}@s.whatsapp.net`,
      NUXT_EVOLUTION_BOT_LID: `${botLid}@lid`,
      NUXT_EVOLUTION_BASE_URL: `http://127.0.0.1:${address.port}`,
      NUXT_EVOLUTION_REQUEST_TIMEOUT_MS: '800',
      NUXT_EVOLUTION_REACTION_RETRY_MS: '300',
      ...options,
    },
  })
}

beforeAll(async () => {
  await new Promise<void>((resolve) =>
    evolution.listen(0, '127.0.0.1', resolve),
  )
  await startNuxt()
})

beforeEach(async () => {
  calls.length = 0
  evolutionStatus = () => 200
  clearServerLogs()
  await databasePool.query('select 1')
})

afterAll(async () => {
  await stopServer()
  evolution.closeAllConnections()
  await new Promise<void>((resolve) => evolution.close(() => resolve()))
  try {
    await databasePool.query(
      'delete from astolfo_requests where instance_id = $1',
      [instanceId],
    )
  } finally {
    await databasePool.end()
  }
})

function delivery(id = randomUUID()) {
  return {
    event: 'Message',
    instanceId,
    instanceName: 'astolfo-teste',
    instanceToken,
    data: {
      Info: {
        ID: id,
        Chat: group,
        Sender: sender,
        IsGroup: true,
        IsFromMe: false,
      },
      Message: {
        extendedTextMessage: {
          text: `@${botPhone}`,
          contextInfo: { mentionedJID: [`${botPhone}@s.whatsapp.net`] },
        },
      },
    },
  }
}

function deliver(payload: unknown) {
  return fetch('/api/v1/webhooks/evolution', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

function reaction(id: string, emoji: string, participant = sender) {
  return {
    path: '/message/react',
    apiKey: instanceToken,
    body: { number: group, id, participant, fromMe: false, reaction: emoji },
  }
}

test('um Pedido ao Astolfo só com a menção recebe os dois exemplos entre ⏳ e ✅ no mesmo grupo', async () => {
  const payload = delivery()
  const response = await deliver(payload)

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ received: true })
  await expect
    .poll(() => calls)
    .toEqual([
      reaction(payload.data.Info.ID, '⏳'),
      {
        path: '/send/text',
        apiKey: instanceToken,
        body: {
          number: group,
          text: expect.stringMatching(/Consulta de CEP[^]*Resposta de texto/),
        },
      },
      reaction(payload.data.Info.ID, '✅'),
    ])
})

async function storedRequests(messageId: string) {
  const { rows } = await databasePool.query(
    `select instance_id, group_jid, message_id, request_text, state, result
     from astolfo_requests where message_id = $1`,
    [messageId],
  )
  return rows
}

async function stopNuxtAbruptly() {
  useTestContext().serverProcess?.kill('SIGKILL')
  await stopServer()
}

test('o webhook registra o pedido antes de responder e deduplica reentregas simultâneas e posteriores', async () => {
  const payload = delivery()
  const { ID: messageId } = payload.data.Info
  evolutionStatus = (call) => (call.body.reaction === '⏳' ? undefined : 200)

  const responses = await Promise.all(
    Array.from({ length: 5 }, () => deliver(payload)),
  )
  expect(responses.map(({ status }) => status)).toEqual([
    200, 200, 200, 200, 200,
  ])
  expect(await storedRequests(messageId)).toEqual([
    {
      instance_id: instanceId,
      group_jid: group,
      message_id: messageId,
      request_text: `@${botPhone}`,
      state: 'pending',
      result: null,
    },
  ])
  await expect.poll(() => calls).toEqual([reaction(messageId, '⏳')])

  await stopNuxtAbruptly()
  evolutionStatus = () => 200
  await startNuxt()

  await expect
    .poll(() => storedRequests(messageId), { timeout: 4000 })
    .toEqual([
      expect.objectContaining({
        state: 'completed',
        result: 'sent',
        request_text: null,
      }),
    ])
  expect((await deliver(payload)).status).toBe(200)
  expect(calls.map(({ path, body }) => body.reaction ?? path)).toEqual([
    '⏳',
    '⏳',
    '/send/text',
    '✅',
  ])
})

test('uma reação em grupo com endereçamento LID usa o identificador original do autor', async () => {
  const payload = delivery()
  const lidSender = '12345678909999@lid'
  const { ID: messageId } = payload.data.Info
  await startNuxt({ NUXT_EVOLUTION_BOT_LID: '' })

  try {
    const response = await deliver({
      ...payload,
      data: {
        Info: {
          ...payload.data.Info,
          AddressingMode: 'lid',
          SenderAlt: lidSender,
        },
        Message: {
          extendedTextMessage: {
            text: `@${botLid}`,
            contextInfo: { mentionedJID: [`${botLid}@lid`] },
          },
        },
        groupData: {
          Participants: [
            {
              PhoneNumber: `${botPhone}@s.whatsapp.net`,
              LID: `${botLid}@lid`,
              JID: `${botLid}@lid`,
            },
          ],
        },
      },
    })

    expect(response.status).toBe(200)
    await expect
      .poll(() => calls, { timeout: 4000 })
      .toEqual([
        reaction(messageId, '⏳', lidSender),
        expect.objectContaining({ path: '/send/text' }),
        reaction(messageId, '✅', lidSender),
      ])
    await expect
      .poll(() => storedRequests(messageId))
      .toEqual([expect.objectContaining({ state: 'completed' })])
  } finally {
    await startNuxt()
  }
})

test('entregas de outra instância ou sem o token correto são rejeitadas antes de registrar o pedido', async () => {
  const payload = delivery()
  const unauthorized = [
    { ...payload, instanceId: 'outra-' + instanceId },
    { ...payload, instanceToken: instanceToken.replace('token', 'outro') },
    { ...payload, instanceToken: undefined },
  ]

  for (const invalid of unauthorized) {
    expect((await deliver(invalid)).status).toBe(401)
  }

  expect(await storedRequests(payload.data.Info.ID)).toEqual([])
  expect(calls).toEqual([])
})

test('entregas fora do fluxo de ajuda ficam sem interação', async () => {
  const payload = delivery()
  const { Info, Message } = payload.data
  const textMessage = Message.extendedTextMessage
  const ignored = [
    { ...payload, event: 'Receipt' },
    {
      ...payload,
      data: {
        ...payload.data,
        Info: { ...Info, IsGroup: false, Chat: sender },
      },
    },
    {
      ...payload,
      data: { ...payload.data, Info: { ...Info, IsFromMe: true } },
    },
    { ...payload, data: { Info, Message: { conversation: '@Astolfo' } } },
    {
      ...payload,
      data: {
        Info,
        Message: {
          extendedTextMessage: {
            text: 'Só uma citação',
            contextInfo: { stanzaID: 'citada', quotedMessage: Message },
          },
        },
      },
    },
    {
      ...payload,
      data: {
        Info,
        Message: {
          extendedTextMessage: {
            ...textMessage,
            contextInfo: { mentionedJID: [sender] },
          },
        },
      },
    },
    {
      ...payload,
      data: {
        Info,
        Message: {
          extendedTextMessage: {
            ...textMessage,
            text: `@${botPhone} qual é o CEP da Praça da Sé?`,
          },
        },
      },
    },
  ]

  for (const event of ignored) {
    expect((await deliver(event)).status).toBe(200)
  }

  expect(await storedRequests(Info.ID)).toEqual([])
  expect(calls).toEqual([])
})

test('os logs registram identificador, duração e resultado sem expor texto nem credenciais', async () => {
  const payload = { ...delivery(), apiKey: 'chave-ficticia' }
  const { ID: messageId } = payload.data.Info
  expect((await deliver(payload)).status).toBe(200)
  expect(
    (
      await deliver({
        ...payload,
        event: 'QRCode',
        data: { qrcode: 'imagem-ficticia', code: 'codigo-ficticio' },
      })
    ).status,
  ).toBe(200)

  await expect
    .poll(() => getServerLogs().join('\n'))
    .toMatch(
      new RegExp(
        `Pedido processado[^]*${messageId}[^]*durationMs[^]*result[^]*sent`,
      ),
    )
  expect(getServerLogs().join('\n')).not.toMatch(
    new RegExp(
      `@${botPhone}|${instanceToken}|chave-ficticia|imagem-ficticia|codigo-ficticio`,
    ),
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

test.each([
  { status: 400, error: 'message body is required', result: 'failed' },
  { status: 500, error: 'instance not found', result: 'failed' },
  { status: 500, error: 'no active session found', result: 'failed' },
  {
    status: 500,
    error: 'timed out waiting for message send response',
    result: 'uncertain',
  },
])(
  'um envio com resposta HTTP $status ($error) termina como $result e recebe ❌',
  async ({ status, error, result }) => {
    evolutionStatus = (call) =>
      call.path === '/send/text' ? { status, error } : 200
    const payload = delivery()
    const { ID: messageId } = payload.data.Info

    expect((await deliver(payload)).status).toBe(200)
    await expect
      .poll(() => storedRequests(messageId))
      .toEqual([
        expect.objectContaining({
          state: 'completed',
          result,
          request_text: null,
        }),
      ])
    expect(calls.map(({ path, body }) => body.reaction ?? path)).toEqual([
      '⏳',
      '/send/text',
      '❌',
    ])
  },
)

test('um envio sem resposta HTTP termina incerto e uma reentrega não envia outro texto', async () => {
  evolutionStatus = (call) => (call.path === '/send/text' ? undefined : 200)
  const payload = delivery()
  const { ID: messageId } = payload.data.Info

  expect((await deliver(payload)).status).toBe(200)
  await expect
    .poll(() => storedRequests(messageId), { timeout: 4000 })
    .toEqual([
      expect.objectContaining({
        state: 'completed',
        result: 'uncertain',
        request_text: null,
      }),
    ])
  expect((await deliver(payload)).status).toBe(200)
  expect(calls.map(({ path, body }) => body.reaction ?? path)).toEqual([
    '⏳',
    '/send/text',
    '❌',
  ])
})

test('reiniciar durante o envio tenta apenas ❌ e encerra o pedido como incerto', async () => {
  evolutionStatus = (call) => (call.path === '/send/text' ? undefined : 200)
  const payload = delivery()
  const { ID: messageId } = payload.data.Info

  expect((await deliver(payload)).status).toBe(200)
  await expect.poll(() => calls.at(-1)?.path).toBe('/send/text')
  expect(await storedRequests(messageId)).toEqual([
    expect.objectContaining({ state: 'sending', result: null }),
  ])
  await stopNuxtAbruptly()
  evolutionStatus = () => 200
  await startNuxt()

  await expect
    .poll(() => storedRequests(messageId), { timeout: 4000 })
    .toEqual([
      expect.objectContaining({
        state: 'completed',
        result: 'uncertain',
        request_text: null,
      }),
    ])
  expect(calls.map(({ path, body }) => body.reaction ?? path)).toEqual([
    '⏳',
    '/send/text',
    '❌',
  ])
})

test('uma falha na reação final após o aceite repete apenas ✅', async () => {
  let firstAttempt = true
  evolutionStatus = (call) => {
    if (call.body.reaction === '✅' && firstAttempt) {
      firstAttempt = false
      return 500
    }
    return 200
  }
  const payload = delivery()
  const { ID: messageId } = payload.data.Info

  expect((await deliver(payload)).status).toBe(200)
  await expect
    .poll(() => storedRequests(messageId), { timeout: 4000 })
    .toEqual([
      expect.objectContaining({
        state: 'completed',
        result: 'sent',
        request_text: null,
      }),
    ])
  expect(calls.map(({ path, body }) => body.reaction ?? path)).toEqual([
    '⏳',
    '/send/text',
    '✅',
    '✅',
  ])
})
