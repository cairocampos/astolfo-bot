import { timingSafeEqual } from 'node:crypto'

export interface MentionRequest {
  instanceId: string
  groupJid: string
  messageId: string
  participantJid: string
  text: string
}

export function canonicalUserJid(value: unknown) {
  if (typeof value !== 'string') return
  const match = /^(\d+)(?::\d+)?@(s\.whatsapp\.net|lid)$/.exec(value)
  if (match) return `${match[1]}@${match[2]}`
}

export function getEvolutionConfig(
  runtime: ReturnType<typeof useRuntimeConfig>,
) {
  const phone = canonicalUserJid(runtime.evolutionBotPhoneJid)
  const lid = canonicalUserJid(runtime.evolutionBotLid)
  if (
    runtime.evolutionWebhookEnabled !== true ||
    !runtime.evolutionInstanceId ||
    !runtime.evolutionInstanceToken ||
    !phone?.endsWith('@s.whatsapp.net') ||
    (runtime.evolutionBotLid && !lid?.endsWith('@lid')) ||
    !runtime.evolutionBaseUrl
  ) {
    return
  }

  return {
    instanceId: runtime.evolutionInstanceId,
    token: runtime.evolutionInstanceToken,
    baseUrl: runtime.evolutionBaseUrl,
    phone,
    lid,
    requestTimeoutMs: runtime.evolutionRequestTimeoutMs,
    reactionRetryMs: runtime.evolutionReactionRetryMs,
  }
}

type EvolutionConfig = NonNullable<ReturnType<typeof getEvolutionConfig>>

export function isInstanceDelivery(
  body: Record<string, unknown>,
  config: EvolutionConfig,
) {
  if (
    body.instanceId !== config.instanceId ||
    typeof body.instanceToken !== 'string'
  ) {
    return false
  }

  const actual = Buffer.from(body.instanceToken)
  const expected = Buffer.from(config.token)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
}

function getGroupLid(groupData: unknown, phone: string) {
  const participants = asRecord(groupData)?.Participants
  if (!Array.isArray(participants)) return

  for (const entry of participants) {
    const participant = asRecord(entry)
    if (canonicalUserJid(participant?.PhoneNumber) === phone) {
      const lid = canonicalUserJid(participant?.LID)
      if (lid?.endsWith('@lid')) return lid
    }
  }
}

export function getMentionRequest(
  body: Record<string, unknown>,
  config: EvolutionConfig,
): MentionRequest | undefined {
  if (body.event !== 'Message') return

  const data = asRecord(body.data)
  const info = asRecord(data?.Info)
  if (
    data?.IsEdit === true ||
    info?.IsGroup !== true ||
    info.IsFromMe !== false
  )
    return

  const { Chat: groupJid, ID: messageId } = info
  const sender = canonicalUserJid(info.Sender)
  const senderAlt = canonicalUserJid(info.SenderAlt)
  // O Evolution GO 0.7.3 pode mover o LID original do autor para SenderAlt.
  const participantJid =
    info.AddressingMode === 'lid' && senderAlt?.endsWith('@lid')
      ? senderAlt
      : sender
  if (
    typeof groupJid !== 'string' ||
    !/^\d+(?:-\d+)?@g\.us$/.test(groupJid) ||
    typeof messageId !== 'string' ||
    !messageId.trim() ||
    !participantJid
  ) {
    return
  }

  const botJids = new Set([config.phone])
  const lid = config.lid ?? getGroupLid(data?.groupData, config.phone)
  if (lid) botJids.add(lid)
  if ((sender && botJids.has(sender)) || (senderAlt && botJids.has(senderAlt)))
    return

  const message = asRecord(asRecord(data?.Message)?.extendedTextMessage)
  const mentionedJids = asRecord(message?.contextInfo)?.mentionedJID
  if (
    !Array.isArray(mentionedJids) ||
    !mentionedJids.some((jid) => {
      const canonical = canonicalUserJid(jid)
      return canonical && botJids.has(canonical)
    })
  ) {
    return
  }

  const text = message?.text
  if (typeof text !== 'string' || !text.trim()) return

  const botIds = [...botJids].map((jid) => jid.split('@')[0]).join('|')
  const botTags = new RegExp(
    `(?<![\\p{L}\\p{N}_@])@(?:${botIds})(?![\\p{L}\\p{N}_])`,
    'gu',
  )

  return {
    instanceId: config.instanceId,
    groupJid,
    messageId,
    participantJid,
    text: text.replace(botTags, '').trim(),
  }
}

export type SendResult = 'sent' | 'failed' | 'uncertain'

export function createEvolutionClient(config: EvolutionConfig) {
  async function post(
    path: string,
    body: Record<string, unknown>,
  ): Promise<SendResult> {
    try {
      const response = await fetch(new URL(path, config.baseUrl), {
        method: 'POST',
        headers: { apikey: config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      })

      if (response.ok || response.status === 500) {
        const result = asRecord(await response.json())
        if (response.ok) {
          return result?.message === 'success' ? 'sent' : 'uncertain'
        }

        // Estes erros do Evolution GO 0.7.3 ocorrem antes do envio ao WhatsApp.
        if (
          result?.error === 'instance not found' ||
          result?.error === 'no active session found'
        ) {
          return 'failed'
        }
        return 'uncertain'
      }

      await response.body?.cancel()
      return response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408
        ? 'failed'
        : 'uncertain'
    } catch {
      return 'uncertain'
    }
  }

  return {
    react(
      request: Pick<
        MentionRequest,
        'groupJid' | 'messageId' | 'participantJid'
      >,
      reaction: string,
    ) {
      return post('/message/react', {
        number: request.groupJid,
        id: request.messageId,
        participant: request.participantJid,
        fromMe: false,
        reaction,
      })
    },
    sendText(groupJid: string, text: string) {
      return post('/send/text', { number: groupJid, text })
    },
  }
}
