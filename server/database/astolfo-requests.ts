import type { PoolClient } from 'pg'
import type { MentionRequest, SendResult } from '../astolfo/evolution'
import { databasePool } from './pool'

interface AstolfoRequest {
  id: string
  instanceId: string
  groupJid: string
  messageId: string
  participantJid: string
  text: string | null
  toolName: string | null
  state: 'pending' | 'sending' | 'reacting'
  result: SendResult | null
  receivedAt: Date
}

let schemaReady: Promise<unknown> | undefined

function prepareSchema() {
  // O bloqueio dura a transação implícita que executa a criação da tabela e do índice.
  schemaReady ??= databasePool
    .query(
      `
    select pg_advisory_xact_lock(198301, 1);
    create table if not exists astolfo_requests (
      id bigint generated always as identity primary key,
      instance_id text not null,
      group_jid text not null,
      message_id text not null,
      participant_jid text not null,
      request_text text,
      state text not null default 'pending',
      result text check (result in ('sent', 'failed', 'uncertain')),
      received_at timestamptz not null default now(),
      result_at timestamptz,
      next_attempt_at timestamptz not null default now(),
      unique (instance_id, group_jid, message_id),
      check (
        (state in ('pending', 'sending') and result is null and request_text is not null)
        or
        (state in ('reacting', 'completed') and result is not null and request_text is null)
      )
    );
    alter table astolfo_requests add column if not exists tool_name text;
    create index if not exists astolfo_requests_pending_idx
      on astolfo_requests (instance_id, next_attempt_at, id)
      where state <> 'completed';
  `,
    )
    .catch((error: unknown) => {
      schemaReady = undefined
      throw error
    })

  return schemaReady
}

export async function enqueueAstolfoRequest(request: MentionRequest) {
  await prepareSchema()
  await databasePool.query(
    `
    insert into astolfo_requests (instance_id, group_jid, message_id, participant_jid, request_text)
    values ($1, $2, $3, $4, $5)
    on conflict (instance_id, group_jid, message_id) do nothing
  `,
    [
      request.instanceId,
      request.groupJid,
      request.messageId,
      request.participantJid,
      request.text,
    ],
  )
}

export async function withNextAstolfoRequest(
  instanceId: string,
  process: (request: AstolfoRequest, client: PoolClient) => Promise<void>,
) {
  await prepareSchema()
  const client = await databasePool.connect()
  let discardConnection = false
  const onConnectionError = () => {
    discardConnection = true
  }
  client.on('error', onConnectionError)

  try {
    // Um worker por vez no piloto. Ao morrer o processo, o PostgreSQL libera a sessão.
    const {
      rows: [lock],
    } = await client.query<{ acquired: boolean }>(
      'select pg_try_advisory_lock(198301, 2) as acquired',
    )
    if (!lock?.acquired) return

    const {
      rows: [request],
    } = await client.query<AstolfoRequest>(
      `
      select id, instance_id as "instanceId", group_jid as "groupJid", message_id as "messageId",
        participant_jid as "participantJid", request_text as text, tool_name as "toolName",
        state, result, received_at as "receivedAt"
      from astolfo_requests
      where instance_id = $1 and state <> 'completed' and next_attempt_at <= now()
      order by next_attempt_at, id
      limit 1
    `,
      [instanceId],
    )

    if (request) await process(request, client)

    await client.query('select pg_advisory_unlock(198301, 2)')
  } catch (error) {
    // Fechar a conexão também libera o bloqueio em caso de erro.
    discardConnection = true
    throw error
  } finally {
    client.off('error', onConnectionError)
    client.release(discardConnection)
  }
}

export async function markSending(
  client: PoolClient,
  id: string,
  toolName: string | null,
) {
  await client.query(
    "update astolfo_requests set state = 'sending', tool_name = $2 where id = $1",
    [id, toolName],
  )
}

export async function recordResult(
  client: PoolClient,
  id: string,
  result: SendResult,
  toolName: string | null,
) {
  await client.query(
    `
    update astolfo_requests
    set state = 'reacting', result = $2, result_at = now(), request_text = null, tool_name = $3
    where id = $1
  `,
    [id, result, toolName],
  )
}

export async function completeReaction(client: PoolClient, id: string) {
  await client.query(
    "update astolfo_requests set state = 'completed' where id = $1",
    [id],
  )
}

export async function retryReaction(
  client: PoolClient,
  id: string,
  delayMs: number,
) {
  await client.query(
    `
    update astolfo_requests set next_attempt_at = now() + $2 * interval '1 millisecond'
    where id = $1
  `,
    [id, delayMs],
  )
}
