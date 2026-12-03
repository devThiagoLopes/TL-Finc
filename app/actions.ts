'use server'

import { cache } from 'react'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { signIn } from '@/auth'
import { getUsuarioLogado } from '@/lib/usuario-logado'
import { AuthError } from 'next-auth'
import { UTApi } from "uploadthing/server"
import type { ActionResult } from '@/types'
import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import type { LinhaConfirmacaoImportacao } from '@/lib/extrato/tipos'

// =============================================================================
// MÓDULO BANCOS — helper interno de estorno de saldo
// =============================================================================

async function estornarSaldoBanco(
  tx: import('@prisma/client').Prisma.TransactionClient,
  lancamento: { id: string; tipo: string; valor: unknown; banco_id: string | null; status: string }
) {
  if (!lancamento.banco_id || lancamento.status !== 'PAGO') return

  const banco = await tx.banco.findFirst({ where: { id: lancamento.banco_id } })
  if (!banco) return

  const atual = Number(banco.saldo_atual)
  const delta = lancamento.tipo === 'RECEITA' ? -Number(lancamento.valor) : Number(lancamento.valor)
  const novo = Math.round((atual + delta) * 100) / 100

  await tx.banco.update({ where: { id: banco.id }, data: { saldo_atual: novo } })
  await tx.movimentacaoBanco.deleteMany({ where: { lancamento_id: lancamento.id } })
}

export async function authenticate(
  prevState: string | undefined,
  formData: FormData,
) {
  try {
    await signIn('credentials', {
        ...Object.fromEntries(formData),
        redirectTo: '/',
    })
  } catch (error) {
    if ((error as Error).message.includes('NEXT_REDIRECT')) {
        throw error;
    }
    if (error instanceof AuthError) {
      switch (error.type) {
        case 'CredentialsSignin': return 'Credenciais inválidas. Verifique e-mail e senha.'
        case 'CallbackRouteError': return 'Erro ao tentar login. Usuário inativo?'
        default: return 'Algo deu errado. Tente novamente.'
      }
    }
    throw error
  }
}

export async function registrar(
  prevState: string | undefined,
  formData: FormData,
) {
  const nome = (formData.get('nome') as string)?.trim()
  const email = (formData.get('email') as string)?.trim().toLowerCase()
  const senha = formData.get('senha') as string
  const confirmarSenha = formData.get('confirmar_senha') as string

  if (!nome) return 'Nome é obrigatório.'
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'E-mail inválido.'
  if (!senha || senha.length < 6) return 'A senha deve ter ao menos 6 caracteres.'
  if (senha !== confirmarSenha) return 'As senhas não coincidem.'

  const existente = await prisma.usuario.findUnique({ where: { email } })
  if (existente) return 'Este e-mail já está cadastrado.'

  try {
    await prisma.usuario.create({
      data: { nome, email, senha: await bcrypt.hash(senha, 10) },
    })
  } catch {
    return 'Erro ao criar conta. Tente novamente.'
  }

  try {
    await signIn('credentials', {
      email,
      password: senha,
      redirectTo: '/',
    })
  } catch (error) {
    if ((error as Error).message.includes('NEXT_REDIRECT')) {
      throw error
    }
    if (error instanceof AuthError) {
      return 'Conta criada. Faça login para continuar.'
    }
    throw error
  }
}

// =============================================================================
// MÓDULO USUÁRIO — Configurações
// =============================================================================

export async function atualizarUsuario(formData: FormData): Promise<ActionResult<{ emailAlterado: boolean }>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const nome = (formData.get('nome') as string)?.trim()
    const email = (formData.get('email') as string)?.trim().toLowerCase()
    const novaSenha = formData.get('senha') as string
    const confirmarSenha = formData.get('confirmar_senha') as string

    if (!nome) return { success: false, error: 'Nome é obrigatório.' }
    if (!email) return { success: false, error: 'E-mail é obrigatório.' }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { success: false, error: 'E-mail inválido.' }

    if (novaSenha || confirmarSenha) {
      if (novaSenha.length < 6) return { success: false, error: 'A nova senha deve ter ao menos 6 caracteres.' }
      if (novaSenha !== confirmarSenha) return { success: false, error: 'As senhas não coincidem.' }
    }

    if (email !== usuario.email) {
      const existente = await prisma.usuario.findUnique({ where: { email } })
      if (existente) return { success: false, error: 'Este e-mail já está em uso.' }
    }

    const data: import('@prisma/client').Prisma.UsuarioUpdateInput = { nome, email }
    if (novaSenha) data.senha = await bcrypt.hash(novaSenha, 10)

    await prisma.usuario.update({ where: { id: usuario.id }, data })

    revalidatePath('/', 'layout')
    return { success: true, data: { emailAlterado: email !== usuario.email } }
  } catch {
    return { success: false, error: 'Erro ao atualizar usuário.' }
  }
}

// =============================================================================
// MÓDULO FINANCEIRO
// =============================================================================

// --- PLANO DE CONTAS ---

export async function criarPlanoContas(formData: FormData): Promise<ActionResult<import('@prisma/client').PlanoContas>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const nome = formData.get('nome') as string
    const tipo = formData.get('tipo') as 'DESPESA' | 'RECEITA'

    if (!nome?.trim()) return { success: false, error: 'Nome é obrigatório.' }
    if (!['DESPESA', 'RECEITA'].includes(tipo)) return { success: false, error: 'Tipo inválido.' }

    const conta = await prisma.planoContas.create({
      data: { tipo, nome: nome.trim(), usuario_id: usuario.id }
    })

    revalidatePath('/financeiro/plano-contas')
    return { success: true, data: conta }
  } catch {
    return { success: false, error: 'Erro ao criar conta.' }
  }
}

export async function editarPlanoContas(formData: FormData): Promise<ActionResult<import('@prisma/client').PlanoContas>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const id = formData.get('id') as string
    const nome = formData.get('nome') as string
    const tipo = formData.get('tipo') as 'DESPESA' | 'RECEITA'

    if (!nome?.trim()) return { success: false, error: 'Nome é obrigatório.' }

    const conta = await prisma.planoContas.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!conta) return { success: false, error: 'Conta não encontrada.' }

    const atualizada = await prisma.planoContas.update({
      where: { id },
      data: { nome: nome.trim(), tipo }
    })

    revalidatePath('/financeiro/plano-contas')
    return { success: true, data: atualizada }
  } catch {
    return { success: false, error: 'Erro ao editar conta.' }
  }
}

