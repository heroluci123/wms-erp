import { apiRequest, buildQueryString } from '../lib/apiClient'
import { gerarLotePorData } from '../utils/rastreabilidade'

export async function validarCaixa(ean) {
  const res = await apiRequest('/api/desmembramento/validar', {
    method: 'POST',
    body: { ean },
  })
  if (!res.valid || !res.caixa) return res
  const c = res.caixa
  const enderecoResolvido = c.endereco || c.palete_endereco || 'REC'
  const loteResolvido = c.lote || (c.data_producao ? gerarLotePorData(c.data_producao) : '')
  const taraKg = Number(c.tara_kg || 0)
  const brutoResolvido =
    c.peso_bruto_kg != null ? Number(c.peso_bruto_kg) : Number((Number(c.peso_kg || 0) + taraKg).toFixed(3))
  return {
    valid: true,
    caixa: {
      ...c,
      endereco_resolvido: enderecoResolvido,
      lote_resolvido: loteResolvido,
      peso_bruto_resolvido: brutoResolvido,
      tara_kg_resolvido: taraKg,
    },
  }
}

export async function desmembrarCaixas({
  caixaOrigem,
  novasCaixas,
  motivoDiferencaPecas = '',
}) {
  try {
    return await apiRequest('/api/desmembramento', {
      method: 'POST',
      body: {
        caixa_origem_id: caixaOrigem?.id,
        ean_origem: caixaOrigem?.ean_caixa,
        motivo_diferenca_pecas: motivoDiferencaPecas,
        itens: (novasCaixas || []).map((it) => ({
          peso_bruto_kg: it.peso_bruto_kg,
          tara_id: it.tara_id || null,
          tara_kg: it.tara_kg || 0,
          qtd_pecas: it.qtd_pecas,
        })),
      },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function listarDesmembramentosRecentes(limite = 30) {
  return (await apiRequest(`/api/desmembramento/recentes${buildQueryString({ limit: limite })}`)).data
}
