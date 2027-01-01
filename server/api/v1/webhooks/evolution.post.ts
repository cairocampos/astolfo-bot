const credentialFields = new Set([
  'apikey',
  'authorization',
  'instancetoken',
  'password',
  'qrcode',
  'token',
])

export default defineEventHandler(async (event) => {
  if (useRuntimeConfig(event).evolutionWebhookEnabled !== true) {
    throw createError({ statusCode: 404 })
  }

  const contentType = getHeader(event, 'content-type')
    ?.split(';', 1)[0]
    ?.trim()
    .toLowerCase()
  if (contentType !== 'application/json') {
    throw createError({ statusCode: 415 })
  }

  const body = await readBody<unknown>(event, { strict: true })
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw createError({ statusCode: 400, message: 'Expected a JSON object' })
  }

  const isPairingEvent = 'event' in body && body.event === 'QRCode'
  const payload = JSON.stringify(body, (key, value) => {
    const field = key.toLowerCase()
    return credentialFields.has(field) || (isPairingEvent && field === 'code')
      ? '[redacted]'
      : value
  })
  console.info(`[Evolution GO] ${payload}`)

  return { received: true }
})
