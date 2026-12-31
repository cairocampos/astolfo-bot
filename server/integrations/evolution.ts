import { timingSafeEqual } from 'node:crypto'

export interface EvolutionEvent {
  event?: unknown
  instanceToken?: unknown
  data?: {
    Info?: {
      ID?: unknown
      Chat?: unknown
      IsGroup?: unknown
      IsFromMe?: unknown
    }
    Message?: {
      extendedTextMessage?: {
        text?: unknown
        contextInfo?: { mentionedJID?: unknown }
      }
    }
  }
}

export function isEvolutionInstance(received: unknown, expected: string) {
  if (typeof received !== 'string') return false

  const actual = Buffer.from(received)
  const token = Buffer.from(expected)
  return actual.length === token.length && timingSafeEqual(actual, token)
}

export function getGroupMention(
  event: EvolutionEvent,
  group: string,
  botJids: string[],
) {
  if (event.event !== 'Message') return

  const info = event.data?.Info
  if (info?.Chat !== group || info.IsGroup !== true || info.IsFromMe !== false)
    return
  if (typeof info.ID !== 'string' || !info.ID || info.ID.length > 128) return

  const message = event.data?.Message?.extendedTextMessage
  const mentions = message?.contextInfo?.mentionedJID
  if (!Array.isArray(mentions) || typeof message?.text !== 'string') return
  if (
    !mentions.some(
      (jid: unknown) =>
        typeof jid === 'string' && botJids.includes(jid.replace(/:\d+@/, '@')),
    )
  )
    return

  return { messageId: info.ID, text: message.text }
}

export async function sendEvolutionText({
  url,
  token,
  recipientJid,
  responseId,
  text,
}: {
  url: string
  token: string
  recipientJid: string
  responseId: string
  text: string
}) {
  const response = await fetch(new URL('/send/text', url), {
    method: 'POST',
    headers: { apikey: token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ number: recipientJid, id: responseId, text }),
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  })

  await response.body?.cancel()
  if (!response.ok)
    throw new Error(`Evolution GO respondeu com HTTP ${response.status}`)
}
