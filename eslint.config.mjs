// @ts-check
import vitest from '@vitest/eslint-plugin'
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt({
  ...vitest.configs.recommended,
  files: ['**/*.{test,spec}.?(c|m)[jt]s?(x)'],
})
