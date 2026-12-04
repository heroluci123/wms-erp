import { apiRequest } from '../lib/apiClient.js'

/** Queries para Produtos e Regras de EAN */

export async function listar() {
  return (await apiRequest('/api/cadastros/produtos')).data
}

export async function buscarSugestaoEan(codigo) {
  const codigoStr = String(codigo).trim()
  if (!codigoStr || codigoStr.length < 4) return null
  return (await apiRequest(`/api/cadastros/produtos/sugestao-ean/${encodeURIComponent(codigoStr)}`)).data
}

export async function buscarPorCodigo(codigo) {
  const codigoStr = String(codigo).trim()
  if (!codigoStr) return undefined
  return (await apiRequest(`/api/cadastros/produtos/buscar/${encodeURIComponent(codigoStr)}`)).data?.produto
}

export async function buscarPorCodigoComInfo(codigo) {
  const codigoStr = String(codigo).trim()
  if (!codigoStr) return undefined
  return (await apiRequest(`/api/cadastros/produtos/buscar/${encodeURIComponent(codigoStr)}`)).data || undefined
}

export async function salvarRegraEan(produto_id, codigo_barras, tipo_regra = 'EXATO') {
  try {
    return await apiRequest(`/api/ean-editor/${produto_id}/eans`, {
      method: 'POST',
      body: { codigo_barras: String(codigo_barras || '').trim(), tipo_regra },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function listarRegras(produto_id) {
  return (await apiRequest(`/api/ean-editor/eans/${produto_id}`)).data
}

export async function removerRegraEan(id) {
  try {
    return await apiRequest(`/api/ean-editor/eans/${id}`, { method: 'DELETE' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function criar({
  codigo,
  codigo_auxiliar,
  ean,
  descricao,
  valor_unitario,
  custo_medio_kg,
  ultimo_preco_compra,
  especificacao_id,
  tipo_produto,
  unidade,
  grupo,
  especie,
  conservacao,
  validade_dias,
  tara_embalagem_kg,
  classificacao,
  peso_padrao_cx,
  fator_conversao_compra,
  preco_inicial_tabela,
  tara_primaria_peca_kg,
  ncm,
  cest,
  origem_mercadoria,
  registro_dipoa,
  pais_ids,
  arvore_vinculos,
}) {
  try {
    return await apiRequest('/api/cadastros/produtos', {
      method: 'POST',
      body: {
        codigo,
        codigo_auxiliar,
        ean,
        descricao,
        valor_unitario,
        custo_medio_kg,
        ultimo_preco_compra: ultimo_preco_compra === '' || ultimo_preco_compra == null ? 0 : Number(ultimo_preco_compra),
        especificacao_id: especificacao_id || null,
        tipo_produto,
        unidade,
        grupo,
        especie: especie || '',
        conservacao: conservacao || 'RESFRIADO',
        validade_dias: Number(validade_dias || 5),
        tara_embalagem_kg: Number(tara_embalagem_kg || 0),
        classificacao,
        peso_padrao_cx: peso_padrao_cx === '' || peso_padrao_cx == null ? null : Number(peso_padrao_cx),
        fator_conversao_compra:
          fator_conversao_compra === '' || fator_conversao_compra == null
            ? 1
            : Math.max(0.001, Number(fator_conversao_compra)),
        preco_inicial_tabela:
          preco_inicial_tabela === '' || preco_inicial_tabela == null || Number(preco_inicial_tabela) <= 0
            ? undefined
            : Number(preco_inicial_tabela),
        tara_primaria_peca_kg: Number(tara_primaria_peca_kg || 0),
        ncm,
        cest,
        origem_mercadoria,
        registro_dipoa: registro_dipoa || '',
        pais_ids: pais_ids || [],
        arvore_vinculos,
      },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function atualizar({
  id,
  codigo,
  codigo_auxiliar,
  ean,
  descricao,
  valor_unitario,
  custo_medio_kg,
  ultimo_preco_compra,
  especificacao_id,
  tipo_produto,
  unidade,
  grupo,
  especie,
  conservacao,
  validade_dias,
  tara_embalagem_kg,
  classificacao,
  peso_padrao_cx,
  fator_conversao_compra,
  tara_primaria_peca_kg,
  ncm,
  cest,
  origem_mercadoria,
  registro_dipoa,
  pais_ids,
  arvore_vinculos,
}) {
  try {
    return await apiRequest(`/api/cadastros/produtos/${id}`, {
      method: 'PUT',
      body: {
        codigo,
        codigo_auxiliar,
        ean,
        descricao,
        valor_unitario,
        custo_medio_kg,
        ultimo_preco_compra: ultimo_preco_compra === '' || ultimo_preco_compra == null ? 0 : Number(ultimo_preco_compra),
        especificacao_id: especificacao_id || null,
        tipo_produto,
        unidade,
        grupo,
        especie: especie || '',
        conservacao: conservacao || 'RESFRIADO',
        validade_dias: Number(validade_dias || 5),
        tara_embalagem_kg: Number(tara_embalagem_kg || 0),
        classificacao,
        peso_padrao_cx: peso_padrao_cx === '' || peso_padrao_cx == null ? null : Number(peso_padrao_cx),
        fator_conversao_compra:
          fator_conversao_compra === '' || fator_conversao_compra == null
            ? 1
            : Math.max(0.001, Number(fator_conversao_compra)),
        tara_primaria_peca_kg: Number(tara_primaria_peca_kg || 0),
        ncm,
        cest,
        origem_mercadoria,
        registro_dipoa: registro_dipoa || '',
        pais_ids: pais_ids || [],
        arvore_vinculos,
      },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function deletar(id) {
  try {
    return await apiRequest(`/api/cadastros/produtos/${id}`, { method: 'DELETE' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function buscarHistoricoCaixa(ean) {
  try {
    return (await apiRequest(`/api/rastreabilidade/${encodeURIComponent(String(ean || '').trim())}`)).historico || []
  } catch {
    return []
  }
}

export async function buscarCaixaPorEan(ean) {
  try {
    const r = await apiRequest(`/api/rastreabilidade/${encodeURIComponent(String(ean || '').trim())}`)
    if (!r?.caixa) return null
    const filhos = r.filhos_desmembramento || []
    return { ...r.caixa, filhos_desmembramento: filhos, vinculo_origem: null }
  } catch {
    return null
  }
}

export async function listarEspecificacoes() {
  return (await apiRequest('/api/cadastros/especificacoes')).data || []
}

export async function criarEspecificacao(payload) {
  return apiRequest('/api/cadastros/especificacoes', { method: 'POST', body: payload })
}

export async function atualizarEspecificacao(id, payload) {
  return apiRequest(`/api/cadastros/especificacoes/${id}`, { method: 'PUT', body: payload })
}

export async function excluirEspecificacao(id) {
  return apiRequest(`/api/cadastros/especificacoes/${id}`, { method: 'DELETE' })
}

export async function editarEmLote(payload) {
  return apiRequest('/api/cadastros/produtos/lote', { method: 'PATCH', body: payload })
}

export async function obterResumoGerencial(id) {
  return (await apiRequest(`/api/cadastros/produtos/${id}/resumo-gerencial`)).data || null
}
