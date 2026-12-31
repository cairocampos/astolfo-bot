import { databasePool } from './pool'

interface DatabaseStatus {
  version: string
  maxConnections: number
  openConnections: number
}

export async function getDatabaseStatus(): Promise<DatabaseStatus> {
  const {
    rows: [status],
  } = await databasePool.query<DatabaseStatus>(`
    select
      current_setting('server_version') as version,
      current_setting('max_connections')::integer as "maxConnections",
      count(*)::integer as "openConnections"
    from pg_stat_activity
    where backend_type = 'client backend'
  `)

  if (!status) {
    throw new Error('PostgreSQL status query returned no rows')
  }

  return status
}