export async function excluirPlanoContas(id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const conta = await prisma.planoContas.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!conta) return { success: false, error: 'Conta não encontrada.' }

    const emUso = await prisma.lancamentoFinanceiro.count({ where: { plano_contas_id: id } })
    if (emUso > 0) return { success: false, error: 'Esta conta possui lançamentos vinculados e não pode ser excluída.' }

    await prisma.planoContas.delete({ where: { id } })

    revalidatePath('/financeiro/plano-contas')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao excluir conta.' }
  }
}

export async function toggleAtivoPlanoContas(id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const conta = await prisma.planoContas.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!conta) return { success: false, error: 'Conta não encontrada.' }

    await prisma.planoContas.update({ where: { id }, data: { ativo: !conta.ativo } })

    revalidatePath('/financeiro/plano-contas')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao alterar status da conta.' }
  }
}

// --- LANÇAMENTOS FINANCEIROS ---

export async function criarLancamento(formData: FormData): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const tipo = formData.get('tipo') as 'DESPESA' | 'RECEITA'
    const descricao = (formData.get('descricao') as string)?.trim()
    const beneficiario = (formData.get('beneficiario') as string)?.trim() || null
    const valorStr = formData.get('valor') as string
    const valor = parseFloat(valorStr.replace(',', '.'))
    const dt_vencimento = new Date(formData.get('dt_vencimento') as string)
    const forma_pagamento = (formData.get('forma_pagamento') as string || null) as import('@prisma/client').FormaPagamento | null
    const plano_contas_id = formData.get('plano_contas_id') as string
    const recorrencia = (formData.get('recorrencia') as string || 'NAO') as import('@prisma/client').Recorrencia
    const numero_parcelas = parseInt(formData.get('numero_parcelas') as string) || 1
    const banco_id = (formData.get('banco_id') as string) || null

    if (!descricao) return { success: false, error: 'Descrição é obrigatória.' }
    if (isNaN(valor) || valor <= 0) return { success: false, error: 'Valor inválido.' }
    if (!plano_contas_id) return { success: false, error: 'Categoria é obrigatória.' }

    const conta = await prisma.planoContas.findFirst({ where: { id: plano_contas_id, usuario_id: usuario.id } })
    if (!conta) return { success: false, error: 'Categoria não encontrada.' }

    if (banco_id) {
      const banco = await prisma.banco.findFirst({ where: { id: banco_id, usuario_id: usuario.id } })
      if (!banco) return { success: false, error: 'Banco não encontrado.' }
    }

    // Freio contra duplo clique/reenvio: mesmo lançamento (mesma descrição, valor, categoria,
    // vencimento e nº de parcelas) inserido há poucos segundos provavelmente é o mesmo envio.
    const ha5Segundos = new Date(Date.now() - 5000)
    const possivelDuplicata = await prisma.lancamentoFinanceiro.findFirst({
      where: {
        usuario_id: usuario.id,
        tipo, descricao, valor, dt_vencimento, plano_contas_id,
        numero_parcelas: numero_parcelas > 1 ? numero_parcelas : null,
        dt_insert: { gte: ha5Segundos },
      },
    })
    if (possivelDuplicata) return { success: false, error: 'Esse lançamento parece ter sido enviado duas vezes — recarregue a página antes de tentar de novo.' }

    if (numero_parcelas > 1) {
      const grupoParcela = crypto.randomUUID()

      for (let i = 1; i <= numero_parcelas; i++) {
        const dtParcela = new Date(dt_vencimento)
        dtParcela.setMonth(dtParcela.getMonth() + (i - 1))
        await prisma.lancamentoFinanceiro.create({
          data: {
            tipo,
            descricao,
            beneficiario,
            valor,
            dt_vencimento: dtParcela,
            forma_pagamento,
            plano_contas_id,
            recorrencia: 'NAO',
            numero_parcelas,
            parcela_atual: i,
            grupo_parcela_id: grupoParcela,
            banco_id,
            usuario_id: usuario.id,
          }
        })
      }
    } else {
      await prisma.lancamentoFinanceiro.create({
        data: {
          tipo,
          descricao,
          beneficiario,
          valor,
          dt_vencimento,
          forma_pagamento,
          plano_contas_id,
          recorrencia,
          banco_id,
          usuario_id: usuario.id,
        }
      })
    }

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao criar lançamento.' }
  }
}

export async function editarLancamento(formData: FormData): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const id = formData.get('id') as string
    const descricao = (formData.get('descricao') as string)?.trim()
    const beneficiario = (formData.get('beneficiario') as string)?.trim() || null
    const valorStr = formData.get('valor') as string
    const valor = parseFloat(valorStr.replace(',', '.'))
    const dt_vencimento = new Date(formData.get('dt_vencimento') as string)
    const forma_pagamento = (formData.get('forma_pagamento') as string || null) as import('@prisma/client').FormaPagamento | null
    const plano_contas_id = formData.get('plano_contas_id') as string
    const banco_id = (formData.get('banco_id') as string) || null

    if (!descricao) return { success: false, error: 'Descrição é obrigatória.' }
    if (isNaN(valor) || valor <= 0) return { success: false, error: 'Valor inválido.' }

    const lancamento = await prisma.lancamentoFinanceiro.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!lancamento) return { success: false, error: 'Lançamento não encontrado.' }

    const conta = await prisma.planoContas.findFirst({ where: { id: plano_contas_id, usuario_id: usuario.id } })
    if (!conta) return { success: false, error: 'Categoria não encontrada.' }

    // O vínculo com banco só pode mudar antes de o lançamento ser pago —
    // depois disso o saldo já foi sincronizado e alterar o vínculo dessincronizaria o extrato.
    const podeAlterarBanco = lancamento.status !== 'PAGO'

    if (podeAlterarBanco && banco_id) {
      const banco = await prisma.banco.findFirst({ where: { id: banco_id, usuario_id: usuario.id } })
      if (!banco) return { success: false, error: 'Banco não encontrado.' }
    }

    await prisma.lancamentoFinanceiro.update({
      where: { id },
      data: {
        descricao, beneficiario, valor, dt_vencimento, forma_pagamento, plano_contas_id,
        ...(podeAlterarBanco ? { banco_id } : {}),
      }
    })

    const aplicarATodos = formData.get('aplicar_a_todos') === 'true'
    if (aplicarATodos && lancamento.grupo_parcela_id) {
      await prisma.lancamentoFinanceiro.updateMany({
        where: { grupo_parcela_id: lancamento.grupo_parcela_id, id: { not: id }, usuario_id: usuario.id },
        data: { descricao, beneficiario, valor, forma_pagamento, plano_contas_id },
      })
      // O banco só é propagado às parcelas-irmãs que ainda não foram pagas (mesma regra do individual).
      if (podeAlterarBanco) {
        await prisma.lancamentoFinanceiro.updateMany({
          where: { grupo_parcela_id: lancamento.grupo_parcela_id, id: { not: id }, status: { not: 'PAGO' }, usuario_id: usuario.id },
          data: { banco_id },
        })
      }
    }

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao editar lançamento.' }
  }
}

