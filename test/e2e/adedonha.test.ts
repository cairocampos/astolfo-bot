import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { fetch, setup } from '@nuxt/test-utils/e2e'
import { afterAll, beforeEach, expect, test } from 'vitest'

const group = '120363000000000001@g.us'
const bot = '123456789012345@lid'
const token = 'test-instance-token'
const sent: {
  path: string | undefined
  token: string | string[] | undefined
  body: unknown
}[] = []
let providerStatus = 200
let providerReceived: (() => void) | undefined
let providerResponse: Promise<void> | undefined
const evolution = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  sent.push({
    path: request.url,
    token: request.headers.apikey,
    body: JSON.parse(Buffer.concat(chunks).toString()),
  })
  providerReceived?.()
  await providerResponse
  response.writeHead(providerStatus, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({ message: 'success', data: {} }))
})
evolution.listen(0, '127.0.0.1')
await once(evolution, 'listening')
const address = evolution.address()
if (!address || typeof address === 'string')
  throw new Error('Evolution test address unavailable')

await setup({
  build: false,
  dev: false,
  env: {
    EVOLUTION_URL: `http://127.0.0.1:${address.port}`,
    EVOLUTION_INSTANCE_TOKEN: token,
    WHATSAPP_BOT_JIDS: bot,
    WHATSAPP_PILOT_GROUP_JID: group,
  },
  nuxtConfig: {
    nitro: {
      output: {
        dir: fileURLToPath(new URL('../../.output/', import.meta.url)),
      },
    },
  },
})

beforeEach(() => {
  sent.length = 0
  providerStatus = 200
  providerReceived = undefined
  providerResponse = undefined
})

afterAll(
  () =>
    new Promise<void>((resolve, reject) => {
      evolution.close((error) => (error ? reject(error) : resolve()))
    }),
)

function message() {
  return {
    event: 'Message',
    instanceToken: token,
    data: {
      Info: { ID: randomUUID(), Chat: group, IsGroup: true, IsFromMe: false },
      Message: {
        extendedTextMessage: {
          text: '@123456789012345 vamos jogar adedonha?',
          contextInfo: { mentionedJID: [bot] },
        },
      },
    },
  }
}

function deliver(payload: ReturnType<typeof message>, signal?: AbortSignal) {
  return fetch('/api/v1/evolution/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
}

test('uma menção pedindo adedonha publica uma rodada de adedonha no grupo do piloto', async () => {
  const response = await deliver(message())

  expect(response.status).toBe(204)
  expect(sent).toEqual([
    {
      path: '/send/text',
      token,
      body: expect.objectContaining({
        number: group,
        text: expect.stringMatching(
          /^Valendo! (Nome de pessoas|Animal|Fruta|Objeto) com a letra [A-Z]\.$/,
        ),
      }),
    },
  ])
})

test.each([
  'puxa a primeira rodada de adedonha',
  'vamos de adedonha?',
  'dá pra jogar adedonha?',
])('uma marcação com "%s" inicia a adedonha', async (text) => {
  const payload = message()
  payload.data.Message.extendedTextMessage.text = `@123456789012345, ${text}`

  expect((await deliver(payload)).status).toBe(204)
  expect(sent).toHaveLength(1)
})

type TestEvent = ReturnType<typeof message>

test.each<[string, (payload: TestEvent) => void]>([
  [
    'o texto tem um @ digitado sem menção real',
    (payload) => {
      payload.data.Message.extendedTextMessage.contextInfo.mentionedJID = []
    },
  ],
  [
    'a menção é a outra pessoa',
    (payload) => {
      payload.data.Message.extendedTextMessage.contextInfo.mentionedJID = [
        '789@lid',
      ]
    },
  ],
  [
    'a menção vem de outro grupo',
    (payload) => {
      payload.data.Info.Chat = '120363000000000002@g.us'
    },
  ],
  [
    'a mensagem veio do próprio número',
    (payload) => {
      payload.data.Info.IsFromMe = true
    },
  ],
  [
    'a conversa é particular',
    (payload) => {
      payload.data.Info.Chat = '123@s.whatsapp.net'
      payload.data.Info.IsGroup = false
    },
  ],
  [
    'a menção não pede uma rodada',
    (payload) => {
      payload.data.Message.extendedTextMessage.text =
        '@123456789012345 você conhece adedonha?'
    },
  ],
  [
    'a menção conta sobre uma partida anterior',
    (payload) => {
      payload.data.Message.extendedTextMessage.text =
        '@123456789012345, ontem a gente foi jogar adedonha'
    },
  ],
])('o Astolfo fica em silêncio quando %s', async (_description, change) => {
  const payload = message()
  change(payload)

  expect((await deliver(payload)).status).toBe(204)
  expect(sent).toHaveLength(0)
})

test('o webhook rejeita eventos de outra instância', async () => {
  const payload = { ...message(), instanceToken: 'another-instance-token' }

  expect((await deliver(payload)).status).toBe(401)
  expect(sent).toHaveLength(0)
})

test('entregas simultâneas do mesmo evento publicam uma rodada de adedonha', async () => {
  const payload = message()
  const received = Promise.withResolvers<undefined>()
  const reply = Promise.withResolvers<undefined>()
  providerReceived = () => received.resolve(undefined)
  providerResponse = reply.promise

  const firstDelivery = deliver(payload)
  await received.promise
  try {
    expect((await deliver(payload, AbortSignal.timeout(1_000))).status).toBe(
      204,
    )
  } finally {
    reply.resolve(undefined)
    expect((await firstDelivery).status).toBe(204)
  }

  expect(sent).toHaveLength(1)
})

test('uma nova tentativa após falha mantém o texto e o identificador da rodada', async () => {
  const payload = message()
  providerStatus = 500
  expect((await deliver(payload)).status).toBe(502)

  providerStatus = 200
  expect((await deliver(payload)).status).toBe(204)
  expect(sent).toHaveLength(2)
  expect(sent[0]?.body).toEqual(sent[1]?.body)
})
