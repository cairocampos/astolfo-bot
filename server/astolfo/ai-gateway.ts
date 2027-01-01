import { createGateway, generateText, stepCountIs } from 'ai'
import {
  intentInstructions,
  intentTools,
  type GenerateTextReply,
  type IdentifyRequestIntent,
} from './requests'

function getProviderOptions(modelId: string, parallelToolCalls?: boolean) {
  const provider = modelId === 'openai/gpt-5-nano' ? 'azure' : 'openai'
  return {
    gateway: { only: [provider] },
    [provider]: { store: false, parallelToolCalls },
  }
}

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
      providerOptions: getProviderOptions(intentModel.modelId, false),
      system: intentInstructions,
      prompt: text,
    })
    return toolCalls
  }

  const generateTextReply: GenerateTextReply = async (requestText) => {
    const { text, finishReason } = await generateText({
      ...requestOptions(),
      model: replyModel,
      providerOptions: getProviderOptions(replyModel.modelId),
      system:
        'Você é o Astolfo. Responda em português do Brasil usando somente o pedido atual como contexto da conversa. Seja direto e, se faltar contexto para responder, peça esclarecimentos.',
      prompt: requestText,
    })
    return finishReason === 'stop' ? text.trim() || null : null
  }

  return { identifyIntent, generateTextReply }
}
