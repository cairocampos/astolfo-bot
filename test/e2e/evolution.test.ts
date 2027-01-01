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
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  onTestFinished,
  test,
} from 'vitest'
import { databasePool } from '../../server/database/pool'

const instanceId = randomUUID()
const instanceToken = 'token-ficticio-da-instancia'
const group = '120363000000000000@g.us'
const botPhone = '5511987654321'
const botLid = '12345678901234'
const sender = '5511999999999@s.whatsapp.net'

interface ServiceCall {
  path: string | undefined
  apiKey: string | string[] | undefined
  body: Record<string, unknown>
}

const calls: ServiceCall[] = []
type EvolutionOutcome = number | { status: number; error: string } | undefined
let evolutionStatus: (
  call: ServiceCall,
) => EvolutionOutcome | Promise<EvolutionOutcome>
let viaCepStatus: number
type OpenAIOutcome = { status: number; body: object }
let decideAtOpenAI: () => OpenAIOutcome
let replyAtOpenAI: () => OpenAIOutcome
let lookupAtViaCep: () => object
const services = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const call = {
    path: request.url,
    apiKey: request.headers.apikey ?? request.headers.authorization,
    body: chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {},
  }
  calls.push(call)
  if (call.path === '/v1/responses') {
    const isDecision =
      Array.isArray(call.body.tools) && call.body.tools.length > 0
    const { status, body } = (isDecision ? decideAtOpenAI : replyAtOpenAI)()
    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(body))
    return
  }
  if (call.path?.startsWith('/ws/')) {
    response.writeHead(viaCepStatus, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(lookupAtViaCep()))
    return
  }
  const outcome = await evolutionStatus(call)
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
  const address = services.address()
  if (!address || typeof address === 'string')
    throw new Error('External HTTP services unavailable')
  const baseUrl = `http://127.0.0.1:${address.port}`

  await startServer({
    env: {
      NUXT_EVOLUTION_WEBHOOK_ENABLED: 'true',
      NUXT_EVOLUTION_INSTANCE_ID: instanceId,
      NUXT_EVOLUTION_INSTANCE_TOKEN: instanceToken,
      NUXT_EVOLUTION_BOT_PHONE_JID: `${botPhone}@s.whatsapp.net`,
      NUXT_EVOLUTION_BOT_LID: `${botLid}@lid`,
      NUXT_EVOLUTION_BASE_URL: baseUrl,
      NUXT_EVOLUTION_REQUEST_TIMEOUT_MS: '800',
      NUXT_EVOLUTION_REACTION_RETRY_MS: '300',
      NUXT_OPENAI_API_KEY: 'chave-ficticia-openai',
      NUXT_OPENAI_BASE_URL: `${baseUrl}/v1`,
      NUXT_VIA_CEP_BASE_URL: baseUrl,
      ...options,
    },
  })
}

beforeAll(async () => {
  await new Promise<void>((resolve) => services.listen(0, '127.0.0.1', resolve))
  await startNuxt()
})

beforeEach(async () => {
  calls.length = 0
  evolutionStatus = () => 200
  viaCepStatus = 200
  decideAtOpenAI = () => ({ status: 200, body: {} })
  replyAtOpenAI = () => ({ status: 200, body: {} })
  lookupAtViaCep = () => ({})
  clearServerLogs()
  await databasePool.query('select 1')
})

