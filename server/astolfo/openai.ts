import { createOpenAI } from '@ai-sdk/openai'
import { generateText, stepCountIs } from 'ai'
import {
  intentInstructions,
  requestDecisions,
  type DecideRequest,
} from './requests'

export function createOpenAIDecider(
  config: ReturnType<typeof useRuntimeConfig>,
): DecideRequest {
  const openai = createOpenAI({
    apiKey: config.openaiApiKey,
    baseURL: config.openaiBaseUrl,
  })
  const model = openai.responses(config.openaiIntentModel)
  const tools = Object.fromEntries(
    Object.entries(requestDecisions).map(([name, decision]) => [
      name,
      { ...decision, strict: true },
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
        },
      },
      system: intentInstructions,
      prompt: text,
    })
    return toolCalls
  }
}
