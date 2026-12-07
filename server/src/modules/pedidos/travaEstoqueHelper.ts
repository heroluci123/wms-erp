import { and, eq, inArray, sql } from 'drizzle-orm'
import type { DbConnection } from '../../db/client.js'
import {
  pendenciasSetor,
  produtos,
} from '../../db/schema/index.js'
import { uuidv7 } from '../../utils/uuid.js'
import { toNum } from '../wms/helpers.js'
import { calcularSaldosLivresProdutos } from '../wms/estoqueDisponivelHelper.js'

type TxOrDb = DbConnection['db'] | Parameters<Parameters<DbConnection['db']['transaction']>[0]>[0]

export interface ItemInsuficiente {
  produto_id: string
  codigo: string
  descricao: string
  solicitado_kg: number
  fisico_kg: number
  comprometido_outros_kg: number
  comprometido_ops_kg?: number
  comprometido_pedidos_kg?: number
  disponivel_kg: number
  deficit_kg: number
}

export async function verificarEstoquePedido(
  tx: TxOrDb,
  params: {
    tenantId: string
    filialId: string
    ignorePedidoId?: string
    itens: Array<{ produto_id: string; qtd_kg_solicitada: number }>
  },
): Promise<{ suficiente: boolean; insuficientes: ItemInsuficiente[] }> {
  if (!params.itens.length) return { suficiente: true, insuficientes: [] }
  const prodIds = [...new Set(params.itens.map((i) => i.produto_id))]

  const [saldosLivres, prodsRes] = await Promise.all([
    calcularSaldosLivresProdutos(tx, {
      tenantId: params.tenantId,
      filialId: params.filialId,
      produtoIds: prodIds,
      ignorePedidoId: params.ignorePedidoId || null,
    }),
    tx
      .select({ id: produtos.id, codigo: produtos.codigo, descricao: produtos.descricao })
      .from(produtos)
      .where(inArray(produtos.id, prodIds)),
  ])

  const prodMap = new Map(prodsRes.map((p) => [p.id, p]))
  const insuficientes: ItemInsuficiente[] = []

  for (const it of params.itens) {
    const sol = toNum(it.qtd_kg_solicitada, 0)
    const s = saldosLivres.get(it.produto_id)
    const fisico = s?.fisico_kg || 0
    const comprometidoPedidos = s?.reservado_pedido_kg || 0
    const comprometidoOps = s?.reservado_op_kg || 0
    const comprometidoOutros = s?.reservado_total_kg || 0
    const disp = s?.disponivel_kg || 0
    if (sol > disp + 0.001) {
      const p = prodMap.get(it.produto_id)
      insuficientes.push({
        produto_id: it.produto_id,
        codigo: p?.codigo || '',
        descricao: p?.descricao || 'Produto',
        solicitado_kg: Number(sol.toFixed(3)),
        fisico_kg: Number(fisico.toFixed(3)),
        comprometido_outros_kg: Number(comprometidoOutros.toFixed(3)),
        comprometido_ops_kg: Number(comprometidoOps.toFixed(3)),
        comprometido_pedidos_kg: Number(comprometidoPedidos.toFixed(3)),
        disponivel_kg: disp,
        deficit_kg: Number((sol - disp).toFixed(3)),
      })
    }
  }

  return { suficiente: insuficientes.length === 0, insuficientes }
}

export function formatarResumoTravaEstoque(insuficientes: ItemInsuficiente[]): string {
  if (!insuficientes.length) return 'Estoque insuficiente na câmara.'
  const partes = insuficientes.slice(0, 3).map((x) => {
    const labelProd = `${x.codigo ? `[${x.codigo}] ` : ''}${x.descricao}`
    if (x.fisico_kg >= x.solicitado_kg && x.comprometido_outros_kg > 0) {
      const origemReserva =
        (x.comprometido_ops_kg || 0) > 0 && (x.comprometido_pedidos_kg || 0) > 0
          ? 'outros pedidos e OPs'
          : (x.comprometido_ops_kg || 0) > 0
            ? 'OPs em aberto'
            : 'outros pedidos'
      return `${labelProd} (físico ${x.fisico_kg.toFixed(2)} kg já reservado em ${origemReserva} — livre ${x.disponivel_kg.toFixed(2)} kg)`
    }
    return `${labelProd} (falta ${x.deficit_kg.toFixed(2)} kg — disponível ${x.disponivel_kg.toFixed(2)} kg)`
  })
  const sufixoMais = insuficientes.length > 3 ? ` +${insuficientes.length - 3} item(ns)` : ''
  const todosComprometidos = insuficientes.every((x) => x.fisico_kg >= x.solicitado_kg && x.comprometido_outros_kg > 0)
  const temOp = insuficientes.some((x) => (x.comprometido_ops_kg || 0) > 0)
  const temPed = insuficientes.some((x) => (x.comprometido_pedidos_kg || 0) > 0)
  const prefixo = todosComprometidos
    ? temOp && !temPed
      ? 'Estoque comprometido por OPs em aberto'
      : temOp && temPed
        ? 'Estoque comprometido por outros pedidos e OPs'
        : 'Estoque comprometido por outros pedidos'
    : 'Estoque insuficiente'
  return `${prefixo}: ${partes.join(', ')}${sufixoMais}`
}

export async function registrarPendenciaTravaEstoque(
  tx: TxOrDb,
  params: {
    tenantId: string
    filialId: string
    pedidoId: string
    codigoPedido: string
    clienteNome: string
    insuficientes: ItemInsuficiente[]
  },
): Promise<void> {
  const motivoClaro = formatarResumoTravaEstoque(params.insuficientes)
  const titulo = `${params.codigoPedido} — ${params.clienteNome}: ${motivoClaro}. Cadeado aguardando liberação p/ operação.`

  const [existente] = await tx
    .select({ id: pendenciasSetor.id })
    .from(pendenciasSetor)
    .where(
      and(
        eq(pendenciasSetor.tenantId, params.tenantId),
        eq(pendenciasSetor.referenciaId, params.pedidoId),
        eq(pendenciasSetor.tipoPendencia, 'TRAVA_ESTOQUE_PEDIDO'),
        sql`${pendenciasSetor.status} != 'CONCLUIDA'`,
      ),
    )
    .limit(1)

  if (existente) {
    await tx
      .update(pendenciasSetor)
      .set({ titulo, prioridade: 4 })
      .where(eq(pendenciasSetor.id, existente.id))
  } else {
    await tx.insert(pendenciasSetor).values({
      id: uuidv7(),
      tenantId: params.tenantId,
      filialId: params.filialId,
      setorDestino: 'SUPPLY_CHAIN',
      tipoPendencia: 'TRAVA_ESTOQUE_PEDIDO',
      referenciaTabela: 'pedidos',
      referenciaId: params.pedidoId,
      titulo,
      prioridade: 4,
      status: 'PENDENTE',
    })
  }
}
