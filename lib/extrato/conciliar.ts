import type { TransacaoExtrato } from './tipos'
import { normalizar } from './classificar'

// =============================================================================
// CONCILIAÇÃO — casa cada transação do extrato com um lançamento PENDENTE já
// cadastrado (nome semelhante OU valor semelhante — qualquer um dos dois já é
// motivo pra sugerir) e detecta possíveis reimportações da mesma transação
// (evita duplicar lançamentos ao reimportar o mesmo extrato).
// =============================================================================

export type LancamentoPendenteMinimo = {
  id: string
  tipo: 'RECEITA' | 'DESPESA'
  valor: number
  dt_vencimento: Date | string
  descricao: string
  beneficiario: string | null
}

export type MovimentacaoMinima = {
  tipo: 'ENTRADA' | 'SAIDA' | 'AJUSTE_INICIAL'
  valor: number
  dt_movimento: Date | string
}

const TOLERANCIA_DIAS_DUPLICATA = 1
const TOLERANCIA_VALOR = 0.01
const LIMIAR_TOKENS = 0.5
const LIMIAR_LEVENSHTEIN = 0.72
const LIMITE_SUGESTOES = 5

const STOPWORDS = new Set([
  'pix', 'ted', 'doc', 'cartao', 'credito', 'debito', 'pagamento', 'pagto',
  'recebimento', 'transferencia', 'compra', 'deposito', 'boleto', 'conta',
  'ltda', 'me', 'eireli', 'epp', 'sa', 'br', 'de', 'da', 'do', 'das', 'dos', 'para',
])

function tokenizar(s: string): string[] {
  return normalizar(s)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 3 && !STOPWORDS.has(t))
}

function similaridadeTokens(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const setB = new Set(b)
  const comuns = a.filter(t => setB.has(t)).length
  return comuns / Math.min(a.length, b.length)
}

function distanciaLevenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  let linhaAnterior = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const linhaAtual = [i]
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1
      linhaAtual[j] = Math.min(
        linhaAnterior[j] + 1,      // remoção
        linhaAtual[j - 1] + 1,     // inserção
        linhaAnterior[j - 1] + custo // substituição
      )
    }
    linhaAnterior = linhaAtual
  }
  return linhaAnterior[b.length]
}

function similaridadeLevenshtein(a: string, b: string): number {
  const na = normalizar(a).trim()
  const nb = normalizar(b).trim()
  const maxLen = Math.max(na.length, nb.length)
  if (maxLen === 0) return 0
  return 1 - distanciaLevenshtein(na, nb) / maxLen
}

type Score = { lancamento: LancamentoPendenteMinimo; score: number }

function calcularScore(
  transacao: TransacaoExtrato,
  beneficiarioExtraido: string | null,
  tokensTransacao: string[],
  pendente: LancamentoPendenteMinimo
): number | null {
  const valorSemelhante = Math.abs(pendente.valor - transacao.valor) <= TOLERANCIA_VALOR

  const textoPendente = `${pendente.descricao} ${pendente.beneficiario ?? ''}`
  const scoreTokens = similaridadeTokens(tokensTransacao, tokenizar(textoPendente))
  const scoreLevDescricao = similaridadeLevenshtein(transacao.descricao, textoPendente)
  const scoreLevBeneficiario = beneficiarioExtraido ? similaridadeLevenshtein(beneficiarioExtraido, textoPendente) : 0
  const scoreLev = Math.max(scoreLevDescricao, scoreLevBeneficiario)

  const nomeSemelhante = scoreTokens >= LIMIAR_TOKENS || scoreLev >= LIMIAR_LEVENSHTEIN
  if (!valorSemelhante && !nomeSemelhante) return null

  const scoreTexto = Math.max(scoreTokens, scoreLev >= LIMIAR_LEVENSHTEIN ? scoreLev : 0)
  const diffDias = Math.abs((new Date(pendente.dt_vencimento).getTime() - transacao.data.getTime()) / 86400000)
  const penalidadeData = Math.min(diffDias, 60) * 0.002 // só desempate, não é mais filtro obrigatório

  return scoreTexto * 0.65 + (valorSemelhante ? 0.35 : 0) - penalidadeData
}

export function encontrarCandidatosConciliacao(
  transacao: TransacaoExtrato,
  beneficiarioExtraido: string | null,
  pendentes: LancamentoPendenteMinimo[],
  jaUsados: Set<string>
): LancamentoPendenteMinimo[] {
  const tipoEsperado = transacao.tipo === 'ENTRADA' ? 'RECEITA' : 'DESPESA'
  const tokensTransacao = tokenizar(`${transacao.descricao} ${beneficiarioExtraido ?? ''}`)

  const pontuados: Score[] = []
  for (const l of pendentes) {
    if (jaUsados.has(l.id) || l.tipo !== tipoEsperado) continue
    const score = calcularScore(transacao, beneficiarioExtraido, tokensTransacao, l)
    if (score !== null) pontuados.push({ lancamento: l, score })
  }

  return pontuados
    .sort((a, b) => b.score - a.score)
    .slice(0, LIMITE_SUGESTOES)
    .map(p => p.lancamento)
}

export function pareceDuplicata(transacao: TransacaoExtrato, movimentacoesExistentes: MovimentacaoMinima[]): boolean {
  return movimentacoesExistentes.some(m => {
    const mesmoTipo = m.tipo === transacao.tipo
    const mesmoValor = Math.abs(m.valor - transacao.valor) <= TOLERANCIA_VALOR
    const diffDias = Math.abs((new Date(m.dt_movimento).getTime() - transacao.data.getTime()) / 86400000)
    return mesmoTipo && mesmoValor && diffDias <= TOLERANCIA_DIAS_DUPLICATA
  })
}
