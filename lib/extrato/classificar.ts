import type { PlanoContas, FormaPagamento } from '@/types'
import type { TipoMovimentoExtrato } from './tipos'

// =============================================================================
// SUGESTÃO DE BENEFICIÁRIO E CATEGORIA (PLANO DE CONTAS) A PARTIR DA DESCRIÇÃO
//
// As regras usam termos padronizados que os bancos brasileiros costumam usar
// nas descrições de extrato (PIX, TED, TARIFA, CARTÃO...), então tendem a
// generalizar razoavelmente entre instituições diferentes — não dependem de
// um banco específico.
// =============================================================================

// Regras que identificam a forma de pagamento a partir do rótulo que o banco
// coloca na frente do nome do beneficiário — o fraseado varia bastante entre
// bancos (ex: Bradesco "PIX RECEBIDO"/"PIX ENVIADO" + "REM:"/"DES:" numa linha
// concatenada; Sicredi "RECEBIMENTO PIX -"/"CARTAO DEBITO -"; Nubank "Compra no
// débito"/"Transferência recebida pelo Pix"), baseado em extratos reais de
// exemplo. As regras de CRÉDITO e BOLETO são especulativas — nenhum dos
// extratos de exemplo disponíveis tinha um caso real desses dois; na pior
// hipótese elas simplesmente não casam e a forma de pagamento fica em branco.
const REGRAS_FORMA_PAGAMENTO: { regex: RegExp; forma: FormaPagamento }[] = [
  { regex: /pix\s+recebido\s+rem:?\s*/i, forma: 'PIX' },
  { regex: /pix\s+enviado\s+des:?\s*/i, forma: 'PIX' },
  { regex: /pix\s+qr\s+code\s+din[aâ]mico\s*(?:rem|des):?\s*/i, forma: 'PIX' },
  { regex: /transfer[êe]ncia\s+(?:recebida|enviada)\s+pelo\s+pix\s*/i, forma: 'PIX' },
  { regex: /(?:recebimento|pagamento)\s+pix\s*-\s*/i, forma: 'PIX' },
  { regex: /compra\s+no\s+d[ée]bito\s*/i, forma: 'DEBITO' },
  { regex: /cart[aã]o\s+d[ée]bito\s*-\s*/i, forma: 'DEBITO' },
  { regex: /compra\s+no\s+cr[ée]dito\s*/i, forma: 'CREDITO' },
  { regex: /cart[aã]o\s+cr[ée]dito\s*-\s*/i, forma: 'CREDITO' },
  { regex: /pagamento\s+de\s+boleto\s*-?\s*/i, forma: 'BOLETO' },
  { regex: /^boleto\s*-?\s*/i, forma: 'BOLETO' },
]

// Prefixos que também não fazem parte do nome do beneficiário, mas não
// correspondem a nenhuma das 5 formas de pagamento do sistema (TED, DOC e
// transferência genérica podem ser qualquer meio; tarifas e pedágio não são
// "pagos" a um beneficiário no mesmo sentido) — continuam só sendo removidos
// do texto, sem sugerir forma de pagamento.
const PREFIXOS_SEM_FORMA = [
  /^transfer[êe]ncia\s*-\s*/i,
  /^ted\s*-\s*/i,
  /^doc\s*-\s*/i,
  /^passagem\s+ped[aá]gio\s*-\s*/i,
  /^compra\s*-\s*/i,
]

export function extrairFormaEBeneficiario(descricao: string): { formaPagamento: FormaPagamento | null; beneficiario: string | null } {
  let texto = descricao
  let formaPagamento: FormaPagamento | null = null

  for (const { regex, forma } of REGRAS_FORMA_PAGAMENTO) {
    if (regex.test(texto)) {
      texto = texto.replace(regex, '')
      formaPagamento = forma
      break
    }
  }

  for (const re of PREFIXOS_SEM_FORMA) texto = texto.replace(re, '')
  texto = texto.replace(/^\d{10,14}\s+/, '') // CPF/CNPJ solto no início
  texto = texto.replace(/\s*-\s*BR$/i, '')
  texto = texto.trim()

  return { formaPagamento, beneficiario: texto.length > 0 ? texto : null }
}

type RegraCategoria = { palavras: string[]; categorias: string[] }

const REGRAS_ENTRADA: RegraCategoria[] = [
  { palavras: ['pix'], categorias: ['pix', 'recebiment', 'venda', 'honorario'] },
  { palavras: ['ted', 'doc', 'transfer'], categorias: ['transfer', 'recebiment'] },
  { palavras: ['integraliza', 'capital'], categorias: ['capital', 'socio'] },
]

const REGRAS_SAIDA: RegraCategoria[] = [
  { palavras: ['cartao debito', 'cartao credito', 'compra'], categorias: ['cart', 'aliment', 'combust', 'despesa'] },
  { palavras: ['pix'], categorias: ['pix', 'pagamento', 'fornecedor'] },
  { palavras: ['ted', 'doc', 'transfer'], categorias: ['transfer'] },
  { palavras: ['tarifa'], categorias: ['tarifa', 'banc'] },
  { palavras: ['pedagio'], categorias: ['pedagio', 'transporte', 'viagem'] },
  { palavras: ['integraliza', 'capital'], categorias: ['capital', 'socio'] },
]

export function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export function sugerirPlanoContas(
  descricao: string,
  tipoMovimento: TipoMovimentoExtrato,
  planosContas: PlanoContas[]
): string | null {
  const tipoLancamento = tipoMovimento === 'ENTRADA' ? 'RECEITA' : 'DESPESA'
  const disponiveis = planosContas.filter(p => p.ativo && p.tipo === tipoLancamento)
  if (disponiveis.length === 0) return null

  const descNorm = normalizar(descricao)
  const regras = tipoMovimento === 'ENTRADA' ? REGRAS_ENTRADA : REGRAS_SAIDA

  for (const regra of regras) {
    if (!regra.palavras.some(p => descNorm.includes(p))) continue
    const encontrada = disponiveis.find(p => regra.categorias.some(c => normalizar(p.nome).includes(c)))
    if (encontrada) return encontrada.id
  }
  return null
}
