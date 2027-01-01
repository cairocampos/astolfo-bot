import { createGateway, generateText, stepCountIs } from 'ai'
import {
  intentInstructions,
  intentTools,
  type GenerateTextReply,
  type IdentifyRequestIntent,
} from './requests'

export function createGatewayModels(
  config: ReturnType<typeof useRuntimeConfig>,
) {
  const gateway = createGateway({
    baseURL: config.aiGatewayBaseUrl || undefined,
  })
  const intentModel = gateway(config.aiIntentModel)
  const replyModel = gateway(config.aiReplyModel)
  const tools = Object.fromEntries(
    Object.entries(intentTools).map(([name, definition]) => [
      name,
      { ...definition, strict: true },
    ]),
  )
  const providerOptions = {
    gateway: { only: ['openai'] },
    openai: { store: false },
  }

  function requestOptions() {
    return {
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(config.aiRequestTimeoutMs),
      reasoning: 'low' as const,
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
        ...providerOptions,
        openai: { ...providerOptions.openai, parallelToolCalls: false },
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
      providerOptions,
      system:
        'Você é o Astolfo. Responda em português do Brasil usando somente o pedido atual como contexto da conversa. Seja direto e, se faltar contexto para responder, peça esclarecimentos.',
      prompt: requestText,
    })
    return finishReason === 'stop' ? text.trim() || null : null
  }

  return { identifyIntent, generateTextReply }
}
