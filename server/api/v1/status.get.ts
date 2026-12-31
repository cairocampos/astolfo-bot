import { env } from 'node:process'
import postgres from 'postgres'

interface DatabaseStatus {
  version: string
  maxConnections: number
  openConnections: number
}

const sql = postgres({
  host: env.PGHOST ?? '127.0.0.1',
  database: env.POSTGRES_DB,
  username: env.POSTGRES_USER,
  password: env.POSTGRES_PASSWORD,
  connect_timeout: 5,
  idle_timeout: 30,
})

export default defineEventHandler(async (event) => {
  const [database] = await sql<[DatabaseStatus]>`
    select
      current_setting('server_version') as version,
      current_setting('max_connections')::integer as "maxConnections",
      count(*)::integer as "openConnections"
    from pg_stat_activity
    where backend_type = 'client backend'
  `

  setHeader(event, 'Cache-Control', 'no-store')

  return { timestamp: new Date().toISOString(), database }
})
