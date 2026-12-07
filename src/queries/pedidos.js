import { apiRequest, buildQueryString } from '../lib/apiClient'

export const pedidosQueries = {
  async listarClientes() {
    return (await apiRequest('/api/cadastros/clientes')).data
  },

  async criarCliente(dados) {
    const res = await apiRequest('/api/cadastros/clientes', {
      method: 'POST',
      body: dados,
    })
    return { id: res.id, ...dados }
  },

  async listarSaldosProdutosParaPedido(ignorePedidoId = null) {
    return (await apiRequest(`/api/pedidos/saldos-produtos${buildQueryString({ ignorePedidoId: ignorePedidoId || undefined })}`)).data
  },

  async listarPedidosPainel(filtros = {}) {
    const res = await apiRequest(`/api/pedidos${buildQueryString({
      status: filtros.status && filtros.status !== 'TODOS' ? filtros.status : undefined,
      q: filtros.busca || filtros.q || undefined,
      campo_data: filtros.campoData || 'PREVISAO',
      data_inicio: filtros.dataInicio || undefined,
      data_fim: filtros.dataFim || undefined,
      sem_previsao: filtros.semPrevisao ? '1' : undefined,
      vendedor_id: filtros.vendedorId || undefined,
      forma_pagamento_id: filtros.formaPagamentoId || undefined,
      setor: filtros.setor && filtros.setor !== 'TODOS' ? filtros.setor : undefined,
      pagamento_na_entrega: filtros.pagamentoNaEntrega ? '1' : undefined,
      ordenar_por: filtros.ordenarPor || 'CODIGO_DESC',
    })}`)
    return {
      data: res.data || [],
      kpis_gerais: res.kpis_gerais || null,
      total_geral: Number(res.total_geral ?? (res.data || []).length),
    }
  },

  async listarPedidos(filtros = {}) {
    const res = await this.listarPedidosPainel(filtros)
    return res.data
  },

  async obterPedido(id) {
    try {
      return (await apiRequest(`/api/pedidos/${id}`)).data
    } catch {
      return null
    }
  },

  async criarPedido({
    titulo = '',
    cliente_id = null,
    cliente = '',
    vendedor_id = null,
    forma_pagamento_id = null,
    local_cobranca_id = null,
    natureza_id = null,
    marchante = '',
    pagamento_na_entrega = 0,
    previsao_entrega = null,
    observacoes = '',
    observacao_nf = '',
    origem_pedido = 'INTERNO',
    setor_solicitante = '',
    itens = [],
    liberar = false,
    ignorar_trava_estoque = false,
    idempotencyKey = undefined,
  }) {
    return apiRequest('/api/pedidos', {
      method: 'POST',
      idempotencyKey,
      body: {
        titulo,
        cliente_id,
        cliente,
        vendedor_id,
        forma_pagamento_id,
        local_cobranca_id,
        natureza_id,
        marchante,
        pagamento_na_entrega,
        previsao_entrega,
        observacoes,
        observacao_nf,
        origem_pedido,
        setor_solicitante,
        itens,
        liberar,
        ignorar_trava_estoque,
      },
    })
  },

  async atualizarPedido({
    id,
    titulo = '',
    cliente_id = null,
    cliente = '',
    vendedor_id = null,
    forma_pagamento_id = null,
    local_cobranca_id = null,
    natureza_id = null,
    marchante = '',
    pagamento_na_entrega = 0,
    previsao_entrega = null,
    observacoes = '',
    observacao_nf = '',
    itens = [],
    liberar = false,
  }) {
    return apiRequest(`/api/pedidos/${id}`, {
      method: 'PUT',
      body: {
        titulo,
        cliente_id,
        cliente,
        vendedor_id,
        forma_pagamento_id,
        local_cobranca_id,
        natureza_id,
        marchante,
        pagamento_na_entrega,
        previsao_entrega,
        observacoes,
        observacao_nf,
        itens,
        liberar,
      },
    })
  },

  async liberarPedido(id, { ignorar_trava_estoque = false } = {}) {
    return apiRequest(`/api/pedidos/${id}/liberar`, {
      method: 'POST',
      body: { ignorar_trava_estoque },
    })
  },

  async cancelarPedido(id) {
    return apiRequest(`/api/pedidos/${id}/cancelar`, { method: 'POST' })
  },

  async clonarPedido(id, { liberar = false } = {}) {
    return apiRequest(`/api/pedidos/${id}/clonar`, {
      method: 'POST',
      body: { liberar },
    })
  },

  async gerarOpAutomatica(id, { preview_only = false } = {}) {
    return apiRequest(`/api/pedidos/${id}/gerar-op`, {
      method: 'POST',
      body: preview_only ? { preview_only: true } : {},
    })
  },
}
