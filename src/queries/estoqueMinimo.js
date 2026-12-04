import { apiRequest, buildQueryString } from '../lib/apiClient.js'

export async function buscarEstoqueMinimoDinamico({
  diasAnalise = 15,
  leadTimePadrao = 5,
  margemSegurancaPct = 20,
} = {}) {
  return apiRequest(
    `/api/estoque/minimo${buildQueryString({ diasAnalise, leadTimePadrao, margemSegurancaPct })}`,
  )
}