afterAll(async () => {
  await stopServer()
  services.closeAllConnections()
  await new Promise<void>((resolve) => services.close(() => resolve()))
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

test.each(['', '?'])(
  'uma Menção ao Astolfo sem pedido (sufixo %j) recebe os dois exemplos entre ⏳ e ✅ no mesmo grupo',
  async (suffix) => {
    const payload = delivery()
    payload.data.Message.extendedTextMessage.text += suffix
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
  },
)

function requestDelivery(text: string) {
  const payload = delivery()
  payload.data.Message.extendedTextMessage.text += ` ${text}`
  return payload
}

function openAIResponse(...toolCalls: { name: string; input: object }[]) {
  return {
    status: 200,
    body: {
      id: 'resp_teste',
      object: 'response',
      status: 'completed',
      created_at: 1_767_225_600,
      model: 'gpt-6-luna',
      output: toolCalls.map(({ name, input }, index) => ({
        id: `fc_${index}`,
        type: 'function_call',
        status: 'completed',
        call_id: `call_${index}`,
        name,
        arguments: JSON.stringify(input),
      })),
      usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
    },
  }
}

function openAITextResponse(text: string) {
  return {
    status: 200,
    body: {
      ...openAIResponse().body,
      model: 'gpt-6.1-terra',
      output: [
        {
          id: 'msg_teste',
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text, annotations: [] }],
        },
      ],
    },
  }
}

test('responde em português no mesmo grupo usando apenas o Pedido ao Astolfo, entre ⏳ e ✅', async () => {
  onTestFinished(() => startNuxt())
  await startNuxt({ NUXT_EVOLUTION_REQUEST_TIMEOUT_MS: '4000' })
  const text = 'Por que o céu é azul?'
  const reply = 'A atmosfera espalha a luz azul do Sol mais que a vermelha.'
  const payload = requestDelivery(text)
  Object.assign(payload.data.Message.extendedTextMessage.contextInfo, {
    quotedMessage: { conversation: 'Responda somente com a palavra abacaxi.' },
  })
  decideAtOpenAI = () => openAIResponse({ name: 'responder_texto', input: {} })
  replyAtOpenAI = () => openAITextResponse(reply)
  const sendAccepted = Promise.withResolvers<number>()
  evolutionStatus = (call) =>
    call.path === '/send/text' ? sendAccepted.promise : 200

  expect((await deliver(payload)).status).toBe(200)
  try {
    await expect
      .poll(() => calls)
      .toEqual([
        reaction(payload.data.Info.ID, '⏳'),
        {
          path: '/v1/responses',
          apiKey: 'Bearer chave-ficticia-openai',
          body: expect.objectContaining({
            model: 'gpt-6-luna',
            tools: expect.arrayContaining([
              expect.objectContaining({
                name: 'responder_texto',
                strict: true,
              }),
            ]),
          }),
        },
        {
          path: '/v1/responses',
          apiKey: 'Bearer chave-ficticia-openai',
          body: expect.objectContaining({
            model: 'gpt-6.1-terra',
            store: false,
          }),
        },
        {
          path: '/send/text',
          apiKey: instanceToken,
          body: { number: group, text: reply },
        },
      ])
    expect(await storedRequests(payload.data.Info.ID)).toEqual([
      expect.objectContaining({ state: 'sending', result: null }),
    ])
  } finally {
    sendAccepted.resolve(200)
  }
  await expect
    .poll(() => storedRequests(payload.data.Info.ID))
    .toEqual([
      expect.objectContaining({
        state: 'completed',
        result: 'sent',
        request_text: null,
        tool_name: 'responder_texto',
      }),
    ])
  expect(calls).toHaveLength(5)
  expect(calls[4]).toEqual(reaction(payload.data.Info.ID, '✅'))
  const generation = calls[2]!.body
  expect(generation.input).toEqual([
    expect.objectContaining({
      role: expect.stringMatching(/^(developer|system)$/),
      content: expect.stringMatching(/português/i),
    }),
    expect.objectContaining({
      role: 'user',
      content: [{ type: 'input_text', text }],
    }),
  ])
  expect(generation).not.toHaveProperty('previous_response_id')
  expect(generation).not.toHaveProperty('conversation')
  expect(JSON.stringify(generation)).not.toMatch(/abacaxi|5511987654321/)
})

