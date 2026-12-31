import { randomBytes, randomInt } from 'node:crypto'
import type { PoolClient } from 'pg'
import { databasePool } from '../database/pool'

const themes = ['Nome de pessoas', 'Animal', 'Fruta', 'Objeto']
const letters = 'ABCFGLMPRST'
const playRequest =
  /\b(?:jogar|joga|brincar|brinca|bora|partiu)\s+(?:de\s+)?adedonha\b/
const roundRequest =
  /\b(?:puxa(?:r)?|inicia(?:r)?|comeca(?:r)?|abre|abrir|manda(?:r)?)\s+(?:(?:uma|a)\s+)?(?:primeira\s+)?(?:rodada\s+de\s+)?adedonha\b/

let roundTable: Promise<void> | undefined

export function isAdedonhaRequest(text: string) {
  const request = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/@[\p{L}\d_]+/gu, '')
    .trim()

  if (/\bnao\b/.test(request)) return false
  return (
    playRequest.test(request) ||
    roundRequest.test(request) ||
    /^adedonha[!?.]*$/.test(request)
  )
}

async function inTransaction(operation: (client: PoolClient) => Promise<void>) {
  const client = await databasePool.connect()
  try {
    await client.query('BEGIN')
    await operation(client)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

function ensureRoundTable() {
  roundTable ??= inTransaction(async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('astolfo_bot.adedonha_rounds'))",
    )
    await client.query(`
      CREATE TABLE IF NOT EXISTS adedonha_rounds (
        group_jid text NOT NULL,
        request_id text NOT NULL,
        response_id text NOT NULL,
        prompt text NOT NULL,
        sent_at timestamptz,
        PRIMARY KEY (group_jid, request_id)
      )
    `)
  }).catch((error) => {
    roundTable = undefined
    throw error
  })
  return roundTable
}

export async function publishAdedonhaRound(
  group: string,
  messageId: string,
  send: (id: string, prompt: string) => Promise<void>,
) {
  await ensureRoundTable()

  const challenge = `Valendo! ${themes[randomInt(themes.length)]} com a letra ${letters[randomInt(letters.length)]}.`
  const responseId = `3EB0${randomBytes(9).toString('hex').toUpperCase()}`
  // Save the prompt and WhatsApp message ID before sending so retries reuse both.
  await databasePool.query(
    `
    INSERT INTO adedonha_rounds (group_jid, request_id, response_id, prompt)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (group_jid, request_id) DO NOTHING
  `,
    [group, messageId, responseId, challenge],
  )

  await inTransaction(async (client) => {
    const {
      rows: [round],
    } = await client.query<{
      response_id: string
      prompt: string
      sent_at: Date | null
    }>(
      `
      SELECT response_id, prompt, sent_at FROM adedonha_rounds
      WHERE group_jid = $1 AND request_id = $2
      FOR UPDATE
    `,
      [group, messageId],
    )

    if (!round) throw new Error('Adedonha round disappeared before delivery')
    if (round.sent_at) return
    await send(round.response_id, round.prompt)
    await client.query(
      `
      UPDATE adedonha_rounds SET sent_at = now()
      WHERE group_jid = $1 AND request_id = $2
    `,
      [group, messageId],
    )
  })
}
