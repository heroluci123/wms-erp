import React, { useState, useEffect, useCallback } from 'react'
import {
  ArrowLeft,
  Box,
  ClipboardCheck,
  Download,
  History,
  Search,
  ChevronRight,
  Clock,
  Filter,
  Unlock,
} from 'lucide-react'
import { useAppStore } from '../store/appStore'
import { temPermissao } from '../utils/permissoes'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import * as movimentacoesQueries from '../queries/movimentacoes.js'
import RecebimentoPedidoDoca from '../components/recebimento/RecebimentoPedidoDoca.jsx'
import HistoricoRecebimentos from '../components/recebimento/HistoricoRecebimentos.jsx'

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

function isNaDoca(endereco) {
  return ['REC', 'DOCA'].includes(String(endereco || '').toUpperCase())
}

// ─── Visualizador compacto de Paletes LPN antigos (acessível pelo Histórico de Recebimentos) ──
function HistoricoPaletes() {
  const { toastError, toastSuccess, operador, confirmar } = useAppStore()
  const [paletes, setPaletes] = useState([])
  const [loading, setLoading] = useState(false)
  const [paleteAberto, setPaleteAberto] = useState(null)
  const [caixasDetalhe, setCaixasDetalhe] = useState([])
  const [loadingDetalhe, setLoadingDetalhe] = useState(false)

  const [filtroDataInicio, setFiltroDataInicio] = useState('')
  const [filtroDataFim, setFiltroDataFim] = useState('')
  const [filtroStatus, setFiltroStatus] = useState('TODOS')
  const [filtroCodigo, setFiltroCodigo] = useState('')

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      const data = await movimentacoesQueries.listarHistoricoPaletes({
        dataInicio: filtroDataInicio || undefined,
        dataFim: filtroDataFim || undefined,
        status: filtroStatus !== 'TODOS' ? filtroStatus : undefined,
      })
      setPaletes(data || [])
    } catch {
      toastError('Erro', 'Falha ao carregar histórico de paletes.')
    } finally {
      setLoading(false)
    }
  }, [filtroDataInicio, filtroDataFim, filtroStatus, toastError])

  useEffect(() => {
    carregar()
  }, [carregar])

  const abrirDetalhe = async (palete) => {
    setPaleteAberto(palete)
    setLoadingDetalhe(true)
    try {
      const caixas = await movimentacoesQueries.listarTodasCaixasDoPalete(palete.id)
      setCaixasDetalhe(caixas || [])
    } catch {
      toastError('Erro', 'Falha ao carregar caixas do palete.')
    } finally {
      setLoadingDetalhe(false)
    }
  }

  const handleReabrirPalete = async () => {
    if (!paleteAberto) return
    const ok = await confirmar({
      title: `Reabrir Palete ${paleteAberto.codigo}`,
      message: 'Deseja reabrir este palete na doca para ajustes?',
      type: 'warning',
      confirmLabel: 'Reabrir Palete',
    })
    if (!ok) return
    setLoadingDetalhe(true)
    try {
      const res = await movimentacoesQueries.reabrirPalete(paleteAberto.id)
      if (res.success) {
        toastSuccess('Sucesso', 'Palete reaberto.')
        setPaleteAberto(null)
        carregar()
      } else {
        toastError('Erro', res.error)
      }
    } catch {
      toastError('Erro', 'Falha ao reabrir palete.')
    } finally {
      setLoadingDetalhe(false)
    }
  }

  const safeFmt = (v, fmt) => {
    try {
      if (!v) return '-'
      const d = new Date(v.toString().includes('Z') ? v : v + 'Z')
      return isNaN(d.getTime()) ? '-' : format(d, fmt, { locale: ptBR })
    } catch {
      return '-'
    }
  }

  const paletesFiltrados = paletes.filter(
    (p) => !filtroCodigo || String(p.codigo || '').toLowerCase().includes(filtroCodigo.toLowerCase()),
  )

  const exportarPaletesCSV = () => {
    const rows = paletesFiltrados.map((p) => ({
      Codigo: p.codigo,
      Status:
        p.status === 'EM_MONTAGEM'
          ? 'Na Doca'
          : p.status === 'FECHADO' && isNaDoca(p.endereco_atual) && p.qtd_disponiveis > 0
            ? 'Na Doca (Finalizado)'
            : 'Armazenado',
      Endereco: p.endereco_atual,
      QtdCaixas: p.qtd_caixas || 0,
      PesoTotal: parseFloat(p.peso_total || 0).toFixed(2),
      AbertoEm: safeFmt(p.created_at, 'dd/MM/yyyy HH:mm'),
      UltimoOperador: p.ultimo_operador || '-',
    }))
    downloadCSV(rows, `historico_paletes_${format(new Date(), 'yyyy-MM-dd')}.csv`)
  }

  if (paleteAberto) {
    const pesoTotal = caixasDetalhe.reduce((acc, c) => acc + parseFloat(c.peso_kg || 0), 0)
    const naDoca = paleteAberto.status === 'FECHADO' && isNaDoca(paleteAberto.endereco_atual) && caixasDetalhe.some((c) => c.status === 'DISPONIVEL')
    return (
      <div>
        <div className="flex items-center justify-between flex-wrap gap-12 mb-16">
          <div className="flex items-center gap-12">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPaleteAberto(null)}>
              <ArrowLeft size={16} /> Voltar
            </button>
            <div>
              <h2 className="font-mono font-bold text-lg text-primary m-0">{paleteAberto.codigo}</h2>
              <div className="text-xs text-muted">
                Endereço: <strong>{paleteAberto.endereco_atual}</strong> • {caixasDetalhe.length} cx • {pesoTotal.toFixed(2)} kg
              </div>
            </div>
          </div>
          {naDoca && temPermissao(operador, 'recebimento') && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={handleReabrirPalete} disabled={loadingDetalhe}>
              <Unlock size={14} /> Reabrir Palete
            </button>
          )}
        </div>

        <div className="card p-0 overflow-hidden">
          {loadingDetalhe ? (
            <div className="p-24 text-center text-muted">Carregando caixas do palete...</div>
          ) : caixasDetalhe.length === 0 ? (
            <div className="p-24 text-center text-muted">Nenhuma caixa encontrada neste palete.</div>
          ) : (
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>EAN</th>
                    <th>Produto</th>
                    <th>Endereço</th>
                    <th>Validade</th>
                    <th style={{ textAlign: 'right' }}>Peso (kg)</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {caixasDetalhe.map((c) => (
                    <tr key={c.id}>
                      <td className="font-mono text-xs">{c.ean_caixa}</td>
                      <td className="font-bold text-sm">{c.produto_descricao}</td>
                      <td className="font-mono text-xs">{c.endereco || '-'}</td>
                      <td className="text-xs">{c.validade ? String(c.validade).slice(0, 10) : '-'}</td>
                      <td style={{ textAlign: 'right' }} className="font-mono font-bold">
                        {Number(c.peso_kg || 0).toFixed(2)}
                      </td>
                      <td>
                        <span className="badge badge--neutral">{c.status === 'SAIDA' ? 'EXPEDIDA' : c.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-16">
      <div className="card p-16">
        <div className="flex items-center gap-8 text-xs font-bold text-muted uppercase mb-10">
          <Filter size={13} /> Filtros de Paletes LPN
        </div>
        <div className="flex gap-10 flex-wrap items-end">
          <div style={{ flex: '1 1 160px' }}>
            <label className="form-label">Código do Palete</label>
            <input
              className="form-input"
              placeholder="PLT-0001..."
              value={filtroCodigo}
              onChange={(e) => setFiltroCodigo(e.target.value)}
            />
          </div>
          <div style={{ flex: '1 1 150px' }}>
            <label className="form-label">Status</label>
            <select className="form-input" value={filtroStatus} onChange={(e) => setFiltroStatus(e.target.value)}>
              <option value="TODOS">Todos os paletes</option>
              <option value="EM_MONTAGEM">Na Doca (Aberto)</option>
              <option value="FECHADO">Fechados / Armazenados</option>
            </select>
          </div>
          <div style={{ flex: '1 1 140px' }}>
            <label className="form-label">Data Início</label>
            <input type="date" className="form-input" value={filtroDataInicio} onChange={(e) => setFiltroDataInicio(e.target.value)} />
          </div>
          <div style={{ flex: '1 1 140px' }}>
            <label className="form-label">Data Fim</label>
            <input type="date" className="form-input" value={filtroDataFim} onChange={(e) => setFiltroDataFim(e.target.value)} />
          </div>
          <button type="button" className="btn btn--primary" onClick={carregar}>
            <Search size={15} /> Buscar
          </button>
          <button type="button" className="btn btn--secondary" onClick={exportarPaletesCSV} disabled={paletesFiltrados.length === 0}>
            <Download size={15} /> CSV
          </button>
        </div>
      </div>

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="p-24 text-center text-muted">Carregando paletes...</div>
        ) : paletesFiltrados.length === 0 ? (
          <div className="p-24 text-center text-muted">Nenhum palete LPN encontrado.</div>
        ) : (
          <div className="flex flex-col">
            {paletesFiltrados.map((p) => {
              const isAtivo = p.status === 'EM_MONTAGEM'
              const isDocaFin = p.status === 'FECHADO' && isNaDoca(p.endereco_atual) && p.qtd_disponiveis > 0
              return (
                <div
                  key={p.id}
                  onClick={() => abrirDetalhe(p)}
                  style={{
                    padding: '14px 18px',
                    borderBottom: '1px solid var(--border)',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div>
                    <div className="flex items-center gap-8">
                      <span className="font-mono font-bold text-base">{p.codigo}</span>
                      <span className={`badge ${isAtivo ? 'badge--warning' : isDocaFin ? 'badge--info' : 'badge--success'}`}>
                        {isAtivo ? 'Na Doca' : isDocaFin ? 'Na Doca (Finalizado)' : 'Armazenado'}
                      </span>
                    </div>
                    <div className="text-xs text-muted mt-4 flex gap-12 flex-wrap">
                      <span>📍 {p.endereco_atual}</span>
                      <span>
                        <Box size={11} style={{ display: 'inline', marginRight: 3 }} />
                        {p.qtd_caixas || 0} cx
                      </span>
                      <span>⚖️ {parseFloat(p.peso_total || 0).toFixed(2)} kg</span>
                      <span>
                        <Clock size={11} style={{ display: 'inline', marginRight: 3 }} />
                        {safeFmt(p.created_at, 'dd/MM/yyyy HH:mm')}
                      </span>
                    </div>
                  </div>
                  <ChevronRight size={18} className="text-muted" />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── TELA PRINCIPAL: RECEBIMENTO (INBOUND) ───────────────────────────────────
export function Recebimento() {
  const [activeTab, setActiveTab] = useState('pedido_doca')

  return (
    <div style={{ width: '100%', paddingBottom: 32 }}>
      <div className="page-header mb-16">
        <div>
          <h1 className="page-header__title">Recebimento (Inbound)</h1>
          <p className="page-header__subtitle">
            Conferência na Doca (REC) por Pedido de Compra, Balança, EAN Físico, Etiqueta .TXT e Endereçamento em Lote
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 20, borderBottom: '1px solid var(--border)', paddingBottom: 12, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${activeTab === 'pedido_doca' ? 'btn--primary' : 'btn--secondary'}`}
          onClick={() => setActiveTab('pedido_doca')}
        >
          <ClipboardCheck size={16} /> Recebimento por Pedido de Compra
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'historico' ? 'btn--primary' : 'btn--secondary'}`}
          onClick={() => setActiveTab('historico')}
        >
          <History size={16} /> Histórico de Recebimentos
        </button>
      </div>

      {activeTab === 'pedido_doca' && (
        <RecebimentoPedidoDoca onAbrirHistorico={() => setActiveTab('historico')} />
      )}

      {activeTab === 'historico' && (
        <HistoricoRecebimentos renderPaletesLegado={() => <HistoricoPaletes />} />
      )}
    </div>
  )
}
