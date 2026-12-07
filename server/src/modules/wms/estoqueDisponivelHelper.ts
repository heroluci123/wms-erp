import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import type { DbConnection } from '../../db/client.js'
import {
  estoqueCaixas,
  opInsumos,
  opItensPrevistos,
  ordensProducao,
  pedidos,
  pedidosItens,
  produtos,
  romaneios,
  romaneiosItens,
} from '../../db/schema/index.js'
import { toNum } from './helpers.js'

export type TxOrDb =
  | DbConnection['db']
  | Parameters<Parameters<DbConnection['db']['transaction']>[0]>[0]

export const OP_STATUS_RESERVA = ['RASCUNHO', 'LIBERADA', 'ABERTA'] as const
export const PEDIDO_STATUS_RESERVA = ['LIBERADO', 'EM_SEPARACAO'] as const

export interface SaldoLivreProduto {
  produto_id: string
  fisico_caixas: number
  fisico_kg: number
  peso_medio_cx: number
  reservado_op_caixas: number
  reservado_op_kg: number
  reservado_pedido_caixas: number
  reservado_pedido_kg: number
  reservado_total_caixas: number
  reservado_total_kg: number
  disponivel_caixas: number
  disponivel_kg: number
}

function caixasPorKg(kg: number, pesoMedioCx: number, jaBipadasCx = 0): number {
  if (kg <= 0.001 || pesoMedioCx <= 0) return 0
  const ratio = kg / pesoMedioCx
  if (jaBipadasCx > 0) {
    // Em itens de peso variável já parcialmente atendidos, pequenas sobras (< 50% de 1 caixa)
    // não consomem uma nova caixa inteira fechada na reserva.
    return ratio < 0.5 ? 0 : Math.max(1, Math.round(ratio))
  }
  return Math.max(1, Math.ceil(ratio - 0.01))
}

/**
 * Calcula o saldo realmente DISPONÍVEL PARA USO por produto (tenant + filial),
 * partindo das caixas físicas `DISPONIVEL` e abatendo:
 *  - Entradas previstas PENDENTES de OPs ativas (`RASCUNHO`, `LIBERADA`, `ABERTA`),
 *    descontando o que já foi fisicamente bipado em `op_insumos` (cujas caixas já
 *    saíram do status `DISPONIVEL` para `RESERVADA`, evitando dupla subtração);
 *  - Itens PENDENTES de Pedidos ativos (`LIBERADO`, `EM_SEPARACAO`),
 *    descontando o que já foi separado em `romaneios_itens` (já em `RESERVADA`).
 */
