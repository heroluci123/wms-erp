import { apiRequest, buildQueryString, isApiEnabled } from '../lib/apiClient.js'

export async function getBalanco(dataInicio, dataFim) {
  return (await apiRequest(`/api/relatorios/balanco${buildQueryString({ dataInicio, dataFim })}`)).data
}

export async function getArvoreProducao() {
  return apiRequest('/api/relatorios/arvore')
}

export async function getOrdensProducao(dataInicio, dataFim) {
  return (await apiRequest(`/api/relatorios/ordens-producao${buildQueryString({ dataInicio, dataFim })}`)).data
}

export async function getOPSubprodutos(lote) {
  return (await apiRequest(`/api/relatorios/op-subprodutos/${encodeURIComponent(lote)}`)).data
}

export async function getDadosRelatorioExecutivo(dataInicio, dataFim) {
  return apiRequest(`/api/relatorios/executivo${buildQueryString({ dataInicio, dataFim })}`)
}

export const relatoriosBiQueries = {
  async buscar(slug, params = {}) {
    if (!isApiEnabled()) return null
    return await apiRequest(`/api/relatorios/bi/${slug}${buildQueryString(params)}`)
  },
}
