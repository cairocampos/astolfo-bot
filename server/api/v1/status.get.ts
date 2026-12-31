import { getDatabaseStatus } from '../../database/status'

export default defineEventHandler(async (event) => {
  const database = await getDatabaseStatus()

  setHeader(event, 'Cache-Control', 'no-store')

  return { timestamp: new Date().toISOString(), database }
})
