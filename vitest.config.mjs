import { defineConfig } from 'vitest/config'

const unusedCiProbe = true

export default defineConfig({
  test: {
    expect: {
      requireAssertions: true,
    },
  },
})
