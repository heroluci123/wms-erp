import { apiRequest, buildQueryString } from '../lib/apiClient'

export async function listarRomaneios(status = 'TODOS', dataInicio = null, dataFim = null, previsaoEntrega = null) {
  return (await apiRequest(`/api/romaneios${buildQueryString({ status, dataInicio, dataFim, previsaoEntrega })}`)).data
}

export async function listarPedidosParaSeparacao() {
  return (await apiRequest('/api/saida/fila')).data
}

export async function iniciarOuAbrirSeparacaoPedido(pedido_id) {
  try {
    return await apiRequest(`/api/saida/iniciar-pedido/${pedido_id}`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function criarRomaneio({ cliente, previsao_entrega, pedido_id = null }) {
  try {
    return await apiRequest('/api/romaneios', {
      method: 'POST',
      body: { cliente, previsao_entrega, pedido_id },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function detalhesRomaneio(romaneio_id) {
  try {
    const r = (await apiRequest(`/api/romaneios/${romaneio_id}`)).data
    if (!r) return null
    const itens = r.itens || []
    const resumoMap = new Map()
    let qtdConferidas = 0
    let pesoConferido = 0
    for (const it of itens) {
      if (Number(it.conferido) === 1) {
        qtdConferidas++
        pesoConferido += Number(it.peso_kg || 0)
      }
      const cur = resumoMap.get(it.produto_id) || {
        produto_id: it.produto_id,
        produto_codigo: it.produto_codigo,
        produto_descricao: it.produto_descricao,
        qtd_caixas: 0,
        qtd_conferidas: 0,
        total_kg: 0,
        peso_conferido: 0,
      }
      cur.qtd_caixas += 1
      cur.total_kg = Number((cur.total_kg + Number(it.peso_kg || 0)).toFixed(3))
      if (Number(it.conferido) === 1) {
        cur.qtd_conferidas += 1
        cur.peso_conferido = Number((cur.peso_conferido + Number(it.peso_kg || 0)).toFixed(3))
      }
      resumoMap.set(it.produto_id, cur)
    }
    const pIdsSet = new Set((r.pedido_itens || []).map((pi) => pi.produto_id))
    const itensNorm = itens.map((it) => ({
      ...it,
      extra_fora_pedido: r.pedidoId && !pIdsSet.has(it.produto_id) ? 1 : 0,
    }))
    const pedidoItens = (r.pedido_itens || []).map((pi) => {
      const kgSol = Number(pi.qtd_kg_solicitada || 0)
      const kgSep = Number(pi.kg_separado || 0)
      return {
        ...pi,
        kg_separado: kgSep,
        kg_faltante: Math.max(0, Number((kgSol - kgSep).toFixed(3))),
        limite_max_kg: Number((kgSol * 1.5).toFixed(3)),
        pct_separado: kgSol > 0 ? Math.round((kgSep / kgSol) * 100) : 0,
      }
    })
    return {
      ...r,
      pedido_id: r.pedidoId ?? r.pedido_id,
      previsao_entrega: r.previsaoEntrega ?? r.previsao_entrega,
      operador_nome: r.operadorNome ?? r.operador_nome,
      operador_conferencia_nome: r.operadorConferenciaNome ?? r.operador_conferencia_nome,
      operador_expedicao_nome: r.operadorExpedicaoNome ?? r.operador_expedicao_nome,
      conferido_at: r.conferidoAt ?? r.conferido_at,
      expedido_at: r.expedidoAt ?? r.expedido_at,
      created_at: r.createdAt ?? r.created_at,
      itens: itensNorm,
      resumoProdutos: Array.from(resumoMap.values()),
      pedidoItens,
      conferenciasSummary: {
        totalCaixas: itens.length,
        qtdConferidas,
        pesoConferido: Number(pesoConferido.toFixed(3)),
        todasConferidas: itens.length > 0 && qtdConferidas === itens.length,
      },
    }
  } catch {
    return null
  }
}

export async function adicionarCaixa(romaneio_id, caixa, _operador_id, _operador_nome, opcoes = {}) {
  try {
    const confirmado = Boolean(opcoes.confirmado)
    const res = await apiRequest(`/api/romaneios/${romaneio_id}/caixa`, {
      method: 'POST',
      body: {
        caixa_id: caixa?.id,
        ean_caixa: caixa?.ean_caixa,
        confirmarExtra: confirmado || Boolean(opcoes.confirmarExtra),
        confirmarExcesso: confirmado || Boolean(opcoes.confirmarExcesso),
        ...(opcoes.pin_gerencial ? { pin_gerencial: opcoes.pin_gerencial } : {}),
      },
    })
    if (res.requiresConfirmation) {
      return {
        success: false,
        requiresConfirmation: true,
        tipoConfirmacao: res.reason,
        mensagem: res.error,
        ...res,
      }
    }
    return res
  } catch (err) {
    return {
      success: false,
      code: err.code || err.data?.code,
      validade: err.data?.validade,
      dias_vencida: err.data?.dias_vencida,
      error: err.message,
    }
  }
}

export async function removerCaixa(romaneio_id, item_id) {
  try {
    return await apiRequest(`/api/romaneios/${romaneio_id}/item/${item_id}`, { method: 'DELETE' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function finalizarMontagem(romaneio_id) {
  try {
    return await apiRequest(`/api/romaneios/${romaneio_id}/finalizar-montagem`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export const finalizarSeparacao = finalizarMontagem

export async function reabrirRomaneio(romaneio_id) {
  try {
    return await apiRequest(`/api/romaneios/${romaneio_id}/reabrir`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function conferirCaixaRomaneio(romaneio_id, codigoBipado) {
  try {
    return await apiRequest(`/api/romaneios/${romaneio_id}/conferir`, {
      method: 'POST',
      body: { codigo: codigoBipado },
    })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function expedirRomaneio(romaneio_id) {
  try {
    return await apiRequest(`/api/romaneios/${romaneio_id}/expedir`, { method: 'POST' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function excluirRomaneio(romaneio_id) {
  try {
    return await apiRequest(`/api/romaneios/${romaneio_id}`, { method: 'DELETE' })
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function listarEtiquetasReservaRomaneio(romaneio_id = null, { pedido_id = null } = {}) {
  let targetId = romaneio_id
  if (!targetId && pedido_id) {
    const ped = await apiRequest(`/api/pedidos/${pedido_id}`)
    targetId = ped?.data?.romaneio_id
  }
  if (!targetId) {
    return { success: false, error: 'Romaneio de separação não encontrado para emissão das etiquetas.' }
  }
  return apiRequest(`/api/romaneios/${targetId}/etiquetas`)
}
