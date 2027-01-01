import { createOpenAI } from '@ai-sdk/openai'
import { generateText, stepCountIs } from 'ai'
import {
  intentInstructions,
  intentTools,
  type IdentifyRequestIntent,
} from './requests'

export function createOpenAIIntentClassifier(
  config: ReturnType<typeof useRuntimeConfig>,
): IdentifyRequestIntent {
  const openai = createOpenAI({
    apiKey: config.openaiApiKey,
    baseURL: config.openaiBaseUrl,
  })
  const model = openai.responses(config.openaiIntentModel)
  const tools = Object.fromEntries(
    Object.entries(intentTools).map(([name, definition]) => [
      name,
      { ...definition, strict: true },
    ]),
  )

  return async (text) => {
    if (!config.openaiApiKey) throw new Error('Chave da OpenAI ausente')

    const { toolCalls } = await generateText({
      model,
      tools,
      toolChoice: 'required',
      stopWhen: stepCountIs(1),
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(config.openaiRequestTimeoutMs),
      providerOptions: {
        openai: {
          store: false,
          parallelToolCalls: false,
          reasoningEffort: 'low',
          reasoningSummary: null,
        },
      },
      system: intentInstructions,
      prompt: text,
    })
    return toolCalls
  }
}
