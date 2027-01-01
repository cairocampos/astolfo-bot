import {
  asRecord,
  getEvolutionConfig,
  getBareMentionRequest,
  isInstanceDelivery,
} from '../../../astolfo/evolution'
import { enqueueAstolfoRequest } from '../../../database/astolfo-requests'

export default defineEventHandler(async (event) => {
  const runtime = useRuntimeConfig(event)
  if (runtime.evolutionWebhookEnabled !== true) {
    throw createError({ statusCode: 404 })
  }

  const contentType = getHeader(event, 'content-type')
    ?.split(';', 1)[0]
    ?.trim()
    .toLowerCase()
  if (contentType !== 'application/json') {
    throw createError({ statusCode: 415 })
  }

  const body = asRecord(await readBody<unknown>(event, { strict: true }))
  if (!body) {
    throw createError({ statusCode: 400, message: 'Expected a JSON object' })
  }

  const config = getEvolutionConfig(runtime)
  if (!config) throw createError({ statusCode: 503 })
  if (!isInstanceDelivery(body, config)) throw createError({ statusCode: 401 })

  const request = getBareMentionRequest(body, config)
  if (request) {
    try {
      await enqueueAstolfoRequest(request)
    } catch {
      console.error('[Astolfo] Falha ao registrar pedido', {
        instanceId: request.instanceId,
        groupJid: request.groupJid,
        messageId: request.messageId,
      })
      throw createError({ statusCode: 503 })
    }
  }

  return { received: true }
})
