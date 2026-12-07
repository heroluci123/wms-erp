import type { FastifyInstance } from 'fastify'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { DbConnection } from '../../db/client.js'
import {
  caixasHistorico,
  estoqueCaixas,
  fornecedores,
  opInsumos,
  opItensPrevistos,
  opRetornos,
  ordensProducao,
  paletes,
  produtoArvore,
  produtoEspecificacoes,
  produtos,
  taras,
} from '../../db/schema/index.js'
import { calcularEPersistirCustosOp, resolverPrecoVendaRefKg } from './costEngine.js'
import { registrarRemessaAutomaticaNaOp } from '../interunidades/helpers.js'
import { createAuthMiddleware, HttpError } from '../../middlewares/auth.js'
import { uuidv7 } from '../../utils/uuid.js'
import {
  gerarCodigoDocumento,
  gerarLotePorData,
  gerarProximosEansInternos,
  hojeIsoLocal,
  normalizeCaixaRow,
  parseUuidOrBadRequest,
  recalcularPosicaoEnderecos,
  registrarHistoricoCaixa,
  registrarMovimentacaoLog,
  resolverTaraPeso,
  toDec,
  toNum,
  validarPesagemTaraPayload,
} from '../wms/helpers.js'
import { calcularSaldosLivresProdutos } from '../wms/estoqueDisponivelHelper.js'

const PERM_OP_READ = [
  'retorno_producao',
  'producao_entrada',
  'producao_saida',
  'producao_criar_op',
  'relatorios_producao',
]

