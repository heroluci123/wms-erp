import { apiRequest } from '../lib/apiClient.js'

/** Queries para Locais (Endereços Físicos) */

export async function listar() {
  return (await apiRequest('/api/cadastros/locais')).data
}

export async function buscarPorEndereco(endereco) {
  return (await apiRequest(`/api/cadastros/locais/endereco/${encodeURIComponent(String(endereco || '').trim().toUpperCase())}`)).data
}

export async function criar({ endereco, capacidade_max_caixas, is_insumo = 0, tipo_armazenamento = 'SECO' }) {
  try {
    return await apiRequest('/api/cadastros/locais', {
      method: 'POST',
      body: { endereco, capacidade_max_caixas, is_insumo, tipo_armazenamento },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function atualizar({ id, endereco, capacidade_max_caixas, is_insumo = 0, tipo_armazenamento = 'SECO' }) {
  try {
    return await apiRequest(`/api/cadastros/locais/${id}`, {
      method: 'PUT',
      body: { endereco, capacidade_max_caixas, is_insumo, tipo_armazenamento },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function deletar(id) {
  try {
    return await apiRequest(`/api/cadastros/locais/${id}`, { method: 'DELETE' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}