export async function excluirGrupoParcelas(grupo_parcela_id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const lancamentos = await prisma.lancamentoFinanceiro.findMany({
      where: { grupo_parcela_id, usuario_id: usuario.id },
    })
    const idsArr = lancamentos.map(l => l.id)

    await prisma.$transaction(async (tx) => {
      await tx.anexoFinanceiro.deleteMany({ where: { lancamento_id: { in: idsArr } } })
      for (const l of lancamentos) {
        await estornarSaldoBanco(tx, l)
        // delete (não deleteMany): se outra chamada concorrente já apagou essa linha,
        // isso lança e desfaz a transação inteira, em vez de estornar o saldo em dobro
        // silenciosamente (deleteMany não reclama quando não encontra nada pra apagar).
        await tx.lancamentoFinanceiro.delete({ where: { id: l.id } })
      }
    })

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    revalidatePath('/financeiro/bancos')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao excluir grupo de parcelas.' }
  }
}

export async function excluirParcelasAPartirDesta(id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const lancamento = await prisma.lancamentoFinanceiro.findFirst({
      where: { id, usuario_id: usuario.id },
      select: { grupo_parcela_id: true, parcela_atual: true },
    })
    if (!lancamento?.grupo_parcela_id || lancamento.parcela_atual == null) {
      return { success: false, error: 'Parcela inválida.' }
    }

    const alvos = await prisma.lancamentoFinanceiro.findMany({
      where: {
        grupo_parcela_id: lancamento.grupo_parcela_id,
        parcela_atual: { gte: lancamento.parcela_atual },
        status: { not: 'PAGO' },
        usuario_id: usuario.id,
      },
      select: { id: true },
    })
    const idsArr = alvos.map(l => l.id)

    await prisma.anexoFinanceiro.deleteMany({ where: { lancamento_id: { in: idsArr } } })
    await prisma.lancamentoFinanceiro.deleteMany({ where: { id: { in: idsArr } } })

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao excluir parcelas.' }
  }
}

export async function pagarLancamento(id: string, dt_pagamento: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const lancamento = await prisma.lancamentoFinanceiro.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!lancamento) return { success: false, error: 'Lançamento não encontrado.' }
    if (lancamento.status === 'PAGO') return { success: false, error: 'Este lançamento já está pago.' }

    await prisma.$transaction(async (tx) => {
      // updateMany com status != PAGO como condição: se um clique duplo ou uma reconexão
      // disparar essa action duas vezes ao mesmo tempo, só a primeira consegue mudar o
      // status (a segunda vê count 0 e sai sem debitar/creditar o banco de novo).
      const { count } = await tx.lancamentoFinanceiro.updateMany({
        where: { id, status: { not: 'PAGO' } },
        data: { status: 'PAGO', dt_pagamento: new Date(dt_pagamento) }
      })
      if (count === 0) return

      if (lancamento.banco_id) {
        const banco = await tx.banco.findUnique({ where: { id: lancamento.banco_id } })
        if (banco) {
          const atual = Number(banco.saldo_atual)
          const delta = lancamento.tipo === 'RECEITA' ? Number(lancamento.valor) : -Number(lancamento.valor)
          const novo = Math.round((atual + delta) * 100) / 100

          await tx.banco.update({ where: { id: banco.id }, data: { saldo_atual: novo } })
          await tx.lancamentoFinanceiro.update({
            where: { id },
            data: { saldo_banco_anterior: atual, saldo_banco_posterior: novo },
          })
          await tx.movimentacaoBanco.create({
            data: {
              banco_id: banco.id,
              lancamento_id: id,
              tipo: lancamento.tipo === 'RECEITA' ? 'ENTRADA' : 'SAIDA',
              descricao: lancamento.descricao,
              valor: Number(lancamento.valor),
              saldo_anterior: atual,
              saldo_posterior: novo,
            },
          })
        }
      }

      if (lancamento.recorrencia !== 'NAO') {
        const baseDate = new Date(lancamento.dt_vencimento)
        let proxData: Date

        if (lancamento.recorrencia === 'DIARIAMENTE') {
          proxData = new Date(baseDate)
          proxData.setDate(proxData.getDate() + 1)
        } else if (lancamento.recorrencia === 'SEMANALMENTE') {
          proxData = new Date(baseDate)
          proxData.setDate(proxData.getDate() + 7)
        } else {
          proxData = new Date(baseDate)
          proxData.setMonth(proxData.getMonth() + 1)
        }

        await tx.lancamentoFinanceiro.create({
          data: {
            tipo: lancamento.tipo,
            descricao: lancamento.descricao,
            beneficiario: lancamento.beneficiario,
            valor: lancamento.valor,
            dt_vencimento: proxData,
            forma_pagamento: lancamento.forma_pagamento,
            plano_contas_id: lancamento.plano_contas_id,
            recorrencia: lancamento.recorrencia,
            status: 'PENDENTE',
            lancamento_pai_id: id,
            banco_id: lancamento.banco_id,
            usuario_id: lancamento.usuario_id,
          }
        })
      }
    })

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    revalidatePath('/financeiro/bancos')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao registrar pagamento.' }
  }
}

