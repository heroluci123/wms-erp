import { apiRequest, buildQueryString } from '../lib/apiClient'

export const MOTIVOS_DEVOLUCAO = [
  {
    key: 'DIVERGENCIA_PEDIDO',
    label: 'Divergência no Pedido',
    desc: 'Caixa enviada errada, corte trocado ou sobra na entrega',
    padraoAcao: 'DISPONIVEL',
    cor: '#38bdf8',
  },
  {
    key: 'LOCAL_FECHADO',
    label: 'Local Fechado',
    desc: 'Estabelecimento fechado ou cliente ausente para receber',
    padraoAcao: 'DISPONIVEL',
    cor: '#f59e0b',
  },
  {
    key: 'VALIDADE',
    label: 'Validade / Qualidade',
    desc: 'Recusa por validade curta ou necessidade de inspeção',
    padraoAcao: 'BLOQUEADO',
    cor: '#ef4444',
  },
  {
    key: 'AVARIA',
    label: 'Avaria / Embalagem',
    desc: 'Caixa ou embalagem danificada no transporte',
    padraoAcao: 'BLOQUEADO',
    cor: '#f97316',
  },
  {
    key: 'OUTROS',
    label: 'Recusa / Outros',
    desc: 'Outro motivo comercial ou operacional',
    padraoAcao: 'DISPONIVEL',
    cor: '#94a3b8',
  },
]

const MOTIVOS_LABEL = Object.fromEntries(MOTIVOS_DEVOLUCAO.map((m) => [m.key, m.label]))

export const devolucoesQueries = {
  async buscarCaixaParaDevolucao(ean) {
    const codigo = String(ean || '').trim()
    if (!codigo) throw new Error('Bipe ou informe o código EAN da caixa.')
    return (await apiRequest(`/api/devolucoes/buscar-caixa${buildQueryString({ ean: codigo })}`)).caixa
  },

  async listarDevolucoes(filtros = {}) {
    return (
      await apiRequest(
        `/api/devolucoes${buildQueryString({
          status_fiscal: filtros.statusFiscal && filtros.statusFiscal !== 'TODOS' ? filtros.statusFiscal : undefined,
          motivo: filtros.motivo && filtros.motivo !== 'TODOS' ? filtros.motivo : undefined,
          q: filtros.busca || undefined,
        })}`,
      )
    ).data
  },

  async buscarDevolucoesAbertasPorPedidos(pedidosCodigos = []) {
    const listaPed = Array.from(new Set((pedidosCodigos || []).map((c) => String(c || '').trim()).filter(Boolean)))
    if (listaPed.length === 0) return []
    return (
      (
        await apiRequest(
          `/api/devolucoes/abertas-por-pedido${buildQueryString({ pedidos: listaPed.join(',') })}`,
        )
      ).data || []
    )
  },

  async finalizarDevolucao({
    eans = [],
    motivo,
    acao_estoque = 'DISPONIVEL',
    endereco_destino = 'REC',
    observacoes = '',
    devolucao_destino_id = null,
  }) {
    const eansLimpos = Array.from(new Set(eans.map((e) => String(e || '').trim()).filter(Boolean)))
    if (eansLimpos.length === 0) {
      throw new Error('Bipe ao menos 1 caixa antes de finalizar a devolução.')
    }
    if (!motivo || !MOTIVOS_LABEL[motivo]) {
      throw new Error('Selecione o motivo da devolução.')
    }
    return await apiRequest('/api/devolucoes', {
      method: 'POST',
      body: {
        eans: eansLimpos,
        motivo,
        acao_estoque,
        endereco_destino,
        observacoes,
        devolucao_destino_id: devolucao_destino_id || undefined,
      },
    })
  },

  async mesclarDevolucoes(devolucaoDestinoId, devolucaoOrigemId) {
    if (String(devolucaoDestinoId) === String(devolucaoOrigemId)) {
      throw new Error('Selecione dois romaneios de devolução diferentes para unificar.')
    }
    return await apiRequest(`/api/devolucoes/${devolucaoDestinoId}/mesclar`, {
      method: 'POST',
      body: { devolucao_origem_id: devolucaoOrigemId },
    })
  },

  async tratarFiscal(devolucaoId, { status_fiscal, numero_nf_devolucao = '', observacoes }) {
    return await apiRequest(`/api/devolucoes/${devolucaoId}/tratar-fiscal`, {
      method: 'POST',
      body: { status_fiscal, numero_nf_devolucao, observacoes },
    })
  },

  async liberarCaixaQuarentena(caixaId, { endereco_destino } = {}) {
    return await apiRequest(`/api/devolucoes/caixas/${caixaId}/liberar-quarentena`, {
      method: 'POST',
      body: { endereco_destino },
    })
  },

  async corrigirFilialDevolucao(devolucaoId, { filial_destino_id, endereco_destino } = {}) {
    if (!filial_destino_id) {
      throw new Error('Selecione a filial de destino.')
    }
    return await apiRequest(`/api/devolucoes/${devolucaoId}/corrigir-filial`, {
      method: 'POST',
      body: { filial_destino_id, endereco_destino },
    })
  },
}
