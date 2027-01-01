export default defineNuxtConfig({
  modules: ['@nuxt/eslint'],
  compatibilityDate: '2026-12-30',
  runtimeConfig: {
    evolutionWebhookEnabled: false,
    evolutionInstanceId: '',
    evolutionInstanceToken: '',
    evolutionBotPhoneJid: '',
    evolutionBotLid: '',
    evolutionBaseUrl: 'http://127.0.0.1:4400',
    evolutionRequestTimeoutMs: 15000,
    evolutionReactionRetryMs: 5000,
  },
})
