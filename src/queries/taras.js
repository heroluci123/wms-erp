import { apiRequest, buildQueryString } from '../lib/apiClient'

/** Mantido como no-op (schema gerenciado pelo servidor PostgreSQL) */
export async function ensureRastreabilidadeSchema() {
  return
}

export const tarasQueries = {
  async listar(apenasAtivas = true) {
    return (await apiRequest(`/api/cadastros/taras${apenasAtivas ? '?ativo=true' : ''}`)).data
  },

  async criar({ nome, peso_kg, padrao = false }) {
    const res = await apiRequest('/api/cadastros/taras', {
      method: 'POST',
      body: { nome, peso_kg, padrao },
    })
    return res.id
  },

  async atualizar(id, { nome, peso_kg, ativo, padrao }) {
    await apiRequest(`/api/cadastros/taras/${id}`, {
      method: 'PUT',
      body: { nome, peso_kg, ativo, padrao },
    })
  },

  async alternarAtivo(id) {
    const res = await apiRequest(`/api/cadastros/taras/${id}/ativo`, { method: 'PATCH' })
    return res.ativo
  },

  async definirPadrao(id) {
    await apiRequest(`/api/cadastros/taras/${id}/padrao`, { method: 'POST' })
  },

  async gerarProximosEansInternos(quantidade = 1, codigoProduto = '') {
    const res = await apiRequest('/api/eans/internos', {
      method: 'POST',
      body: { quantidade, codigo_produto: codigoProduto },
    })
    return res.eans
  },

  async gerarProximoEanInterno(codigoProduto = '') {
    const lista = await this.gerarProximosEansInternos(1, codigoProduto)
    return lista[0]
  },

  async buscarCaixaParaReimpressao(ean) {
    const clean = String(ean || '').trim()
    if (!clean) throw new Error('Informe ou bipe o EAN da caixa.')
    return (await apiRequest(`/api/estoque/caixa/${encodeURIComponent(clean)}`)).data
  },

  async listarCaixasRecentesParaEtiqueta(filtro = '', limite = 40) {
    return (await apiRequest(`/api/estoque/caixas/recentes${buildQueryString({ q: filtro, limit: limite })}`)).data
  },

  async registrarReimpressaoHistorico({ caixa_id, ean_caixa, origem_tipo }) {
    await apiRequest('/api/reimpressao/log', {
      method: 'POST',
      body: { caixa_id, ean_caixa, origem_tipo },
    })
  },
}
