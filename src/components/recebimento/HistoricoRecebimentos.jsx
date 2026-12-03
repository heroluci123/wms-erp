import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  Filter,
  History,
  Layers,
  MapPin,
  Package,
  Printer,
  RefreshCw,
  Search,
  Truck,
  X,
} from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import * as movimentacoesQueries from '../../queries/movimentacoes.js'
import * as locaisQueries from '../../queries/locais.js'
import { comprasQueries } from '../../queries/compras.js'
import { SmartSearchSelect } from '../shared/SmartSearchSelect.jsx'
import EtiquetaZebraModal, { despacharImpressaoEtiqueta } from '../shared/EtiquetaZebraPrint.jsx'
import { RelatorioRecebimentoPrint } from '../shared/RelatorioRecebimentoPrint.jsx'
import { fmtDataBR, fmtDataHoraBR, fmtKg2 } from '../../utils/rastreabilidade.js'

const fmtKg = (v) =>
  `${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} kg`

const STATUS_VAL_BADGE = {
  AGUARDANDO_BIPAGEM: { label: 'Em Bipagem', cls: 'badge--neutral' },
  AGUARDANDO_VALIDACAO_SISTEMICA: { label: 'Aguard. 3-Way', cls: 'badge--warning' },
  DIVERGENTE: { label: 'Divergência', cls: 'badge--danger' },
  VALIDADO: { label: 'Validado ✅', cls: 'badge--success' },
}