export function registerProducaoRoutes(app: FastifyInstance, conn: DbConnection): void {
  const { requirePermission } = createAuthMiddleware(app, conn)

  app.get(
    '/api/ops',
    { preHandler: requirePermission(PERM_OP_READ, { write: false, bloquearCliente: true }) },
    async (req) => {
      const ctx = req.authCtx!
      const status = String((req.query as { status?: string }).status || 'TODAS').trim()

      const rows = await conn.db
        .select({
          id: ordensProducao.id,
          codigo: ordensProducao.codigo,
          nome: ordensProducao.nome,
          status: ordensProducao.status,
          operador_nome: ordensProducao.operadorNome,
          criado_por_nome: ordensProducao.criadoPorNome,
          cliente: ordensProducao.cliente,
          endereco: ordensProducao.endereco,
          data_producao: ordensProducao.dataProducao,
          observacoes: ordensProducao.observacoes,
          rendimento_pct: ordensProducao.rendimentoPct,
          perda_pct: ordensProducao.perdaPct,
          custo_mp_total: ordensProducao.custoMpTotal,
          custo_embalagens: ordensProducao.custoEmbalagens,
          custo_mo_indireto: ordensProducao.custoMoIndireto,
          reaberta: ordensProducao.reaberta,
          liberada_em: ordensProducao.liberadaEm,
          created_at: ordensProducao.createdAt,
          updated_at: ordensProducao.updatedAt,
          qtd_insumos: sql<number>`(SELECT COUNT(*)::int FROM op_insumos oi WHERE oi.op_id = "ordens_producao"."id")`,
          peso_insumos: sql<string>`COALESCE((SELECT SUM(oi.peso_kg) FROM op_insumos oi WHERE oi.op_id = "ordens_producao"."id"), 0)`,
          qtd_retornos: sql<number>`(SELECT COUNT(*)::int FROM op_retornos oret WHERE oret.op_id = "ordens_producao"."id")`,
          peso_retornos: sql<string>`COALESCE((SELECT SUM(oret.peso_kg) FROM op_retornos oret WHERE oret.op_id = "ordens_producao"."id"), 0)`,
          qtd_prev_entrada: sql<number>`(SELECT COUNT(*)::int FROM op_itens_previstos oip WHERE oip.op_id = "ordens_producao"."id" AND oip.tipo = 'ENTRADA')`,
          qtd_prev_saida: sql<number>`(SELECT COUNT(*)::int FROM op_itens_previstos oip WHERE oip.op_id = "ordens_producao"."id" AND oip.tipo = 'SAIDA')`,
        })
        .from(ordensProducao)
        .where(
          and(
            eq(ordensProducao.tenantId, ctx.tenantId),
            eq(ordensProducao.filialId, ctx.filialId),
            status === 'ATIVAS'
              ? sql`${ordensProducao.status} IN ('RASCUNHO', 'LIBERADA', 'ABERTA')`
              : status === 'EXECUTAVEIS' || status === 'ABERTA'
                ? sql`${ordensProducao.status} IN ('LIBERADA', 'ABERTA')`
                : status && status !== 'TODAS'
                  ? eq(ordensProducao.status, status)
                  : sql`TRUE`,
          ),
        )
        .orderBy(desc(ordensProducao.createdAt))
        .limit(200)

      return {
        data: rows.map((r) => ({
          ...r,
          peso_insumos: toNum(r.peso_insumos, 0),
          peso_retornos: toNum(r.peso_retornos, 0),
          rendimento_pct: r.rendimento_pct != null ? toNum(r.rendimento_pct, 0) : null,
          perda_pct: r.perda_pct != null ? toNum(r.perda_pct, 0) : null,
          custo_mp_total: toNum(r.custo_mp_total, 0),
          custo_embalagens: toNum(r.custo_embalagens, 0),
          custo_mo_indireto: toNum(r.custo_mo_indireto, 0),
        })),
      }
    },
  )

  app.get(
    '/api/ops/produtos-saldo',
    { preHandler: requirePermission([...PERM_OP_READ, 'produtos'], { write: false, bloquearCliente: true }) },
    async (req) => {
      const ctx = req.authCtx!
      const q = req.query as { ignoreOpId?: string }
      const ignoreOpId = q.ignoreOpId ? parseUuidOrBadRequest(q.ignoreOpId, 'ignoreOpId') : null

      const [rows, saldosLivres] = await Promise.all([
        conn.db
          .select({
            id: produtos.id,
            codigo: produtos.codigo,
            ean: produtos.ean,
            descricao: produtos.descricao,
            unidade: produtos.unidade,
            grupo: produtos.grupo,
            tipo_produto: produtos.tipoProduto,
            classificacao: produtos.classificacao,
            peso_padrao_cx: produtos.pesoPadraoCx,
          })
          .from(produtos)
          .where(and(eq(produtos.tenantId, ctx.tenantId), eq(produtos.ativo, 1)))
          .orderBy(produtos.descricao),
        calcularSaldosLivresProdutos(conn.db, {
          tenantId: ctx.tenantId,
          filialId: ctx.filialId,
          ignoreOpId,
        }),
      ])

      return {
        data: rows.map((r) => {
          const s = saldosLivres.get(r.id)
          const pesoPadrao = r.peso_padrao_cx != null ? toNum(r.peso_padrao_cx, 0) : null
          const cxDisp = s?.disponivel_caixas ?? 0
          const kgDisp = s?.disponivel_kg ?? 0
          const media = s?.peso_medio_cx || pesoPadrao || 0
          return {
            ...r,
            qtd_caixas: cxDisp,
            saldo_caixas: cxDisp,
            saldo_kg: kgDisp,
            saldo_fisico_caixas: s?.fisico_caixas ?? 0,
            saldo_fisico_kg: s?.fisico_kg ?? 0,
            reservado_op_caixas: s?.reservado_op_caixas ?? 0,
            reservado_op_kg: s?.reservado_op_kg ?? 0,
            reservado_pedido_caixas: s?.reservado_pedido_caixas ?? 0,
            reservado_pedido_kg: s?.reservado_pedido_kg ?? 0,
            reservado_total_caixas: s?.reservado_total_caixas ?? 0,
            reservado_total_kg: s?.reservado_total_kg ?? 0,
            peso_padrao_cx: pesoPadrao,
            peso_medio_cx: media,
          }
        }),
      }
    },
  )

  app.get(
    '/api/ops/dossies',
    {
      preHandler: requirePermission(['relatorios_producao', 'retorno_producao', 'producao_criar_op'], {
        write: false,
        bloquearCliente: false,
      }),
    },
    async (req) => {
      const ctx = req.authCtx!
      const modoCliente = ctx.operador.nivel === 'CLIENTE'
      const q = req.query as {
        dataInicio?: string
        dataFim?: string
        cliente?: string
        endereco?: string
        opId?: string
      }

      const conds = [
        eq(ordensProducao.tenantId, ctx.tenantId),
        eq(ordensProducao.filialId, ctx.filialId),
      ]
      if (modoCliente) conds.push(eq(ordensProducao.status, 'FECHADA'))
      if (q.opId) {
        conds.push(eq(ordensProducao.id, parseUuidOrBadRequest(q.opId, 'opId')))
      } else if (q.dataInicio && q.dataFim) {
        conds.push(
          sql`DATE(COALESCE(${ordensProducao.dataProducao}, ${ordensProducao.createdAt}::date)) BETWEEN ${q.dataInicio} AND ${q.dataFim}`,
        )
      }
      if (q.cliente && q.cliente !== 'TODOS') conds.push(eq(ordensProducao.cliente, q.cliente))
      if (q.endereco && q.endereco !== 'TODOS') conds.push(eq(ordensProducao.endereco, q.endereco))

      const ops = await conn.db
        .select()
        .from(ordensProducao)
        .where(and(...conds))
        .orderBy(desc(ordensProducao.createdAt))
        .limit(100)

      if (ops.length === 0) return { data: [] }

      const opIds = ops.map((o) => o.id)
      const [insumos, retornos, previstos] = await Promise.all([
        conn.db
          .select({
            op_id: opInsumos.opId,
            item_id: opInsumos.id,
            caixa_id: opInsumos.caixaId,
            peso_kg: opInsumos.pesoKg,
            peso_bruto_kg: sql<string | null>`COALESCE(${opInsumos.pesoBrutoKg}, ${estoqueCaixas.pesoBrutoKg})`,
            tara_kg: sql<string | null>`COALESCE(${opInsumos.taraKg}, ${estoqueCaixas.taraKg})`,
            qtd_pecas: sql<number | null>`COALESCE(${opInsumos.qtdPecas}, ${estoqueCaixas.qtdPecas})`,
            data_producao: sql<string | null>`COALESCE(${opInsumos.dataProducao}, ${estoqueCaixas.dataProducao})`,
            data_entrada: opInsumos.createdAt,
            data_entrada_estoque: estoqueCaixas.createdAt,
            created_at: opInsumos.createdAt,
            lote: sql<string>`COALESCE(NULLIF(${opInsumos.lote}, ''), ${estoqueCaixas.lote}, '')`,
            ean_caixa: estoqueCaixas.eanCaixa,
            validade: estoqueCaixas.validade,
            caixa_status: estoqueCaixas.status,
            produto_id: produtos.id,
            produto_codigo: produtos.codigo,
            produto_descricao: produtos.descricao,
            produto_grupo: produtos.grupo,
          })
          .from(opInsumos)
          .innerJoin(estoqueCaixas, eq(estoqueCaixas.id, opInsumos.caixaId))
          .innerJoin(produtos, eq(produtos.id, opInsumos.produtoId))
          .where(inArray(opInsumos.opId, opIds)),
        conn.db
          .select({
            op_id: opRetornos.opId,
            item_id: opRetornos.id,
            caixa_id: opRetornos.caixaId,
            peso_kg: opRetornos.pesoKg,
            peso_bruto_kg: sql<string | null>`COALESCE(${opRetornos.pesoBrutoKg}, ${estoqueCaixas.pesoBrutoKg})`,
            tara_kg: sql<string | null>`COALESCE(${opRetornos.taraKg}, ${estoqueCaixas.taraKg})`,
            qtd_pecas: sql<number | null>`COALESCE(${opRetornos.qtdPecas}, ${estoqueCaixas.qtdPecas})`,
            data_producao: sql<string | null>`COALESCE(${opRetornos.dataProducao}, ${estoqueCaixas.dataProducao})`,
            data_entrada: sql<Date>`COALESCE(${estoqueCaixas.createdAt}, ${opRetornos.createdAt})`,
            created_at: opRetornos.createdAt,
            validade: sql<string | null>`COALESCE(${opRetornos.validade}, ${estoqueCaixas.validade})`,
            lote: sql<string>`COALESCE(NULLIF(${opRetornos.lote}, ''), ${estoqueCaixas.lote}, '')`,
            ean_caixa: estoqueCaixas.eanCaixa,
            caixa_status: estoqueCaixas.status,
            caixa_endereco: estoqueCaixas.endereco,
            romaneio_codigo: sql<string | null>`(SELECT r.codigo FROM romaneios_itens ri JOIN romaneios r ON r.id = ri.romaneio_id WHERE ri.caixa_id = ${estoqueCaixas.id} ORDER BY CASE WHEN r.status = 'EXPEDIDO' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 1)`,
            romaneio_status: sql<string | null>`(SELECT r.status FROM romaneios_itens ri JOIN romaneios r ON r.id = ri.romaneio_id WHERE ri.caixa_id = ${estoqueCaixas.id} ORDER BY CASE WHEN r.status = 'EXPEDIDO' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 1)`,
            romaneio_cliente: sql<string | null>`(SELECT r.cliente FROM romaneios_itens ri JOIN romaneios r ON r.id = ri.romaneio_id WHERE ri.caixa_id = ${estoqueCaixas.id} ORDER BY CASE WHEN r.status = 'EXPEDIDO' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 1)`,
            romaneio_expedido_em: sql<Date | null>`(SELECT r.expedido_at FROM romaneios_itens ri JOIN romaneios r ON r.id = ri.romaneio_id WHERE ri.caixa_id = ${estoqueCaixas.id} ORDER BY CASE WHEN r.status = 'EXPEDIDO' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 1)`,
            produto_id: produtos.id,
            produto_codigo: produtos.codigo,
            produto_descricao: produtos.descricao,
            produto_grupo: produtos.grupo,
          })
          .from(opRetornos)
          .innerJoin(estoqueCaixas, eq(estoqueCaixas.id, opRetornos.caixaId))
          .innerJoin(produtos, eq(produtos.id, opRetornos.produtoId))
          .where(inArray(opRetornos.opId, opIds)),
        conn.db
          .select({
            op_id: opItensPrevistos.opId,
            tipo: opItensPrevistos.tipo,
            produto_id: opItensPrevistos.produtoId,
            qtd_caixas_prevista: opItensPrevistos.qtdCaixasPrevista,
            peso_kg_previsto: opItensPrevistos.pesoKgPrevisto,
            unidade_prevista: opItensPrevistos.unidadePrevista,
            produto_codigo: produtos.codigo,
            produto_descricao: produtos.descricao,
          })
          .from(opItensPrevistos)
          .innerJoin(produtos, eq(produtos.id, opItensPrevistos.produtoId))
          .where(inArray(opItensPrevistos.opId, opIds)),
      ])

      const data = ops.map((op) => {
        const ins = insumos
          .filter((i) => i.op_id === op.id)
          .map((i) => ({
            ...i,
            peso_kg: toNum(i.peso_kg, 0),
            peso_bruto_kg: toNum(i.peso_bruto_kg, toNum(i.peso_kg, 0) + toNum(i.tara_kg, 0)),
            tara_kg: toNum(i.tara_kg, 0),
          }))
        const rets = retornos
          .filter((r) => r.op_id === op.id)
          .map((r) => {
            const st = String(r.caixa_status || '').toUpperCase()
            const romSt = String(r.romaneio_status || '').toUpperCase()
            const expedida = st === 'SAIDA' || st === 'EXPEDIDA' || st === 'EXPEDIDO' || romSt === 'EXPEDIDO'
            return {
              ...r,
              expedida,
              peso_kg: toNum(r.peso_kg, 0),
              peso_bruto_kg: toNum(r.peso_bruto_kg, toNum(r.peso_kg, 0) + toNum(r.tara_kg, 0)),
              tara_kg: toNum(r.tara_kg, 0),
            }
          })
        const prev = previstos.filter((p) => p.op_id === op.id)
        const totalEntradaKg = Number(ins.reduce((acc, i) => acc + i.peso_kg, 0).toFixed(2))
        const totalEntradaBrutoKg = Number(ins.reduce((acc, i) => acc + i.peso_bruto_kg, 0).toFixed(2))
        const totalSaidaKg = Number(rets.reduce((acc, r) => acc + r.peso_kg, 0).toFixed(2))
        const totalSaidaBrutoKg = Number(rets.reduce((acc, r) => acc + r.peso_bruto_kg, 0).toFixed(2))
        const diferencaKg = Number((totalSaidaKg - totalEntradaKg).toFixed(2))
        const quebraKg = totalEntradaKg > totalSaidaKg ? Number((totalEntradaKg - totalSaidaKg).toFixed(2)) : 0
        const rendimentoCalc =
          totalEntradaKg > 0
            ? Number(((totalSaidaKg / totalEntradaKg) * 100).toFixed(1))
            : op.rendimentoPct != null
              ? Number(toNum(op.rendimentoPct, 0).toFixed(1))
              : 0
        return {
          id: op.id,
          codigo: op.codigo,
          nome: op.nome,
          status: op.status,
          cliente: op.cliente,
          endereco: op.endereco,
          data_producao: op.dataProducao || op.createdAt.toISOString().slice(0, 10),
          created_at: op.createdAt,
          operador_nome: modoCliente ? null : op.operadorNome,
          criado_por_nome: modoCliente ? null : op.criadoPorNome || op.operadorNome,
          observacoes: op.observacoes,
          rendimento_pct: op.rendimentoPct != null ? toNum(op.rendimentoPct, 0) : rendimentoCalc,
          perda_pct: op.perdaPct != null ? toNum(op.perdaPct, 0) : Number((100 - rendimentoCalc).toFixed(2)),
          rendimento_calc: rendimentoCalc,
          diferenca_kg: diferencaKg,
          quebra_kg: quebraKg,
          insumos: ins,
          retornos: rets,
          previstos_entrada: prev.filter((p) => p.tipo === 'ENTRADA'),
          previstos_saida: prev.filter((p) => p.tipo === 'SAIDA'),
          peso_insumos: totalEntradaKg,
          peso_insumos_bruto: totalEntradaBrutoKg,
          peso_retornos: totalSaidaKg,
          peso_retornos_bruto: totalSaidaBrutoKg,
          total_entrada_caixas: ins.length,
          total_saida_caixas: rets.length,
          total_entrada_kg: totalEntradaKg,
          total_entrada_bruto_kg: totalEntradaBrutoKg,
          total_saida_kg: totalSaidaKg,
          total_saida_bruto_kg: totalSaidaBrutoKg,
        }
      })

      return { data }
    },
  )

  app.post('/api/ops', { preHandler: requirePermission('producao_criar_op') }, async (req, reply) => {
    const ctx = req.authCtx!
    const body = req.body as {
      nome?: string
      cliente?: string
      endereco?: string
      data_producao?: string
      observacoes?: string
      status?: 'RASCUNHO' | 'LIBERADA' | 'ABERTA'
      itensPrevistos?: Array<{
        tipo: 'ENTRADA' | 'SAIDA'
        produto_id: string
        qtd_caixas_prevista?: number | null
        peso_kg_previsto?: number | null
        unidade_prevista?: 'KG' | 'CX'
        observacao?: string
      }>
    }

    const itens = Array.isArray(body.itensPrevistos) ? body.itensPrevistos : []
    if (!itens.some((i) => i.tipo === 'ENTRADA')) {
      throw new HttpError(400, 'É obrigatório informar ao menos 1 Matéria-Prima de ENTRADA para criar uma OP.')
    }

    const op = await conn.db.transaction(async (tx) => {
      const codigo = await gerarCodigoDocumento(tx, ctx.tenantId, 'OP', 'OP', 3)
      const id = uuidv7()
      const statusInicial = body.status || 'LIBERADA'
      const dataProd = body.data_producao || hojeIsoLocal()

      await tx.insert(ordensProducao).values({
        id,
        tenantId: ctx.tenantId,
        filialId: ctx.filialId,
        codigo,
        nome: (body.nome || '').trim() || `OP ${codigo}`,
        status: statusInicial,
        operadorId: ctx.operador.id,
        operadorNome: ctx.operador.nome,
        cliente: (body.cliente || 'INTERNO').trim() || 'INTERNO',
        endereco: (body.endereco || 'PRODUCAO').trim().toUpperCase() || 'PRODUCAO',
        dataProducao: dataProd,
        observacoes: (body.observacoes || '').trim(),
        criadoPorId: ctx.operador.id,
        criadoPorNome: ctx.operador.nome,
        liberadaEm: statusInicial === 'LIBERADA' ? new Date() : null,
      })

      if (itens.length > 0) {
        await tx.insert(opItensPrevistos).values(
          itens.map((it) => ({
            id: uuidv7(),
            tenantId: ctx.tenantId,
            opId: id,
            tipo: it.tipo === 'SAIDA' ? 'SAIDA' : 'ENTRADA',
            produtoId: parseUuidOrBadRequest(it.produto_id, 'produto_id'),
            qtdCaixasPrevista:
              it.qtd_caixas_prevista != null ? String(toNum(it.qtd_caixas_prevista, 0)) : null,
            pesoKgPrevisto:
              it.peso_kg_previsto != null ? toDec(toNum(it.peso_kg_previsto, 0), 3) : null,
            unidadePrevista: it.unidade_prevista === 'CX' ? 'CX' : 'KG',
            observacao: (it.observacao || '').trim(),
          })),
        )
      }

      return { id, codigo, status: statusInicial }
    })

    return reply.code(201).send({ success: true, ...op })
  })

  app.put('/api/ops/:id', { preHandler: requirePermission('producao_criar_op') }, async (req) => {
    const ctx = req.authCtx!
    const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')
    const body = req.body as {
      nome?: string
      data_producao?: string
      observacoes?: string
      status?: string
      itensPrevistos?: Array<{
        tipo: 'ENTRADA' | 'SAIDA'
        produto_id: string
        qtd_caixas_prevista?: number | null
        peso_kg_previsto?: number | null
        unidade_prevista?: 'KG' | 'CX'
        observacao?: string
      }>
    }

    await conn.db.transaction(async (tx) => {
      const [op] = await tx
        .select()
        .from(ordensProducao)
        .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
        .limit(1)
      if (!op) throw new HttpError(404, 'Ordem de produção não encontrada.')

      const novoStatus = body.status || op.status
      await tx
        .update(ordensProducao)
        .set({
          nome: body.nome != null ? body.nome.trim() : op.nome,
          dataProducao: body.data_producao ?? op.dataProducao,
          observacoes: body.observacoes != null ? body.observacoes.trim() : op.observacoes,
          status: novoStatus,
          liberadaEm:
            novoStatus === 'LIBERADA' && !op.liberadaEm ? new Date() : op.liberadaEm,
          updatedAt: new Date(),
        })
        .where(eq(ordensProducao.id, opId))

      if (Array.isArray(body.itensPrevistos)) {
        if (!body.itensPrevistos.some((i) => i.tipo === 'ENTRADA')) {
          throw new HttpError(400, 'A Ordem de Produção deve possuir ao menos 1 Matéria-Prima de ENTRADA.')
        }
        await tx.delete(opItensPrevistos).where(eq(opItensPrevistos.opId, opId))
        if (body.itensPrevistos.length > 0) {
          await tx.insert(opItensPrevistos).values(
            body.itensPrevistos.map((it) => ({
              id: uuidv7(),
              tenantId: ctx.tenantId,
              opId,
              tipo: it.tipo === 'SAIDA' ? 'SAIDA' : 'ENTRADA',
              produtoId: parseUuidOrBadRequest(it.produto_id, 'produto_id'),
              qtdCaixasPrevista:
                it.qtd_caixas_prevista != null ? String(toNum(it.qtd_caixas_prevista, 0)) : null,
              pesoKgPrevisto:
                it.peso_kg_previsto != null ? toDec(toNum(it.peso_kg_previsto, 0), 3) : null,
              unidadePrevista: it.unidade_prevista === 'CX' ? 'CX' : 'KG',
              observacao: (it.observacao || '').trim(),
            })),
          )
        }
      }
    })

    return { success: true }
  })

  app.post('/api/ops/:id/liberar', { preHandler: requirePermission('producao_criar_op') }, async (req) => {
    const ctx = req.authCtx!
    const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')
    await conn.db
      .update(ordensProducao)
      .set({ status: 'LIBERADA', liberadaEm: new Date(), updatedAt: new Date() })
      .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
    return { success: true }
  })

  app.get(
    '/api/ops/:id',
    { preHandler: requirePermission(PERM_OP_READ, { write: false, bloquearCliente: true }) },
    async (req) => {
      const ctx = req.authCtx!
      const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')

      const [op] = await conn.db
        .select()
        .from(ordensProducao)
        .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
        .limit(1)
      if (!op) throw new HttpError(404, 'Ordem de Produção não encontrada.')

      const [previstos, insumos, retornos] = await Promise.all([
        conn.db
          .select({
            id: opItensPrevistos.id,
            op_id: opItensPrevistos.opId,
            tipo: opItensPrevistos.tipo,
            produto_id: opItensPrevistos.produtoId,
            qtd_caixas_prevista: opItensPrevistos.qtdCaixasPrevista,
            peso_kg_previsto: opItensPrevistos.pesoKgPrevisto,
            unidade_prevista: opItensPrevistos.unidadePrevista,
            observacao: opItensPrevistos.observacao,
            produto_codigo: produtos.codigo,
            produto_descricao: produtos.descricao,
            unidade: produtos.unidade,
          })
          .from(opItensPrevistos)
          .innerJoin(produtos, eq(produtos.id, opItensPrevistos.produtoId))
          .where(eq(opItensPrevistos.opId, opId)),
        conn.db
          .select({
            id: opInsumos.id,
            op_id: opInsumos.opId,
            caixa_id: opInsumos.caixaId,
            produto_id: opInsumos.produtoId,
            peso_kg: opInsumos.pesoKg,
            peso_bruto_kg: opInsumos.pesoBrutoKg,
            tara_kg: opInsumos.taraKg,
            data_producao: opInsumos.dataProducao,
            lote: opInsumos.lote,
            qtd_pecas: opInsumos.qtdPecas,
            operador_nome: opInsumos.operadorNome,
            ean_caixa: estoqueCaixas.eanCaixa,
            validade: estoqueCaixas.validade,
            produto_codigo: produtos.codigo,
            produto_descricao: produtos.descricao,
            created_at: opInsumos.createdAt,
          })
          .from(opInsumos)
          .innerJoin(estoqueCaixas, eq(estoqueCaixas.id, opInsumos.caixaId))
          .innerJoin(produtos, eq(produtos.id, opInsumos.produtoId))
          .where(eq(opInsumos.opId, opId))
          .orderBy(desc(opInsumos.createdAt)),
        conn.db
          .select({
            id: opRetornos.id,
            op_id: opRetornos.opId,
            caixa_id: opRetornos.caixaId,
            produto_id: opRetornos.produtoId,
            peso_kg: opRetornos.pesoKg,
            peso_bruto_kg: opRetornos.pesoBrutoKg,
            tara_id: opRetornos.taraId,
            tara_kg: opRetornos.taraKg,
            tara_nome: taras.nome,
            data_producao: opRetornos.dataProducao,
            validade: opRetornos.validade,
            lote: opRetornos.lote,
            qtd_pecas: opRetornos.qtdPecas,
            operador_nome: opRetornos.operadorNome,
            ean_caixa: estoqueCaixas.eanCaixa,
            produto_codigo: produtos.codigo,
            produto_descricao: produtos.descricao,
            registro_dipoa: produtos.registroDipoa,
            produto_especificacao: produtoEspecificacoes.nome,
            temperatura_rotulo: produtoEspecificacoes.temperaturaRotulo,
            created_at: opRetornos.createdAt,
          })
          .from(opRetornos)
          .innerJoin(estoqueCaixas, eq(estoqueCaixas.id, opRetornos.caixaId))
          .innerJoin(produtos, eq(produtos.id, opRetornos.produtoId))
          .leftJoin(produtoEspecificacoes, eq(produtoEspecificacoes.id, produtos.especificacaoId))
          .leftJoin(taras, eq(taras.id, opRetornos.taraId))
          .where(eq(opRetornos.opId, opId))
          .orderBy(desc(opRetornos.createdAt)),
      ])

      const insNorm = insumos.map((i) => ({
        ...i,
        peso_kg: toNum(i.peso_kg, 0),
        peso_bruto_kg: toNum(i.peso_bruto_kg, toNum(i.peso_kg, 0)),
        tara_kg: toNum(i.tara_kg, 0),
      }))
      const retNorm = retornos.map((r) => {
        const pesoLiq = toNum(r.peso_kg, 0)
        return {
          ...r,
          op_codigo: op.codigo,
          origem_tipo: 'PRODUCAO',
          peso_kg: pesoLiq,
          peso_liquido_kg: pesoLiq,
          peso_bruto_kg: toNum(r.peso_bruto_kg, pesoLiq),
          tara_kg: toNum(r.tara_kg, 0),
          registro_dipoa: r.registro_dipoa || '',
          produto_especificacao: r.produto_especificacao || '',
          temperatura_rotulo: r.temperatura_rotulo || '',
        }
      })

      return {
        data: {
          id: op.id,
          codigo: op.codigo,
          nome: op.nome,
          status: op.status,
          cliente: op.cliente,
          endereco: op.endereco,
          data_producao: op.dataProducao || op.createdAt.toISOString().slice(0, 10),
          observacoes: op.observacoes,
          rendimento_pct: op.rendimentoPct != null ? toNum(op.rendimentoPct, 0) : null,
          perda_pct: op.perdaPct != null ? toNum(op.perdaPct, 0) : null,
          previstos_entrada: previstos.filter((p) => p.tipo === 'ENTRADA'),
          previstos_saida: previstos.filter((p) => p.tipo === 'SAIDA'),
          insumos: insNorm,
          retornos: retNorm,
          peso_insumos: insNorm.reduce((s, i) => s + i.peso_kg, 0),
          peso_retornos: retNorm.reduce((s, r) => s + r.peso_kg, 0),
          peso_retornos_bruto: retNorm.reduce((s, r) => s + r.peso_bruto_kg, 0),
        },
      }
    },
  )

  app.post(
    '/api/ops/:id/entrar-caixa',
    { preHandler: requirePermission(['producao_entrada', 'retorno_producao']) },
    async (req) => {
      const ctx = req.authCtx!
      const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')
      const body = req.body as { ean?: string; forcarConfirmacao?: boolean }
      const cleanEan = String(body.ean || '').trim()
      if (!cleanEan) {
        return { success: false, code: 'VAZIO', error: 'Informe ou bipe o EAN da caixa de entrada.' }
      }

      const outcome = await conn.db.transaction(async (tx) => {
        const [op] = await tx
          .select()
          .from(ordensProducao)
          .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
          .limit(1)
        if (!op) {
          return { success: false, code: 'OP_NAO_ENCONTRADA', error: 'Ordem de Produção não encontrada.' }
        }
        if (!['LIBERADA', 'ABERTA'].includes(op.status)) {
          return {
            success: false,
            code: 'OP_FECHADA',
            error: `OP ${op.codigo} está com status "${op.status}" e não aceita novas entradas.`,
          }
        }

        const caixaRes = await tx.execute(sql`
          SELECT ec.*, p.codigo AS produto_codigo, p.descricao AS produto_descricao, p.custo_medio_kg AS produto_custo_medio_kg, pal.endereco_atual AS palete_endereco
          FROM estoque_caixas ec
          JOIN produtos p ON p.id = ec.produto_id
          LEFT JOIN paletes pal ON pal.id = ec.palete_id
          WHERE ec.tenant_id = ${ctx.tenantId}
            AND LTRIM(ec.ean_caixa, '0') = LTRIM(${cleanEan}, '0')
          ORDER BY (CASE WHEN ec.filial_id = ${op.filialId} THEN 0 ELSE 1 END), (CASE WHEN ec.status = 'DISPONIVEL' THEN 0 ELSE 1 END)
          LIMIT 1
          FOR UPDATE OF ec
        `)
        const cRaw = caixaRes.rows[0] as
          | {
              id: string
              filial_id: string
              ean_caixa: string
              produto_id: string
              produto_codigo: string
              produto_descricao: string
              produto_custo_medio_kg: string | null
              custo_unitario_kg: string | null
              palete_id: string | null
              palete_endereco: string | null
              endereco: string | null
              lote: string
              data_producao: string | null
              validade: string | null
              peso_kg: string
              peso_bruto_kg: string | null
              tara_kg: string
              qtd_pecas: number | null
              status: string
              cliente_reservado_nome: string | null
              pedido_reservado_codigo: string | null
            }
          | undefined

        if (!cRaw) {
          return {
            success: false,
            code: 'NAO_ENCONTRADA',
            error: `Caixa com EAN "${cleanEan}" não encontrada no estoque.`,
          }
        }

        const insAtuais = await tx
          .select({ caixaId: opInsumos.caixaId, produtoId: opInsumos.produtoId })
          .from(opInsumos)
          .where(eq(opInsumos.opId, opId))

        if (insAtuais.some((r) => r.caixaId === cRaw.id)) {
          return {
            success: false,
            code: 'DUPLICADA',
            error: `A caixa ${cRaw.ean_caixa} (${cRaw.produto_descricao}) já foi bipada nesta OP.`,
          }
        }

        if (cRaw.status !== 'DISPONIVEL') {
          const extra = cRaw.cliente_reservado_nome
            ? ` — reservada para ${cRaw.cliente_reservado_nome} (${cRaw.pedido_reservado_codigo || ''})`
            : ''
          return {
            success: false,
            code: 'INDISPONIVEL',
            error: `Caixa não está DISPONÍVEL para entrada na OP (Status atual: ${cRaw.status}${extra}).`,
          }
        }

        const previstos = await tx
          .select()
          .from(opItensPrevistos)
          .where(and(eq(opItensPrevistos.opId, opId), eq(opItensPrevistos.tipo, 'ENTRADA')))

        const prevMatch = previstos.find((p) => p.produtoId === cRaw.produto_id) || null
        const foraPrevisto = previstos.length > 0 && !prevMatch

        const temCapCaixas = Boolean(
          prevMatch &&
            prevMatch.qtdCaixasPrevista != null &&
            toNum(prevMatch.qtdCaixasPrevista) > 0 &&
            (prevMatch.unidadePrevista === 'CX' || !prevMatch.pesoKgPrevisto),
        )
        if (temCapCaixas && prevMatch) {
          const limiteCx = Math.trunc(toNum(prevMatch.qtdCaixasPrevista))
          const bipadas = insAtuais.filter((r) => r.produtoId === cRaw.produto_id).length
          if (bipadas >= limiteCx) {
            return {
              success: false,
              code: 'LIMITE_ATINGIDO',
              error: `Limite previsto atingido para ${cRaw.produto_descricao}: ${bipadas}/${limiteCx} caixa(s) já bipada(s).`,
            }
          }
        }

        if (!body.forcarConfirmacao) {
          let avisoFefo = null
          if (cRaw.validade) {
            const [older] = await tx
              .select({
                id: estoqueCaixas.id,
                ean_caixa: estoqueCaixas.eanCaixa,
                endereco: estoqueCaixas.endereco,
                validade: estoqueCaixas.validade,
                lote: estoqueCaixas.lote,
                produto_descricao: produtos.descricao,
              })
              .from(estoqueCaixas)
              .innerJoin(produtos, eq(produtos.id, estoqueCaixas.produtoId))
              .where(
                and(
                  eq(estoqueCaixas.tenantId, ctx.tenantId),
                  eq(estoqueCaixas.filialId, ctx.filialId),
                  eq(estoqueCaixas.produtoId, cRaw.produto_id),
                  eq(estoqueCaixas.status, 'DISPONIVEL'),
                  sql`${estoqueCaixas.validade} IS NOT NULL AND ${estoqueCaixas.validade} < ${cRaw.validade}`,
                ),
              )
              .orderBy(estoqueCaixas.validade)
              .limit(1)
            avisoFefo = older || null
          }

          if (avisoFefo || foraPrevisto) {
            return {
              success: false,
              requiresConfirmation: true,
              caixa: normalizeCaixaRow(cRaw),
              avisoFefo,
              foraPrevisto,
            }
          }
        }

        const endOrig = cRaw.endereco || cRaw.palete_endereco || 'REC'
        const loteCaixa = cRaw.lote || (cRaw.data_producao ? gerarLotePorData(cRaw.data_producao) : '')
        const taraCaixa = toNum(cRaw.tara_kg, 0)
        const pesoCaixa = toNum(cRaw.peso_kg, 0)
        const brutoCaixa =
          cRaw.peso_bruto_kg != null ? toNum(cRaw.peso_bruto_kg, 0) : Number((pesoCaixa + taraCaixa).toFixed(3))
        const custoInsumoKg =
          toNum(cRaw.custo_unitario_kg, 0) > 0
            ? toNum(cRaw.custo_unitario_kg, 0)
            : toNum(cRaw.produto_custo_medio_kg, 0)

        let remessaAuto: { movId: string; codigo: string; especie: string } | null = null
        if (cRaw.filial_id && cRaw.filial_id !== op.filialId) {
          remessaAuto = await registrarRemessaAutomaticaNaOp(tx, {
            tenantId: ctx.tenantId,
            filialOrigemId: cRaw.filial_id,
            filialDestinoId: op.filialId,
            caixaId: cRaw.id,
            eanCaixa: cRaw.ean_caixa,
            produtoId: cRaw.produto_id,
            pesoKg: pesoCaixa,
            opId,
            opCodigo: op.codigo,
            operadorId: ctx.operador.id,
            operadorNome: ctx.operador.nome,
          })
        }

        await tx
          .update(estoqueCaixas)
          .set({
            filialId: op.filialId,
            status: 'RESERVADA',
            endereco: op.codigo,
            paleteId: null,
            updatedAt: new Date(),
          })
          .where(and(eq(estoqueCaixas.id, cRaw.id), eq(estoqueCaixas.status, 'DISPONIVEL')))

        const insumoId = uuidv7()
        await tx.insert(opInsumos).values({
          id: insumoId,
          tenantId: ctx.tenantId,
          opId,
          caixaId: cRaw.id,
          produtoId: cRaw.produto_id,
          pesoKg: toDec(pesoCaixa, 3),
          pesoBrutoKg: toDec(brutoCaixa, 3),
          taraKg: toDec(taraCaixa, 3),
          dataProducao: cRaw.data_producao,
          lote: loteCaixa,
          qtdPecas: cRaw.qtd_pecas,
          custoUnitarioKg: toDec(custoInsumoKg, 4),
          operadorNome: ctx.operador.nome,
        })

        if (cRaw.palete_id) {
          await tx
            .update(paletes)
            .set({ status: 'FECHADO' })
            .where(and(eq(paletes.id, cRaw.palete_id), eq(paletes.status, 'FINALIZADO')))
        }

        await registrarMovimentacaoLog(tx, {
          tenantId: ctx.tenantId,
          filialId: ctx.filialId,
          produtoId: cRaw.produto_id,
          enderecoOrigem: endOrig,
          enderecoDestino: op.codigo,
          lote: loteCaixa,
          qtdCaixas: 1,
          qtdKg: pesoCaixa,
          operadorId: ctx.operador.id,
          operadorNome: ctx.operador.nome,
          tipo: 'TRANSFERENCIA',
        })

        await registrarHistoricoCaixa(tx, {
          tenantId: ctx.tenantId,
          caixaId: cRaw.id,
          eanCaixa: cRaw.ean_caixa,
          operacao: 'ALOCADA_PRODUCAO',
          detalhes: `Entrada na OP ${op.codigo} • Lote ${loteCaixa || '-'} • Líq ${pesoCaixa.toFixed(2)}kg`,
          operadorNome: ctx.operador.nome,
        })

        if (op.status === 'LIBERADA') {
          await tx
            .update(ordensProducao)
            .set({ status: 'ABERTA', updatedAt: new Date() })
            .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.status, 'LIBERADA')))
        }

        if (cRaw.filial_id && cRaw.filial_id !== op.filialId) {
          await recalcularPosicaoEnderecos(tx, ctx.tenantId, cRaw.filial_id, [endOrig])
        }
        await recalcularPosicaoEnderecos(tx, ctx.tenantId, op.filialId, [endOrig, op.codigo])

        const caixaNorm = normalizeCaixaRow({ ...cRaw, endereco: op.codigo, lote: loteCaixa })
        return {
          success: true,
          insumo_id: insumoId,
          remessa_automatica: remessaAuto,
          caixa: caixaNorm,
          insumo: {
            id: insumoId,
            op_id: opId,
            caixa_id: cRaw.id,
            produto_id: cRaw.produto_id,
            produto_codigo: cRaw.produto_codigo || '',
            produto_descricao: cRaw.produto_descricao || '',
            ean_caixa: cRaw.ean_caixa,
            validade: cRaw.validade || null,
            data_producao: cRaw.data_producao || null,
            lote: loteCaixa,
            peso_bruto_kg: brutoCaixa,
            tara_kg: taraCaixa,
            peso_kg: pesoCaixa,
            qtd_pecas: cRaw.qtd_pecas ?? null,
            operador_nome: ctx.operador.nome,
          },
        }
      })

      return outcome
    },
  )

  app.post(
    '/api/ops/:id/retorno',
    { preHandler: requirePermission(['producao_saida', 'retorno_producao']) },
    async (req, reply) => {
      const ctx = req.authCtx!
      const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')
      const body = req.body as {
        produto_id: string
        peso_bruto_kg: number
        tara_id?: string | null
        tara_kg?: number
        data_producao?: string
        validade?: string
        lote?: string
        qtd_pecas: number
        ean_caixa?: string
        preco_venda_ref_kg?: number
      }

      const produtoId = parseUuidOrBadRequest(body.produto_id, 'produto_id')

      const retornoCriado = await conn.db.transaction(async (tx) => {
        const [op] = await tx
          .select()
          .from(ordensProducao)
          .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
          .limit(1)
        if (!op) throw new HttpError(404, 'Ordem de Produção não encontrada.')
        if (!['LIBERADA', 'ABERTA'].includes(op.status)) {
          throw new HttpError(409, `OP ${op.codigo} com status ${op.status} não aceita retorno.`)
        }

        const [prod] = await tx
          .select({
            id: produtos.id,
            codigo: produtos.codigo,
            descricao: produtos.descricao,
            valorUnitario: produtos.valorUnitario,
            registroDipoa: produtos.registroDipoa,
            especificacaoId: produtos.especificacaoId,
          })
          .from(produtos)
          .where(and(eq(produtos.id, produtoId), eq(produtos.tenantId, ctx.tenantId)))
          .limit(1)
        if (!prod) throw new HttpError(404, 'Produto de retorno não encontrado.')

        const precoRef =
          body.preco_venda_ref_kg != null && toNum(body.preco_venda_ref_kg, 0) > 0
            ? toNum(body.preco_venda_ref_kg, 0)
            : await resolverPrecoVendaRefKg(tx, ctx.tenantId, prod.id, prod.valorUnitario)

        const { taraId, taraKg } = await resolverTaraPeso(tx, ctx.tenantId, body.tara_id, body.tara_kg)
        const pesagem = validarPesagemTaraPayload({
          data_producao: body.data_producao || op.dataProducao || hojeIsoLocal(),
          validade: body.validade,
          lote: body.lote,
          peso_bruto_kg: body.peso_bruto_kg,
          tara_id: taraId,
          tara_kg: taraKg,
          qtd_pecas: body.qtd_pecas,
          exigirValidade: false,
          exigirTara: false,
          exigirQtdPecas: true,
        })

        const eanFinal =
          body.ean_caixa && String(body.ean_caixa).trim()
            ? String(body.ean_caixa).trim()
            : (await gerarProximosEansInternos(tx, ctx.tenantId, 1, prod.codigo || ''))[0]

        const caixaId = uuidv7()
        const enderecoRetorno = op.endereco || 'PRODUCAO'

        await tx.insert(estoqueCaixas).values({
          id: caixaId,
          tenantId: ctx.tenantId,
          filialId: ctx.filialId,
          eanCaixa: eanFinal,
          produtoId: prod.id,
          endereco: enderecoRetorno,
          lote: pesagem.lote,
          dataProducao: pesagem.dataProducao,
          validade: pesagem.validade,
          pesoBrutoKg: toDec(pesagem.pesoBrutoKg, 3),
          taraId: pesagem.taraId,
          taraKg: toDec(pesagem.taraKg, 3),
          pesoKg: toDec(pesagem.pesoLiquidoKg, 3),
          qtdPecas: pesagem.qtdPecas,
          origemTipo: 'OP',
          opId,
          operadorCadastroNome: ctx.operador.nome,
          status: 'DISPONIVEL',
        })

        const retornoId = uuidv7()
        await tx.insert(opRetornos).values({
          id: retornoId,
          tenantId: ctx.tenantId,
          opId,
          caixaId,
          produtoId: prod.id,
          pesoKg: toDec(pesagem.pesoLiquidoKg, 3),
          pesoBrutoKg: toDec(pesagem.pesoBrutoKg, 3),
          taraId: pesagem.taraId,
          taraKg: toDec(pesagem.taraKg, 3),
          dataProducao: pesagem.dataProducao,
          validade: pesagem.validade,
          lote: pesagem.lote,
          qtdPecas: pesagem.qtdPecas,
          precoVendaRefKg: toDec(precoRef, 4),
          operadorNome: ctx.operador.nome,
        })

        if (op.status === 'LIBERADA') {
          await tx
            .update(ordensProducao)
            .set({ status: 'ABERTA', updatedAt: new Date() })
            .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.status, 'LIBERADA')))
        }

        await registrarHistoricoCaixa(tx, {
          tenantId: ctx.tenantId,
          caixaId,
          eanCaixa: eanFinal,
          operacao: 'RETORNO_PRODUCAO',
          detalhes: `Retorno da OP ${op.codigo} • Lote ${pesagem.lote || '-'} • ${pesagem.qtdPecas} pç • Bruto ${pesagem.pesoBrutoKg.toFixed(2)}kg | Tara ${pesagem.taraKg.toFixed(3)}kg | Líq ${pesagem.pesoLiquidoKg.toFixed(2)}kg`,
          operadorNome: ctx.operador.nome,
        })

        await registrarMovimentacaoLog(tx, {
          tenantId: ctx.tenantId,
          filialId: ctx.filialId,
          produtoId: prod.id,
          enderecoOrigem: op.codigo,
          enderecoDestino: enderecoRetorno,
          lote: pesagem.lote,
          qtdCaixas: 1,
          qtdKg: pesagem.pesoLiquidoKg,
          operadorId: ctx.operador.id,
          operadorNome: ctx.operador.nome,
          tipo: 'PRODUCAO',
        })

        await recalcularPosicaoEnderecos(tx, ctx.tenantId, ctx.filialId, [enderecoRetorno])

        let especNome = ''
        let tempRotulo = ''
        if (prod.especificacaoId) {
          const [esp] = await tx
            .select({ nome: produtoEspecificacoes.nome, temp: produtoEspecificacoes.temperaturaRotulo })
            .from(produtoEspecificacoes)
            .where(eq(produtoEspecificacoes.id, prod.especificacaoId))
            .limit(1)
          if (esp) {
            especNome = esp.nome
            tempRotulo = esp.temp || ''
          }
        }

        return {
          id: caixaId,
          retorno_id: retornoId,
          caixa_id: caixaId,
          ean_caixa: eanFinal,
          produto_id: prod.id,
          produto_codigo: prod.codigo,
          produto_descricao: prod.descricao,
          produto_especificacao: especNome,
          temperatura_rotulo: tempRotulo,
          registro_dipoa: prod.registroDipoa || '',
          origem_tipo: 'PRODUCAO',
          op_codigo: op.codigo,
          endereco: enderecoRetorno,
          lote: pesagem.lote,
          data_producao: pesagem.dataProducao,
          validade: pesagem.validade,
          peso_bruto_kg: pesagem.pesoBrutoKg,
          tara_kg: pesagem.taraKg,
          peso_kg: pesagem.pesoLiquidoKg,
          peso_liquido_kg: pesagem.pesoLiquidoKg,
          qtd_pecas: pesagem.qtdPecas,
        }
      })

      return reply.code(201).send({ success: true, retorno: retornoCriado, caixa_gerada: retornoCriado })
    },
  )

  app.delete(
    '/api/ops/:id/item/:tipo/:itemId',
    { preHandler: requirePermission(['producao_entrada', 'producao_saida', 'producao_criar_op', 'retorno_producao']) },
    async (req) => {
      const ctx = req.authCtx!
      const p = req.params as { id: string; tipo: string; itemId: string }
      const opId = parseUuidOrBadRequest(p.id, 'op_id')
      const itemId = parseUuidOrBadRequest(p.itemId, 'item_id')
      const tipo = p.tipo.trim().toUpperCase()

      await conn.db.transaction(async (tx) => {
        const [op] = await tx
          .select({ codigo: ordensProducao.codigo, endereco: ordensProducao.endereco })
          .from(ordensProducao)
          .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
          .limit(1)
        if (!op) throw new HttpError(404, 'OP não encontrada.')

        if (tipo === 'INSUMO') {
          const [ins] = await tx
            .select()
            .from(opInsumos)
            .where(and(eq(opInsumos.id, itemId), eq(opInsumos.opId, opId)))
            .limit(1)
          if (!ins || !ins.caixaId) throw new HttpError(404, 'Insumo não encontrado nesta OP.')

          const [cx] = await tx
            .select()
            .from(estoqueCaixas)
            .where(eq(estoqueCaixas.id, ins.caixaId))
            .limit(1)

          await tx.delete(opInsumos).where(eq(opInsumos.id, itemId))
          await tx
            .update(estoqueCaixas)
            .set({ status: 'DISPONIVEL', updatedAt: new Date() })
            .where(eq(estoqueCaixas.id, ins.caixaId))

          if (cx) {
            await registrarHistoricoCaixa(tx, {
              tenantId: ctx.tenantId,
              caixaId: cx.id,
              eanCaixa: cx.eanCaixa,
              operacao: 'ESTORNO_INSUMO',
              detalhes: `Removida da OP ${op.codigo} e devolvida como disponível`,
              operadorNome: ctx.operador.nome,
            })
            await recalcularPosicaoEnderecos(tx, ctx.tenantId, ctx.filialId, [cx.endereco || op.codigo])
          }
        } else if (tipo === 'RETORNO') {
          const [ret] = await tx
            .select()
            .from(opRetornos)
            .where(and(eq(opRetornos.id, itemId), eq(opRetornos.opId, opId)))
            .limit(1)
          if (!ret || !ret.caixaId) throw new HttpError(404, 'Retorno não encontrado nesta OP.')

          const [cx] = await tx
            .select()
            .from(estoqueCaixas)
            .where(eq(estoqueCaixas.id, ret.caixaId))
            .limit(1)
          if (cx && cx.status !== 'DISPONIVEL') {
            throw new HttpError(409, `Não é possível remover retorno pois a caixa está ${cx.status}.`)
          }

          await tx.delete(opRetornos).where(eq(opRetornos.id, itemId))
          if (cx) {
            await tx.update(caixasHistorico).set({ caixaId: null }).where(eq(caixasHistorico.caixaId, cx.id))
            await registrarHistoricoCaixa(tx, {
              tenantId: ctx.tenantId,
              caixaId: null,
              eanCaixa: cx.eanCaixa,
              operacao: 'ESTORNO_RETORNO',
              detalhes: `Caixa excluída (Estorno saída da OP ${op.codigo})`,
              operadorNome: ctx.operador.nome,
            })
            await tx.delete(estoqueCaixas).where(eq(estoqueCaixas.id, cx.id))
            await recalcularPosicaoEnderecos(tx, ctx.tenantId, ctx.filialId, [cx.endereco || op.endereco])
          }
        } else {
          throw new HttpError(400, 'Tipo deve ser INSUMO ou RETORNO.')
        }
      })

      return { success: true }
    },
  )

  app.post('/api/ops/:id/finalizar', { preHandler: requirePermission('producao_criar_op') }, async (req) => {
    const ctx = req.authCtx!
    const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')

    const resumo = await conn.db.transaction(async (tx) => {
      const [op] = await tx
        .select()
        .from(ordensProducao)
        .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
        .limit(1)
      if (!op) throw new HttpError(404, 'Ordem de Produção não encontrada.')

      const insumos = await tx
        .select({
          caixaId: opInsumos.caixaId,
          produtoId: estoqueCaixas.produtoId,
          endereco: estoqueCaixas.endereco,
          pesoKg: estoqueCaixas.pesoKg,
          classificacao: produtos.classificacao,
        })
        .from(opInsumos)
        .innerJoin(estoqueCaixas, eq(estoqueCaixas.id, opInsumos.caixaId))
        .innerJoin(produtos, eq(produtos.id, estoqueCaixas.produtoId))
        .where(eq(opInsumos.opId, opId))

      const retornos = await tx
        .select({
          produtoId: estoqueCaixas.produtoId,
          pesoKg: estoqueCaixas.pesoKg,
          classificacao: produtos.classificacao,
        })
        .from(opRetornos)
        .innerJoin(estoqueCaixas, eq(estoqueCaixas.id, opRetornos.caixaId))
        .innerJoin(produtos, eq(produtos.id, estoqueCaixas.produtoId))
        .where(eq(opRetornos.opId, opId))

      const totalInsumos = insumos.reduce((sum, i) => sum + toNum(i.pesoKg, 0), 0)
      const totalRetornos = retornos.reduce((sum, r) => sum + toNum(r.pesoKg, 0), 0)

      const rendimentoPct =
        totalInsumos > 0 ? Number(((totalRetornos / totalInsumos) * 100).toFixed(2)) : null
      const perdaPct = rendimentoPct != null ? Number((100 - rendimentoPct).toFixed(2)) : null

      await tx
        .update(ordensProducao)
        .set({
          status: 'FECHADA',
          rendimentoPct: rendimentoPct != null ? toDec(rendimentoPct, 2) : null,
          perdaPct: perdaPct != null ? toDec(perdaPct, 2) : null,
          updatedAt: new Date(),
        })
        .where(eq(ordensProducao.id, opId))

      const caixaIdsInsumos = insumos.map((i) => i.caixaId).filter(Boolean) as string[]
      if (caixaIdsInsumos.length > 0) {
        await tx
          .update(estoqueCaixas)
          .set({ status: 'CONSUMIDA', updatedAt: new Date() })
          .where(inArray(estoqueCaixas.id, caixaIdsInsumos))
      }

      // Aprender árvore de produtos automaticamente (matéria-prima dominante -> cortes produzidos)
      const insumosPorProd = new Map<string, { peso: number; classificacao: string | null }>()
      for (const i of insumos) {
        const cur = insumosPorProd.get(i.produtoId) || { peso: 0, classificacao: i.classificacao }
        cur.peso += toNum(i.pesoKg, 0)
        if (!cur.classificacao) {
          await tx
            .update(produtos)
            .set({ classificacao: 'MATERIA_PRIMA' })
            .where(eq(produtos.id, i.produtoId))
          cur.classificacao = 'MATERIA_PRIMA'
        }
        insumosPorProd.set(i.produtoId, cur)
      }

      let maiorMpId: string | null = null
      let maiorMpPeso = 0
      let maiorAnyId: string | null = null
      let maiorAnyPeso = 0
      for (const [pid, info] of insumosPorProd.entries()) {
        if (info.classificacao === 'MATERIA_PRIMA' && info.peso > maiorMpPeso) {
          maiorMpPeso = info.peso
          maiorMpId = pid
        }
        if (info.peso > maiorAnyPeso) {
          maiorAnyPeso = info.peso
          maiorAnyId = pid
        }
      }

      const paiId = maiorMpId || maiorAnyId
      if (paiId && totalInsumos > 0) {
        const retsPorProd = new Map<string, { peso: number; classificacao: string | null }>()
        for (const r of retornos) {
          const cur = retsPorProd.get(r.produtoId) || { peso: 0, classificacao: r.classificacao }
          cur.peso += toNum(r.pesoKg, 0)
          retsPorProd.set(r.produtoId, cur)
        }

        for (const [filhoId, rInfo] of retsPorProd.entries()) {
          if (!rInfo.classificacao) {
            await tx
              .update(produtos)
              .set({ classificacao: 'SUBPRODUTO' })
              .where(eq(produtos.id, filhoId))
          }
          if (filhoId === paiId) continue

          const pctAmostra = Number(((rInfo.peso / totalInsumos) * 100).toFixed(2))
          const [arv] = await tx
            .select()
            .from(produtoArvore)
            .where(
              and(
                eq(produtoArvore.tenantId, ctx.tenantId),
                eq(produtoArvore.paiId, paiId),
                eq(produtoArvore.filhoId, filhoId),
              ),
            )
            .limit(1)

          if (!arv) {
            await tx.insert(produtoArvore).values({
              id: uuidv7(),
              tenantId: ctx.tenantId,
              paiId,
              filhoId,
              rendimentoAprendidoPct: toDec(pctAmostra, 2),
              amostrasAprendizado: 1,
              origemVinculo: 'OP_AUTO',
              confirmado: 0,
            })
          } else {
            const n = Math.max(0, Number(arv.amostrasAprendizado || 0))
            const mediaAnt = toNum(arv.rendimentoAprendidoPct, pctAmostra)
            const novaMedia = Number(((mediaAnt * n + pctAmostra) / (n + 1)).toFixed(2))
            await tx
              .update(produtoArvore)
              .set({
                rendimentoAprendidoPct: toDec(novaMedia, 2),
                amostrasAprendizado: n + 1,
              })
              .where(eq(produtoArvore.id, arv.id))
          }
        }
      }

      const ends = [op.codigo, op.endereco, ...insumos.map((i) => i.endereco)]
      await recalcularPosicaoEnderecos(tx, ctx.tenantId, ctx.filialId, ends)

      const custosResumo = await calcularEPersistirCustosOp(tx, ctx.tenantId, opId, { persistir: true })

      return {
        rendimento_pct: rendimentoPct,
        perda_pct: perdaPct,
        total_insumos_kg: Number(totalInsumos.toFixed(3)),
        total_retornos_kg: Number(totalRetornos.toFixed(3)),
        custos_resumo: custosResumo,
      }
    })

    return { success: true, ...resumo }
  })

  // Análise comparativa multi-OP + Ranking Fornecedor x Rendimento x Custo Aproveitado/kg
  app.get(
    '/api/ops/analise-custos',
    { preHandler: requirePermission([...PERM_OP_READ, 'relatorios_producao'], { write: false, bloquearCliente: true }) },
    async (req) => {
      const ctx = req.authCtx!
      const q = req.query as { dataInicio?: string; dataFim?: string }

      const conds = [
        eq(ordensProducao.tenantId, ctx.tenantId),
        eq(ordensProducao.filialId, ctx.filialId),
        eq(ordensProducao.status, 'FECHADA'),
      ]
      if (q.dataInicio && q.dataFim) {
        conds.push(
          sql`DATE(COALESCE(${ordensProducao.dataProducao}, ${ordensProducao.createdAt}::date)) BETWEEN ${q.dataInicio} AND ${q.dataFim}`,
        )
      }

      const opsRows = await conn.db
        .select({ id: ordensProducao.id })
        .from(ordensProducao)
        .where(and(...conds))
        .orderBy(desc(ordensProducao.createdAt))
        .limit(60)

      const opAnalises = []
      const fornAcc = new Map<
        string,
        {
          fornecedor_id: string
          fornecedor_nome: string
          ops_set: Set<string>
          peso_entrada_kg: number
          custo_mp_total: number
          peso_retorno_ponderado: number
        }
      >()

      for (const o of opsRows) {
        const res = await calcularEPersistirCustosOp(conn.db, ctx.tenantId, o.id, { persistir: false })
        opAnalises.push(res)

        if (res.peso_insumos_kg > 0) {
          for (const orig of res.insumos_origem) {
            if (!orig.fornecedor_id) continue
            const cur = fornAcc.get(orig.fornecedor_id) || {
              fornecedor_id: orig.fornecedor_id,
              fornecedor_nome: orig.fornecedor_nome,
              ops_set: new Set<string>(),
              peso_entrada_kg: 0,
              custo_mp_total: 0,
              peso_retorno_ponderado: 0,
            }
            cur.ops_set.add(res.op_id)
            cur.peso_entrada_kg += orig.peso_kg
            cur.custo_mp_total += orig.custo_total
            cur.peso_retorno_ponderado += (orig.peso_kg / res.peso_insumos_kg) * res.peso_retornos_kg
            fornAcc.set(orig.fornecedor_id, cur)
          }
        }
      }

      const rankingFornecedores = Array.from(fornAcc.values())
        .map((f) => {
          const rend = f.peso_entrada_kg > 0 ? Number(((f.peso_retorno_ponderado / f.peso_entrada_kg) * 100).toFixed(2)) : 0
          const custoMpKg = f.peso_entrada_kg > 0 ? Number((f.custo_mp_total / f.peso_entrada_kg).toFixed(4)) : 0
          const custoAproveitadoKg =
            f.peso_retorno_ponderado > 0 ? Number((f.custo_mp_total / f.peso_retorno_ponderado).toFixed(4)) : 0
          return {
            fornecedor_id: f.fornecedor_id,
            fornecedor_nome: f.fornecedor_nome,
            qtd_ops: f.ops_set.size,
            peso_entrada_kg: Number(f.peso_entrada_kg.toFixed(3)),
            peso_aproveitado_kg: Number(f.peso_retorno_ponderado.toFixed(3)),
            rendimento_medio_pct: rend,
            perda_media_pct: Number((100 - rend).toFixed(2)),
            custo_mp_total: Number(f.custo_mp_total.toFixed(2)),
            custo_medio_mp_kg: custoMpKg,
            custo_efetivo_aproveitado_kg: custoAproveitadoKg,
          }
        })
        .sort((a, b) => b.rendimento_medio_pct - a.rendimento_medio_pct)

      return {
        success: true,
        data: {
          ops: opAnalises,
          ranking_fornecedores: rankingFornecedores,
        },
      }
    },
  )

  app.get(
    '/api/ops/:id/custos-resumo',
    { preHandler: requirePermission([...PERM_OP_READ, 'relatorios_producao'], { write: false, bloquearCliente: true }) },
    async (req) => {
      const ctx = req.authCtx!
      const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')
      const resumo = await calcularEPersistirCustosOp(conn.db, ctx.tenantId, opId, { persistir: false })
      return { success: true, data: resumo }
    },
  )

  app.patch(
    '/api/ops/:id/custos',
    { preHandler: requirePermission(['producao_criar_op', 'compras', 'retorno_producao']) },
    async (req) => {
      const ctx = req.authCtx!
      const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')
      const body = (req.body || {}) as {
        custo_embalagens?: number
        custo_mo_indireto?: number
        precos_ref?: Record<string, number>
      }

      const resumo = await conn.db.transaction(async (tx) => {
        const [op] = await tx
          .select()
          .from(ordensProducao)
          .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
          .limit(1)
        if (!op) throw new HttpError(404, 'Ordem de Produção não encontrada.')

        await tx
          .update(ordensProducao)
          .set({
            custoEmbalagens:
              body.custo_embalagens !== undefined
                ? toDec(Math.max(0, toNum(body.custo_embalagens, 0)), 2)
                : op.custoEmbalagens,
            custoMoIndireto:
              body.custo_mo_indireto !== undefined
                ? toDec(Math.max(0, toNum(body.custo_mo_indireto, 0)), 2)
                : op.custoMoIndireto,
            updatedAt: new Date(),
          })
          .where(eq(ordensProducao.id, opId))

        return await calcularEPersistirCustosOp(tx, ctx.tenantId, opId, {
          persistir: true,
          precosRefOverride: body.precos_ref,
        })
      })

      return { success: true, data: resumo }
    },
  )

  app.post('/api/ops/:id/cancelar', { preHandler: requirePermission('producao_criar_op') }, async (req) => {
    const ctx = req.authCtx!
    const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')

    await conn.db.transaction(async (tx) => {
      const [op] = await tx
        .select({ id: ordensProducao.id })
        .from(ordensProducao)
        .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
        .limit(1)
      if (!op) throw new HttpError(404, 'OP não encontrada.')

      const ins = await tx
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(opInsumos)
        .where(eq(opInsumos.opId, opId))
      const ret = await tx
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(opRetornos)
        .where(eq(opRetornos.opId, opId))
      if (Number(ins[0]?.count || 0) > 0 || Number(ret[0]?.count || 0) > 0) {
        throw new HttpError(409, 'OP possui apontamentos. Estorne os itens antes de cancelar.')
      }

      await tx
        .update(ordensProducao)
        .set({ status: 'CANCELADA', updatedAt: new Date() })
        .where(eq(ordensProducao.id, opId))
    })

    return { success: true }
  })

  app.post('/api/ops/:id/reabrir', { preHandler: requirePermission('producao_criar_op') }, async (req) => {
    const ctx = req.authCtx!
    const opId = parseUuidOrBadRequest((req.params as { id: string }).id, 'op_id')

    await conn.db.transaction(async (tx) => {
      const [op] = await tx
        .select()
        .from(ordensProducao)
        .where(and(eq(ordensProducao.id, opId), eq(ordensProducao.tenantId, ctx.tenantId)))
        .limit(1)
      if (!op) throw new HttpError(404, 'OP não encontrada.')

      await tx
        .update(ordensProducao)
        .set({
          status: 'ABERTA',
          reaberta: 1,
          rendimentoPct: null,
          perdaPct: null,
          updatedAt: new Date(),
        })
        .where(eq(ordensProducao.id, opId))

      const ins = await tx
        .select({ caixaId: opInsumos.caixaId })
        .from(opInsumos)
        .where(eq(opInsumos.opId, opId))
      const caixaIds = ins.map((i) => i.caixaId).filter(Boolean) as string[]
      if (caixaIds.length > 0) {
        await tx
          .update(estoqueCaixas)
          .set({ status: 'RESERVADA', updatedAt: new Date() })
          .where(inArray(estoqueCaixas.id, caixaIds))
      }
    })

    return { success: true }
  })
}
