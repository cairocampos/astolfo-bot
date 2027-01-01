import {
  completeReaction,
  markSending,
  recordResult,
  retryReaction,
  withNextAstolfoRequest,
} from '../database/astolfo-requests'
import { createEvolutionClient, getEvolutionConfig } from '../astolfo/evolution'
import { createGatewayModels } from '../astolfo/ai-gateway'
import { createRequestResponder } from '../astolfo/requests'

export default defineNitroPlugin((nitroApp) => {
  const runtime = useRuntimeConfig()
  const config = getEvolutionConfig(runtime)
  if (!config) return

  const { instanceId, reactionRetryMs } = config
  const evolution = createEvolutionClient(config)
  const { identifyIntent, generateTextReply } = createGatewayModels(runtime)
  const respond = createRequestResponder(
    identifyIntent,
    generateTextReply,
    runtime.viaCepBaseUrl,
    runtime.viaCepRequestTimeoutMs,
  )

  function processNextRequest() {
    return withNextAstolfoRequest(instanceId, async (request, client) => {
      const context = {
        requestId: request.id,
        instanceId: request.instanceId,
        groupJid: request.groupJid,
        messageId: request.messageId,
      }
      let result = request.result
      let toolName = request.toolName

      if (request.state === 'pending') {
        result = 'failed'
        if (
          request.text !== null &&
          (await evolution.react(request, '⏳')) === 'sent'
        ) {
          const reply = await respond(request.text)
          toolName = reply.toolName
          if (reply.text !== null) {
            // Persistir antes do HTTP impede um reenvio se o processo cair durante o envio.
            await markSending(client, request.id, toolName)
            result = await evolution.sendText(request.groupJid, reply.text)
          }
        }
      } else if (request.state === 'sending') {
        result = 'uncertain'
      }

      if (!result) throw new Error('Resultado ausente no Pedido ao Astolfo')
      if (request.state !== 'reacting') {
        await recordResult(client, request.id, result, toolName)
        console.info('[Astolfo] Pedido processado', {
          ...context,
          durationMs: Date.now() - request.receivedAt.getTime(),
          ...(toolName && { toolName }),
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
          ...(toolName && { toolName }),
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