export async function registrarPagamentoParcial(
  lancamentoId: string,
  valor: number,
  dt_pagamento: string,
  observacao: string | null,
): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    if (typeof valor !== 'number' || isNaN(valor) || valor <= 0) {
      return { success: false, error: 'Valor do parcial inválido.' }
    }
    if (!dt_pagamento) return { success: false, error: 'Data do parcial é obrigatória.' }

    await prisma.$transaction(async (tx) => {
      // Trava a linha do lançamento até essa transação terminar — sem isso, dois
      // registros de parcial concorrentes (duplo clique) leem o mesmo "já pago" e
      // ambos passam da validação de valor, somando parciais além do valor total.
      await tx.$queryRaw`SELECT id FROM lancamento_financeiro WHERE id = ${lancamentoId} FOR UPDATE`

      const lancamento = await tx.lancamentoFinanceiro.findFirst({
        where: { id: lancamentoId, usuario_id: usuario.id },
        include: { parciais: true },
      })
      if (!lancamento) throw new Error('Lançamento não encontrado.')
      if (lancamento.status === 'CANCELADO') throw new Error('Lançamento cancelado não aceita parciais.')
      if (lancamento.status === 'PAGO') throw new Error('Lançamento já está quitado.')

      const total = Number(lancamento.valor)
      const jaPago = lancamento.parciais.reduce((s, p) => s + Number(p.valor), 0)
      const restante = Math.round((total - jaPago) * 100) / 100
      const valorParcial = Math.round(valor * 100) / 100

      if (valorParcial > restante) {
        throw new Error(`O parcial (R$ ${valorParcial.toFixed(2)}) ultrapassa o saldo restante (R$ ${restante.toFixed(2)}).`)
      }

      await tx.pagamentoParcial.create({
        data: {
          lancamento_id: lancamentoId,
          valor: valorParcial,
          dt_pagamento: new Date(dt_pagamento),
          observacao: observacao?.trim() || null,
        },
      })

      const novoTotal = Math.round((jaPago + valorParcial) * 100) / 100
      if (novoTotal >= total) {
        await tx.lancamentoFinanceiro.update({
          where: { id: lancamentoId },
          data: { status: 'PAGO', dt_pagamento: new Date(dt_pagamento) },
        })

        if (lancamento.recorrencia !== 'NAO') {
          const baseDate = new Date(lancamento.dt_vencimento)
          let proxData: Date
          if (lancamento.recorrencia === 'DIARIAMENTE') { proxData = new Date(baseDate); proxData.setDate(proxData.getDate() + 1) }
          else if (lancamento.recorrencia === 'SEMANALMENTE') { proxData = new Date(baseDate); proxData.setDate(proxData.getDate() + 7) }
          else { proxData = new Date(baseDate); proxData.setMonth(proxData.getMonth() + 1) }

          await tx.lancamentoFinanceiro.create({
            data: {
              tipo: lancamento.tipo,
              descricao: lancamento.descricao,
              beneficiario: lancamento.beneficiario,
              valor: lancamento.valor,
              dt_vencimento: proxData,
              forma_pagamento: lancamento.forma_pagamento,
              plano_contas_id: lancamento.plano_contas_id,
              recorrencia: lancamento.recorrencia,
              status: 'PENDENTE',
              lancamento_pai_id: lancamentoId,
              usuario_id: lancamento.usuario_id,
            }
          })
        }
      }
    })

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: undefined }
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : 'Erro ao registrar parcial.'
    return { success: false, error: mensagem }
  }
}

export async function excluirPagamentoParcial(parcialId: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const parcial = await prisma.pagamentoParcial.findUnique({
      where: { id: parcialId },
      include: { lancamento: true },
    })
    if (!parcial || parcial.lancamento.usuario_id !== usuario.id) {
      return { success: false, error: 'Parcial não encontrado.' }
    }

    if (parcial.lancamento.status !== 'PENDENTE') {
      return { success: false, error: 'Lançamento já quitado ou cancelado — não é possível remover parciais.' }
    }

    await prisma.pagamentoParcial.delete({ where: { id: parcialId } })

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao remover parcial.' }
  }
}

export async function excluirEAvancarRecorrencia(id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const lancamento = await prisma.lancamentoFinanceiro.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!lancamento) return { success: false, error: 'Lançamento não encontrado.' }

    const baseDate = new Date(lancamento.dt_vencimento)
    let proxData: Date

    if (lancamento.recorrencia === 'DIARIAMENTE') {
      proxData = new Date(baseDate); proxData.setDate(proxData.getDate() + 1)
    } else if (lancamento.recorrencia === 'SEMANALMENTE') {
      proxData = new Date(baseDate); proxData.setDate(proxData.getDate() + 7)
    } else {
      proxData = new Date(baseDate); proxData.setMonth(proxData.getMonth() + 1)
    }

    await prisma.$transaction(async (tx) => {
      await estornarSaldoBanco(tx, lancamento)
      await tx.anexoFinanceiro.deleteMany({ where: { lancamento_id: id } })
      await tx.lancamentoFinanceiro.delete({ where: { id } })

      await tx.lancamentoFinanceiro.create({
        data: {
          tipo: lancamento.tipo,
          descricao: lancamento.descricao,
          beneficiario: lancamento.beneficiario,
          valor: lancamento.valor,
          dt_vencimento: proxData,
          forma_pagamento: lancamento.forma_pagamento,
          plano_contas_id: lancamento.plano_contas_id,
          recorrencia: lancamento.recorrencia,
          status: 'PENDENTE',
          lancamento_pai_id: id,
          banco_id: lancamento.banco_id,
          usuario_id: lancamento.usuario_id,
        }
      })
    })

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    revalidatePath('/financeiro/bancos')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao processar lançamento.' }
  }
}

export async function cancelarLancamento(id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const lancamento = await prisma.lancamentoFinanceiro.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!lancamento) return { success: false, error: 'Lançamento não encontrado.' }

    await prisma.lancamentoFinanceiro.update({ where: { id }, data: { status: 'CANCELADO' } })

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao cancelar lançamento.' }
  }
}

export async function excluirLancamento(id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const lancamento = await prisma.lancamentoFinanceiro.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!lancamento) return { success: false, error: 'Lançamento não encontrado.' }

    await prisma.$transaction(async (tx) => {
      await estornarSaldoBanco(tx, lancamento)
      await tx.anexoFinanceiro.deleteMany({ where: { lancamento_id: id } })
      await tx.lancamentoFinanceiro.delete({ where: { id } })
    })

    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    revalidatePath('/financeiro/bancos')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao excluir lançamento.' }
  }
}

export async function salvarAnexoFinanceiro(dados: {
  lancamento_id: string
  nome: string
  url: string
  key: string
  tamanho: number
}): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const lancamento = await prisma.lancamentoFinanceiro.findFirst({
      where: { id: dados.lancamento_id, usuario_id: usuario.id }
    })
    if (!lancamento) return { success: false, error: 'Lançamento não encontrado.' }

    await prisma.anexoFinanceiro.create({
      data: {
        lancamento_id: dados.lancamento_id,
        nome: dados.nome,
        url: dados.url,
        key: dados.key,
        tamanho: dados.tamanho,
      }
    })
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao salvar anexo.' }
  }
}

