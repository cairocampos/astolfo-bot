import { z } from 'zod'

export const cepTool = {
  description:
    'Consulta um endereço pelo número de CEP (por_cep) ou busca CEPs por UF, cidade e logradouro (por_endereco). Use indefinido se a direção da consulta estiver ambígua. Copie os dados informados, inclusive os inválidos. Use null nos campos ausentes, preserve zeros à esquerda e converta nomes explícitos de estados brasileiros para a sigla da UF.',
  inputSchema: z.strictObject({
    tipo: z.enum(['por_cep', 'por_endereco', 'indefinido']),
    cep: z.string().nullable(),
    uf: z.string().nullable(),
    cidade: z.string().nullable(),
    logradouro: z.string().nullable(),
  }),
}

const postalCode = /^\d{5}-?\d{3}$/
const states = new Set(
  'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(
    ' ',
  ),
)
const address = z.object({
  cep: z.string().regex(postalCode),
  logradouro: z.string(),
  complemento: z.string(),
  bairro: z.string(),
  localidade: z.string().trim().min(1),
  uf: z.string().refine((uf) => states.has(uf)),
})
const addresses = z.array(address)
const unknownCep = z.object({
  erro: z.union([z.literal('true'), z.literal(true)]),
})

function formatAddress(result: z.infer<typeof address>) {
  return [
    [result.logradouro, result.complemento, result.bairro]
      .filter(Boolean)
      .join(', '),
    `${result.localidade}/${result.uf}`,
    `CEP ${result.cep}`,
  ]
    .filter(Boolean)
    .join(' — ')
}

export function createCepLookup(baseUrl: string, timeoutMs: number) {
  async function lookup(...segments: string[]): Promise<unknown> {
    const path = segments.map(encodeURIComponent).join('/')
    const response = await fetch(new URL(`/ws/${path}/json/`, baseUrl), {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('Falha na consulta ao ViaCEP')
    }

    return response.json()
  }

  return async (input: z.infer<typeof cepTool.inputSchema>) => {
    if (input.tipo === 'indefinido') {
      return 'Informe um CEP de 8 dígitos para encontrar o endereço ou envie UF, cidade e logradouro para buscar CEPs.'
    }

    if (input.tipo === 'por_cep') {
      const cep = input.cep?.trim() ?? ''
      if (!postalCode.test(cep)) {
        return 'Informe um CEP de 8 dígitos, como 01001-000.'
      }
      const data = await lookup(cep.replace('-', ''))
      if (unknownCep.safeParse(data).success) {
        return `Não encontrei um endereço para o CEP ${cep}. Confira os dígitos e tente novamente.`
      }
      return formatAddress(address.parse(data))
    }

    const uf = input.uf?.trim().toUpperCase() ?? ''
    const city = input.cidade?.trim() ?? ''
    const street = input.logradouro?.trim() ?? ''
    const invalid = []
    if (!states.has(uf)) invalid.push('• UF (sigla válida, como SP)')
    if ([...city].length < 3) invalid.push('• cidade (ao menos 3 caracteres)')
    if ([...street].length < 3)
      invalid.push('• logradouro (ao menos 3 caracteres)')
    if (invalid.length)
      return `Confira estes dados antes de enviar o pedido de novo.\n${invalid.join('\n')}`

    const results = addresses.parse(await lookup(uf, city, street))
    if (results.length === 0) {
      return 'Não encontrei CEPs para esse endereço. Confira a UF, a cidade e o logradouro.'
    }
    return results.map(formatAddress).join('\n')
  }
}
