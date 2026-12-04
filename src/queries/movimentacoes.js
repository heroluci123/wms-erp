import { apiRequest, buildQueryString } from '../lib/apiClient.js'

/** Mantido como no-op (saldos são mantidos transacionalmente no servidor PostgreSQL) */
export async function recalcularPosicaoEnderecos() {
  return
}

export async function criarPalete() {
  return (await apiRequest('/api/paletes', { method: 'POST' })).palete
}

export async function receberCaixaSerializada({
  ean_caixa,
  produto_id,
  palete_id,
  pedido_compra_id = null,
  recebimento_id = null,
  numero_nf = '',
  chave_nfe = '',
  exigir_pedido_compra = false,
  forcar_produto_extra = false,
  peso_kg,
  peso_bruto_kg,
  tara_id,
  tara_kg = 0,
  qtd_pecas = null,
  data_producao,
  lote,
  validade,
  endereco,
  idempotencyKey,
}) {
  try {
    const res = await apiRequest('/api/recebimento/caixa', {
      method: 'POST',
      idempotencyKey,
      body: {
        ean_caixa,
        produto_id,
        palete_id: palete_id || null,
        pedido_compra_id: pedido_compra_id || null,
        recebimento_id: recebimento_id || null,
        numero_nf: numero_nf || undefined,
        chave_nfe: chave_nfe || undefined,
        exigir_pedido_compra: exigir_pedido_compra || undefined,
        forcar_produto_extra: forcar_produto_extra || undefined,
        endereco,
        peso_kg,
        peso_bruto_kg,
        tara_id: tara_id || null,
        tara_kg,
        qtd_pecas,
        data_producao,
        lote,
        validade,
      },
    })
    return { success: true, caixa_id: res.caixa?.id, caixa: res.caixa }
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function removerCaixaSerializada(caixa_id, _operador_id, _operador_nome, { motivo = '', observacao = '' } = {}) {
  try {
    return await apiRequest(`/api/recebimento/caixa/${caixa_id}`, {
      method: 'DELETE',
      body: {
        motivo: String(motivo || '').trim() || undefined,
        observacao: String(observacao || '').trim() || undefined,
      },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function concluirPalete(palete_id) {
  try {
    return await apiRequest(`/api/paletes/${palete_id}/concluir`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function reabrirPalete(palete_id) {
  try {
    return await apiRequest(`/api/paletes/${palete_id}/reabrir`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function listarCaixasDoPalete(palete_id) {
  return (await apiRequest(`/api/paletes/${palete_id}/caixas`)).data
}

export async function listarPaletesAbertos() {
  return (await apiRequest('/api/paletes?status=EM_MONTAGEM')).data
}

export async function listarHistoricoRecebimentos({ q = '', status = 'TODOS', dataInicio = '', dataFim = '' } = {}) {
  return apiRequest(`/api/recebimento/historico${buildQueryString({ q, status, dataInicio, dataFim })}`)
}

export async function obterDetalheRecebimento(id) {
  const res = await apiRequest(`/api/recebimento/historico/${id}`)
  return res.data || null
}

export async function listarHistoricoPaletes({ dataInicio, dataFim, status } = {}) {
  return (await apiRequest(`/api/paletes${buildQueryString({ dataInicio, dataFim, status })}`)).data
}

export async function listarTodasCaixasDoPalete(palete_id) {
  return (await apiRequest(`/api/paletes/${palete_id}/caixas?todas=true`)).data
}

export async function identificarCodigoMovimentacao(codigo) {
  return apiRequest(`/api/movimentacao/identificar/${encodeURIComponent(String(codigo || '').trim())}`)
}

export async function transferirPalete({ palete_id, destino }) {
  if (destino === 'REC' || destino === 'EXPEDICAO') {
    return { success: false, error: 'Proibido transferir diretamente para REC ou EXPEDICAO usando a Movimentação. Use as telas adequadas.' }
  }
  try {
    return await apiRequest('/api/movimentacao/palete', {
      method: 'POST',
      body: { palete_id, destino },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function transferirEnderecoInteiro({ origem, destino }) {
  if (destino === 'REC' || destino === 'EXPEDICAO') {
    return { success: false, error: 'Proibido transferir diretamente para REC ou EXPEDICAO.' }
  }
  try {
    return await apiRequest('/api/movimentacao/endereco', {
      method: 'POST',
      body: { origem, destino },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function transferirCaixasSSCC({ caixas_ids, destino }) {
  if (destino === 'REC' || destino === 'EXPEDICAO') {
    return { success: false, error: 'Proibido transferir para REC/EXPEDICAO via Movimentação.' }
  }
  try {
    return await apiRequest('/api/movimentacao/caixas', {
      method: 'POST',
      body: { caixas_ids, destino },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function listarLog({ limit = 100, tipo, produto_id, data_inicio, data_fim, incluirInsumos } = {}) {
  return (await apiRequest(`/api/movimentacao/historico${buildQueryString({ limit, tipo, produto_id, data_inicio, data_fim, incluirInsumos })}`)).data
}

export async function listarExpedicao() {
  return (await apiRequest('/api/estoque/expedicao')).data
}

export async function relatorioExecutivo(filtros = {}) {
  return apiRequest(`/api/relatorios/dashboard-executivo${buildQueryString({
    incluirInsumos: filtros.incluirInsumos === true ? 'true' : 'false',
    data_inicio: filtros.data_inicio,
    data_fim: filtros.data_fim,
  })}`)
}

export async function deletarLog(id) {
  try {
    return await apiRequest(`/api/movimentacao/historico/${id}`, { method: 'DELETE' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function listarHistoricoTransferencias({ filtroEndereco = '', filtroProduto = '', dataInicio = '', dataFim = '', limit = 200 } = {}) {
  return (await apiRequest(`/api/movimentacao/historico${buildQueryString({
    filtroEndereco,
    filtroProduto,
    data_inicio: dataInicio,
    data_fim: dataFim,
    tipo: 'TRANSFERENCIA',
    incluirInsumos: 'all',
    limit,
  })}`)).data
}
