import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { databasePool } from '../database/pool'

const themes = ['Nome de pessoas', 'Animal', 'Fruta', 'Objeto']
const letters = 'ABCFGLMPRST'
const playRequest =
  /^(?:(?:vamos|bora|podemos|quer|da pra)\s+)?(?:(?:jogar|joga|brincar de|brinca de|partiu|de)\s+)?adedonha$/
const roundRequest =
  /^(?:(?:voce\s+)?(?:pode|poderia|consegue)\s+)?(?:puxa(?:r)?|inicia(?:r)?|comeca(?:r)?|abre|abrir|manda(?:r)?)\s+(?:(?:uma|a)\s+)?(?:primeira\s+)?(?:rodada\s+de\s+)?adedonha$/

let roundTable: Promise<void> | undefined

export function isAdedonhaRequest(text: string) {
  const request = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/@[\p{L}\d_]+/gu, '')
    .replace(/^[\s,!?.]+|[\s,!?.]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[, ]+por favor$/, '')
    .replace(/ agora$/, '')

  return playRequest.test(request) || roundRequest.test(request)
}

async function createRoundTable() {
  const client = await databasePool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('astolfo_bot.adedonha_rounds'))",
    )
    await client.query(`
      CREATE TABLE IF NOT EXISTS adedonha_rounds (
        group_jid text NOT NULL,
        request_id text NOT NULL,
        response_id text NOT NULL,
        prompt text NOT NULL,
        delivery_attempt uuid,
        delivery_expires_at timestamptz,
        sent_at timestamptz,
        PRIMARY KEY (group_jid, request_id)
      )
    `)
    await client.query('COMMIT')
    client.release()
  } catch (error) {
    // Closing the connection also rolls back a partially completed migration.
    client.release(true)
    throw error
  }
}

export async function publishAdedonhaRound(
  group: string,
  messageId: string,
  send: (id: string, prompt: string) => Promise<void>,
) {
  roundTable ??= createRoundTable().catch((error) => {
    roundTable = undefined
    throw error
  })
  await roundTable

  const challenge = `Valendo! ${themes[randomInt(themes.length)]} com a letra ${letters[randomInt(letters.length)]}.`
  const responseId = `3EB0${randomBytes(9).toString('hex').toUpperCase()}`
  const attempt = randomUUID()
  // Keep the claim longer than the HTTP timeout and release it before Evolution's next retry.
  const {
    rows: [round],
  } = await databasePool.query<{ response_id: string; prompt: string }>(
    `
      INSERT INTO adedonha_rounds
        (group_jid, request_id, response_id, prompt, delivery_attempt, delivery_expires_at)
      VALUES ($1, $2, $3, $4, $5, now() + interval '25 seconds')
      ON CONFLICT (group_jid, request_id) DO UPDATE SET
        delivery_attempt = EXCLUDED.delivery_attempt,
        delivery_expires_at = EXCLUDED.delivery_expires_at
      WHERE adedonha_rounds.sent_at IS NULL AND
        (adedonha_rounds.delivery_expires_at IS NULL OR adedonha_rounds.delivery_expires_at <= now())
      RETURNING response_id, prompt
    `,
    [group, messageId, responseId, challenge, attempt],
  )
  if (!round) return

  try {
    await send(round.response_id, round.prompt)
  } catch (error) {
    await databasePool.query(
      `
        UPDATE adedonha_rounds SET delivery_attempt = NULL, delivery_expires_at = NULL
        WHERE group_jid = $1 AND request_id = $2 AND delivery_attempt = $3
      `,
      [group, messageId, attempt],
    )
    throw error
  }

  await databasePool.query(
    `
      UPDATE adedonha_rounds SET sent_at = now(), delivery_attempt = NULL, delivery_expires_at = NULL
      WHERE group_jid = $1 AND request_id = $2 AND delivery_attempt = $3
    `,
    [group, messageId, attempt],
  )
}
