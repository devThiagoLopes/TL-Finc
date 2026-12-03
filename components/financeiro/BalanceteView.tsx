'use client'

import { Fragment, useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, ChevronDown, FileDown } from 'lucide-react'
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
  XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid
} from 'recharts'
import { Landmark } from 'lucide-react'
import ModalPreviewPdf from '@/components/ModalPreviewPdf'
import type { Balancete, ContratoEncerrando, Banco } from '@/types'

interface Props {
  balancete: Balancete | null
  dataInicio: string
  dataFim: string
  bancos?: Banco[]
}

function formatarMoeda(valor: number) {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function CardResumo({ label, valor, cor }: { label: string; valor: number; cor: string }) {
  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <p className="text-xs text-gray-500 uppercase tracking-wider">{label}</p>
      <p className={`text-xl font-bold mt-1 ${cor}`}>{formatarMoeda(valor)}</p>
    </div>
  )
}

const TooltipCustom = ({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string }) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-surface border border-border rounded-lg p-3 text-xs shadow-xl">
      <p className="font-semibold mb-2 text-foreground">{label}</p>
      {payload.map(p => (
        <p key={p.name} style={{ color: p.color }}>{p.name}: {formatarMoeda(p.value)}</p>
      ))}
    </div>
  )
}

const MESES_ABREV = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