export async function calcularSaldosLivresProdutos(
  tx: TxOrDb,
  params: {
    tenantId: string
    filialId: string
    produtoIds?: string[]
    ignoreOpId?: string | null
    ignorePedidoId?: string | null
  },
): Promise<Map<string, SaldoLivreProduto>> {
  const filtroProdIds =
    params.produtoIds !== undefined ? [...new Set(params.produtoIds.filter(Boolean))] : null
  if (filtroProdIds !== null && filtroProdIds.length === 0) {
    return new Map()
  }

  const condFisico = [
    eq(estoqueCaixas.tenantId, params.tenantId),
    eq(estoqueCaixas.filialId, params.filialId),
    eq(estoqueCaixas.status, 'DISPONIVEL'),
  ]
  const condProds = [eq(produtos.tenantId, params.tenantId)]
  const condOpPrev = [
    eq(ordensProducao.tenantId, params.tenantId),
    eq(ordensProducao.filialId, params.filialId),
    inArray(ordensProducao.status, [...OP_STATUS_RESERVA]),
    eq(opItensPrevistos.tipo, 'ENTRADA'),
  ]
  const condOpIns = [
    eq(ordensProducao.tenantId, params.tenantId),
    eq(ordensProducao.filialId, params.filialId),
    inArray(ordensProducao.status, [...OP_STATUS_RESERVA]),
  ]
  const condPedItens = [
    eq(pedidos.tenantId, params.tenantId),
    eq(pedidos.filialId, params.filialId),
    inArray(pedidos.status, [...PEDIDO_STATUS_RESERVA]),
  ]
  const condPedSep = [
    eq(pedidos.tenantId, params.tenantId),
    eq(pedidos.filialId, params.filialId),
    inArray(pedidos.status, [...PEDIDO_STATUS_RESERVA]),
  ]

  if (filtroProdIds) {
    condFisico.push(inArray(estoqueCaixas.produtoId, filtroProdIds))
    condProds.push(inArray(produtos.id, filtroProdIds))
    condOpPrev.push(inArray(opItensPrevistos.produtoId, filtroProdIds))
    condOpIns.push(inArray(opInsumos.produtoId, filtroProdIds))
    condPedItens.push(inArray(pedidosItens.produtoId, filtroProdIds))
    condPedSep.push(inArray(romaneiosItens.produtoId, filtroProdIds))
  }

  if (params.ignoreOpId) {
    condOpPrev.push(ne(ordensProducao.id, params.ignoreOpId))
    condOpIns.push(ne(ordensProducao.id, params.ignoreOpId))
  }
  if (params.ignorePedidoId) {
    condPedItens.push(ne(pedidos.id, params.ignorePedidoId))
    condPedSep.push(ne(pedidos.id, params.ignorePedidoId))
  }

  const [fisicosRes, prodsRes, opPrevRes, opInsRes, pedItensRes, pedSepRes] = await Promise.all([
    tx
      .select({
        produto_id: estoqueCaixas.produtoId,
        fisico_caixas: sql<number>`COUNT(*)::int`,
        fisico_kg: sql<string>`COALESCE(ROUND(SUM(${estoqueCaixas.pesoKg}), 3), 0)`,
        peso_medio_cx: sql<string>`COALESCE(ROUND(AVG(${estoqueCaixas.pesoKg}), 4), 0)`,
      })
      .from(estoqueCaixas)
      .where(and(...condFisico))
      .groupBy(estoqueCaixas.produtoId),
    tx
      .select({
        id: produtos.id,
        peso_padrao_cx: produtos.pesoPadraoCx,
      })
      .from(produtos)
      .where(and(...condProds)),
    tx
      .select({
        op_id: opItensPrevistos.opId,
        produto_id: opItensPrevistos.produtoId,
        unidade_prevista: opItensPrevistos.unidadePrevista,
        qtd_caixas_prevista: opItensPrevistos.qtdCaixasPrevista,
        peso_kg_previsto: opItensPrevistos.pesoKgPrevisto,
      })
      .from(opItensPrevistos)
      .innerJoin(ordensProducao, eq(ordensProducao.id, opItensPrevistos.opId))
      .where(and(...condOpPrev)),
    tx
      .select({
        op_id: opInsumos.opId,
        produto_id: opInsumos.produtoId,
        cx_bipadas: sql<number>`COUNT(*)::int`,
        kg_bipado: sql<string>`COALESCE(SUM(${opInsumos.pesoKg}), 0)`,
      })
      .from(opInsumos)
      .innerJoin(ordensProducao, eq(ordensProducao.id, opInsumos.opId))
      .where(and(...condOpIns))
      .groupBy(opInsumos.opId, opInsumos.produtoId),
    tx
      .select({
        pedido_id: pedidosItens.pedidoId,
        produto_id: pedidosItens.produtoId,
        unidade_solicitada: pedidosItens.unidadeSolicitada,
        qtd_caixas_solicitada: pedidosItens.qtdCaixasSolicitada,
        qtd_kg_solicitada: pedidosItens.qtdKgSolicitada,
      })
      .from(pedidosItens)
      .innerJoin(pedidos, eq(pedidos.id, pedidosItens.pedidoId))
      .where(and(...condPedItens)),
    tx
      .select({
        pedido_id: romaneios.pedidoId,
        produto_id: romaneiosItens.produtoId,
        cx_separadas: sql<number>`COUNT(*)::int`,
        kg_separado: sql<string>`COALESCE(SUM(${romaneiosItens.pesoKg}), 0)`,
      })
      .from(romaneiosItens)
      .innerJoin(romaneios, eq(romaneios.id, romaneiosItens.romaneioId))
      .innerJoin(pedidos, eq(pedidos.id, romaneios.pedidoId))
      .where(and(...condPedSep))
      .groupBy(romaneios.pedidoId, romaneiosItens.produtoId),
  ])

  const pesoPadraoMap = new Map<string, number>()
  for (const p of prodsRes) {
    pesoPadraoMap.set(p.id, toNum(p.peso_padrao_cx, 0))
  }

  const fisicoMap = new Map<
    string,
    { fisico_caixas: number; fisico_kg: number; peso_medio_cx: number }
  >()
  for (const f of fisicosRes) {
    const cx = Number(f.fisico_caixas || 0)
    const kg = toNum(f.fisico_kg, 0)
    const mediaRaw = toNum(f.peso_medio_cx, 0)
    const media =
      mediaRaw > 0
        ? mediaRaw
        : cx > 0 && kg > 0
          ? Number((kg / cx).toFixed(4))
          : pesoPadraoMap.get(f.produto_id) || 0
    fisicoMap.set(f.produto_id, { fisico_caixas: cx, fisico_kg: kg, peso_medio_cx: media })
  }

  const getPesoMedioRef = (produtoId: string): number => {
    const fis = fisicoMap.get(produtoId)
    if (fis && fis.peso_medio_cx > 0) return fis.peso_medio_cx
    return pesoPadraoMap.get(produtoId) || 0
  }

  // 1. Consolidar insumos já bipados por (op_id, produto_id)
  const opInsMap = new Map<string, { cx: number; kg: number }>()
  for (const row of opInsRes) {
    opInsMap.set(`${row.op_id}_${row.produto_id}`, {
      cx: Number(row.cx_bipadas || 0),
      kg: toNum(row.kg_bipado, 0),
    })
  }

  // Agrupar previstos de ENTRADA por (op_id, produto_id) para lidar com eventuais linhas repetidas na mesma OP
  const opPrevAgrupado = new Map<
    string,
    { op_id: string; produto_id: string; isCx: boolean; prevCx: number; prevKg: number }
  >()
  for (const row of opPrevRes) {
    const key = `${row.op_id}_${row.produto_id}`
    const qCx = toNum(row.qtd_caixas_prevista, 0)
    const qKg = toNum(row.peso_kg_previsto, 0)
    const linhaIsCx = row.unidade_prevista === 'CX' || (qCx > 0 && qKg <= 0)
    const cur = opPrevAgrupado.get(key) || {
      op_id: row.op_id,
      produto_id: row.produto_id,
      isCx: false,
      prevCx: 0,
      prevKg: 0,
    }
    if (linhaIsCx) cur.isCx = true
    cur.prevCx += qCx
    cur.prevKg += qKg
    opPrevAgrupado.set(key, cur)
  }

  const resOpMap = new Map<string, { cx: number; cxExato: number; kg: number }>()
  for (const [key, prev] of opPrevAgrupado.entries()) {
    const ja = opInsMap.get(key) || { cx: 0, kg: 0 }
    const mediaRef = getPesoMedioRef(prev.produto_id)
    let pendCx = 0
    let pendCxExato = 0
    let pendKg = 0

    if (prev.isCx && prev.prevCx > 0) {
      pendCx = Math.max(0, Math.round(prev.prevCx) - ja.cx)
      pendCxExato = pendCx
      if (pendCx > 0) {
        pendKg =
          mediaRef > 0
            ? Number((pendCx * mediaRef).toFixed(3))
            : Math.max(0, Number((prev.prevKg - ja.kg).toFixed(3)))
      }
    } else if (prev.prevKg > 0) {
      pendKg = Math.max(0, Number((prev.prevKg - ja.kg).toFixed(3)))
      if (pendKg <= 0.001) {
        pendKg = 0
      } else {
        pendCx = caixasPorKg(pendKg, mediaRef, ja.cx)
      }
    }

    if (pendCx > 0 || pendKg > 0) {
      const acc = resOpMap.get(prev.produto_id) || { cx: 0, cxExato: 0, kg: 0 }
      acc.cx += pendCx
      acc.cxExato += pendCxExato
      acc.kg = Number((acc.kg + pendKg).toFixed(3))
      resOpMap.set(prev.produto_id, acc)
    }
  }

  // 2. Consolidar itens já separados em romaneios por (pedido_id, produto_id)
  const pedSepMap = new Map<string, { cx: number; kg: number }>()
  for (const row of pedSepRes) {
    if (!row.pedido_id) continue
    pedSepMap.set(`${row.pedido_id}_${row.produto_id}`, {
      cx: Number(row.cx_separadas || 0),
      kg: toNum(row.kg_separado, 0),
    })
  }

  const pedItensAgrupado = new Map<
    string,
    { pedido_id: string; produto_id: string; isCx: boolean; prevCx: number; prevKg: number }
  >()
  for (const row of pedItensRes) {
    const key = `${row.pedido_id}_${row.produto_id}`
    const qCx = toNum(row.qtd_caixas_solicitada, 0)
    const qKg = toNum(row.qtd_kg_solicitada, 0)
    const linhaIsCx = row.unidade_solicitada === 'CX' && qCx > 0
    const cur = pedItensAgrupado.get(key) || {
      pedido_id: row.pedido_id,
      produto_id: row.produto_id,
      isCx: false,
      prevCx: 0,
      prevKg: 0,
    }
    if (linhaIsCx) cur.isCx = true
    cur.prevCx += qCx
    cur.prevKg += qKg
    pedItensAgrupado.set(key, cur)
  }

  const resPedMap = new Map<string, { cx: number; cxExato: number; kg: number }>()
  for (const [key, item] of pedItensAgrupado.entries()) {
    const ja = pedSepMap.get(key) || { cx: 0, kg: 0 }
    const mediaRef = getPesoMedioRef(item.produto_id)
    let pendCx = 0
    let pendCxExato = 0
    let pendKg = 0

    if (item.isCx && item.prevCx > 0) {
      pendCx = Math.max(0, Math.round(item.prevCx) - ja.cx)
      pendCxExato = pendCx
      if (pendCx > 0) {
        pendKg =
          mediaRef > 0
            ? Number((pendCx * mediaRef).toFixed(3))
            : Math.max(0, Number((item.prevKg - ja.kg).toFixed(3)))
      }
    } else if (item.prevKg > 0) {
      pendKg = Math.max(0, Number((item.prevKg - ja.kg).toFixed(3)))
      if (pendKg <= 0.001) {
        pendKg = 0
      } else {
        pendCx = caixasPorKg(pendKg, mediaRef, ja.cx)
      }
    }

    if (pendCx > 0 || pendKg > 0) {
      const acc = resPedMap.get(item.produto_id) || { cx: 0, cxExato: 0, kg: 0 }
      acc.cx += pendCx
      acc.cxExato += pendCxExato
      acc.kg = Number((acc.kg + pendKg).toFixed(3))
      resPedMap.set(item.produto_id, acc)
    }
  }

  // 3. Montar mapa consolidado final
  const allProdIds = new Set<string>([
    ...fisicoMap.keys(),
    ...resOpMap.keys(),
    ...resPedMap.keys(),
    ...(filtroProdIds || []),
  ])

  const result = new Map<string, SaldoLivreProduto>()
  for (const pid of allProdIds) {
    const fis = fisicoMap.get(pid) || {
      fisico_caixas: 0,
      fisico_kg: 0,
      peso_medio_cx: pesoPadraoMap.get(pid) || 0,
    }
    const rOp = resOpMap.get(pid) || { cx: 0, cxExato: 0, kg: 0 }
    const rPed = resPedMap.get(pid) || { cx: 0, cxExato: 0, kg: 0 }

    const reservadoTotalCx = rOp.cx + rPed.cx
    const reservadoTotalKg = Number((rOp.kg + rPed.kg).toFixed(3))
    const reservadoExatoCx = rOp.cxExato + rPed.cxExato

    let dispKg = Math.max(0, Number((fis.fisico_kg - reservadoTotalKg).toFixed(3)))
    let dispCx = Math.max(0, fis.fisico_caixas - reservadoTotalCx)

    if (fis.fisico_caixas > 0 && reservadoExatoCx >= fis.fisico_caixas) {
      dispCx = 0
      dispKg = 0
    }
    if (dispKg <= 0.001) {
      dispKg = 0
      dispCx = 0
    }

    result.set(pid, {
      produto_id: pid,
      fisico_caixas: fis.fisico_caixas,
      fisico_kg: fis.fisico_kg,
      peso_medio_cx: fis.peso_medio_cx,
      reservado_op_caixas: rOp.cx,
      reservado_op_kg: rOp.kg,
      reservado_pedido_caixas: rPed.cx,
      reservado_pedido_kg: rPed.kg,
      reservado_total_caixas: reservadoTotalCx,
      reservado_total_kg: reservadoTotalKg,
      disponivel_caixas: dispCx,
      disponivel_kg: dispKg,
    })
  }

  return result
}