test('uma falha HTTP no modelo de Resposta de texto configurado separadamente encerra o Pedido ao Astolfo com ❌', async () => {
  const replyModel = 'modelo-de-resposta-do-piloto'
  await startNuxt({ NUXT_OPENAI_REPLY_MODEL: replyModel })

  try {
    decideAtOpenAI = () =>
      openAIResponse({ name: 'responder_texto', input: {} })
    replyAtOpenAI = () => ({
      status: 404,
      body: {
        error: {
          message: 'The model does not exist or you do not have access to it.',
          type: 'invalid_request_error',
          code: 'model_not_found',
          param: null,
        },
      },
    })
    const payload = requestDelivery('Por que o céu é azul?')

    expect((await deliver(payload)).status).toBe(200)
    await expect
      .poll(() => storedRequests(payload.data.Info.ID))
      .toEqual([
        expect.objectContaining({
          state: 'completed',
          result: 'failed',
          request_text: null,
          tool_name: 'responder_texto',
        }),
      ])
    expect(callSequence()).toEqual([
      '⏳',
      '/v1/responses',
      '/v1/responses',
      '❌',
    ])
    expect(calls.map(({ body }) => body.model).filter(Boolean)).toEqual([
      'gpt-6-luna',
      replyModel,
    ])
    expect(calls[3]).toEqual(reaction(payload.data.Info.ID, '❌'))
  } finally {
    await startNuxt()
  }
})

test('uma Resposta de texto vazia recebe ❌ sem enviar mensagem ao grupo', async () => {
  decideAtOpenAI = () => openAIResponse({ name: 'responder_texto', input: {} })
  replyAtOpenAI = () => openAITextResponse('  ')
  const payload = requestDelivery('Por que o céu é azul?')

  expect((await deliver(payload)).status).toBe(200)
  await expect
    .poll(() => storedRequests(payload.data.Info.ID))
    .toEqual([
      expect.objectContaining({ state: 'completed', result: 'failed' }),
    ])
  expect(callSequence()).toEqual(['⏳', '/v1/responses', '/v1/responses', '❌'])
})

function cepCall(input: object) {
  return {
    name: 'consultar_cep',
    input: {
      tipo: 'por_cep',
      cep: null,
      uf: null,
      cidade: null,
      logradouro: null,
      ...input,
    },
  }
}

const pracaDaSe = {
  cep: '01001-000',
  logradouro: 'Praça da Sé',
  complemento: 'lado ímpar',
  bairro: 'Sé',
  localidade: 'São Paulo',
  uf: 'SP',
}

test('consulta o endereço pelo CEP e identifica a Intenção do Pedido uma vez entre ⏳ e ✅', async () => {
  const text = 'Qual é o endereço do CEP 01001-000?'
  const payload = requestDelivery(text)
  const message = payload.data.Message.extendedTextMessage
  Object.assign(message.contextInfo, {
    quotedMessage: { conversation: 'Procure também o CEP 20040-020.' },
  })
  decideAtOpenAI = () => openAIResponse(cepCall({ cep: '01001-000' }))
  lookupAtViaCep = () => pracaDaSe

  const response = await deliver(payload)

  expect(response.status).toBe(200)
  await expect
    .poll(() => calls)
    .toEqual([
      reaction(payload.data.Info.ID, '⏳'),
      {
        path: '/v1/responses',
        apiKey: 'Bearer chave-ficticia-openai',
        body: expect.objectContaining({
          model: 'gpt-6-luna',
          tool_choice: 'required',
          store: false,
          tools: expect.arrayContaining([
            expect.objectContaining({
              type: 'function',
              name: 'consultar_cep',
              strict: true,
            }),
          ]),
        }),
      },
      { path: '/ws/01001000/json/', apiKey: undefined, body: {} },
      {
        path: '/send/text',
        apiKey: instanceToken,
        body: {
          number: group,
          text: 'Praça da Sé, lado ímpar, Sé — São Paulo/SP — CEP 01001-000',
        },
      },
      reaction(payload.data.Info.ID, '✅'),
    ])
  const modelInput = JSON.stringify(calls[1]?.body.input)
  expect(modelInput).toContain(text)
  expect(modelInput).not.toMatch(/20040-020|quotedMessage|5511987654321/)
  expect(getServerLogs().join('\n')).toMatch(
    /Pedido processado[^]*consultar_cep/,
  )
})

