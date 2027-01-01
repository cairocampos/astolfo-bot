import { z } from 'zod'
import { cepTool, createCepLookup } from './cep'

const guidanceTool = {
  description:
    'Orienta quando há vários pedidos independentes ou quando o pedido está fora do escopo ou não está claro.',
  inputSchema: z.strictObject({
    motivo: z.enum(['varios_pedidos', 'fora_do_escopo', 'sem_pedido_claro']),
  }),
}

const textReplyTool = {
  description:
    'Responde a uma pergunta geral ou a um pedido de conteúdo em texto usando a mensagem atual.',
  inputSchema: z.strictObject({}),
}

export const intentTools = {
  consultar_cep: cepTool,
  responder_texto: textReplyTool,
  orientar_pedido: guidanceTool,
}

export const intentInstructions = [
  'Identifique a Intenção do Pedido ao Astolfo usando somente a mensagem atual. Retorne uma chamada de ferramenta com os dados da mensagem, sem inventar valores.',
  'Para vários pedidos independentes, use orientar_pedido com varios_pedidos, mesmo se um deles estiver fora do escopo. Buscar vários CEPs para um único logradouro é um só pedido.',
  'Para um pedido de CEP incompleto, use consultar_cep e indique a direção quando souber. Para perguntas gerais e pedidos que podem ser atendidos com texto, use responder_texto sem argumentos.',
  'Para capacidades indisponíveis, como criar figurinhas ou enviar imagens, use orientar_pedido com fora_do_escopo. Se não houver um pedido claro, use sem_pedido_claro.',
].join('\n')

export type IdentifyRequestIntent = (text: string) => Promise<
  readonly {
    toolName: string
    input: unknown
  }[]
>

export type GenerateTextReply = (text: string) => Promise<string | null>

const help = [
  'Oi! Marque o Astolfo e escreva o que você quer pedir. Por exemplo:',
  '• Consulta de CEP — Qual é o endereço do CEP 01001-000?',
  '• Resposta de texto — Por que o céu é azul?',
].join('\n')

const guidance = {
  varios_pedidos:
    'Escolha um pedido por mensagem e marque o Astolfo de novo para eu atender.',
  fora_do_escopo:
    'Posso ajudar com Consulta de CEP e Resposta de texto para perguntas gerais.',
  sem_pedido_claro: help,
}

interface RequestReply {
  text: string | null
  toolName: string | null
}

export function createRequestResponder(
  identifyIntent: IdentifyRequestIntent,
  generateTextReply: GenerateTextReply,
  baseUrl: string,
  timeoutMs: number,
) {
  const lookupCep = createCepLookup(baseUrl, timeoutMs)
  const failed: RequestReply = { text: null, toolName: null }

  return async (text: string): Promise<RequestReply> => {
    // Pedidos pendentes do fluxo anterior ainda podem conter a menção numérica.
    const textWithoutTags = text.replace(
      /(?<![\p{L}\p{N}_])@\d+(?![\p{L}\p{N}_])/gu,
      '',
    )
    if (!/[\p{L}\p{N}]/u.test(textWithoutTags)) {
      return { text: help, toolName: null }
    }

    const calls = await identifyIntent(text).catch(() => [])
    if (calls.length > 1) {
      return { text: guidance.varios_pedidos, toolName: null }
    }

    const [call] = calls
    if (call?.toolName === 'orientar_pedido') {
      const input = guidanceTool.inputSchema.safeParse(call.input)
      return input.success
        ? { text: guidance[input.data.motivo], toolName: null }
        : failed
    }
    if (call?.toolName === 'responder_texto') {
      const input = textReplyTool.inputSchema.safeParse(call.input)
      const reply = input.success
        ? await generateTextReply(text).catch(() => null)
        : null
      return { text: reply, toolName: call.toolName }
    }
    if (call?.toolName !== 'consultar_cep') return failed

    const input = cepTool.inputSchema.safeParse(call.input)
    const reply = input.success
      ? await lookupCep(input.data).catch(() => null)
      : null
    return { text: reply, toolName: call.toolName }
  }
}
