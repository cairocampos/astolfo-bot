// @ts-check
import js from '@eslint/js'
import vitest from '@vitest/eslint-plugin'
import { defineConfig } from 'eslint/config'
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  defineConfig({
    files: ['**/*.?(c|m)js?(x)'],
    plugins: { js },
    extends: ['js/recommended'],
  }),
  {
    ...vitest.configs.recommended,
    files: ['**/*.{test,spec}.?(c|m)[jt]s?(x)'],
    rules: {
      ...vitest.configs.recommended.rules,
      'vitest/no-restricted-vi-methods': [
        'error',
        {
          doMock: null,
          fn: null,
          importMock: null,
          mock: null,
          mockObject: null,
          setSystemTime: null,
          spyOn: null,
          stubEnv: null,
          stubGlobal: null,
          useFakeTimers: null,
        },
      ],
    },
  },
)
