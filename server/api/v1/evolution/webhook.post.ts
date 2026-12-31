import { env } from 'node:process'
import {
  isAdedonhaRequest,
  publishAdedonhaRound,
} from '../../../adedonha/round'
import {
  getGroupMention,
  isEvolutionInstance,
  sendEvolutionText,
  type EvolutionEvent,
} from '../../../integrations/evolution'

export default defineEventHandler(async (event) => {
  const url = env.EVOLUTION_URL
  const token = env.EVOLUTION_INSTANCE_TOKEN
  const group = env.WHATSAPP_PILOT_GROUP_JID?.trim()
  const botJids =
    env.WHATSAPP_BOT_JIDS?.split(',')
      .map((jid) => jid.trim())
      .filter(Boolean) ?? []

  if (
    !url ||
    !token ||
    !group ||
    !/^\d+(?:-\d+)?@g\.us$/.test(group) ||
    !botJids.length
  ) {
    throw createError({
      statusCode: 503,
      statusMessage: 'Adedonha pilot is not configured',
    })
  }

  const payload = await readBody<EvolutionEvent | null>(event)
  if (!payload || !isEvolutionInstance(payload.instanceToken, token)) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Invalid Evolution instance',
    })
  }

  const mention = getGroupMention(payload, group, botJids)
  if (!mention || !isAdedonhaRequest(mention.text)) return sendNoContent(event)

  await publishAdedonhaRound(
    group,
    mention.messageId,
    async (responseId, text) => {
      try {
        await sendEvolutionText({
          url,
          token,
          recipientJid: group,
          responseId,
          text,
        })
      } catch (error) {
        console.error('Adedonha message delivery failed', error)
        throw createError({
          statusCode: 502,
          statusMessage: 'Evolution message delivery failed',
        })
      }
    },
  )

  return sendNoContent(event)
})