export async function excluirAnexoFinanceiro(anexoId: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const anexo = await prisma.anexoFinanceiro.findUnique({ where: { id: anexoId }, include: { lancamento: true } })
    if (!anexo || anexo.lancamento.usuario_id !== usuario.id) return { success: false, error: 'Anexo não encontrado.' }

    const utapi = new UTApi()
    await utapi.deleteFiles([anexo.key])
    await prisma.anexoFinanceiro.delete({ where: { id: anexoId } })
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao excluir anexo.' }
  }
}

export async function getLancamentosFinanceiros(
  tipo: 'DESPESA' | 'RECEITA',
  filtros?: { dataInicio?: string; dataFim?: string; status?: string; plano_contas_id?: string }
) {
  const usuario = await getUsuarioLogado()
  if (!usuario) return []

  const where: import('@prisma/client').Prisma.LancamentoFinanceiroWhereInput = {
    tipo,
    usuario_id: usuario.id,
  }

  if (filtros?.dataInicio && filtros?.dataFim) {
    where.dt_vencimento = {
      gte: new Date(`${filtros.dataInicio}T00:00:00.000Z`),
      lte: new Date(`${filtros.dataFim}T23:59:59.999Z`),
    }
  }

  if (filtros?.status && filtros.status !== 'TODOS') {
    where.status = filtros.status as import('@prisma/client').StatusLancamento
  }

  if (filtros?.plano_contas_id && filtros.plano_contas_id !== 'TODAS') {
    where.plano_contas_id = filtros.plano_contas_id
  }

  const lancamentos = await prisma.lancamentoFinanceiro.findMany({
    where,
    include: { plano_contas: true, anexos: true, banco: true, parciais: { orderBy: { dt_pagamento: 'asc' } } },
    orderBy: { dt_vencimento: 'asc' },
  })
  return lancamentos.map(l => ({
    ...l,
    valor: Number(l.valor),
    saldo_banco_anterior: l.saldo_banco_anterior != null ? Number(l.saldo_banco_anterior) : null,
    saldo_banco_posterior: l.saldo_banco_posterior != null ? Number(l.saldo_banco_posterior) : null,
    banco: l.banco ? { ...l.banco, saldo_inicial: Number(l.banco.saldo_inicial), saldo_atual: Number(l.banco.saldo_atual) } : null,
    parciais: l.parciais.map(p => ({ ...p, valor: Number(p.valor) })),
  }))
}

