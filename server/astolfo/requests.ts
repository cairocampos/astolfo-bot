import { z } from 'zod'
import { cepDecision, createCepLookup } from './cep'

const guidanceDecision = {
  description:
    'Orienta quando há vários pedidos independentes ou quando o pedido está fora do escopo ou não está claro.',
  inputSchema: z.strictObject({
    motivo: z.enum(['varios_pedidos', 'fora_do_escopo', 'sem_pedido_claro']),
  }),
}

export const requestDecisions = {
  consultar_cep: cepDecision,
  orientar_pedido: guidanceDecision,
}

export const intentInstructions = [
  'Identifique a Intenção do Pedido ao Astolfo usando somente a mensagem atual. Retorne uma chamada de ferramenta com os dados da mensagem, sem inventar valores.',
  'Para vários pedidos independentes, use orientar_pedido com varios_pedidos, mesmo se um deles estiver fora do escopo. Buscar vários CEPs para um único logradouro é um só pedido.',
  'Para um pedido de CEP incompleto, use consultar_cep e indique a direção quando souber. Para perguntas gerais e outras capacidades ainda indisponíveis, use orientar_pedido com fora_do_escopo. Se não houver um pedido claro, use sem_pedido_claro.',
].join('\n')

export type DecideRequest = (text: string) => Promise<
  readonly {
    toolName: string
    input: unknown
  }[]
>

const help = [
  'Oi! Marque o Astolfo e escreva o que você quer pedir. Por exemplo:',
  '• Consulta de CEP — Qual é o endereço do CEP 01001-000?',
  '• Resposta de texto — Por que o céu é azul?',
].join('\n')

const guidance = {
  varios_pedidos:
    'Escolha um pedido por mensagem e marque o Astolfo de novo para eu atender.',
  fora_do_escopo:
    'Já posso ajudar com Consulta de CEP. A Resposta de texto para perguntas gerais será habilitada na próxima etapa do piloto.',
  sem_pedido_claro: help,
}

export function createRequestResponder(
  decide: DecideRequest,
  baseUrl: string,
  timeoutMs: number,
) {
  const lookupCep = createCepLookup(baseUrl, timeoutMs)

  return async (
    text: string,
  ): Promise<{ text?: string; toolName?: string }> => {
    // Pedidos pendentes anteriores guardavam a menção em request_text.
    if (/^(?:@\d+(?:\s+|$))*$/.test(text.trim())) return { text: help }

    const calls = await decide(text).catch(() => [])
    if (calls.length > 1) return { text: guidance.varios_pedidos }

    const [call] = calls
    if (call?.toolName === 'orientar_pedido') {
      const input = guidanceDecision.inputSchema.safeParse(call.input)
      return input.success ? { text: guidance[input.data.motivo] } : {}
    }
    if (call?.toolName !== 'consultar_cep') return {}

    const input = cepDecision.inputSchema.safeParse(call.input)
    const reply = input.success
      ? await lookupCep(input.data).catch(() => undefined)
      : undefined
    return { text: reply, toolName: call.toolName }
  }
}
