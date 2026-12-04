import { apiRequest, buildQueryString } from '../lib/apiClient.js'

export async function enderecosBloqueados() {
  return (await apiRequest('/api/inventario/bloqueados')).data
}

export async function verificarEnderecoBloqueado(endereco) {
  const res = await apiRequest(`/api/inventario/verificar-bloqueio/${encodeURIComponent(String(endereco || '').trim().toUpperCase())}`)
  return res.bloqueado ? (res.inventario || { endereco }) : null
}

export async function ciclos_listar() {
  return (await apiRequest('/api/inventario/ciclos')).data
}

export async function ciclos_buscarAtivo() {
  return (await apiRequest('/api/inventario/ciclos/ativo')).data
}

export async function ciclos_criar({ nome, target_pct = 99.9 }) {
  try {
    return await apiRequest('/api/inventario/ciclos', {
      method: 'POST',
      body: { nome, target_pct },
    })
  } catch (e) {
    return { success: false, error: e.message }
  }
}

export async function ciclos_encerrar({ ciclo_id, forcar = false }) {
  try {
    return await apiRequest(`/api/inventario/ciclos/${ciclo_id}/encerrar`, {
      method: 'POST',
      body: { forcar },
    })
  } catch (e) {
    return { success: false, error: e.message }
  }
}

export async function registrarContagem({
  item_id,
  qtd_contada_caixas,
  qtd_contada_kg,
  validade_informada,
  peso_bruto_contado_kg,
  tara_id,
  tara_kg,
  data_producao_contada,
  lote_contado,
  qtd_pecas_contada,
}) {
  try {
    return await apiRequest('/api/inventario/contagem', {
      method: 'POST',
      body: {
        item_id,
        qtd_contada_caixas,
        qtd_contada_kg,
        validade_informada,
        peso_bruto_contado_kg,
        tara_id,
        tara_kg,
        data_producao_contada,
        lote_contado,
        qtd_pecas_contada,
      },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function registrarContagemLote({ inventario_id, contagens = [] }) {
  if (!Array.isArray(contagens) || contagens.length === 0) return { success: true }
  try {
    return await apiRequest('/api/inventario/contagem-lote', {
      method: 'POST',
      body: { inventario_id, contagens },
    })
  } catch (err) {
    if (err?.status === 404) {
      for (const c of contagens) {
        const r = await registrarContagem(c)
        if (r && r.success === false) return r
      }
      return { success: true }
    }
    return { success: false, error: err.message }
  }
}

export async function recontarItem(item_id) {
  try {
    return await apiRequest(`/api/inventario/item/${item_id}/recontar`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function recontarEndereco(inventario_id, endereco) {
  try {
    return await apiRequest(`/api/inventario/${inventario_id}/recontar-endereco`, {
      method: 'POST',
      body: { endereco },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function validarEstoqueSemAjuste(item_id) {
  try {
    return await apiRequest(`/api/inventario/item/${item_id}/validar-sem-ajuste`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function ciclos_dashboard(ciclo_id) {
  return apiRequest(`/api/inventario/ciclos/${ciclo_id}/dashboard`)
}

export async function listar() {
  return (await apiRequest('/api/inventario')).data
}

export async function buscar(inventario_id) {
  try {
    return (await apiRequest(`/api/inventario/${inventario_id}`)).data
  } catch {
    return null
  }
}

export async function listarItens(inventario_id) {
  return (await apiRequest(`/api/inventario/${inventario_id}/itens`)).data
}

export async function conciliarCargaInicial({ inventario_id }) {
  try {
    return await apiRequest(`/api/inventario/${inventario_id}/conciliar-carga-inicial`, {
      method: 'POST',
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function criar({ tipo_filtro, identificador_filtro }) {
  try {
    return await apiRequest('/api/inventario', {
      method: 'POST',
      body: { tipo: 'Ciclico', tipo_filtro, identificador_filtro },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function criarGeral({ nome, zonas = [] }) {
  try {
    return await apiRequest('/api/inventario', {
      method: 'POST',
      body: { tipo: 'Geral', nome, zonas },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function listarZonas(inventario_id) {
  return (await apiRequest(`/api/inventario/${inventario_id}/zonas`)).data
}

export async function criarCargaInicial() {
  try {
    return await apiRequest('/api/inventario', {
      method: 'POST',
      body: { tipo: 'CargaInicial' },
    })
  } catch (e) {
    return { success: false, error: e.message }
  }
}

export async function conciliar({ inventario_id }) {
  try {
    return await apiRequest(`/api/inventario/${inventario_id}/conciliar`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function cancelar(id) {
  return apiRequest(`/api/inventario/${id}/cancelar`, { method: 'POST' })
}

export async function cancelarItem(item_id) {
  try {
    return await apiRequest(`/api/inventario/item/${item_id}/cancelar`, { method: 'POST' })
  } catch (e) {
    return { success: false, error: e.message }
  }
}

export async function calcularIRA(inventario_id) {
  return apiRequest(`/api/inventario/${inventario_id}/ira`)
}

export async function adicionarItemSurpresa({
  inventario_id,
  endereco,
  produto_id,
  validade,
  ean_caixa,
  lote,
  data_producao_contada,
  tara_id,
  tara_kg,
  peso_bruto_contado_kg,
  qtd_pecas_contada,
}) {
  return apiRequest('/api/inventario/surpresa', {
    method: 'POST',
    body: {
      inventario_id,
      endereco,
      produto_id,
      validade,
      ean_caixa,
      lote,
      data_producao_contada,
      tara_id,
      tara_kg,
      peso_bruto_contado_kg,
      qtd_pecas_contada,
    },
  })
}

export function formatarCodigoInventario(inv) {
  if (!inv) return 'INV'
  if (typeof inv === 'object') {
    if (inv.codigo && String(inv.codigo).trim()) return String(inv.codigo).trim()
    if (inv.legacy_id != null && Number(inv.legacy_id) > 0) {
      return `INV-${String(inv.legacy_id).padStart(4, '0')}`
    }
    const rawId = String(inv.id || '').trim()
    if (/^\d+$/.test(rawId)) return `INV-${rawId.padStart(4, '0')}`
    return rawId ? `INV-${rawId.slice(-4).toUpperCase()}` : 'INV'
  }
  const s = String(inv).trim()
  if (/^INV-/i.test(s)) return s.toUpperCase()
  if (/^\d+$/.test(s)) return `INV-${s.padStart(4, '0')}`
  return s ? `INV-${s.slice(-4).toUpperCase()}` : 'INV'
}

export async function biparComplemento({ inventario_id, ean_caixa, endereco = '' }) {
  try {
    return await apiRequest(`/api/inventario/${inventario_id}/bipar-complemento`, {
      method: 'POST',
      body: { ean_caixa, ...(endereco ? { endereco } : {}) },
    })
  } catch (e) {
    return { success: false, error: e.message }
  }
}

export async function listarAjustesLog({ ciclo_id, inventario_id } = {}) {
  return (await apiRequest(`/api/inventario/ajustes-log${buildQueryString({ ciclo_id, inventario_id })}`)).data
}