export async function getBalancete(dataInicio: string, dataFim: string) {
  const usuario = await getUsuarioLogado()
  if (!usuario) return null

  const inicio = new Date(dataInicio)
  const fim = new Date(dataFim)
  fim.setHours(23, 59, 59, 999)

  const [noPeriodo, todosPagosAgrupado, parciaisPendentes] = await Promise.all([
    prisma.lancamentoFinanceiro.findMany({
      where: {
        usuario_id: usuario.id,
        status: { not: 'CANCELADO' },
        dt_vencimento: { gte: inicio, lte: fim },
      },
      include: { plano_contas: true, parciais: { select: { valor: true } } }
    }),
    // Somado no banco (groupBy) em vez de trazer toda a tabela de pagos pra somar em JS —
    // essa consulta não é filtrada por período (é o saldo desde o início), então cresce
    // com o tempo se cada lançamento pago virar uma linha transferida pela rede.
    prisma.lancamentoFinanceiro.groupBy({
      by: ['tipo'],
      where: { status: 'PAGO', usuario_id: usuario.id },
      _sum: { valor: true },
    }),
    prisma.pagamentoParcial.findMany({
      where: { lancamento: { status: 'PENDENTE', usuario_id: usuario.id } },
      select: { valor: true, lancamento: { select: { tipo: true } } }
    }),
  ])

  const toNumber = (v: unknown) => typeof v === 'object' && v !== null && 'toNumber' in v ? (v as { toNumber: () => number }).toNumber() : Number(v)
  const somaParciais = (l: { parciais?: { valor: unknown }[] }) => (l.parciais ?? []).reduce((s, p) => s + toNumber(p.valor), 0)
  const somaPagosPorTipo = (tipo: 'RECEITA' | 'DESPESA') => toNumber(todosPagosAgrupado.find(g => g.tipo === tipo)?._sum.valor ?? 0)

  const receitas = noPeriodo.filter(l => l.tipo === 'RECEITA').reduce((s, l) => s + toNumber(l.valor), 0)
  const despesas = noPeriodo.filter(l => l.tipo === 'DESPESA').reduce((s, l) => s + toNumber(l.valor), 0)
  const lucro = receitas - despesas

  const parciaisRealizadosReceita = parciaisPendentes.filter(p => p.lancamento.tipo === 'RECEITA').reduce((s, p) => s + toNumber(p.valor), 0)
  const parciaisRealizadosDespesa = parciaisPendentes.filter(p => p.lancamento.tipo === 'DESPESA').reduce((s, p) => s + toNumber(p.valor), 0)

  const saldoReceitas = somaPagosPorTipo('RECEITA') + parciaisRealizadosReceita
  const saldoDespesas = somaPagosPorTipo('DESPESA') + parciaisRealizadosDespesa
  const saldo = saldoReceitas - saldoDespesas

  const a_receber = noPeriodo
    .filter(l => l.tipo === 'RECEITA' && l.status === 'PENDENTE')
    .reduce((s, l) => s + Math.max(0, toNumber(l.valor) - somaParciais(l)), 0)
  const a_pagar = noPeriodo
    .filter(l => l.tipo === 'DESPESA' && l.status === 'PENDENTE')
    .reduce((s, l) => s + Math.max(0, toNumber(l.valor) - somaParciais(l)), 0)

  const receitasPorConta = new Map<string, { nome: string; total: number }>()
  const despesasPorConta = new Map<string, { nome: string; total: number }>()

  for (const l of noPeriodo) {
    const mapa = l.tipo === 'RECEITA' ? receitasPorConta : despesasPorConta
    const atual = mapa.get(l.plano_contas_id) ?? { nome: l.plano_contas.nome, total: 0 }
    mapa.set(l.plano_contas_id, { nome: l.plano_contas.nome, total: atual.total + toNumber(l.valor) })
  }

  const mesesMap = new Map<string, { receitas: number; despesas: number }>()
  for (const l of noPeriodo) {
    const dt = new Date(l.dt_vencimento)
    const chave = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
    const atual = mesesMap.get(chave) ?? { receitas: 0, despesas: 0 }
    if (l.tipo === 'RECEITA') atual.receitas += toNumber(l.valor)
    else atual.despesas += toNumber(l.valor)
    mesesMap.set(chave, atual)
  }

  const mesesPtBR: Record<string, string> = {
    '01': 'Jan', '02': 'Fev', '03': 'Mar', '04': 'Abr',
    '05': 'Mai', '06': 'Jun', '07': 'Jul', '08': 'Ago',
    '09': 'Set', '10': 'Out', '11': 'Nov', '12': 'Dez'
  }

  const dados_mensais = Array.from(mesesMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([chave, v]) => {
      const [ano, mes] = chave.split('-')
      return {
        mes: `${mesesPtBR[mes]}/${ano.slice(2)}`,
        receitas: v.receitas,
        despesas: v.despesas,
        lucro: Math.max(0, v.receitas - v.despesas),
      }
    })

  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  const em90dias = new Date(hoje)
  em90dias.setDate(hoje.getDate() + 90)

  const parcelasReceita = await prisma.lancamentoFinanceiro.findMany({
    where: {
      usuario_id: usuario.id,
      tipo: 'RECEITA',
      status: { not: 'CANCELADO' },
      grupo_parcela_id: { not: null },
    },
    select: {
      id: true,
      descricao: true,
      valor: true,
      dt_vencimento: true,
      grupo_parcela_id: true,
      parcela_atual: true,
      status: true,
    },
    orderBy: { dt_vencimento: 'asc' },
  })

  const gruposMap = new Map<string, typeof parcelasReceita>()
  for (const p of parcelasReceita) {
    if (!p.grupo_parcela_id) continue
    const grupo = gruposMap.get(p.grupo_parcela_id) ?? []
    grupo.push(p)
    gruposMap.set(p.grupo_parcela_id, grupo)
  }

  const contratos_encerrando = []
  for (const [, parcelas] of gruposMap) {
    const ultima = parcelas[parcelas.length - 1]
    const dtUltima = new Date(ultima.dt_vencimento)
    dtUltima.setHours(0, 0, 0, 0)
    if (dtUltima > em90dias) continue

    const diasRestantes = Math.ceil((dtUltima.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24))
    if (diasRestantes < 0) continue

    const parcelasRestantes = parcelas.filter(p => p.status === 'PENDENTE').length
    const totalParcelas = parcelas.length

    contratos_encerrando.push({
      id: parcelas[0].id,
      descricao: parcelas[0].descricao ?? '',
      valor: toNumber(parcelas[0].valor),
      dt_ultima_parcela: dtUltima.toISOString().split('T')[0],
      dias_restantes: diasRestantes,
      parcelas_restantes: parcelasRestantes,
      total_parcelas: totalParcelas,
    })
  }

  contratos_encerrando.sort((a, b) => a.dias_restantes - b.dias_restantes)

  const lancamentosPorConta = new Map<string, { descricao: string; valor: number; status: string; dt_vencimento: Date }[]>()
  for (const l of noPeriodo) {
    const lista = lancamentosPorConta.get(l.plano_contas_id) ?? []
    lista.push({
      descricao: l.descricao ?? '(sem descrição)',
      valor: toNumber(l.valor),
      status: l.status,
      dt_vencimento: l.dt_vencimento,
    })
    lancamentosPorConta.set(l.plano_contas_id, lista)
  }

  return {
    receitas,
    despesas,
    lucro,
    saldo,
    a_receber,
    a_pagar,
    receitas_por_conta: Array.from(receitasPorConta.entries()).map(([plano_contas_id, v]) => ({ plano_contas_id, nome: v.nome, total: v.total })),
    despesas_por_conta: Array.from(despesasPorConta.entries()).map(([plano_contas_id, v]) => ({ plano_contas_id, nome: v.nome, total: v.total })),
    lancamentos_por_conta: Object.fromEntries(lancamentosPorConta),
    dados_mensais,
    contratos_encerrando,
  }
}

// =============================================================================
// MÓDULO SISTEMA — Configurações globais
// =============================================================================

// cache() deduplica dentro da mesma requisição — layout e página do financeiro chamam
// essa função de forma independente, mas só precisam de uma consulta.
export const getConfiguracaoSistema = cache(async (): Promise<{ controle_bancos_ativo: boolean; investimento_ativo: boolean }> => {
  const usuario = await getUsuarioLogado()
  if (!usuario) return { controle_bancos_ativo: false, investimento_ativo: false }

  // findUnique em vez de upsert: evita uma escrita no banco a cada carregamento de página
  // quando a configuração (comum) já existe — só cria na primeira vez que o usuário roda o sistema.
  const config = await prisma.configuracaoSistema.findUnique({ where: { usuario_id: usuario.id } })
    ?? await prisma.configuracaoSistema.create({ data: { usuario_id: usuario.id } })
  return { controle_bancos_ativo: config.controle_bancos_ativo, investimento_ativo: config.investimento_ativo }
})

export async function toggleControleBancos(): Promise<ActionResult<{ controle_bancos_ativo: boolean }>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const atual = await prisma.configuracaoSistema.upsert({
      where: { usuario_id: usuario.id },
      update: {},
      create: { usuario_id: usuario.id },
    })
    const atualizado = await prisma.configuracaoSistema.update({
      where: { usuario_id: usuario.id },
      data: { controle_bancos_ativo: !atual.controle_bancos_ativo },
    })

    revalidatePath('/', 'layout')
    return { success: true, data: { controle_bancos_ativo: atualizado.controle_bancos_ativo } }
  } catch {
    return { success: false, error: 'Erro ao alterar configuração.' }
  }
}

export async function toggleInvestimentoAtivo(): Promise<ActionResult<{ investimento_ativo: boolean }>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const atual = await prisma.configuracaoSistema.upsert({
      where: { usuario_id: usuario.id },
      update: {},
      create: { usuario_id: usuario.id },
    })
    const atualizado = await prisma.configuracaoSistema.update({
      where: { usuario_id: usuario.id },
      data: { investimento_ativo: !atual.investimento_ativo },
    })

    revalidatePath('/', 'layout')
    return { success: true, data: { investimento_ativo: atualizado.investimento_ativo } }
  } catch {
    return { success: false, error: 'Erro ao alterar configuração.' }
  }
}

