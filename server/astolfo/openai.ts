import { createOpenAI } from '@ai-sdk/openai'
import { generateText, stepCountIs } from 'ai'
import {
  intentInstructions,
  intentTools,
  type GenerateTextReply,
  type IdentifyRequestIntent,
} from './requests'

export function createOpenAIModels(
  config: ReturnType<typeof useRuntimeConfig>,
) {
  const openai = createOpenAI({
    apiKey: config.openaiApiKey,
    baseURL: config.openaiBaseUrl,
  })
  const intentModel = openai.responses(config.openaiIntentModel)
  const replyModel = openai.responses(config.openaiReplyModel)
  const tools = Object.fromEntries(
    Object.entries(intentTools).map(([name, definition]) => [
      name,
      { ...definition, strict: true },
    ]),
  )

  function requestOptions() {
    if (!config.openaiApiKey) throw new Error('Chave da OpenAI ausente')

    return {
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(config.openaiRequestTimeoutMs),
    }
  }

  const identifyIntent: IdentifyRequestIntent = async (text) => {
    const { toolCalls } = await generateText({
      ...requestOptions(),
      model: intentModel,
      tools,
      toolChoice: 'required',
      stopWhen: stepCountIs(1),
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

  const generateTextReply: GenerateTextReply = async (requestText) => {
    const { text, finishReason } = await generateText({
      ...requestOptions(),
      model: replyModel,
      providerOptions: { openai: { store: false, reasoningEffort: 'low' } },
      system:
        'Você é o Astolfo. Responda em português do Brasil usando somente o pedido atual como contexto da conversa. Seja direto e, se faltar contexto para responder, peça esclarecimentos.',
      prompt: requestText,
    })
    return finishReason === 'stop' ? text.trim() || null : null
  }

  return { identifyIntent, generateTextReply }
}
