'use client'

import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import { toast } from 'sonner'
import { Plus, CheckCircle, XCircle, Trash2, Search, ChevronDown, ChevronLeft, ChevronRight, FileDown, Loader2 } from 'lucide-react'
import { pagarLancamento, cancelarLancamento, excluirLancamento, excluirEAvancarRecorrencia, excluirGrupoParcelas, excluirParcelasAPartirDesta, getLancamentosFinanceiros } from '@/app/actions'
import ModalLancamento from '@/components/financeiro/ModalLancamento'
import ModalPreviewPdf from '@/components/ModalPreviewPdf'
import type { LancamentoComRelacoes, PlanoContas, TipoLancamento, StatusLancamento, Banco } from '@/types'

interface Props {
  lancamentos: LancamentoComRelacoes[]
  planoContas: PlanoContas[]
  tipo: TipoLancamento
  bancos?: Banco[]
  controleBancosAtivo?: boolean
}

const STATUS_LABEL: Record<StatusLancamento, string> = {
  PENDENTE: 'Pendente',
  PAGO: 'Pago',
  CANCELADO: 'Cancelado',
}

const STATUS_COR: Record<StatusLancamento, string> = {
  PENDENTE: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20',
  PAGO: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  CANCELADO: 'bg-gray-500/10 text-gray-400 border-gray-500/20',
}

const FORMA_PAGAMENTO_LABEL: Record<string, string> = {
  DEBITO: 'Débito',
  CREDITO: 'Crédito',
  PIX: 'Pix',
  DINHEIRO: 'Dinheiro',
  BOLETO: 'Boleto',
}

const MESES_ABREV = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

function SeletorMes({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [aberto, setAberto] = useState(false)
  const [ano, setAno] = useState(() => value === 'TODOS' ? new Date().getFullYear() : Number(value.split('-')[0]))
  const [valorAnterior, setValorAnterior] = useState(value)
  const ref = useRef<HTMLDivElement>(null)

  if (value !== valorAnterior) {
    setValorAnterior(value)
    if (value !== 'TODOS') setAno(Number(value.split('-')[0]))
  }

  useEffect(() => {
    function fechar(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('mousedown', fechar)
    return () => document.removeEventListener('mousedown', fechar)
  }, [])

  const label = value === 'TODOS'
    ? 'Todos os meses'
    : new Date(Number(value.split('-')[0]), Number(value.split('-')[1]) - 1, 1)
        .toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setAberto(v => !v)}
        className="bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover capitalize flex items-center gap-2 whitespace-nowrap"
      >
        {label}
        <ChevronDown size={14} className="text-gray-400 flex-shrink-0" />
      </button>

      {aberto && (
        <div className="absolute top-full mt-1 left-0 z-50 bg-surface border border-border rounded-xl shadow-2xl p-3 w-56">
          <div className="flex items-center justify-between mb-2">
            <button onClick={() => setAno(a => a - 1)} className="p-1 text-gray-400 hover:text-foreground transition-colors rounded">
              <ChevronLeft size={15} />
            </button>
            <span className="text-sm font-semibold">{ano}</span>
            <button onClick={() => setAno(a => a + 1)} className="p-1 text-gray-400 hover:text-foreground transition-colors rounded">
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-1">
            {MESES_ABREV.map((m, i) => {
              const val = `${ano}-${String(i + 1).padStart(2, '0')}`
              const ativo = value === val
              return (
                <button
                  key={m}
                  onClick={() => { onChange(val); setAberto(false) }}
                  className={`py-2 rounded-lg text-xs font-medium transition-colors ${ativo ? 'bg-primary text-white' : 'text-gray-300 hover:bg-surface-highlight'}`}
                >
                  {m}
                </button>
              )
            })}
          </div>

          <button
            onClick={() => { onChange('TODOS'); setAberto(false) }}
            className={`mt-2 w-full py-1.5 rounded-lg text-xs transition-colors ${value === 'TODOS' ? 'bg-primary text-white' : 'text-gray-400 hover:text-foreground hover:bg-surface-highlight'}`}
          >
            Todos os meses
          </button>
        </div>
      )}
    </div>
  )
}