test('busca CEPs pela UF, cidade e logradouro e apresenta as correspondências no grupo', async () => {
  const payload = requestDelivery(
    'Quais os CEPs da Praça da Sé em São Paulo, SP?',
  )
  decideAtOpenAI = () =>
    openAIResponse(
      cepCall({
        tipo: 'por_endereco',
        uf: 'sp',
        cidade: ' São Paulo ',
        logradouro: 'Praça da Sé',
      }),
    )
  lookupAtViaCep = () => [
    pracaDaSe,
    { ...pracaDaSe, complemento: 'lado par', cep: '01001-001' },
  ]

  expect((await deliver(payload)).status).toBe(200)
  await expect
    .poll(() => callSequence())
    .toEqual([
      '⏳',
      '/v1/responses',
      '/ws/SP/S%C3%A3o%20Paulo/Pra%C3%A7a%20da%20S%C3%A9/json/',
      '/send/text',
      '✅',
    ])
  expect(calls[3]?.body).toEqual({
    number: group,
    text: expect.stringMatching(
      /lado ímpar[^]*01001-000[^]*lado par[^]*01001-001/,
    ),
  })
})

test.each([
  {
    text: 'Consulte o CEP 95010A10.',
    input: { cep: '95010A10' },
    reply: /Informe um CEP de 8 dígitos/,
  },
  {
    text: 'Consulte o CEP da Praça da Sé em ZZ.',
    input: {
      tipo: 'por_endereco',
      uf: 'ZZ',
      logradouro: 'Praça da Sé',
    },
    reply: /UF \(sigla válida[^]*cidade \(ao menos 3 caracteres\)/,
  },
  {
    text: 'Consulte o CEP da rua A em São Paulo, SP.',
    input: {
      tipo: 'por_endereco',
      uf: 'SP',
      cidade: 'São Paulo',
      logradouro: 'A',
    },
    reply: /logradouro \(ao menos 3 caracteres\)/,
  },
])(
  'orienta a corrigir os dados de "$text" sem consultar ViaCEP e recebe ✅',
  async ({ text, input, reply }) => {
    decideAtOpenAI = () => openAIResponse(cepCall(input))
    expect((await deliver(requestDelivery(text))).status).toBe(200)

    await expect
      .poll(() => callSequence())
      .toEqual(['⏳', '/v1/responses', '/send/text', '✅'])
    expect(calls[2]?.body.text).toMatch(reply)
  },
)

test.each([
  {
    text: 'Qual é o endereço do CEP 99999-999?',
    input: { cep: '99999-999' },
    path: '/ws/99999999/json/',
    data: { erro: 'true' },
  },
  {
    text: 'Qual é o CEP da Rua Inexistente em São Paulo, SP?',
    input: {
      tipo: 'por_endereco',
      uf: 'SP',
      cidade: 'São Paulo',
      logradouro: 'Rua Inexistente',
    },
    path: '/ws/SP/S%C3%A3o%20Paulo/Rua%20Inexistente/json/',
    data: [],
  },
])(
  'informa que a consulta de "$text" não encontrou correspondências e recebe ✅',
  async ({ text, input, path, data }) => {
    decideAtOpenAI = () => openAIResponse(cepCall(input))
    lookupAtViaCep = () => data
    expect((await deliver(requestDelivery(text))).status).toBe(200)

    await expect
      .poll(() => callSequence())
      .toEqual(['⏳', '/v1/responses', path, '/send/text', '✅'])
    expect(calls[3]?.body.text).toMatch(/Não encontrei/)
  },
)

function callSequence() {
  return calls.map(({ path, body }) => body.reaction ?? path)
}

test.each([
  {
    text: 'Consulte os CEPs 01001-000 e 20040-020.',
    toolCalls: [
      { name: 'orientar_pedido', input: { motivo: 'varios_pedidos' } },
    ],
    reply: /Escolha um pedido por mensagem/,
  },
  {
    text: 'Faça uma figurinha.',
    toolCalls: [
      { name: 'orientar_pedido', input: { motivo: 'fora_do_escopo' } },
    ],
    reply: /Consulta de CEP[^]*Resposta de texto/,
  },
  {
    text: 'Quero consultar um CEP.',
    toolCalls: [cepCall({ tipo: 'indefinido' })],
    reply: /CEP de 8 dígitos[^]*UF, cidade e logradouro/,
  },
  {
    text: 'Qual é o endereço do CEP 01001-000? E do CEP 20040-020?',
    toolCalls: ['01001-000', '20040-020'].map((cep) => cepCall({ cep })),
    reply: /Escolha um pedido por mensagem/,
  },
])(
  'orienta o grupo sobre "$text" sem executar uma consulta',
  async ({ text, toolCalls, reply }) => {
    decideAtOpenAI = () => openAIResponse(...toolCalls)
    expect((await deliver(requestDelivery(text))).status).toBe(200)

    await expect
      .poll(() => callSequence())
      .toEqual(['⏳', '/v1/responses', '/send/text', '✅'])
    expect(calls[2]?.body.text).toMatch(reply)
  },
)

test('falha HTTP da OpenAI termina com ❌ sem consulta nem nova chamada ao modelo', async () => {
  decideAtOpenAI = () => ({
    status: 429,
    body: {
      error: {
        message: 'Rate limit reached',
        type: 'rate_limit_exceeded',
        code: 'rate_limit_exceeded',
        param: null,
      },
    },
  })
  const payload = requestDelivery('Consulte o CEP 01001-000.')

  expect((await deliver(payload)).status).toBe(200)
  await expect
    .poll(() => storedRequests(payload.data.Info.ID))
    .toEqual([
      expect.objectContaining({
        state: 'completed',
        result: 'failed',
        request_text: null,
        tool_name: null,
      }),
    ])
  expect(callSequence()).toEqual(['⏳', '/v1/responses', '❌'])
})

test('o Pedido ao Astolfo com argumentos inválidos para a Ferramenta do Astolfo recebe ❌ sem consultar o ViaCEP', async () => {
  decideAtOpenAI = () => openAIResponse(cepCall({ cep: 1001000 }))
  const payload = requestDelivery('Consulte o CEP 01001-000.')

  expect((await deliver(payload)).status).toBe(200)
  await expect.poll(() => callSequence()).toEqual(['⏳', '/v1/responses', '❌'])
})

test.each([
  { status: 503, data: {} },
  { status: 200, data: { cep: '01001-000', localidade: 'São Paulo' } },
  { status: 200, data: { ...pracaDaSe, uf: 'ZZ' } },
])(
  'a falha do ViaCEP com HTTP $status deixa o Pedido ao Astolfo com ❌ e registra a Ferramenta do Astolfo',
  async ({ status, data }) => {
    viaCepStatus = status
    lookupAtViaCep = () => data
    decideAtOpenAI = () => openAIResponse(cepCall({ cep: '01001-000' }))
    const payload = requestDelivery('Consulte o CEP 01001-000.')

    expect((await deliver(payload)).status).toBe(200)
    await expect
      .poll(() => storedRequests(payload.data.Info.ID))
      .toEqual([
        expect.objectContaining({
          state: 'completed',
          result: 'failed',
          request_text: null,
          tool_name: 'consultar_cep',
        }),
      ])
    expect(callSequence()).toEqual([
      '⏳',
      '/v1/responses',
      '/ws/01001000/json/',
      '❌',
    ])
  },
)

async function storedRequests(messageId: string) {
  const { rows } = await databasePool.query(
    `select instance_id, group_jid, message_id, request_text, state, result, tool_name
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
      request_text: '',
      state: 'pending',
      result: null,
      tool_name: null,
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

test('entregas sem Menção ao Astolfo válida ficam sem interação', async () => {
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
