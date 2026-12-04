import { apiRequest, buildQueryString } from '../lib/apiClient.js'

/** Queries de Estoque e Posições */

export async function listarGeral() {
  return (await apiRequest('/api/estoque/posicoes?incluirInsumos=all')).data
}

export async function listarGeralCaixas() {
  return (await apiRequest('/api/estoque/caixas?status=DISPONIVEL,RESERVADA,BLOQUEADO&limit=2000')).data
}

export async function buscarCaixaPorEan(ean_caixa) {
  try {
    return (await apiRequest(`/api/estoque/caixa/${encodeURIComponent(String(ean_caixa || '').trim())}`)).data
  } catch {
    return null
  }
}

export async function buscarPorEnderecoProduto(endereco, produto_id) {
  return (await apiRequest(`/api/estoque/posicoes${buildQueryString({ endereco, produto_id, incluirInsumos: 'all' })}`)).data
}

export async function removerCaixa(id) {
  await apiRequest(`/api/recebimento/caixa/${id}`, { method: 'DELETE' })
}

export async function inserirCaixasCargaInicial(caixas) {
  if (!caixas || caixas.length === 0) return { success: true }
  try {
    return await apiRequest('/api/estoque/carga-inicial', {
      method: 'POST',
      body: { caixas },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function buscarPorEndereco(endereco) {
  return (await apiRequest(`/api/estoque/endereco/${encodeURIComponent(String(endereco || '').trim().toUpperCase())}`)).data
}

export async function sugestaoPutaway(produto_id, lote) {
  return (await apiRequest(`/api/estoque/putaway/${produto_id}${buildQueryString({ lote })}`)).data
}

export async function verificarFEFO(produto_id, validade_bipada) {
  return (await apiRequest(`/api/estoque/fefo${buildQueryString({ produto_id, validade: validade_bipada })}`)).data
}

export async function listarExpedicao() {
  return (await apiRequest('/api/estoque/expedicao')).data
}

export async function calcularKPIs(filtros = {}) {
  return apiRequest(`/api/estoque/kpis${buildQueryString({ incluirInsumos: filtros.incluirInsumos === true ? 'true' : 'false' })}`)
}