// =============================================================================
// MÓDULO BANCOS
// =============================================================================

export async function criarBanco(formData: FormData): Promise<ActionResult<import('@/types').Banco>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const nome = (formData.get('nome') as string)?.trim()
    const saldoStr = formData.get('saldo_inicial') as string
    const saldo_inicial = parseFloat(saldoStr.replace(',', '.'))

    if (!nome) return { success: false, error: 'Nome é obrigatório.' }
    if (isNaN(saldo_inicial)) return { success: false, error: 'Saldo inicial inválido.' }

    const banco = await prisma.$transaction(async (tx) => {
      const novoBanco = await tx.banco.create({
        data: { nome, saldo_inicial, saldo_atual: saldo_inicial, usuario_id: usuario.id },
      })
      await tx.movimentacaoBanco.create({
        data: {
          banco_id: novoBanco.id,
          tipo: 'AJUSTE_INICIAL',
          descricao: 'Saldo inicial',
          valor: saldo_inicial,
          saldo_anterior: 0,
          saldo_posterior: saldo_inicial,
        },
      })
      return novoBanco
    })

    revalidatePath('/financeiro/bancos')
    revalidatePath('/financeiro/balancete')
    return {
      success: true,
      data: { ...banco, saldo_inicial: Number(banco.saldo_inicial), saldo_atual: Number(banco.saldo_atual) },
    }
  } catch {
    return { success: false, error: 'Erro ao criar banco.' }
  }
}

export async function toggleAtivoBanco(id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const banco = await prisma.banco.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!banco) return { success: false, error: 'Banco não encontrado.' }

    await prisma.banco.update({ where: { id }, data: { ativo: !banco.ativo } })

    revalidatePath('/financeiro/bancos')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao alterar status do banco.' }
  }
}

export async function excluirBanco(id: string): Promise<ActionResult<undefined>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const banco = await prisma.banco.findFirst({ where: { id, usuario_id: usuario.id } })
    if (!banco) return { success: false, error: 'Banco não encontrado.' }

    const emUso = await prisma.lancamentoFinanceiro.count({ where: { banco_id: id } })
    const emUsoInvestimento = await prisma.investimento.count({ where: { banco_id: id } })
    if (emUso > 0 || emUsoInvestimento > 0) return { success: false, error: 'Este banco possui lançamentos ou investimentos vinculados e não pode ser excluído.' }

    await prisma.banco.delete({ where: { id } })

    revalidatePath('/financeiro/bancos')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: undefined }
  } catch {
    return { success: false, error: 'Erro ao excluir banco.' }
  }
}

export async function transferirEntreContas(
  formData: FormData
): Promise<ActionResult<{ saldoOrigem: number; saldoDestino: number }>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const bancoOrigemId = formData.get('banco_origem_id') as string
    const bancoDestinoId = formData.get('banco_destino_id') as string
    const valorStr = formData.get('valor') as string
    const valor = parseFloat(valorStr.replace(',', '.'))
    const descricaoUsuario = (formData.get('descricao') as string)?.trim() || ''
    const dtMovimentoStr = formData.get('dt_movimento') as string
    const dt_movimento = dtMovimentoStr ? new Date(`${dtMovimentoStr}T12:00:00`) : new Date()

    if (!bancoOrigemId || !bancoDestinoId) return { success: false, error: 'Selecione os dois bancos.' }
    if (bancoOrigemId === bancoDestinoId) return { success: false, error: 'Selecione bancos diferentes.' }
    if (isNaN(valor) || valor <= 0) return { success: false, error: 'Valor inválido.' }

    const resultado = await prisma.$transaction(async (tx) => {
      const origem = await tx.banco.findFirst({ where: { id: bancoOrigemId, usuario_id: usuario.id } })
      const destino = await tx.banco.findFirst({ where: { id: bancoDestinoId, usuario_id: usuario.id } })
      if (!origem || !destino) throw new Error('Banco não encontrado.')
      if (!origem.ativo || !destino.ativo) throw new Error('Não é possível transferir com um banco inativo.')

      const complemento = descricaoUsuario ? ` — ${descricaoUsuario}` : ''
      const saldoOrigemAnterior = Number(origem.saldo_atual)
      const saldoOrigemPosterior = Math.round((saldoOrigemAnterior - valor) * 100) / 100
      const saldoDestinoAnterior = Number(destino.saldo_atual)
      const saldoDestinoPosterior = Math.round((saldoDestinoAnterior + valor) * 100) / 100

      await tx.banco.update({ where: { id: origem.id }, data: { saldo_atual: saldoOrigemPosterior } })
      await tx.banco.update({ where: { id: destino.id }, data: { saldo_atual: saldoDestinoPosterior } })

      // Sem lancamento_id de propósito: transferência entre contas não é conta a pagar/receber,
      // só um movimento de saída/entrada nos extratos dos dois bancos envolvidos.
      await tx.movimentacaoBanco.create({
        data: {
          banco_id: origem.id,
          tipo: 'SAIDA',
          descricao: `Transferência para ${destino.nome}${complemento}`,
          valor,
          saldo_anterior: saldoOrigemAnterior,
          saldo_posterior: saldoOrigemPosterior,
          dt_movimento,
        },
      })
      await tx.movimentacaoBanco.create({
        data: {
          banco_id: destino.id,
          tipo: 'ENTRADA',
          descricao: `Transferência de ${origem.nome}${complemento}`,
          valor,
          saldo_anterior: saldoDestinoAnterior,
          saldo_posterior: saldoDestinoPosterior,
          dt_movimento,
        },
      })

      return { saldoOrigem: saldoOrigemPosterior, saldoDestino: saldoDestinoPosterior }
    })

    revalidatePath('/financeiro/bancos')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: resultado }
  } catch (erro) {
    console.error('Erro ao transferir entre contas:', erro)
    const mensagem = erro instanceof Error ? erro.message : 'Erro ao realizar a transferência.'
    return { success: false, error: mensagem }
  }
}

