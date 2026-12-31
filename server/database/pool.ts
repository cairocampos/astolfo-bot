import { env } from 'node:process'
import { Pool } from 'pg'

const connectionConfig = env.DATABASE_URL
  ? {
      connectionString: env.DATABASE_URL,
      ssl: true,
      enableChannelBinding: true,
    }
  : {
      host: env.PGHOST ?? '127.0.0.1',
      database: env.POSTGRES_DB,
      user: env.POSTGRES_USER,
      password: env.POSTGRES_PASSWORD,
    }

export const databasePool = new Pool({
  ...connectionConfig,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  allowExitOnIdle: true,
})

databasePool.on('error', (error) => {
  console.error('Idle PostgreSQL connection failed', error)
})
