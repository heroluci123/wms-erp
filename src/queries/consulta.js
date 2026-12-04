import { apiRequest, buildQueryString } from '../lib/apiClient.js'

export async function buscarResumoProduto(produto_id) {
  return apiRequest(`/api/consulta/resumo/${produto_id}`)
}

export async function buscarEnderecosPorProduto(produto_id) {
  return (await apiRequest(`/api/consulta/enderecos/${produto_id}`)).data
}

export async function buscarCaixasPorEnderecoEProduto(produto_id, endereco) {
  return (await apiRequest(`/api/consulta/caixas/${produto_id}/${encodeURIComponent(endereco)}`)).data
}

export async function buscarHistoricoPorProduto(produto_id, limite = 500) {
  return (await apiRequest(`/api/consulta/historico/${produto_id}${buildQueryString({ limite })}`)).data
}

export async function buscarEstoqueConsolidado(produto_id = null) {
  return (await apiRequest(`/api/consulta/consolidado${buildQueryString({ produto_id })}`)).data
}