function downloadCSV(rows, filename) {
  if (!rows || rows.length === 0) return
  const headers = Object.keys(rows[0])
  const csvContent = [
    headers.join(';'),
    ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(';')),
  ].join('\n')
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function HistoricoRecebimentos({ renderPaletesLegado }) {
  const { operador, toastSuccess, toastError, toastWarning } = useAppStore()

  const [subAba, setSubAba] = useState('RECEBIMENTOS') // 'RECEBIMENTOS' | 'PALETES'
  const [loading, setLoading] = useState(false)
  const [recebimentos, setRecebimentos] = useState([])
  const [docaResumo, setDocaResumo] = useState({ qtd_caixas: 0, peso_kg: 0, enderecos: [] })
  const [locaisArmazenagem, setLocaisArmazenagem] = useState([])

  // Filtros
  const [busca, setBusca] = useState('')
  const [filtroStatus, setFiltroStatus] = useState('TODOS')
  const [dataInicio, setDataInicio] = useState('')
  const [dataFim, setDataFim] = useState('')

  // Detalhe de um recebimento aberto
  const [recDetalhe, setRecDetalhe] = useState(null)
  const [loadingDetalhe, setLoadingDetalhe] = useState(false)
  const [caixasMarcadas, setCaixasMarcadas] = useState(() => new Set())
  const [destinoLote, setDestinoLote] = useState('')
  const [movendoLote, setMovendoLote] = useState(false)
  const movendoLoteRef = useRef(false)

  // Modal rápido: Endereçar Tudo da Doca (REC -> Câmara)
  const [modalDocaOpen, setModalDocaOpen] = useState(false)
  const [destinoDocaTudo, setDestinoDocaTudo] = useState('')
  const [movendoDocaTudo, setMovendoDocaTudo] = useState(false)
  const movendoDocaTudoRef = useRef(false)

  // Impressão
  const [etiquetaPreview, setEtiquetaPreview] = useState(null)
  const [relatorioPrint, setRelatorioPrint] = useState(null)

  const carregarLocais = useCallback(async () => {
    try {
      const lista = await locaisQueries.listar()
      const validos = (lista || []).filter(
        (l) => !['REC', 'DOCA', 'EXPEDICAO', 'SAIDA', 'PERDIDO'].includes(String(l.endereco || '').toUpperCase()),
      )
      setLocaisArmazenagem(validos)
    } catch {
      setLocaisArmazenagem([])
    }
  }, [])

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      const res = await movimentacoesQueries.listarHistoricoRecebimentos({
        q: busca.trim() || undefined,
        status: filtroStatus !== 'TODOS' ? filtroStatus : undefined,
        dataInicio: dataInicio || undefined,
        dataFim: dataFim || undefined,
      })
      setRecebimentos(res?.data || [])
      setDocaResumo(res?.doca_resumo || { qtd_caixas: 0, peso_kg: 0, enderecos: [] })
    } catch (err) {
      toastError('Erro ao carregar recebimentos', err.message)
    } finally {
      setLoading(false)
    }
  }, [busca, filtroStatus, dataInicio, dataFim, toastError])

  useEffect(() => {
    carregarLocais()
  }, [carregarLocais])

  useEffect(() => {
    if (subAba === 'RECEBIMENTOS') {
      carregar()
    }
  }, [subAba, carregar])

  const abrirDetalhe = async (recId, selecionarDocaAuto = true) => {
    setLoadingDetalhe(true)
    try {
      const det = await movimentacoesQueries.obterDetalheRecebimento(recId)
      if (!det) return toastError('Erro', 'Recebimento não encontrado.')
      setRecDetalhe(det)
      if (selecionarDocaAuto) {
        const naDoca = (det.caixas || [])
          .filter((c) => c.status === 'DISPONIVEL' && ['REC', 'DOCA'].includes(String(c.endereco || 'REC').toUpperCase()))
          .map((c) => c.id)
        const disp = (det.caixas || []).filter((c) => c.status === 'DISPONIVEL').map((c) => c.id)
        setCaixasMarcadas(new Set(naDoca.length > 0 ? naDoca : disp))
      } else {
        setCaixasMarcadas(new Set())
      }
    } catch (err) {
      toastError('Erro ao abrir recebimento', err.message)
    } finally {
      setLoadingDetalhe(false)
    }
  }

  const handleMoverCaixasMarcadas = async () => {
    if (movendoLoteRef.current || !recDetalhe) return
    const ids = Array.from(caixasMarcadas)
    if (ids.length === 0) return toastWarning('Selecione as caixas', 'Marque ao menos uma caixa disponível para endereçar.')
    const dst = String(destinoLote || '').trim().toUpperCase()
    if (!dst) return toastWarning('Informe o destino', 'Escolha o endereço de câmara/estoque (ex: 1R-01-1).')

    movendoLoteRef.current = true
    setMovendoLote(true)
    try {
      const res = await movimentacoesQueries.transferirCaixasSSCC({
        caixas_ids: ids,
        destino: dst,
        operador_id: operador?.id,
        operador_nome: operador?.nome || 'Operador',
      })
      if (!res?.success) {
        return toastError('Erro no endereçamento', res?.error || 'Não foi possível transferir as caixas.')
      }
      toastSuccess(
        'Caixas Endereçadas ✅',
        `${ids.length} caixa(s) do ${recDetalhe.codigo} movidas para ${dst} com sucesso!`,
      )
      setDestinoLote('')
      await abrirDetalhe(recDetalhe.id, true)
      carregar()
    } catch (err) {
      toastError('Erro no endereçamento', err.message)
    } finally {
      movendoLoteRef.current = false
      setMovendoLote(false)
    }
  }

  const handleMoverTodaDoca = async (e) => {
    e?.preventDefault()
    if (movendoDocaTudoRef.current) return
    const dst = String(destinoDocaTudo || '').trim().toUpperCase()
    if (!dst) return toastWarning('Endereço obrigatório', 'Selecione o endereço de destino (ex: 1R-01-1).')

    movendoDocaTudoRef.current = true
    setMovendoDocaTudo(true)
    try {
      const enderecosDoca = docaResumo.enderecos?.length > 0 ? docaResumo.enderecos : ['REC']
      let totalMovidas = 0
      for (const orig of enderecosDoca) {
        const res = await movimentacoesQueries.transferirEnderecoInteiro({
          origem: orig,
          destino: dst,
          operador_id: operador?.id,
          operador_nome: operador?.nome || 'Operador',
        })
        if (res?.success) totalMovidas += Number(res.totalCaixas || 0)
        else if (res?.error && !String(res.error).includes('Nenhum saldo')) {
          throw new Error(res.error)
        }
      }
      toastSuccess('Doca Endereçada ✅', `${totalMovidas || docaResumo.qtd_caixas} caixa(s) movidas da Doca (REC) para ${dst}!`)
      setModalDocaOpen(false)
      setDestinoDocaTudo('')
      carregar()
    } catch (err) {
      toastError('Erro ao endereçar Doca', err.message)
    } finally {
      movendoDocaTudoRef.current = false
      setMovendoDocaTudo(false)
    }
  }

  const handleAbrirRelatorioPc = async (pcId) => {
    if (!pcId) return toastWarning('Sem Pedido', 'Este recebimento não está vinculado a um Pedido de Compra.')
    try {
      const detPc = await comprasQueries.obterCompra(pcId)
      if (detPc) setRelatorioPrint(detPc)
    } catch (err) {
      toastError('Erro ao gerar relatório', err.message)
    }
  }

  const exportarListaCSV = () => {
    const rows = recebimentos.map((r) => ({
      Recebimento: r.codigo,
      PedidoCompra: r.pedido_compra_codigo || '-',
      Fornecedor: r.fornecedor_nome || '-',
      NF: r.numero_nf || '-',
      Data: fmtDataHoraBR(r.created_at),
      TotalCaixas: r.total_caixas,
      PesoTotalKg: Number(r.peso_total_kg || 0).toFixed(3),
      NaDocaREC: r.caixas_na_doca,
      Armazenadas: r.caixas_armazenadas,
      EnderecosAtuais: (r.enderecos_atuais || []).join(', ') || '-',
      StatusValidacao: r.status_validacao || '-',
    }))
    downloadCSV(rows, `historico_recebimentos_${new Date().toISOString().slice(0, 10)}.csv`)
  }

  const exportarCaixasRecCSV = () => {
    if (!recDetalhe) return
    const rows = (recDetalhe.caixas || []).map((c) => ({
      Recebimento: recDetalhe.codigo,
      PedidoCompra: recDetalhe.pedido_compra_codigo || '-',
      EAN: c.ean_caixa,
      CodigoProduto: c.produto_codigo || '',
      Produto: c.produto_descricao || '',
      Lote: c.lote || '',
      Validade: fmtDataBR(c.validade),
      Pecas: c.qtd_pecas ?? '',
      PesoLiquidoKg: Number(c.peso_kg || 0).toFixed(3),
      EnderecoAtual: c.endereco || 'REC',
      Status: c.status,
      Operador: c.operador_cadastro_nome || '',
    }))
    downloadCSV(rows, `${recDetalhe.codigo}_caixas_${new Date().toISOString().slice(0, 10)}.csv`)
  }

  const kpis = useMemo(() => {
    return {
      totalRecs: recebimentos.length,
      totalCaixas: recebimentos.reduce((s, r) => s + Number(r.total_caixas || 0), 0),
      pesoTotal: recebimentos.reduce((s, r) => s + Number(r.peso_total_kg || 0), 0),
      naDocaRecs: recebimentos.filter((r) => Number(r.caixas_na_doca || 0) > 0).length,
      naDocaCaixas: recebimentos.reduce((s, r) => s + Number(r.caixas_na_doca || 0), 0),
      armazenadosRecs: recebimentos.filter((r) => Number(r.total_caixas || 0) > 0 && Number(r.caixas_na_doca || 0) === 0).length,
    }
  }, [recebimentos])

  // Agrupamento por produto dentro do detalhe (para seleção rápida em 1 clique!)
  const gruposProdutosDetalhe = useMemo(() => {
    if (!recDetalhe?.caixas) return []
    const map = new Map()
    for (const c of recDetalhe.caixas) {
      if (c.status !== 'DISPONIVEL') continue
      const g = map.get(c.produto_id) || {
        produto_id: c.produto_id,
        codigo: c.produto_codigo,
        descricao: c.produto_descricao,
        ids: [],
        idsDoca: [],
        pesoKg: 0,
      }
      g.ids.push(c.id)
      if (['REC', 'DOCA'].includes(String(c.endereco || 'REC').toUpperCase())) {
        g.idsDoca.push(c.id)
      }
      g.pesoKg += Number(c.peso_kg || 0)
      map.set(c.produto_id, g)
    }
    return Array.from(map.values())
  }, [recDetalhe])

  // Sub-aba: Paletes LPN Legado
  if (subAba === 'PALETES' && typeof renderPaletesLegado === 'function') {
    return (
      <div className="flex flex-col gap-14">
        <div className="flex justify-between items-center flex-wrap gap-8">
          <div className="flex gap-6 p-4 rounded" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setSubAba('RECEBIMENTOS')}>
              <Truck size={14} /> Recebimentos de Pedidos
            </button>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setSubAba('PALETES')}>
              <Layers size={14} /> Paletes LPN
            </button>
          </div>
        </div>
        {renderPaletesLegado()}
      </div>
    )
  }

  // ── DETALHE DO RECEBIMENTO + ENDEREÇAMENTO EM LOTE ─────────────────────────
  if (recDetalhe) {
    const caixas = recDetalhe.caixas || []
    const caixasDisp = caixas.filter((c) => c.status === 'DISPONIVEL')
    const caixasDoca = caixasDisp.filter((c) => ['REC', 'DOCA'].includes(String(c.endereco || 'REC').toUpperCase()))
    const caixasArm = caixasDisp.filter((c) => !['REC', 'DOCA'].includes(String(c.endereco || 'REC').toUpperCase()))
    const pesoSelecionado = caixasDisp
      .filter((c) => caixasMarcadas.has(c.id))
      .reduce((s, c) => s + Number(c.peso_kg || 0), 0)

    const toggleCaixa = (id) => {
      setCaixasMarcadas((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    }

    return (
      <div className="flex flex-col gap-14">
        {/* Cabeçalho do Detalhe */}
        <div className="card" style={{ padding: '14px 18px' }}>
          <div className="flex justify-between items-center flex-wrap gap-12">
            <div className="flex items-center gap-12 flex-wrap">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  setRecDetalhe(null)
                  setCaixasMarcadas(new Set())
                  setDestinoLote('')
                }}
              >
                <ArrowLeft size={15} /> Voltar
              </button>
              <div>
                <div className="flex items-center gap-8 flex-wrap">
                  <h2 className="text-lg font-bold font-mono text-primary m-0">{recDetalhe.codigo}</h2>
                  {recDetalhe.pedido_compra_codigo && (
                    <span className="badge badge--info font-mono">{recDetalhe.pedido_compra_codigo}</span>
                  )}
                  <span className="font-bold text-sm">{recDetalhe.fornecedor_nome}</span>
                  {recDetalhe.fornecedor_sif && <span className="badge badge--neutral">SIF {recDetalhe.fornecedor_sif}</span>}
                  {caixasDoca.length > 0 ? (
                    <span className="badge badge--warning">🟡 {caixasDoca.length} cx aguardando na Doca (REC)</span>
                  ) : (
                    <span className="badge badge--success">✅ 100% Armazenado</span>
                  )}
                </div>
                <div className="text-xs text-muted mt-4">
                  Recebido em <strong>{fmtDataHoraBR(recDetalhe.created_at)}</strong>
                  {recDetalhe.numero_nf ? ` • NF ${recDetalhe.numero_nf}` : ''}
                </div>
              </div>
            </div>

            <div className="flex gap-8 flex-wrap">
              {recDetalhe.pedido_compra_id && (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => handleAbrirRelatorioPc(recDetalhe.pedido_compra_id)}
                >
                  <Printer size={14} /> Relatório (c/ Temp.)
                </button>
              )}
              {caixas.length > 0 && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => despacharImpressaoEtiqueta(caixas, { onAbrirModal: (ets) => setEtiquetaPreview(ets) })}
                >
                  <Printer size={14} /> Etiquetas ({caixas.length})
                </button>
              )}
              <button type="button" className="btn btn--ghost btn--sm" onClick={exportarCaixasRecCSV}>
                <Download size={14} /> CSV
              </button>
            </div>
          </div>

          {/* KPIs do Recebimento */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginTop: 14 }}>
            <div style={{ background: 'var(--bg-3)', borderRadius: 8, padding: '10px 14px', textAlign: 'center' }}>
              <div className="text-xs text-muted">Total Caixas</div>
              <div className="font-bold text-primary" style={{ fontSize: 20 }}>{caixas.length}</div>
            </div>
            <div style={{ background: 'var(--bg-3)', borderRadius: 8, padding: '10px 14px', textAlign: 'center' }}>
              <div className="text-xs text-muted">Peso Recebido</div>
              <div className="font-bold text-cyan" style={{ fontSize: 20 }}>{fmtKg2(recDetalhe.peso_total_kg)}</div>
            </div>
            <div style={{ background: caixasDoca.length > 0 ? 'rgba(245,158,11,0.14)' : 'var(--bg-3)', border: caixasDoca.length > 0 ? '1px solid rgba(245,158,11,0.35)' : '1px solid transparent', borderRadius: 8, padding: '10px 14px', textAlign: 'center' }}>
              <div className="text-xs" style={{ color: caixasDoca.length > 0 ? '#fbbf24' : 'var(--text-muted)' }}>Na Doca (REC)</div>
              <div className="font-bold" style={{ fontSize: 20, color: caixasDoca.length > 0 ? '#fbbf24' : 'var(--text-muted)' }}>{caixasDoca.length} cx</div>
            </div>
            <div style={{ background: 'rgba(34,197,94,0.10)', border: '1px solid rgba(34,197,94,0.28)', borderRadius: 8, padding: '10px 14px', textAlign: 'center' }}>
              <div className="text-xs text-success">Armazenadas</div>
              <div className="font-bold text-success" style={{ fontSize: 20 }}>{caixasArm.length} cx</div>
            </div>
          </div>
        </div>

        {/* PAINEL DE ENDEREÇAMENTO EM LOTE (SEM BIPAR CAIXA A CAIXA) */}
        {caixasDisp.length > 0 && (
          <div
            className="card"
            style={{
              padding: '14px 18px',
              border: caixasDoca.length > 0 ? '1.5px solid rgba(56, 189, 248, 0.45)' : '1px solid var(--border)',
              background: caixasDoca.length > 0 ? 'linear-gradient(135deg, rgba(14,165,233,0.08), var(--bg-1))' : 'var(--bg-1)',
            }}
          >
            <div className="flex justify-between items-center flex-wrap gap-8 mb-10">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-8 text-cyan m-0">
                  <MapPin size={16} /> Endereçamento Rápido em Lote (Mover sem bipar caixa a caixa)
                </h3>
                <div className="text-xs text-muted mt-2">
                  Marque todas as caixas da Doca ou filtre por produto abaixo, escolha o endereço da câmara (ex: <code>1R-01-1</code>) e clique em Endereçar.
                </div>
              </div>
              <div className="flex gap-6 flex-wrap">
                {caixasDoca.length > 0 && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => setCaixasMarcadas(new Set(caixasDoca.map((c) => c.id)))}
                  >
                    Marcar Doca ({caixasDoca.length} cx)
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setCaixasMarcadas(new Set(caixasDisp.map((c) => c.id)))}
                >
                  Marcar Todas ({caixasDisp.length})
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCaixasMarcadas(new Set())}>
                  Limpar
                </button>
              </div>
            </div>

            {/* Seleção rápida por Produto/Corte */}
            {gruposProdutosDetalhe.length > 1 && (
              <div className="flex gap-6 flex-wrap mb-12">
                {gruposProdutosDetalhe.map((g) => {
                  const targetIds = g.idsDoca.length > 0 ? g.idsDoca : g.ids
                  const todasMarcadas = targetIds.every((id) => caixasMarcadas.has(id))
                  return (
                    <button
                      key={g.produto_id}
                      type="button"
                      className={`btn btn--sm ${todasMarcadas ? 'btn--info' : 'btn--ghost'}`}
                      style={{ fontSize: 11, padding: '4px 10px' }}
                      onClick={() => {
                        setCaixasMarcadas((prev) => {
                          const next = new Set(prev)
                          if (todasMarcadas) targetIds.forEach((id) => next.delete(id))
                          else targetIds.forEach((id) => next.add(id))
                          return next
                        })
                      }}
                    >
                      {todasMarcadas ? <Check size={12} /> : null}
                      {g.descricao} ({targetIds.length} cx • {fmtKg2(g.pesoKg)})
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex items-end gap-12 flex-wrap">
              <div style={{ flex: '1 1 280px', minWidth: 240 }}>
                <label className="form-label" style={{ marginBottom: 4 }}>Endereço de Destino na Câmara *</label>
                <SmartSearchSelect
                  items={locaisArmazenagem}
                  value={destinoLote}
                  onChange={(val) => setDestinoLote(val)}
                  icon="location"
                  getValue={(l) => String(l.endereco || '')}
                  getCode={(l) => String(l.endereco || '')}
                  getLabel={(l) => `${l.endereco}${l.tipo_armazenamento ? ` (${l.tipo_armazenamento})` : ''}`}
                  emptyLabel="-- Selecione o endereço de destino --"
                  placeholder="Pesquisar endereço (ex: 1R-01-1, 1R-02-1)..."
                  modalTitle="Selecionar Endereço de Destino"
                />
              </div>

              <button
                type="button"
                className="btn btn--success"
                style={{ height: 40, paddingLeft: 20, paddingRight: 20 }}
                disabled={movendoLote || caixasMarcadas.size === 0 || !destinoLote}
                onClick={handleMoverCaixasMarcadas}
              >
                {movendoLote ? (
                  <>
                    <RefreshCw size={15} className="animate-spin" /> Endereçando...
                  </>
                ) : (
                  <>
                    <ArrowRight size={16} /> Endereçar {caixasMarcadas.size} cx ({fmtKg2(pesoSelecionado)})
                    {destinoLote ? ` → ${destinoLote}` : ''}
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Tabela de Caixas do Recebimento */}
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '10px 16px', background: 'var(--bg-2)', borderBottom: '1px solid var(--border)' }} className="flex justify-between items-center">
            <span className="text-xs text-muted font-bold uppercase">
              Caixas Recebidas ({caixas.length})
            </span>
            {caixasMarcadas.size > 0 && (
              <span className="badge badge--info">{caixasMarcadas.size} selecionada(s)</span>
            )}
          </div>

          {loadingDetalhe ? (
            <div className="p-24 text-center text-muted">Carregando caixas...</div>
          ) : caixas.length === 0 ? (
            <div className="p-24 text-center text-muted">Nenhuma caixa registrada neste recebimento.</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 38, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={caixasDisp.length > 0 && caixasDisp.every((c) => caixasMarcadas.has(c.id))}
                        onChange={(e) =>
                          setCaixasMarcadas(e.target.checked ? new Set(caixasDisp.map((c) => c.id)) : new Set())
                        }
                      />
                    </th>
                    <th>EAN / Etiqueta</th>
                    <th>Produto</th>
                    <th>Lote / Validade</th>
                    <th style={{ textAlign: 'right' }}>Peças</th>
                    <th style={{ textAlign: 'right' }}>Peso Líq.</th>
                    <th>Endereço Atual</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Etiqueta</th>
                  </tr>
                </thead>
                <tbody>
                  {caixas.map((c) => {
                    const disp = c.status === 'DISPONIVEL'
                    const naDoca = disp && ['REC', 'DOCA'].includes(String(c.endereco || 'REC').toUpperCase())
                    const checked = caixasMarcadas.has(c.id)
                    return (
                      <tr
                        key={c.id}
                        style={{
                          background: checked ? 'rgba(56,189,248,0.08)' : undefined,
                          cursor: disp ? 'pointer' : 'default',
                        }}
                        onClick={() => disp && toggleCaixa(c.id)}
                      >
                        <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            disabled={!disp}
                            checked={checked}
                            onChange={() => toggleCaixa(c.id)}
                          />
                        </td>
                        <td className="font-mono font-bold text-cyan text-xs">{c.ean_caixa}</td>
                        <td className="text-xs">
                          <strong>{c.produto_codigo}</strong> — {c.produto_descricao}
                        </td>
                        <td className="font-mono text-xs">{c.lote || '-'} • {fmtDataBR(c.validade)}</td>
                        <td style={{ textAlign: 'right' }} className="font-mono text-xs">{c.qtd_pecas ?? '-'}</td>
                        <td style={{ textAlign: 'right' }} className="font-mono font-bold text-xs">{fmtKg(c.peso_kg)}</td>
                        <td>
                          <span className={`badge font-mono ${naDoca ? 'badge--warning' : disp ? 'badge--success' : 'badge--neutral'}`}>
                            {c.endereco || 'REC'}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${disp ? 'badge--success' : c.status === 'SAIDA' ? 'badge--info' : 'badge--neutral'}`}>
                            {c.status === 'SAIDA' ? 'EXPEDIDA' : c.status}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => despacharImpressaoEtiqueta([c], { onAbrirModal: (ets) => setEtiquetaPreview(ets) })}
                          >
                            <Printer size={13} /> Imprimir
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <EtiquetaZebraModal
          isOpen={Boolean(etiquetaPreview)}
          etiquetas={etiquetaPreview || []}
          autoPrint={false}
          onClose={() => setEtiquetaPreview(null)}
          titulo={`Etiquetas — ${recDetalhe.codigo}`}
        />
        {relatorioPrint && (
          <RelatorioRecebimentoPrint pedido={relatorioPrint} onClose={() => setRelatorioPrint(null)} autoPrint />
        )}
      </div>
    )
  }

  // ── LISTA PRINCIPAL: HISTÓRICO DE RECEBIMENTOS (FULL-WIDTH) ────────────────
  return (
    <div className="flex flex-col gap-16">
      {/* Sub-navegação Recebimentos vs Paletes LPN */}
      <div className="flex justify-between items-center flex-wrap gap-10">
        <div className="flex gap-6 p-4 rounded" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
          <button type="button" className="btn btn--primary btn--sm" onClick={() => setSubAba('RECEBIMENTOS')}>
            <Truck size={14} /> Recebimentos de Pedidos ({recebimentos.length})
          </button>
          {typeof renderPaletesLegado === 'function' && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setSubAba('PALETES')}>
              <Layers size={14} /> Paletes LPN
            </button>
          )}
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={carregar} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Atualizar
        </button>
      </div>

      {/* ALERTA DE CAIXAS NA DOCA (REC) AGUARDANDO ENDEREÇAMENTO */}
      {docaResumo.qtd_caixas > 0 && (
        <div
          className="card flex justify-between items-center flex-wrap gap-12"
          style={{
            padding: '12px 16px',
            background: 'linear-gradient(135deg, rgba(245,158,11,0.14), rgba(15,23,42,0.85))',
            border: '1.5px solid rgba(245,158,11,0.45)',
          }}
        >
          <div className="flex items-center gap-12">
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                background: 'rgba(245,158,11,0.2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fbbf24',
                flexShrink: 0,
              }}
            >
              <MapPin size={20} />
            </div>
            <div>
              <div className="font-bold text-sm" style={{ color: '#fde68a' }}>
                {docaResumo.qtd_caixas} caixa(s) ({fmtKg2(docaResumo.peso_kg)}) aguardando endereçamento na Doca (REC)
              </div>
              <div className="text-xs text-muted">
                Você pode mover tudo de uma vez para a câmara aqui ou clicar em <strong>Endereçar</strong> em qualquer recebimento abaixo.
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn--warning btn--sm"
            style={{ fontWeight: 700 }}
            onClick={() => setModalDocaOpen(true)}
          >
            <ArrowRight size={15} /> Endereçar Tudo da Doca (REC)
          </button>
        </div>
      )}

      {/* BARRA DE FILTROS FULL-WIDTH */}
      <div className="card" style={{ padding: '14px 16px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div className="form-group m-0" style={{ gridColumn: 'span 2', minWidth: 220 }}>
            <label className="form-label">Buscar Recebimento / Pedido / Fornecedor / NF</label>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
              <input
                type="text"
                className="form-input"
                placeholder="REC-0001, PC-0001, Paula & Ribeiro, NF..."
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && carregar()}
                style={{ paddingLeft: 32 }}
              />
            </div>
          </div>

          <div className="form-group m-0">
            <label className="form-label">Situação</label>
            <select className="form-input" value={filtroStatus} onChange={(e) => setFiltroStatus(e.target.value)}>
              <option value="TODOS">Todos os Recebimentos</option>
              <option value="NA_DOCA">🟡 Aguardando Endereçamento (REC)</option>
              <option value="ARMAZENADO">✅ 100% Armazenados</option>
              <option value="VALIDADO">Validados (3-Way)</option>
              <option value="DIVERGENTE">Com Divergência</option>
              <option value="AGUARDANDO_BIPAGEM">Em Bipagem</option>
            </select>
          </div>

          <div className="form-group m-0">
            <label className="form-label">Data Início</label>
            <input type="date" className="form-input" value={dataInicio} onChange={(e) => setDataInicio(e.target.value)} />
          </div>

          <div className="form-group m-0">
            <label className="form-label">Data Fim</label>
            <input type="date" className="form-input" value={dataFim} onChange={(e) => setDataFim(e.target.value)} />
          </div>

          <div className="flex gap-6">
            <button type="button" className="btn btn--primary flex-1" onClick={carregar} disabled={loading}>
              <Search size={14} /> Filtrar
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                setBusca('')
                setFiltroStatus('TODOS')
                setDataInicio('')
                setDataFim('')
              }}
            >
              Limpar
            </button>
            <button type="button" className="btn btn--ghost" onClick={exportarListaCSV} title="Exportar CSV" disabled={recebimentos.length === 0}>
              <Download size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* KPIs FULL-WIDTH */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        <div className="kpi-card">
          <span className="kpi-card__label">Recebimentos</span>
          <span className="kpi-card__value">{kpis.totalRecs}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card__label text-cyan">Total Caixas</span>
          <span className="kpi-card__value text-cyan">{kpis.totalCaixas}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card__label text-success">Peso Recebido</span>
          <span className="kpi-card__value text-success">{fmtKg2(kpis.pesoTotal)}</span>
        </div>
        <div className="kpi-card" style={{ borderColor: kpis.naDocaCaixas > 0 ? 'rgba(245,158,11,0.5)' : undefined }}>
          <span className="kpi-card__label text-warning">Na Doca (REC)</span>
          <span className="kpi-card__value text-warning">{kpis.naDocaCaixas} cx</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card__label text-success">100% Armazenados</span>
          <span className="kpi-card__value text-success">{kpis.armazenadosRecs}</span>
        </div>
      </div>

      {/* TABELA DE RECEBIMENTOS */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '10px 16px', background: 'var(--bg-2)', borderBottom: '1px solid var(--border)' }} className="flex justify-between items-center">
          <span className="text-xs text-muted font-bold uppercase flex items-center gap-6">
            <History size={14} /> Histórico de Recebimentos — {recebimentos.length} registro(s)
          </span>
        </div>

        {loading ? (
          <div className="p-32 text-center text-muted">Carregando histórico de recebimentos...</div>
        ) : recebimentos.length === 0 ? (
          <div className="p-32 text-center text-muted">
            <Package size={38} style={{ margin: '0 auto 10px', opacity: 0.3 }} />
            <div className="font-bold">Nenhum recebimento encontrado com esses filtros.</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Recebimento / PC</th>
                  <th>Fornecedor</th>
                  <th>Data / Operador</th>
                  <th style={{ textAlign: 'right' }}>Caixas / Peso</th>
                  <th>Endereços Atuais</th>
                  <th>Situação</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {recebimentos.map((r) => {
                  const sv = STATUS_VAL_BADGE[r.status_validacao] || { label: r.status_validacao || '-', cls: 'badge--neutral' }
                  const temNaDoca = Number(r.caixas_na_doca || 0) > 0
                  return (
                    <tr key={r.id}>
                      <td>
                        <div className="font-mono font-bold text-primary">{r.codigo}</div>
                        <div className="text-xs font-mono text-muted">
                          {r.pedido_compra_codigo || 'Avulso'}{r.numero_nf ? ` • NF ${r.numero_nf}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="font-bold text-sm">{r.fornecedor_nome}</div>
                        {r.fornecedor_sif && <div className="text-xs text-muted">SIF {r.fornecedor_sif}</div>}
                      </td>
                      <td className="text-xs">
                        <div>{fmtDataHoraBR(r.created_at)}</div>
                        {r.ultimo_operador && <div className="text-muted">Por {r.ultimo_operador}</div>}
                      </td>
                      <td style={{ textAlign: 'right' }} className="font-mono text-xs">
                        <div className="font-bold text-cyan">{r.total_caixas} cx</div>
                        <div>{fmtKg2(r.peso_total_kg)}</div>
                      </td>
                      <td>
                        <div className="flex gap-4 flex-wrap">
                          {(r.enderecos_atuais || []).length === 0 ? (
                            <span className="text-xs text-muted">-</span>
                          ) : (
                            r.enderecos_atuais.slice(0, 4).map((end) => (
                              <span
                                key={end}
                                className={`badge font-mono ${['REC', 'DOCA'].includes(end) ? 'badge--warning' : 'badge--success'}`}
                                style={{ fontSize: 10 }}
                              >
                                {end}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="flex flex-col gap-4">
                          {temNaDoca ? (
                            <span className="badge badge--warning">🟡 {r.caixas_na_doca} cx na Doca (REC)</span>
                          ) : r.total_caixas > 0 ? (
                            <span className="badge badge--success">✅ Armazenado</span>
                          ) : (
                            <span className="badge badge--neutral">Sem caixas</span>
                          )}
                          <span className={`badge ${sv.cls}`} style={{ fontSize: 10 }}>{sv.label}</span>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="flex justify-end gap-6">
                          {temNaDoca && (
                            <button
                              type="button"
                              className="btn btn--primary btn--sm"
                              onClick={() => abrirDetalhe(r.id, true)}
                            >
                              <MapPin size={13} /> Endereçar ({r.caixas_na_doca} cx)
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => abrirDetalhe(r.id, false)}
                          >
                            Abrir <ChevronRight size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL INTERNO: ENDEREÇAR TODA A DOCA (REC -> CÂMARA) */}
      {modalDocaOpen && (
        <div
          className="modal-overlay"
          style={{ padding: 14, zIndex: 1100 }}
          onClick={(e) => !movendoDocaTudo && e.target === e.currentTarget && setModalDocaOpen(false)}
        >
          <div className="card" style={{ width: '96vw', maxWidth: 480, padding: 0, overflow: 'hidden', background: 'var(--bg-1)', border: '1px solid rgba(245,158,11,0.45)' }}>
            <div className="flex justify-between items-center p-16" style={{ background: 'var(--bg-2)', borderBottom: '1px solid var(--border)' }}>
              <div>
                <h3 className="text-base font-bold m-0 flex items-center gap-8 text-warning">
                  <MapPin size={18} /> Endereçar Toda a Doca (REC)
                </h3>
                <div className="text-xs text-muted mt-2">
                  Move todas as <strong>{docaResumo.qtd_caixas} caixa(s)</strong> ({fmtKg2(docaResumo.peso_kg)}) da Doca para um endereço de câmara.
                </div>
              </div>
              <button type="button" className="btn-icon" disabled={movendoDocaTudo} onClick={() => setModalDocaOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleMoverTodaDoca} className="p-16 flex flex-col gap-14">
              <div>
                <label className="form-label">Endereço de Destino na Câmara *</label>
                <SmartSearchSelect
                  items={locaisArmazenagem}
                  value={destinoDocaTudo}
                  onChange={(val) => setDestinoDocaTudo(val)}
                  icon="location"
                  getValue={(l) => String(l.endereco || '')}
                  getCode={(l) => String(l.endereco || '')}
                  getLabel={(l) => `${l.endereco}${l.tipo_armazenamento ? ` (${l.tipo_armazenamento})` : ''}`}
                  emptyLabel="-- Selecione o endereço (ex: 1R-01-1) --"
                  placeholder="Pesquisar endereço..."
                  modalTitle="Selecionar Endereço de Destino"
                />
              </div>
              <div className="flex justify-end gap-8 pt-6 border-t border-border">
                <button type="button" className="btn btn--ghost" disabled={movendoDocaTudo} onClick={() => setModalDocaOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn--success" disabled={movendoDocaTudo || !destinoDocaTudo}>
                  {movendoDocaTudo ? (
                    <>
                      <RefreshCw size={15} className="animate-spin" /> Movendo...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={15} /> Confirmar Endereçamento
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

export default HistoricoRecebimentos
