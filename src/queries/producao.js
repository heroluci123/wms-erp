import { apiRequest, buildQueryString } from '../lib/apiClient'
import { gerarLotePorData, hojeIsoLocal } from '../utils/rastreabilidade'

export async function listarOPs(status = 'TODAS') {
  return (await apiRequest(`/api/ops${buildQueryString({ status })}`)).data
}

export async function criarOP(arg1, operador_id_legacy, operador_nome_legacy) {
  const p = typeof arg1 === 'object' && arg1 !== null
    ? arg1
    : { nome: arg1, operador_id: operador_id_legacy, operador_nome: operador_nome_legacy }
  try {
    const res = await apiRequest('/api/ops', {
      method: 'POST',
      body: {
        nome: p.nome || 'OP Sem Nome',
        data_producao: p.data_producao || hojeIsoLocal(),
        cliente: p.cliente || 'INTERNO',
        endereco: p.endereco || 'PRODUCAO',
        observacoes: p.observacoes || '',
        status: p.liberarAgora === false ? 'RASCUNHO' : 'LIBERADA',
        itensPrevistos: (p.itensPrevistos || []).filter((it) => it?.produto_id),
      },
    })
    return { success: true, op: { id: res.id, codigo: res.codigo, nome: p.nome, status: res.status } }
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function atualizarOPConfig(op_id, { nome, data_producao, observacoes = '', status, itensPrevistos = [] }) {
  try {
    return await apiRequest(`/api/ops/${op_id}`, {
      method: 'PUT',
      body: { nome, data_producao, observacoes, status, itensPrevistos },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function liberarOP(op_id) {
  return apiRequest(`/api/ops/${op_id}/liberar`, { method: 'POST' })
}

export async function listarProdutosComSaldoOP(ignoreOpId = null) {
  return (await apiRequest(`/api/ops/produtos-saldo${buildQueryString({ ignoreOpId: ignoreOpId || undefined })}`)).data
}

export async function detalhesOP(op_id) {
  try {
    return (await apiRequest(`/api/ops/${op_id}`)).data
  } catch {
    return null
  }
}

export async function buscarCaixaPorEanParaOP(ean) {
  const clean = String(ean || '').trim()
  if (!clean) return { valid: false, error: 'Informe ou bipe o EAN da caixa.' }
  try {
    const c = (await apiRequest(`/api/estoque/caixa/${encodeURIComponent(clean)}`)).data
    if (!c) return { valid: false, error: `Caixa "${clean}" não encontrada.` }
    if (c.status !== 'DISPONIVEL') return { valid: false, error: `Caixa está com status ${c.status}.` }
    return {
      valid: true,
      caixa: {
        ...c,
        endereco: c.endereco || c.palete_endereco || 'REC',
        lote: c.lote || (c.data_producao ? gerarLotePorData(c.data_producao) : ''),
        tara_kg: Number(c.tara_kg || 0),
        peso_bruto_kg: c.peso_bruto_kg != null ? Number(c.peso_bruto_kg) : Number((Number(c.peso_kg || 0) + Number(c.tara_kg || 0)).toFixed(3)),
      },
    }
  } catch (err) {
    return { valid: false, error: err.message }
  }
}

export async function alocarInsumos(op_id, caixas) {
  try {
    for (const c of caixas || []) {
      const res = await apiRequest(`/api/ops/${op_id}/entrar-caixa`, {
        method: 'POST',
        body: { ean: c.ean_caixa, forcarConfirmacao: true },
      })
      if (!res.success) return res
    }
    return { success: true }
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function escanearEAlocarEntradaOP({
  op_id,
  ean,
  operador_nome,
  forcarConfirmacao = false,
}) {
  try {
    const res = await apiRequest(`/api/ops/${op_id}/entrar-caixa`, {
      method: 'POST',
      body: { ean, forcarConfirmacao },
    })
    if (res?.success && !res.insumo && res.caixa) {
      const cx = res.caixa
      return {
        ...res,
        insumo: {
          id: res.insumo_id || cx.id,
          op_id,
          caixa_id: cx.id,
          produto_id: cx.produto_id,
          produto_codigo: cx.produto_codigo || '',
          produto_descricao: cx.produto_descricao || '',
          ean_caixa: cx.ean_caixa || '',
          validade: cx.validade || null,
          data_producao: cx.data_producao || null,
          lote: cx.lote || '',
          peso_bruto_kg: Number(cx.peso_bruto_kg ?? cx.peso_kg ?? 0),
          tara_kg: Number(cx.tara_kg || 0),
          peso_kg: Number(cx.peso_kg || 0),
          qtd_pecas: cx.qtd_pecas ?? null,
          operador_nome: operador_nome || 'Operador',
        },
      }
    }
    return res
  } catch (err) {
    return { success: false, code: 'ERRO', error: err.message }
  }
}

export async function adicionarRetorno(
  op_id,
  { ean_caixa, produto_id, produto_codigo, peso_kg, peso_bruto_kg, tara_id, tara_kg = 0, qtd_pecas, data_producao, validade, lote },
) {
  try {
    const bruto = peso_bruto_kg != null ? Number(peso_bruto_kg) : Number((Number(peso_kg || 0) + Number(tara_kg || 0)).toFixed(3))
    const res = await apiRequest(`/api/ops/${op_id}/retorno`, {
      method: 'POST',
      body: {
        ean_caixa,
        produto_id,
        peso_bruto_kg: bruto,
        tara_id: tara_id || null,
        tara_kg: Number(tara_kg || 0),
        qtd_pecas,
        data_producao,
        validade,
        lote: lote || undefined,
      },
    })
    const ret = res.caixa_gerada || res.retorno || {}
    const pesoLiq = Number(ret.peso_liquido_kg ?? ret.peso_kg ?? peso_kg ?? 0)
    const caixaGerada = {
      ...ret,
      id: ret.caixa_id || ret.id,
      caixa_id: ret.caixa_id || ret.id,
      ean_caixa: ret.ean_caixa || ean_caixa || '',
      produto_id: ret.produto_id ?? produto_id,
      produto_codigo: ret.produto_codigo ?? produto_codigo ?? '',
      produto_descricao: ret.produto_descricao ?? '',
      peso_kg: pesoLiq,
      peso_liquido_kg: pesoLiq,
      peso_bruto_kg: Number(ret.peso_bruto_kg ?? bruto),
      tara_kg: Number(ret.tara_kg ?? tara_kg ?? 0),
      qtd_pecas: ret.qtd_pecas ?? qtd_pecas ?? null,
      data_producao: ret.data_producao ?? data_producao ?? null,
      validade: ret.validade ?? validade ?? null,
      lote: ret.lote ?? lote ?? '',
      origem_tipo: ret.origem_tipo || 'PRODUCAO',
    }
    return {
      success: true,
      caixa_id: caixaGerada.caixa_id,
      ean_caixa: caixaGerada.ean_caixa,
      peso_kg: caixaGerada.peso_kg,
      caixa: caixaGerada,
      caixa_gerada: caixaGerada,
    }
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function removerItemOP(op_id, tipo, item_id) {
  try {
    return await apiRequest(`/api/ops/${op_id}/item/${tipo}/${item_id}`, { method: 'DELETE' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function verificarFEFO(produto_id, validadeAtual) {
  if (!validadeAtual) return null
  const list = (await apiRequest(`/api/estoque/fefo${buildQueryString({ produto_id, validade: validadeAtual })}`)).data
  return list?.[0] || null
}

export async function finalizarOP(op_id) {
  try {
    return await apiRequest(`/api/ops/${op_id}/finalizar`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function cancelarOP(op_id) {
  try {
    return await apiRequest(`/api/ops/${op_id}/cancelar`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function reabrirOP(op_id) {
  try {
    return await apiRequest(`/api/ops/${op_id}/reabrir`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function listarDossiesProducao(filtros = {}) {
  const raw = (await apiRequest(`/api/ops/dossies${buildQueryString({
    dataInicio: filtros.dataInicio,
    dataFim: filtros.dataFim,
    cliente: filtros.cliente,
    endereco: filtros.endereco,
    opId: filtros.opId,
  })}`)).data || []
  const mapped = raw.map((op) => {
    const totalEntradaKg = Number((op.total_entrada_kg ?? op.peso_insumos ?? 0))
    const totalEntradaBrutoKg = Number(
      op.total_entrada_bruto_kg ??
        op.peso_insumos_bruto ??
        (op.insumos || []).reduce((s, i) => s + Number(i.peso_bruto_kg || i.peso_kg || 0), 0),
    )
    const totalSaidaKg = Number((op.total_saida_kg ?? op.peso_retornos ?? 0))
    const totalSaidaBrutoKg = Number(
      op.total_saida_bruto_kg ??
        op.peso_retornos_bruto ??
        (op.retornos || []).reduce((s, r) => s + Number(r.peso_bruto_kg || r.peso_kg || 0), 0),
    )
    const diferencaKg = op.diferenca_kg != null
      ? Number(op.diferenca_kg)
      : Number((totalSaidaKg - totalEntradaKg).toFixed(2))
    const quebraKg = op.quebra_kg != null
      ? Number(op.quebra_kg)
      : (totalEntradaKg > totalSaidaKg ? Number((totalEntradaKg - totalSaidaKg).toFixed(2)) : 0)
    const rendimentoCalc = op.rendimento_calc != null
      ? Number(op.rendimento_calc)
      : (totalEntradaKg > 0
          ? Number(((totalSaidaKg / totalEntradaKg) * 100).toFixed(1))
          : (op.rendimento_pct != null ? Number(Number(op.rendimento_pct).toFixed(1)) : 0))
    return {
      ...op,
      total_entrada_kg: Number(totalEntradaKg.toFixed(2)),
      total_entrada_bruto_kg: Number(totalEntradaBrutoKg.toFixed(2)),
      total_entrada_caixas: op.total_entrada_caixas ?? (op.insumos || []).length,
      total_saida_kg: Number(totalSaidaKg.toFixed(2)),
      total_saida_bruto_kg: Number(totalSaidaBrutoKg.toFixed(2)),
      total_saida_caixas: op.total_saida_caixas ?? (op.retornos || []).length,
      diferenca_kg: diferencaKg,
      quebra_kg: quebraKg,
      rendimento_calc: rendimentoCalc,
    }
  })
  if (filtros.busca && String(filtros.busca).trim()) {
    const termo = String(filtros.busca).trim().toLowerCase()
    return mapped.filter((d) =>
      (d.codigo && d.codigo.toLowerCase().includes(termo)) ||
      (d.nome && d.nome.toLowerCase().includes(termo)) ||
      (d.cliente && d.cliente.toLowerCase().includes(termo)) ||
      (d.endereco && d.endereco.toLowerCase().includes(termo)) ||
      (d.insumos || []).some((i) => (i.ean_caixa && i.ean_caixa.toLowerCase().includes(termo)) || (i.produto_descricao && i.produto_descricao.toLowerCase().includes(termo)) || (i.lote && i.lote.toLowerCase().includes(termo))) ||
      (d.retornos || []).some((r) => (r.ean_caixa && r.ean_caixa.toLowerCase().includes(termo)) || (r.produto_descricao && r.produto_descricao.toLowerCase().includes(termo)) || (r.lote && r.lote.toLowerCase().includes(termo))),
    )
  }
  return mapped
}

export async function obterCustosOp(opId) {
  return (await apiRequest(`/api/ops/${opId}/custos-resumo`)).data
}

export async function atualizarCustosOp(opId, payload) {
  return (await apiRequest(`/api/ops/${opId}/custos`, { method: 'PATCH', body: payload })).data
}

export async function listarAnaliseCustosOps({ dataInicio, dataFim } = {}) {
  return (await apiRequest(`/api/ops/analise-custos${buildQueryString({ dataInicio, dataFim })}`)).data
}