function formatarMoeda(valor: number) {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatarData(data: Date | string) {
  const d = new Date(data)
  return d.toLocaleDateString('pt-BR', { timeZone: 'UTC' })
}


export default function LancamentosView({ lancamentos: inicial, planoContas, tipo, bancos = [], controleBancosAtivo = false }: Props) {
  const [lancamentos, setLancamentos] = useState(inicial)
  const [showModal, setShowModal] = useState(false)
  const [editando, setEditando] = useState<LancamentoComRelacoes | null>(null)
  const [modalPagar, setModalPagar] = useState<string | null>(null)
  const [dtPagamento, setDtPagamento] = useState(new Date().toISOString().split('T')[0])
  const [pagando, setPagando] = useState(false)
  const [modalExcluirRecorrente, setModalExcluirRecorrente] = useState<string | null>(null)
  const [modalExcluirGrupo, setModalExcluirGrupo] = useState<LancamentoComRelacoes | null>(null)
  const [busca, setBusca] = useState('')
  const [filtroStatus, setFiltroStatus] = useState<StatusLancamento | 'TODOS'>('TODOS')
  const [filtroCategoria, setFiltroCategoria] = useState<string>('TODAS')
  const [filtroMes, setFiltroMes] = useState<string>(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })
  const [modoData, setModoData] = useState<'MES' | 'PERIODO'>('MES')
  const [filtroDataInicio, setFiltroDataInicio] = useState<string>('')
  const [filtroDataFim, setFiltroDataFim] = useState<string>('')
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null)

  const montado = useRef(false)
  const [carregando, setCarregando] = useState(false)

  const recarregarLancamentos = useCallback(async () => {
    // No modo Período, sem as duas datas escolhidas ainda não há um recorte válido —
    // evita buscar TODOS os lançamentos (sem filtro de data nenhum) só por ter trocado de aba.
    if (modoData === 'PERIODO' && (!filtroDataInicio || !filtroDataFim)) return

    setCarregando(true)
    try {
      let dataInicio: string | undefined
      let dataFim: string | undefined
      if (modoData === 'PERIODO') {
        dataInicio = filtroDataInicio
        dataFim = filtroDataFim
      } else if (filtroMes !== 'TODOS') {
        const [ano, mes] = filtroMes.split('-')
        dataInicio = `${ano}-${mes}-01`
        const ultimo = new Date(Number(ano), Number(mes), 0)
        dataFim = `${ano}-${mes}-${String(ultimo.getDate()).padStart(2, '0')}`
      }
      const atualizados = await getLancamentosFinanceiros(tipo, {
        dataInicio,
        dataFim,
        status: filtroStatus,
        plano_contas_id: filtroCategoria,
      })
      setLancamentos(atualizados as never)
    } catch {
      toast.error('Erro ao carregar lançamentos.')
    } finally {
      setCarregando(false)
    }
  }, [tipo, modoData, filtroMes, filtroDataInicio, filtroDataFim, filtroStatus, filtroCategoria])

  useEffect(() => {
    if (!montado.current) { montado.current = true; return }
    recarregarLancamentos()
  }, [recarregarLancamentos])


  const lancamentosFiltrados = useMemo(() => {
    if (busca === '') return lancamentos
    const q = busca.toLowerCase()
    return lancamentos.filter(l =>
      l.descricao.toLowerCase().includes(q) || (l.beneficiario ?? '').toLowerCase().includes(q)
    )
  }, [lancamentos, busca])

  const somaParciais = (l: LancamentoComRelacoes) => (l.parciais ?? []).reduce((s, p) => s + Number(p.valor), 0)
  // Pendente = saldo restante (valor - parciais já pagos). Sem parcial, é o valor cheio.
  const totalPendente = lancamentos
    .filter(l => l.status === 'PENDENTE')
    .reduce((s, l) => s + Math.max(0, Number(l.valor) - somaParciais(l)), 0)
  // Pago/Recebido = lançamentos quitados + a parte já paga dos parciais em aberto.
  const totalPago = lancamentos.filter(l => l.status === 'PAGO').reduce((s, l) => s + Number(l.valor), 0)
    + lancamentos.filter(l => l.status === 'PENDENTE').reduce((s, l) => s + somaParciais(l), 0)

  async function handlePagar() {
    if (!modalPagar || pagando) return
    setPagando(true)
    try {
      const isRecorrente = lancamentos.find(l => l.id === modalPagar)?.recorrencia !== 'NAO'
      const resultado = await pagarLancamento(modalPagar, dtPagamento)
      if (!resultado.success) { toast.error(resultado.error); return }
      toast.success(isRecorrente ? 'Pago. Próximo lançamento criado.' : 'Lançamento marcado como pago.')
      if (isRecorrente) {
        await recarregarLancamentos()
      } else {
        setLancamentos(prev => prev.map(l => l.id === modalPagar ? { ...l, status: 'PAGO', dt_pagamento: dtPagamento } : l))
      }
      setModalPagar(null)
    } catch {
      toast.error('Erro ao confirmar pagamento.')
    } finally {
      setPagando(false)
    }
  }

  async function handleCancelar(id: string) {
    if (!confirm('Cancelar este lançamento?')) return
    const resultado = await cancelarLancamento(id)
    if (!resultado.success) { toast.error(resultado.error); return }
    toast.success('Lançamento cancelado.')
    setLancamentos(prev => prev.map(l => l.id === id ? { ...l, status: 'CANCELADO' } : l))
  }

  async function handleExcluir(id: string) {
    const lancamento = lancamentos.find(l => l.id === id)
    if (!lancamento) return
    if (lancamento.grupo_parcela_id) {
      setModalExcluirGrupo(lancamento)
      return
    }
    if (lancamento.recorrencia !== 'NAO') {
      setModalExcluirRecorrente(id)
      return
    }
    if (!confirm('Excluir este lançamento permanentemente?')) return
    const resultado = await excluirLancamento(id)
    if (!resultado.success) { toast.error(resultado.error); return }
    toast.success('Lançamento excluído.')
    setLancamentos(prev => prev.filter(l => l.id !== id))
  }

  async function handleExcluirSoParcela(id: string) {
    const resultado = await excluirLancamento(id)
    if (!resultado.success) { toast.error(resultado.error); return }
    toast.success('Parcela excluída.')
    setLancamentos(prev => prev.filter(l => l.id !== id))
    setModalExcluirGrupo(null)
  }

  async function handleExcluirGrupoParcelas(grupo_parcela_id: string) {
    const resultado = await excluirGrupoParcelas(grupo_parcela_id)
    if (!resultado.success) { toast.error(resultado.error); return }
    toast.success('Todas as parcelas do grupo foram excluídas.')
    setLancamentos(prev => prev.filter(l => l.grupo_parcela_id !== grupo_parcela_id))
    setModalExcluirGrupo(null)
  }

  async function handleExcluirAPartirDesta(lancamento: LancamentoComRelacoes) {
    const resultado = await excluirParcelasAPartirDesta(lancamento.id)
    if (!resultado.success) { toast.error(resultado.error); return }
    toast.success('Parcelas excluídas a partir desta.')
    await recarregarLancamentos()
    setModalExcluirGrupo(null)
  }

  async function handleExcluirSomenteEste(id: string) {
    const resultado = await excluirLancamento(id)
    if (!resultado.success) { toast.error(resultado.error); return }
    toast.success('Lançamento excluído. Recorrência encerrada.')
    setLancamentos(prev => prev.filter(l => l.id !== id))
    setModalExcluirRecorrente(null)
  }

  async function handleExcluirEAvancar(id: string) {
    const resultado = await excluirEAvancarRecorrencia(id)
    if (!resultado.success) { toast.error(resultado.error); return }
    toast.success('Lançamento excluído. Próximo gerado.')
    await recarregarLancamentos()
    setModalExcluirRecorrente(null)
  }

  const corPrincipal = tipo === 'DESPESA' ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'
  const hoje = new Date().toISOString().split('T')[0]

  function isVencido(l: LancamentoComRelacoes) {
    if (l.status !== 'PENDENTE') return false
    return new Date(l.dt_vencimento) < new Date(hoje)
  }

  const labelPeriodo = modoData === 'PERIODO'
    ? (filtroDataInicio && filtroDataFim ? `${formatarData(filtroDataInicio)} até ${formatarData(filtroDataFim)}` : 'Todos os períodos')
    : filtroMes === 'TODOS'
      ? 'Todos os meses'
      : new Date(Number(filtroMes.split('-')[0]), Number(filtroMes.split('-')[1]) - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })

  async function handleExportarPdf() {
    if (lancamentosFiltrados.length === 0) {
      toast.error('Não há lançamentos para exportar com os filtros atuais.')
      return
    }
    const { gerarPdfLancamentos } = await import('@/lib/pdf-lancamentos')
    const blob = gerarPdfLancamentos({ lancamentos: lancamentosFiltrados, tipo, labelPeriodo })
    setPdfBlob(blob)
  }

  return (
    <div className="space-y-4">
      {/* Cards resumo */}
      <div className="grid grid-cols-2 gap-4">
        <div className="bg-surface border border-border rounded-xl p-4">
          <p className="text-xs text-gray-500 uppercase tracking-wider">Pendente</p>
          <p className="text-2xl font-bold text-yellow-400 mt-1">{formatarMoeda(totalPendente)}</p>
        </div>
        <div className="bg-surface border border-border rounded-xl p-4">
          <p className="text-xs text-gray-500 uppercase tracking-wider">{tipo === 'DESPESA' ? 'Pago' : 'Recebido'}</p>
          <p className={`text-2xl font-bold mt-1 ${tipo === 'DESPESA' ? 'text-red-400' : 'text-emerald-400'}`}>{formatarMoeda(totalPago)}</p>
        </div>
      </div>

      {/* Barra de ações */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={busca}
            onChange={e => setBusca(e.target.value)}
            placeholder="Buscar por descrição ou beneficiário..."
            className="w-full bg-surface border border-border rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover"
          />
        </div>
        <select
          value={filtroCategoria}
          onChange={e => setFiltroCategoria(e.target.value)}
          className="bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover flex-shrink-0"
        >
          <option value="TODAS">Todas as categorias</option>
          {planoContas.map(c => (
            <option key={c.id} value={c.id}>{c.nome}</option>
          ))}
        </select>
        <div className="relative inline-flex flex-shrink-0 bg-surface border border-border rounded-lg p-1">
          <div
            className={`absolute top-1 left-1 h-[calc(100%-0.5rem)] w-24 rounded-md bg-primary transition-transform duration-200 ease-out ${modoData === 'PERIODO' ? 'translate-x-24' : 'translate-x-0'}`}
          />
          <button
            onClick={() => setModoData('MES')}
            className={`relative z-10 w-24 py-1.5 rounded-md text-sm font-medium transition-colors ${modoData === 'MES' ? 'text-white' : 'text-gray-400 hover:text-foreground'}`}
          >
            Por mês
          </button>
          <button
            onClick={() => setModoData('PERIODO')}
            className={`relative z-10 w-24 py-1.5 rounded-md text-sm font-medium transition-colors ${modoData === 'PERIODO' ? 'text-white' : 'text-gray-400 hover:text-foreground'}`}
          >
            Por período
          </button>
        </div>
        {modoData === 'MES' ? (
          <SeletorMes value={filtroMes} onChange={setFiltroMes} />
        ) : (
          <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
            <input
              type="date"
              value={filtroDataInicio}
              onChange={e => setFiltroDataInicio(e.target.value)}
              className="bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover"
            />
            <span className="text-gray-400 text-sm">até</span>
            <input
              type="date"
              value={filtroDataFim}
              onChange={e => setFiltroDataFim(e.target.value)}
              className="bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover"
            />
          </div>
        )}
        <select
          value={filtroStatus}
          onChange={e => setFiltroStatus(e.target.value as StatusLancamento | 'TODOS')}
          className="bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover flex-shrink-0"
        >
          <option value="TODOS">Todos</option>
          <option value="PENDENTE">Pendente</option>
          <option value="PAGO">{tipo === 'DESPESA' ? 'Pago' : 'Recebido'}</option>
          <option value="CANCELADO">Cancelado</option>
        </select>
        <button
          onClick={() => { setEditando(null); setShowModal(true) }}
          className={`flex items-center gap-2 ${corPrincipal} text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors flex-shrink-0`}
        >
          <Plus size={16} /> {tipo === 'DESPESA' ? 'Nova Despesa' : 'Nova Receita'}
        </button>
        <button
          onClick={handleExportarPdf}
          className="flex items-center gap-2 bg-surface border border-border text-foreground text-sm font-medium px-4 py-2 rounded-lg hover:bg-surface-highlight transition-colors flex-shrink-0"
        >
          <FileDown size={16} /> Exportar PDF
        </button>
      </div>

      {/* Tabela */}
      {carregando && (
        <div className="flex items-center gap-2 text-xs text-gray-400 -mt-1">
          <Loader2 size={13} className="animate-spin" /> Atualizando...
        </div>
      )}
      {lancamentosFiltrados.length === 0 ? (
        <div className="text-center py-12 text-gray-500 text-sm border border-dashed border-border rounded-xl">
          Nenhum lançamento encontrado.
        </div>
      ) : (
        <div className={`border border-border rounded-xl overflow-hidden transition-opacity ${carregando ? 'opacity-50' : ''}`}>
          <div className="overflow-x-auto [-webkit-overflow-scrolling:touch] overscroll-x-contain">
            <table className="min-w-[720px] w-full text-sm">
              <thead className="bg-surface text-gray-400 text-xs uppercase">
                <tr>
                  <th className="text-left px-3 py-2">Descrição</th>
                  <th className="text-left px-3 py-2">Categoria</th>
                  <th className="text-right px-3 py-2">Valor</th>
                  <th className="text-right px-3 py-2">Restante</th>
                  <th className="text-center px-3 py-2">Vencimento</th>
                  {controleBancosAtivo && <th className="text-left px-3 py-2">Banco</th>}
                  <th className="text-center px-3 py-2">Status</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lancamentosFiltrados.map(l => {
                  const subInfo = [
                    tipo === 'DESPESA' && l.beneficiario && l.beneficiario !== l.descricao ? l.beneficiario : null,
                    l.numero_parcelas && l.numero_parcelas > 1 ? `${l.parcela_atual}/${l.numero_parcelas}x` : null,
                    l.forma_pagamento ? FORMA_PAGAMENTO_LABEL[l.forma_pagamento] : null,
                  ].filter(Boolean) as string[]
                  const restante = somaParciais(l) > 0 ? Math.max(0, Number(l.valor) - somaParciais(l)) : null
                  const corTipo = tipo === 'DESPESA' ? 'text-red-400' : 'text-emerald-400'

                  return (
                    <tr
                      key={l.id}
                      onClick={() => { setEditando(l); setShowModal(true) }}
                      className={`hover:bg-surface/50 transition-colors cursor-pointer ${isVencido(l) ? 'bg-red-500/5' : ''}`}
                    >
                      <td className="px-3 py-2 max-w-[240px]">
                        <div className="font-medium text-foreground truncate" title={l.descricao}>{l.descricao}</div>
                        {subInfo.length > 0 && <div className="text-xs text-gray-500 truncate">{subInfo.join(' · ')}</div>}
                        {isVencido(l) && <div className="text-xs text-red-400">Vencido</div>}
                      </td>
                      <td className="px-3 py-2 text-gray-400 max-w-[140px] truncate" title={l.plano_contas.nome}>{l.plano_contas.nome}</td>
                      <td className={`px-3 py-2 text-right font-semibold whitespace-nowrap ${corTipo}`}>
                        {formatarMoeda(Number(l.valor))}
                      </td>
                      <td className={`px-3 py-2 text-right font-semibold whitespace-nowrap ${corTipo}`}>
                        {restante != null ? (
                          <>
                            {formatarMoeda(restante)}
                            <div className="text-xs text-gray-500 font-normal">pago {formatarMoeda(somaParciais(l))}</div>
                          </>
                        ) : '—'}
                      </td>
                      <td className="px-3 py-2 text-center text-gray-300 whitespace-nowrap">
                        {formatarData(l.dt_vencimento)}
                        {l.dt_pagamento && <div className="text-xs text-gray-500">pago {formatarData(l.dt_pagamento)}</div>}
                      </td>
                      {controleBancosAtivo && (
                        <td className="px-3 py-2 text-gray-400 max-w-[140px] truncate">
                          {l.banco?.nome ?? '—'}
                          {l.saldo_banco_anterior != null && l.saldo_banco_posterior != null && (
                            <div className="text-xs text-gray-500 whitespace-nowrap">
                              {formatarMoeda(l.saldo_banco_anterior)} → {formatarMoeda(l.saldo_banco_posterior)}
                            </div>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-2 text-center">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs border whitespace-nowrap ${STATUS_COR[l.status]}`}>
                          {STATUS_LABEL[l.status]}
                        </span>
                      </td>
                      <td className="px-3 py-2" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center gap-1 justify-end">
                          {l.status === 'PENDENTE' && (
                            <>
                              <button
                                onClick={() => { setModalPagar(l.id); setDtPagamento(new Date().toISOString().split('T')[0]) }}
                                className="p-1.5 text-gray-400 hover:text-emerald-400 transition-colors"
                                title={tipo === 'DESPESA' ? 'Registrar pagamento' : 'Registrar recebimento'}
                              >
                                <CheckCircle size={16} />
                              </button>
                              <button
                                onClick={() => handleCancelar(l.id)}
                                className="p-1.5 text-gray-400 hover:text-yellow-400 transition-colors"
                                title="Cancelar"
                              >
                                <XCircle size={16} />
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => handleExcluir(l.id)}
                            className="p-1.5 text-gray-400 hover:text-red-400 transition-colors"
                            title="Excluir"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal criar/editar */}
      {showModal && (
        <ModalLancamento
          tipo={tipo}
          planoContas={planoContas}
          bancos={bancos}
          controleBancosAtivo={controleBancosAtivo}
          lancamento={editando ?? undefined}
          onClose={() => { setShowModal(false); setEditando(null) }}
          onSuccess={recarregarLancamentos}
        />
      )}

      {/* Modal excluir grupo de parcelas */}
      {modalExcluirGrupo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-surface border border-border rounded-xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <div>
              <h2 className="text-lg font-bold">Excluir Parcela</h2>
              <p className="text-sm text-gray-400 mt-1">
                Este lançamento faz parte de um grupo de <strong className="text-foreground">{modalExcluirGrupo.numero_parcelas}x parcelas</strong>. O que deseja excluir?
              </p>
            </div>
            <div className="space-y-2">
              <button
                onClick={() => handleExcluirSoParcela(modalExcluirGrupo.id)}
                className="w-full py-2.5 rounded-lg bg-surface border border-border hover:bg-surface-highlight text-sm font-medium transition-colors text-left px-4"
              >
                <div className="font-medium text-foreground">Só esta parcela</div>
                <div className="text-xs text-gray-500 mt-0.5">Parcela {modalExcluirGrupo.parcela_atual} de {modalExcluirGrupo.numero_parcelas}</div>
              </button>
              <button
                onClick={() => handleExcluirAPartirDesta(modalExcluirGrupo)}
                className="w-full py-2.5 rounded-lg bg-surface border border-border hover:bg-surface-highlight text-sm font-medium transition-colors text-left px-4"
              >
                <div className="font-medium text-foreground">Esta e as próximas parcelas</div>
                <div className="text-xs text-gray-500 mt-0.5">
                  Remove as parcelas {modalExcluirGrupo.parcela_atual} a {modalExcluirGrupo.numero_parcelas} (somente pendentes)
                </div>
              </button>
              <button
                onClick={() => handleExcluirGrupoParcelas(modalExcluirGrupo.grupo_parcela_id!)}
                className="w-full py-2.5 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-500/30 text-red-400 text-sm font-medium transition-colors text-left px-4"
              >
                <div className="font-medium">Todas as parcelas do grupo</div>
                <div className="text-xs text-red-300/70 mt-0.5">Remove as {modalExcluirGrupo.numero_parcelas}x parcelas permanentemente</div>
              </button>
            </div>
            <button onClick={() => setModalExcluirGrupo(null)} className="w-full py-2 rounded-lg border border-border text-sm text-gray-400 hover:text-foreground hover:bg-surface-highlight transition-colors">
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Modal excluir recorrente */}
      {modalExcluirRecorrente && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-surface border border-border rounded-xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <div>
              <h2 className="text-lg font-bold">Lançamento Recorrente</h2>
              <p className="text-sm text-gray-400 mt-1">O que deseja fazer com este lançamento?</p>
            </div>
            <div className="space-y-2">
              <button
                onClick={() => handleExcluirEAvancar(modalExcluirRecorrente)}
                className="w-full py-2.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-sm font-medium transition-colors text-left px-4"
              >
                <div className="font-medium">Excluir só este</div>
                <div className="text-xs text-white/70 mt-0.5">Remove este e gera o próximo automaticamente</div>
              </button>
              <button
                onClick={() => handleExcluirSomenteEste(modalExcluirRecorrente)}
                className="w-full py-2.5 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-500/30 text-red-400 text-sm font-medium transition-colors text-left px-4"
              >
                <div className="font-medium">Cancelar a recorrência</div>
                <div className="text-xs text-red-300/70 mt-0.5">Remove este e não cria mais nenhum</div>
              </button>
            </div>
            <button onClick={() => setModalExcluirRecorrente(null)} className="w-full py-2 rounded-lg border border-border text-sm text-gray-400 hover:text-foreground hover:bg-surface-highlight transition-colors">
              Voltar
            </button>
          </div>
        </div>
      )}

      {/* Modal registrar pagamento */}
      {modalPagar && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-surface border border-border rounded-xl p-6 w-full max-w-sm shadow-2xl">
            <h2 className="text-lg font-bold mb-4">
              {tipo === 'DESPESA' ? 'Registrar Pagamento' : 'Registrar Recebimento'}
            </h2>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Data do {tipo === 'DESPESA' ? 'Pagamento' : 'Recebimento'}
                </label>
                <input
                  type="date"
                  value={dtPagamento}
                  onChange={e => setDtPagamento(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover"
                />
              </div>
              <div className="flex gap-3">
                <button onClick={() => setModalPagar(null)} className="flex-1 py-2 rounded-lg border border-border text-sm hover:bg-surface-highlight transition-colors">
                  Cancelar
                </button>
                <button onClick={handlePagar} disabled={pagando} className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition-colors disabled:opacity-50">
                  {pagando ? 'Confirmando...' : 'Confirmar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal preview PDF */}
      {pdfBlob && (
        <ModalPreviewPdf
          pdfBlob={pdfBlob}
          onClose={() => setPdfBlob(null)}
          nomeArquivo={`${tipo === 'DESPESA' ? 'contas-a-pagar' : 'contas-a-receber'}-${labelPeriodo.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.pdf`}
        />
      )}
    </div>
  )
}
