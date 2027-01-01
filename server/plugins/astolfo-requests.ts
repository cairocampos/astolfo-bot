import {
  completeReaction,
  markSending,
  recordResult,
  retryReaction,
  withNextAstolfoRequest,
} from '../database/astolfo-requests'
import { createEvolutionClient, getEvolutionConfig } from '../astolfo/evolution'

const help = [
  'Oi! Marque o Astolfo e escreva o que você quer pedir. Por exemplo:',
  '• Consulta de CEP — Qual é o endereço do CEP 01001-000?',
  '• Resposta de texto — Por que o céu é azul?',
].join('\n')

export default defineNitroPlugin((nitroApp) => {
  const config = getEvolutionConfig(useRuntimeConfig())
  if (!config) return

  const { instanceId, reactionRetryMs } = config
  const evolution = createEvolutionClient(config)

  function processNextRequest() {
    return withNextAstolfoRequest(instanceId, async (request, client) => {
      const context = {
        requestId: request.id,
        instanceId: request.instanceId,
        groupJid: request.groupJid,
        messageId: request.messageId,
      }
      let result = request.result

      if (request.state === 'pending') {
        result = 'failed'
        if ((await evolution.react(request, '⏳')) === 'sent') {
          // Persistir antes do HTTP impede um reenvio se o processo cair durante o envio.
          await markSending(client, request.id)
          result = await evolution.sendText(request.groupJid, help)
        }
      } else if (request.state === 'sending') {
        result = 'uncertain'
      }

      if (!result) throw new Error('Resultado ausente no Pedido ao Astolfo')
      if (request.state !== 'reacting') {
        await recordResult(client, request.id, result)
        console.info('[Astolfo] Pedido processado', {
          ...context,
          durationMs: Date.now() - request.receivedAt.getTime(),
          result,
        })
      }

      const finalReaction = result === 'sent' ? '✅' : '❌'
      if ((await evolution.react(request, finalReaction)) === 'sent') {
        await completeReaction(client, request.id)
      } else {
        await retryReaction(client, request.id, reactionRetryMs)
        console.warn('[Astolfo] Reação final pendente', {
          ...context,
          result,
        })
      }
    })
  }

  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  let processing: Promise<void>

  function poll() {
    processing = processNextRequest()
      .catch(() => console.error('[Astolfo] Falha no processamento de pedidos'))
      .then(() => {
        if (!stopped) timer = setTimeout(poll, 250)
      })
  }

  poll()
  nitroApp.hooks.hook('close', async () => {
    stopped = true
    clearTimeout(timer)
    await processing
  })
})