export async function getExtratoBanco(bancoId: string) {
  const usuario = await getUsuarioLogado()
  if (!usuario) return []

  const banco = await prisma.banco.findFirst({ where: { id: bancoId, usuario_id: usuario.id } })
  if (!banco) return []

  const movimentacoes = await prisma.movimentacaoBanco.findMany({
    where: { banco_id: bancoId },
    orderBy: { dt_movimento: 'desc' },
  })
  return movimentacoes.map(m => ({
    ...m,
    valor: Number(m.valor),
    saldo_anterior: Number(m.saldo_anterior),
    saldo_posterior: Number(m.saldo_posterior),
  }))
}

export async function getTransferencias() {
  const usuario = await getUsuarioLogado()
  if (!usuario) return []

  // Transferências entre contas são as únicas MovimentacaoBanco sem lancamento_id nem
  // investimento_id que não são o ajuste de saldo inicial (esse é o marcador "de propósito"
  // usado em transferirEntreContas, sem precisar de uma coluna nova no banco).
  const movimentacoes = await prisma.movimentacaoBanco.findMany({
    where: { lancamento_id: null, investimento_id: null, tipo: { not: 'AJUSTE_INICIAL' }, banco: { usuario_id: usuario.id } },
    include: { banco: { select: { nome: true } } },
    orderBy: { dt_movimento: 'desc' },
  })
  return movimentacoes.map(m => ({
    ...m,
    valor: Number(m.valor),
    saldo_anterior: Number(m.saldo_anterior),
    saldo_posterior: Number(m.saldo_posterior),
  }))
}

// =============================================================================
// IMPORTAÇÃO INTELIGENTE DE EXTRATOS (PDF)
// =============================================================================

// A análise do PDF em si (upload de arquivo) roda em app/api/extrato/analisar/route.ts —
// Server Actions mostraram-se pouco confiáveis para upload de arquivo em navegadores mobile.

export async function confirmarImportacaoExtrato(
  bancoId: string,
  linhas: LinhaConfirmacaoImportacao[]
): Promise<ActionResult<{ criados: number; conciliados: number; saldo_atual: number }>> {
  try {
    const usuario = await getUsuarioLogado()
    if (!usuario) return { success: false, error: 'Não autenticado.' }

    const banco = await prisma.banco.findFirst({ where: { id: bancoId, usuario_id: usuario.id } })
    if (!banco) return { success: false, error: 'Banco não encontrado.' }

    const linhasValidas = linhas.filter(l => l.acao !== 'IGNORAR')
    for (const l of linhasValidas) {
      if (l.acao === 'CRIAR' && !l.planoContasId) {
        return { success: false, error: `Selecione a categoria da linha "${l.descricao}" antes de importar.` }
      }
      if (l.acao === 'CONCILIAR' && !l.lancamentoConciliadoId) {
        return { success: false, error: `A linha "${l.descricao}" está marcada para conciliar, mas não tem um lançamento vinculado.` }
      }
    }

    linhasValidas.sort((a, b) => a.data.localeCompare(b.data))

    let criados = 0
    let conciliados = 0
    let saldoFinal = Number(banco.saldo_atual)

    await prisma.$transaction(async (tx) => {
      let saldoAtual = Number(banco.saldo_atual)
      const usados = new Set<string>()

      for (const linha of linhasValidas) {
        const delta = linha.tipoMovimento === 'ENTRADA' ? linha.valor : -linha.valor
        const saldoAnterior = saldoAtual
        const saldoPosterior = Math.round((saldoAtual + delta) * 100) / 100
        const dataMovimento = new Date(linha.data)

        if (linha.acao === 'CONCILIAR' && linha.lancamentoConciliadoId) {
          if (usados.has(linha.lancamentoConciliadoId)) continue
          const lancamento = await tx.lancamentoFinanceiro.findFirst({ where: { id: linha.lancamentoConciliadoId, usuario_id: usuario.id } })
          if (!lancamento || lancamento.status !== 'PENDENTE') continue
          usados.add(linha.lancamentoConciliadoId)

          await tx.lancamentoFinanceiro.update({
            where: { id: lancamento.id },
            data: {
              status: 'PAGO',
              dt_pagamento: dataMovimento,
              banco_id: bancoId,
              saldo_banco_anterior: saldoAnterior,
              saldo_banco_posterior: saldoPosterior,
            },
          })
          await tx.movimentacaoBanco.create({
            data: {
              banco_id: bancoId,
              lancamento_id: lancamento.id,
              tipo: linha.tipoMovimento,
              descricao: linha.descricao,
              valor: linha.valor,
              saldo_anterior: saldoAnterior,
              saldo_posterior: saldoPosterior,
              dt_movimento: dataMovimento,
            },
          })
          conciliados++
        } else if (linha.acao === 'CRIAR' && linha.planoContasId) {
          const contaValida = await tx.planoContas.findFirst({ where: { id: linha.planoContasId, usuario_id: usuario.id } })
          if (!contaValida) continue

          const novoLancamento = await tx.lancamentoFinanceiro.create({
            data: {
              tipo: linha.tipoMovimento === 'ENTRADA' ? 'RECEITA' : 'DESPESA',
              descricao: linha.descricao,
              beneficiario: linha.beneficiario,
              valor: linha.valor,
              dt_vencimento: dataMovimento,
              dt_pagamento: dataMovimento,
              status: 'PAGO',
              forma_pagamento: linha.formaPagamento,
              plano_contas_id: linha.planoContasId,
              banco_id: bancoId,
              saldo_banco_anterior: saldoAnterior,
              saldo_banco_posterior: saldoPosterior,
              usuario_id: usuario.id,
            },
          })
          await tx.movimentacaoBanco.create({
            data: {
              banco_id: bancoId,
              lancamento_id: novoLancamento.id,
              tipo: linha.tipoMovimento,
              descricao: linha.descricao,
              valor: linha.valor,
              saldo_anterior: saldoAnterior,
              saldo_posterior: saldoPosterior,
              dt_movimento: dataMovimento,
            },
          })
          criados++
        } else {
          continue
        }

        saldoAtual = saldoPosterior
      }

      await tx.banco.update({ where: { id: bancoId }, data: { saldo_atual: saldoAtual } })
      saldoFinal = saldoAtual
    })

    revalidatePath('/financeiro/bancos')
    revalidatePath('/financeiro/contas-a-pagar')
    revalidatePath('/financeiro/contas-a-receber')
    revalidatePath('/financeiro/balancete')
    return { success: true, data: { criados, conciliados, saldo_atual: saldoFinal } }
  } catch (erro) {
    console.error('Erro ao confirmar importação de extrato:', erro)
    return { success: false, error: 'Erro ao importar o extrato.' }
  }
}