function SeletorMesBalancete({ value, onSelecionar }: { value: string; onSelecionar: (mesAno: string) => void }) {
  const [aberto, setAberto] = useState(false)
  const [ano, setAno] = useState(() => Number(value.split('-')[0]))
  const [valorAnterior, setValorAnterior] = useState(value)
  const ref = useRef<HTMLDivElement>(null)

  if (value !== valorAnterior) {
    setValorAnterior(value)
    setAno(Number(value.split('-')[0]))
  }

  useEffect(() => {
    function fechar(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('mousedown', fechar)
    return () => document.removeEventListener('mousedown', fechar)
  }, [])

  const mesSelAtual = Number(value.split('-')[1]) - 1
  const label = `${MESES_ABREV[mesSelAtual]} / ${value.split('-')[0]}`

  return (
    <div ref={ref} className="relative">
      <button onClick={() => setAberto(v => !v)} className="flex items-center gap-2 bg-background border border-border rounded-lg px-3 py-2 text-sm hover:border-gray-500 transition-colors">
        {label} <ChevronDown size={14} className="text-gray-400" />
      </button>
      {aberto && (
        <div className="absolute top-full mt-1 left-0 z-50 bg-surface border border-border rounded-xl shadow-2xl p-3 w-56">
          <div className="flex items-center justify-between mb-2">
            <button onClick={() => setAno(a => a - 1)} className="p-1 text-gray-400 hover:text-foreground transition-colors"><ChevronLeft size={15} /></button>
            <span className="text-sm font-semibold">{ano}</span>
            <button onClick={() => setAno(a => a + 1)} className="p-1 text-gray-400 hover:text-foreground transition-colors"><ChevronRight size={15} /></button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {MESES_ABREV.map((m, i) => {
              const val = `${ano}-${String(i + 1).padStart(2, '0')}`
              const ativo = value === val
              return (
                <button key={m} onClick={() => { onSelecionar(val); setAberto(false) }}
                  className={`py-2 rounded-lg text-xs font-medium transition-colors ${ativo ? 'bg-primary text-white' : 'text-gray-300 hover:bg-surface-highlight'}`}>
                  {m}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

export default function BalanceteView({ balancete, dataInicio, dataFim, bancos = [] }: Props) {
  const router = useRouter()
  const [modo, setModo] = useState<'mes' | 'ano' | 'periodo'>('mes')
  const [anoSel, setAnoSel] = useState(new Date().getFullYear())
  const [mesAnoSel, setMesAnoSel] = useState(() => dataInicio.slice(0, 7))
  const [periodoIni, setPeriodoIni] = useState(dataInicio)
  const [periodoFim, setPeriodoFim] = useState(dataFim)
  const [tipoGrafico, setTipoGrafico] = useState<'barra' | 'linha' | 'pizza'>('barra')

  function navegar(ini: string, fim: string) {
    router.push(`/financeiro/balancete?inicio=${ini}&fim=${fim}`)
  }

  function aplicarAno(ano: number) {
    setAnoSel(ano)
    navegar(`${ano}-01-01`, `${ano}-12-31`)
  }

  function aplicarMes(mesAno: string) {
    setMesAnoSel(mesAno)
    const [ano, mes] = mesAno.split('-').map(Number)
    const ultimoDia = new Date(ano, mes, 0).getDate()
    navegar(`${mesAno}-01`, `${mesAno}-${String(ultimoDia).padStart(2, '0')}`)
  }

  if (!balancete) {
    return <p className="text-center text-gray-500 py-12">Erro ao carregar balancete.</p>
  }

  const b = balancete
  const labelPeriodo = `${new Date(dataInicio + 'T12:00:00').toLocaleDateString('pt-BR')} até ${new Date(dataFim + 'T12:00:00').toLocaleDateString('pt-BR')}`

  return (
    <div className="space-y-6">
      {/* Filtro */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-border overflow-hidden">
          {(['mes', 'ano', 'periodo'] as const).map(m => (
            <button key={m}
              onClick={() => {
                setModo(m)
                if (m === 'ano') aplicarAno(anoSel)
                if (m === 'mes') aplicarMes(mesAnoSel)
              }}
              className={`px-4 py-2 text-xs font-medium transition-colors ${modo === m ? 'bg-primary text-white' : 'bg-surface text-gray-400 hover:text-foreground hover:bg-surface-highlight'}`}>
              {m === 'mes' ? 'Mês' : m === 'ano' ? 'Ano' : 'Período'}
            </button>
          ))}
        </div>

        {modo === 'mes' && <SeletorMesBalancete value={mesAnoSel} onSelecionar={aplicarMes} />}

        {modo === 'ano' && (
          <div className="flex items-center gap-1 bg-surface border border-border rounded-lg overflow-hidden">
            <button onClick={() => aplicarAno(anoSel - 1)} className="px-2 py-2 text-gray-400 hover:text-foreground hover:bg-surface-highlight transition-colors"><ChevronLeft size={15} /></button>
            <span className="text-sm font-semibold px-2 min-w-[3rem] text-center">{anoSel}</span>
            <button onClick={() => aplicarAno(anoSel + 1)} className="px-2 py-2 text-gray-400 hover:text-foreground hover:bg-surface-highlight transition-colors"><ChevronRight size={15} /></button>
          </div>
        )}

        {modo === 'periodo' && (
          <div className="flex items-center gap-2">
            <input type="date" value={periodoIni} onChange={e => setPeriodoIni(e.target.value)}
              className="bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover" />
            <span className="text-gray-500 text-sm">até</span>
            <input type="date" value={periodoFim} onChange={e => setPeriodoFim(e.target.value)}
              className="bg-surface border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-hover" />
            <button onClick={() => navegar(periodoIni, periodoFim)}
              className="bg-primary hover:bg-primary-hover text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors whitespace-nowrap">
              Aplicar
            </button>
          </div>
        )}
      </div>

      {/* Cards de resumo */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
        <CardResumo label="Receitas previstas" valor={b.receitas} cor="text-emerald-400" />
        <CardResumo label="Despesas previstas" valor={b.despesas} cor="text-red-400" />
        <CardResumo label={b.lucro >= 0 ? 'Lucro previsto' : 'Prejuízo previsto'} valor={Math.abs(b.lucro)} cor={b.lucro >= 0 ? 'text-emerald-400' : 'text-red-400'} />
        <CardResumo label={b.saldo >= 0 ? 'Saldo realizado' : 'Déficit realizado'} valor={Math.abs(b.saldo)} cor={b.saldo >= 0 ? 'text-primary-text' : 'text-red-400'} />
        <CardResumo label="A Receber no período" valor={b.a_receber} cor="text-yellow-400" />
        <CardResumo label="A Pagar no período" valor={b.a_pagar} cor="text-orange-400" />
      </div>

      {/* Saldo em Bancos */}
      {bancos.length > 0 && (
        <div className="bg-surface border border-border rounded-xl p-4">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-gray-300">Saldo em Bancos</h2>
            <span className={`text-sm font-bold ${bancos.reduce((s, bc) => s + bc.saldo_atual, 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              Total: {formatarMoeda(bancos.reduce((s, bc) => s + bc.saldo_atual, 0))}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {bancos.map(bc => (
              <div key={bc.id} className="bg-background border border-border rounded-lg p-3">
                <div className="flex items-center gap-1.5 text-gray-400 mb-1">
                  <Landmark size={12} />
                  <p className="text-xs truncate">{bc.nome}</p>
                </div>
                <p className={`text-base font-bold ${bc.saldo_atual >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {formatarMoeda(bc.saldo_atual)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Gráfico */}
      {(b.dados_mensais.length > 0 || tipoGrafico === 'pizza') && (
        <div className="bg-surface border border-border rounded-xl p-4">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-gray-300">
              {tipoGrafico === 'pizza' ? 'Distribuição do Período' : 'Receitas × Despesas × Lucro por Mês'}
            </h2>
            <div className="flex gap-1">
              {([
                { id: 'barra', label: 'Barra' },
                { id: 'linha', label: 'Linha' },
                { id: 'pizza', label: 'Pizza' },
              ] as const).map(t => (
                <button
                  key={t.id}
                  onClick={() => setTipoGrafico(t.id)}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors border ${tipoGrafico === t.id ? 'bg-primary border-primary-hover text-white' : 'bg-background border-border text-gray-400 hover:text-foreground'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {tipoGrafico === 'barra' && (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={b.dados_mensais} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#2a2a2a" />
                <XAxis dataKey="mes" tick={{ fontSize: 12, fill: '#9ca3af' }} />
                <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} tickFormatter={v => `R$${(v / 1000).toFixed(1)}k`} domain={[0, 'auto']} />
                <Tooltip content={<TooltipCustom />} />
                <Legend wrapperStyle={{ fontSize: 12, color: '#9ca3af' }} />
                <Bar dataKey="receitas" name="Receitas" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="despesas" name="Despesas" fill="#ef4444" radius={[4, 4, 0, 0]} />
                <Bar dataKey="lucro" name="Lucro" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}

          {tipoGrafico === 'linha' && (
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={b.dados_mensais} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#2a2a2a" />
                <XAxis dataKey="mes" tick={{ fontSize: 12, fill: '#9ca3af' }} />
                <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} tickFormatter={v => `R$${(v / 1000).toFixed(1)}k`} domain={[0, 'auto']} />
                <Tooltip content={<TooltipCustom />} />
                <Legend wrapperStyle={{ fontSize: 12, color: '#9ca3af' }} />
                <Line type="monotone" dataKey="receitas" name="Receitas" stroke="#10b981" strokeWidth={2} dot={{ r: 4, fill: '#10b981' }} />
                <Line type="monotone" dataKey="despesas" name="Despesas" stroke="#ef4444" strokeWidth={2} dot={{ r: 4, fill: '#ef4444' }} />
                <Line type="monotone" dataKey="lucro" name="Lucro" stroke="#6366f1" strokeWidth={2} dot={{ r: 4, fill: '#6366f1' }} />
              </LineChart>
            </ResponsiveContainer>
          )}

          {tipoGrafico === 'pizza' && (() => {
            const dadosPizza = [
              { name: 'Receitas', value: b.receitas, color: '#10b981' },
              { name: 'Despesas', value: b.despesas, color: '#ef4444' },
              ...(b.lucro > 0 ? [{ name: 'Lucro', value: b.lucro, color: '#6366f1' }] : []),
            ].filter(d => d.value > 0)
            const total = dadosPizza.reduce((s, d) => s + d.value, 0)
            return (
              <div className="flex flex-col sm:flex-row items-center gap-6">
                <div className="w-full sm:w-3/5">
                  <ResponsiveContainer width="100%" height={260}>
                    <PieChart>
                      <Pie data={dadosPizza} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={100} innerRadius={50}>
                        {dadosPizza.map((d, i) => <Cell key={i} fill={d.color} />)}
                      </Pie>
                      <Tooltip formatter={(v) => formatarMoeda(Number(v))} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-3 flex-1 w-full">
                  {dadosPizza.map(d => (
                    <div key={d.name} className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: d.color }} />
                        <span className="text-sm text-gray-300">{d.name}</span>
                      </div>
                      <div className="text-right">
                        <div className="text-sm font-medium" style={{ color: d.color }}>{formatarMoeda(d.value)}</div>
                        <div className="text-xs text-gray-500">{total > 0 ? ((d.value / total) * 100).toFixed(1) : 0}%</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}
        </div>
      )}

      {/* Contratos encerrando */}
      {b.contratos_encerrando.length > 0 && (
        <ContratosEncerrando contratos={b.contratos_encerrando} />
      )}

      {/* Tabelas por conta */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <TabelaConta
          titulo="Receitas por Conta"
          itens={b.receitas_por_conta}
          total={b.receitas}
          cor="text-emerald-400"
          corPdf={[4, 120, 87]}
          lancamentosPorConta={b.lancamentos_por_conta}
          labelPeriodo={labelPeriodo}
        />
        <TabelaConta
          titulo="Despesas por Conta"
          itens={b.despesas_por_conta}
          total={b.despesas}
          cor="text-red-400"
          corPdf={[185, 28, 28]}
          lancamentosPorConta={b.lancamentos_por_conta}
          labelPeriodo={labelPeriodo}
        />
      </div>

    </div>
  )
}

function ContratosEncerrando({ contratos }: { contratos: ContratoEncerrando[] }) {
  function faixa(dias: number) {
    if (dias <= 30) return { bg: 'bg-red-500/10', border: 'border-red-500/30', badge: 'bg-red-500/20 text-red-400 border-red-500/30', dot: 'bg-red-500' }
    if (dias <= 60) return { bg: 'bg-orange-500/10', border: 'border-orange-500/30', badge: 'bg-orange-500/20 text-orange-400 border-orange-500/30', dot: 'bg-orange-500' }
    return { bg: 'bg-yellow-500/10', border: 'border-yellow-500/30', badge: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30', dot: 'bg-yellow-500' }
  }

  return (
    <div className="bg-surface border border-border rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center gap-2">
        <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
        <h2 className="text-sm font-semibold text-gray-300">Contratos Encerrando em até 90 dias</h2>
        <span className="ml-auto text-xs bg-surface-highlight border border-border rounded-full px-2 py-0.5 text-gray-400">{contratos.length}</span>
      </div>
      <div className="divide-y divide-border">
        {contratos.map(c => {
          const f = faixa(c.dias_restantes)
          const dtFormatada = new Date(c.dt_ultima_parcela + 'T12:00:00').toLocaleDateString('pt-BR')
          return (
            <div key={c.id} className={`flex items-center justify-between px-4 py-3 ${f.bg}`}>
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-2 h-2 rounded-full shrink-0 ${f.dot}`} />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">{c.descricao || '(sem descrição)'}</p>
                  <p className="text-xs text-gray-500">Última parcela: {dtFormatada} · {c.parcelas_restantes}/{c.total_parcelas} parcelas restantes</p>
                </div>
              </div>
              <div className="shrink-0 ml-4">
                <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${f.badge}`}>
                  {c.dias_restantes === 0 ? 'Vence hoje' : `${c.dias_restantes} dias`}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function TabelaConta({
  titulo,
  itens,
  total,
  cor,
  corPdf,
  lancamentosPorConta,
  labelPeriodo,
}: {
  titulo: string
  itens: { plano_contas_id: string; nome: string; total: number }[]
  total: number
  cor: string
  corPdf: [number, number, number]
  lancamentosPorConta: Record<string, { descricao: string; valor: number; status: string; dt_vencimento: Date }[]>
  labelPeriodo: string
}) {
  const [contaAberta, setContaAberta] = useState<string | null>(null)
  const [mostrarEscolhaPdf, setMostrarEscolhaPdf] = useState(false)
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null)

  async function exportarResumida() {
    const { gerarPdfContaResumo } = await import('@/lib/pdf-balancete-conta')
    setPdfBlob(gerarPdfContaResumo({ titulo, itens, total, labelPeriodo, corDestaque: corPdf }))
    setMostrarEscolhaPdf(false)
  }

  async function exportarDetalhada() {
    const { gerarPdfContaDetalhado } = await import('@/lib/pdf-balancete-conta')
    setPdfBlob(gerarPdfContaDetalhado({ titulo, itens, total, labelPeriodo, corDestaque: corPdf, lancamentosPorConta }))
    setMostrarEscolhaPdf(false)
  }

  const statusLabel: Record<string, { label: string; cor: string }> = {
    PAGO:      { label: 'Pago',     cor: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
    PENDENTE:  { label: 'Pendente', cor: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20' },
    CANCELADO: { label: 'Cancelado',cor: 'bg-gray-500/10 text-gray-400 border-gray-500/20' },
  }

  return (
    <div className="bg-surface border border-border rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between">
        <h2 className="text-sm font-semibold text-gray-300">{titulo}</h2>
        {itens.length > 0 && (
          <button
            onClick={() => setMostrarEscolhaPdf(true)}
            className="p-1.5 text-gray-400 hover:text-foreground hover:bg-surface-highlight rounded-lg transition-colors"
            title="Exportar PDF"
          >
            <FileDown size={15} />
          </button>
        )}
      </div>
      {itens.length === 0 ? (
        <p className="text-center text-gray-500 text-sm py-8">Nenhum lançamento no período.</p>
      ) : (
        <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[420px]">
          <thead className="text-gray-400 text-xs uppercase">
            <tr>
              <th className="text-left px-4 py-2">Conta</th>
              <th className="text-right px-4 py-2">Total</th>
              <th className="text-right px-4 py-2">%</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {itens
              .sort((a, b) => b.total - a.total)
              .map(item => (
                <Fragment key={item.plano_contas_id}>
                  <tr
                    className="hover:bg-background/50 cursor-pointer"
                    onClick={() => setContaAberta(contaAberta === item.plano_contas_id ? null : item.plano_contas_id)}
                  >
                    <td className="px-4 py-2.5 text-gray-300 flex items-center gap-2">
                      <span className={`text-gray-500 transition-transform text-xs ${contaAberta === item.plano_contas_id ? 'rotate-90' : ''}`}>▶</span>
                      {item.nome}
                    </td>
                    <td className={`px-4 py-2.5 text-right font-medium ${cor}`}>
                      {item.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </td>
                    <td className="px-4 py-2.5 text-right text-gray-500">
                      {total > 0 ? `${((item.total / total) * 100).toFixed(1)}%` : '—'}
                    </td>
                  </tr>

                  {contaAberta === item.plano_contas_id && (
                    <tr key={`${item.plano_contas_id}-detalhe`}>
                      <td colSpan={3} className="px-0 py-0 bg-background/40">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-gray-500 uppercase border-b border-border">
                              <th className="text-left px-8 py-2">Descrição</th>
                              <th className="text-center px-4 py-2">Status</th>
                              <th className="text-right px-4 py-2">Vencimento</th>
                              <th className="text-right px-4 py-2">Valor</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/50">
                            {(lancamentosPorConta[item.plano_contas_id] ?? []).map((l, i) => {
                              const s = statusLabel[l.status] ?? { label: l.status, cor: 'bg-gray-500/10 text-gray-400 border-gray-500/20' }
                              const dt = new Date(l.dt_vencimento).toLocaleDateString('pt-BR', { timeZone: 'UTC' })
                              return (
                                <tr key={i} className="hover:bg-surface-highlight/20">
                                  <td className="px-8 py-2 text-gray-400">{l.descricao}</td>
                                  <td className="px-4 py-2 text-center">
                                    <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${s.cor}`}>{s.label}</span>
                                  </td>
                                  <td className="px-4 py-2 text-right text-gray-500">{dt}</td>
                                  <td className={`px-4 py-2 text-right font-medium ${cor}`}>
                                    {l.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            <tr className="border-t-2 border-border font-semibold">
              <td className="px-4 py-2.5 text-gray-300">Total</td>
              <td className={`px-4 py-2.5 text-right ${cor}`}>
                {total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
              </td>
              <td className="px-4 py-2.5 text-right text-gray-500">100%</td>
            </tr>
          </tbody>
        </table>
        </div>
      )}

      {/* Popup: escolher Resumida ou Detalhada */}
      {mostrarEscolhaPdf && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-surface border border-border rounded-xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <div>
              <h2 className="text-lg font-bold">Exportar PDF</h2>
              <p className="text-sm text-gray-400 mt-1">{titulo} — como deseja exportar?</p>
            </div>
            <div className="space-y-2">
              <button
                onClick={exportarResumida}
                className="w-full py-2.5 rounded-lg bg-surface border border-border hover:bg-surface-highlight text-sm font-medium transition-colors text-left px-4"
              >
                <div className="font-medium text-foreground">Resumida</div>
                <div className="text-xs text-gray-500 mt-0.5">Uma tabela com o total e a % de cada conta, igual à tela.</div>
              </button>
              <button
                onClick={exportarDetalhada}
                className="w-full py-2.5 rounded-lg bg-surface border border-border hover:bg-surface-highlight text-sm font-medium transition-colors text-left px-4"
              >
                <div className="font-medium text-foreground">Detalhada</div>
                <div className="text-xs text-gray-500 mt-0.5">Uma tabela por conta, com todos os lançamentos (como ao abrir cada conta).</div>
              </button>
            </div>
            <button
              onClick={() => setMostrarEscolhaPdf(false)}
              className="w-full py-2 rounded-lg border border-border text-sm text-gray-400 hover:text-foreground hover:bg-surface-highlight transition-colors"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Preview do PDF gerado */}
      {pdfBlob && (
        <ModalPreviewPdf
          pdfBlob={pdfBlob}
          onClose={() => setPdfBlob(null)}
          nomeArquivo={`${titulo.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.pdf`}
        />
      )}
    </div>
  )
}
