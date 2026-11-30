import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Crosshair,
  ExternalLink,
  MapPin,
  Navigation,
  Radio,
  RefreshCw,
  ShieldCheck,
  Thermometer,
  Timer,
  Truck,
  X,
  XCircle,
} from 'lucide-react'
import { roteirizacaoQueries } from '../../queries/roteirizacao'
import { formatarDuracaoMin, gerarLinkGoogleMapsCoords } from '../../utils/motoristaPwa'

const ROUTE_COLORS = ['#38bdf8', '#a855f7', '#22c55e', '#f59e0b', '#fb7185', '#14b8a6']

const STATUS_ROTA_CFG = {
  EM_ROTA: { label: 'EM ROTA', cls: 'badge--info', cor: '#a855f7' },
  CONCLUIDO: { label: 'CONCLUÍDA', cls: 'badge--success', cor: '#22c55e' },
  EM_CARREGAMENTO: { label: 'CARREGANDO', cls: 'badge--warning', cor: '#f59e0b' },
  PLANEJADO: { label: 'PLANEJADA', cls: 'badge--neutral', cor: '#38bdf8' },
}

const STATUS_STOP_CFG = {
  PENDENTE: { label: 'Aguardando', cls: 'badge--neutral', cor: '#94a3b8' },
  A_CAMINHO: { label: 'A Caminho', cls: 'badge--warning', cor: '#f59e0b' },
  NO_CLIENTE: { label: 'No Local', cls: 'badge--info', cor: '#38bdf8' },
  ENTREGUE: { label: 'Entregue', cls: 'badge--success', cor: '#22c55e' },
  DEVOLVIDA: { label: 'Recusa', cls: 'badge--danger', cor: '#ef4444' },
}

function hojeIsoBRT() {
  const brt = new Date(Date.now() - 3 * 3600 * 1000)
  return brt.toISOString().slice(0, 10)
}

function fmtHora(iso) {
  if (!iso) return '—'
  const dt = new Date(iso)
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function fmtRelativo(iso) {
  if (!iso) return 'Sem GPS'
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (diffMin < 1) return 'agora'
  if (diffMin < 60) return `há ${diffMin} min`
  return `há ${formatarDuracaoMin(diffMin)}`
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function MapaControlTower({ rotas = [], paradas = [] }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const layerGroupRef = useRef(null)
  const jaCentralizouRef = useRef(false)

  const pontosGps = useMemo(() => {
    const pts = []
    for (const r of rotas) {
      if (r.ultima_lat != null && r.ultima_lng != null) {
        pts.push([Number(r.ultima_lat), Number(r.ultima_lng)])
      }
      if (Array.isArray(r.gps_trilha)) {
        for (const t of r.gps_trilha) {
          if (t?.lat != null && t?.lng != null) pts.push([Number(t.lat), Number(t.lng)])
        }
      }
    }
    for (const p of paradas) {
      if (p.entrega_lat != null && p.entrega_lng != null) {
        pts.push([Number(p.entrega_lat), Number(p.entrega_lng)])
      }
    }
    return pts
  }, [rotas, paradas])

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = L.map(containerRef.current, {
      center: [-22.7611, -47.1542], // Paulínia / Região Metropolitana de Campinas
      zoom: 12,
      zoomControl: true,
    })
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map)
    const group = L.layerGroup().addTo(map)
    mapRef.current = map
    layerGroupRef.current = group

    const resizeTimer = setTimeout(() => map.invalidateSize(), 250)
    return () => {
      clearTimeout(resizeTimer)
      map.remove()
      mapRef.current = null
      layerGroupRef.current = null
      jaCentralizouRef.current = false
    }
  }, [])

  const centralizarNoMapa = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    if (pontosGps.length === 1) {
      map.setView(pontosGps[0], 15)
    } else if (pontosGps.length > 1) {
      map.fitBounds(L.latLngBounds(pontosGps), { padding: [36, 36], maxZoom: 15 })
    }
  }, [pontosGps])

  useEffect(() => {
    const map = mapRef.current
    const group = layerGroupRef.current
    if (!map || !group) return

    group.clearLayers()

    // Desenhar trilhas e marcadores dos veículos/motoristas
    rotas.forEach((r, idx) => {
      const cor = ROUTE_COLORS[idx % ROUTE_COLORS.length]
      if (Array.isArray(r.gps_trilha) && r.gps_trilha.length > 1) {
        const coords = r.gps_trilha
          .filter((t) => t?.lat != null && t?.lng != null)
          .map((t) => [Number(t.lat), Number(t.lng)])
        if (coords.length > 1) {
          L.polyline(coords, { color: cor, weight: 4, opacity: 0.78, dashArray: r.status === 'CONCLUIDO' ? '6 6' : undefined }).addTo(group)
        }
      }

      if (r.ultima_lat != null && r.ultima_lng != null) {
        const icon = L.divIcon({
          className: 'wms-ct-truck-pin',
          html: `<div style="display:inline-flex;align-items:center;gap:5px;background:#0f172a;color:#fff;border:2px solid ${cor};border-radius:99px;padding:4px 9px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 6px 16px rgba(0,0,0,0.45);">
            <span style="width:8px;height:8px;border-radius:50%;background:${r.status === 'EM_ROTA' ? '#22c55e' : cor};display:inline-block;"></span>
            <span>🚚 ${escapeHtml(r.codigo)}</span>
          </div>`,
          iconSize: [110, 28],
          iconAnchor: [55, 14],
        })
        const popupHtml = `
          <div style="font-family:system-ui,sans-serif;min-width:190px;color:#0f172a;">
            <div style="font-weight:800;font-size:13px;">${escapeHtml(r.codigo)} — ${escapeHtml(r.motorista_nome)}</div>
            <div style="font-size:11.5px;color:#475569;margin-top:2px;">Placa: <strong>${escapeHtml(r.veiculo_placa || '—')}</strong> • Progresso: <strong>${r.entregues + r.recusadas}/${r.total_paradas}</strong> (${r.pct}%)</div>
            ${r.temperatura_bau != null ? `<div style="font-size:11.5px;color:#0369a1;margin-top:2px;">Baú: <strong>${r.temperatura_bau}°C</strong></div>` : ''}
            <div style="font-size:11px;color:#64748b;margin-top:4px;">Último GPS: ${escapeHtml(fmtHora(r.ultima_localizacao_em))} (${escapeHtml(fmtRelativo(r.ultima_localizacao_em))})</div>
            <a href="${gerarLinkGoogleMapsCoords(r.ultima_lat, r.ultima_lng)}" target="_blank" rel="noreferrer" style="display:inline-block;margin-top:6px;font-size:11.5px;font-weight:700;color:#2563eb;">Abrir no Google Maps ↗</a>
          </div>
        `
        L.marker([Number(r.ultima_lat), Number(r.ultima_lng)], { icon }).bindPopup(popupHtml).addTo(group)
      }
    })

    // Desenhar marcadores das entregas/recusas com GPS registrado
    paradas.forEach((p) => {
      if (p.entrega_lat == null || p.entrega_lng == null) return
      const st = STATUS_STOP_CFG[p.status_entrega] || STATUS_STOP_CFG.PENDENTE
      const pinIcon = L.divIcon({
        className: 'wms-ct-stop-pin',
        html: `<div style="width:24px;height:24px;border-radius:50%;background:${st.cor};color:#0f172a;border:2px solid #ffffff;font-weight:900;font-size:11px;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.4);">${p.ordem_parada}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      })
      const popupHtml = `
        <div style="font-family:system-ui,sans-serif;min-width:190px;color:#0f172a;">
          <div style="font-weight:800;font-size:12.5px;">#${p.ordem_parada} ${escapeHtml(p.cliente)}</div>
          <div style="font-size:11px;color:#475569;">${escapeHtml(p.embarque_codigo)} • ${escapeHtml(p.pedido_codigo)} • <strong>${escapeHtml(st.label)}</strong></div>
          ${p.recebedor_nome ? `<div style="font-size:11px;margin-top:3px;">Recebedor: <strong>${escapeHtml(p.recebedor_nome)}</strong></div>` : ''}
          ${p.motivo_recusa ? `<div style="font-size:11px;color:#b91c1c;margin-top:3px;">Recusa: <strong>${escapeHtml(p.motivo_recusa)}</strong></div>` : ''}
          ${p.concluido_at ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">Horário: ${escapeHtml(fmtHora(p.concluido_at))}</div>` : ''}
        </div>
      `
      L.marker([Number(p.entrega_lat), Number(p.entrega_lng)], { icon: pinIcon }).bindPopup(popupHtml).addTo(group)
    })

    if (pontosGps.length > 0 && !jaCentralizouRef.current) {
      jaCentralizouRef.current = true
      centralizarNoMapa()
    }
  }, [rotas, paradas, pontosGps, centralizarNoMapa])

  return (
    <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--border-color)' }}>
      <div ref={containerRef} style={{ width: '100%', height: 340, background: '#0b1224', zIndex: 1 }} />
      <div
        style={{
          position: 'absolute',
          top: 10,
          right: 10,
          zIndex: 400,
          display: 'flex',
          gap: 6,
          alignItems: 'center',
        }}
      >
        <span
          style={{
            background: 'rgba(15, 23, 42, 0.9)',
            color: pontosGps.length > 0 ? '#4ade80' : '#fbbf24',
            border: '1px solid rgba(148,163,184,0.3)',
            borderRadius: 99,
            padding: '4px 10px',
            fontSize: 11.5,
            fontWeight: 700,
          }}
        >
          {pontosGps.length > 0
            ? `${rotas.filter((r) => r.ultima_lat != null).length} veículo(s) com GPS no mapa`
            : 'Aguardando sinal GPS dos motoristas em rota'}
        </span>
        {pontosGps.length > 0 && (
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={centralizarNoMapa}
            style={{ background: 'rgba(15, 23, 42, 0.92)' }}
          >
            <Crosshair size={13} /> Centralizar
          </button>
        )}
      </div>
    </div>
  )
}

export function ControlTowerPainel({ onAbrirEmbarque, onToastSuccess, onToastError }) {
  const [dataFiltro, setDataFiltro] = useState(() => hojeIsoBRT())
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [loading, setLoading] = useState(true)
  const [dados, setDados] = useState(null)
  const [filtroStatus, setFiltroStatus] = useState('TODAS') // TODAS | PENDENTES | ENTREGUE | DEVOLVIDA
  const [filtroRotaId, setFiltroRotaId] = useState('TODAS')
  const [podModal, setPodModal] = useState(null)

  const carregar = useCallback(async (silencioso = false) => {
    if (!silencioso) setLoading(true)
    try {
      const res = await roteirizacaoQueries.obterControlTower(dataFiltro)
      setDados(res)
    } catch (err) {
      if (!silencioso) onToastError?.('Erro na Control Tower', err.message)
    } finally {
      if (!silencioso) setLoading(false)
    }
  }, [dataFiltro, onToastError])

  useEffect(() => {
    carregar(false)
  }, [carregar])

  useEffect(() => {
    if (!autoRefresh) return undefined
    const timer = setInterval(() => carregar(true), 10_000)
    return () => clearInterval(timer)
  }, [autoRefresh, carregar])

  const kpis = dados?.kpis || {
    total_rotas: 0,
    rotas_em_rota: 0,
    rotas_concluidas: 0,
    total_paradas: 0,
    entregues: 0,
    recusadas: 0,
    a_caminho: 0,
    no_cliente: 0,
    pendentes: 0,
    pct_conclusao: 0,
    tempo_medio_min: null,
  }
  const rotas = dados?.rotas || []
  const paradas = dados?.paradas || []

  const paradasFiltradas = useMemo(() => {
    return paradas.filter((p) => {
      if (filtroRotaId !== 'TODAS' && p.embarque_id !== filtroRotaId) return false
      if (filtroStatus === 'PENDENTES') return !['ENTREGUE', 'DEVOLVIDA'].includes(p.status_entrega)
      if (filtroStatus === 'ENTREGUE') return p.status_entrega === 'ENTREGUE'
      if (filtroStatus === 'DEVOLVIDA') return p.status_entrega === 'DEVOLVIDA'
      return true
    })
  }, [paradas, filtroStatus, filtroRotaId])

  const copiarLinkCliente = async (p) => {
    if (!p.rastreio_token) return
    const url = `${window.location.origin}${window.location.pathname}#/rastreio-pedido/${p.rastreio_token}`
    try {
      await navigator.clipboard.writeText(url)
      onToastSuccess?.('Link de rastreio copiado!', `Envie no WhatsApp para ${p.cliente}.`)
    } catch {
      onToastError?.('Não foi possível copiar o link.')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* BARRA SUPERIOR CONTROL TOWER */}
      <div
        className="card"
        style={{
          padding: '14px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: 'linear-gradient(135deg, #0ea5e9, #6366f1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
            }}
          >
            <Radio size={20} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Control Tower — Entregas em Tempo Real</h2>
            <div className="text-muted text-xs">
              Todas as rotas, motoristas, tempos de percurso, GPS ao vivo e canhotos do dia em uma única tela
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <input
            type="date"
            className="form-input"
            style={{ width: 155, height: 36 }}
            value={dataFiltro}
            onChange={(e) => setDataFiltro(e.target.value)}
          />
          <label className="text-xs flex items-center gap-6 cursor-pointer">
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            Ao vivo (10s)
          </label>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => carregar(false)} disabled={loading}>
            <RefreshCw size={14} /> Atualizar
          </button>
        </div>
      </div>

      {/* KPI STRIP */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        <div className="card" style={{ padding: 14, borderTop: '3px solid #a855f7' }}>
          <div className="text-muted text-xs font-bold">ROTAS EM ANDAMENTO</div>
          <div style={{ fontSize: 22, fontWeight: 900, color: '#d8b4fe', marginTop: 4 }}>
            {kpis.rotas_em_rota} <span className="text-xs text-muted">/ {kpis.total_rotas}</span>
          </div>
          <div className="text-xs text-muted">{kpis.rotas_concluidas} concluída(s)</div>
        </div>

        <div className="card" style={{ padding: 14, borderTop: '3px solid #22c55e' }}>
          <div className="text-muted text-xs font-bold">ENTREGUES</div>
          <div style={{ fontSize: 22, fontWeight: 900, color: '#4ade80', marginTop: 4 }}>
            {kpis.entregues} <span className="text-xs text-muted">/ {kpis.total_paradas}</span>
          </div>
          <div className="text-xs text-muted">{kpis.pct_conclusao}% do dia concluído</div>
        </div>

        <div className="card" style={{ padding: 14, borderTop: '3px solid #38bdf8' }}>
          <div className="text-muted text-xs font-bold">EM ROTA / NO LOCAL</div>
          <div style={{ fontSize: 22, fontWeight: 900, color: '#38bdf8', marginTop: 4 }}>
            {kpis.a_caminho + kpis.no_cliente}
          </div>
          <div className="text-xs text-muted">
            {kpis.no_cliente} no cliente • {kpis.pendentes} aguardando
          </div>
        </div>

        <div className="card" style={{ padding: 14, borderTop: `3px solid ${kpis.recusadas > 0 ? '#ef4444' : '#334155'}` }}>
          <div className="text-muted text-xs font-bold">RECUSAS / OCORRÊNCIAS</div>
          <div style={{ fontSize: 22, fontWeight: 900, color: kpis.recusadas > 0 ? '#f87171' : '#94a3b8', marginTop: 4 }}>
            {kpis.recusadas}
          </div>
          <div className="text-xs text-muted">{kpis.recusadas > 0 ? 'Requer atenção logística' : 'Sem ocorrências hoje'}</div>
        </div>

        <div className="card" style={{ padding: 14, borderTop: '3px solid #06b6d4' }}>
          <div className="text-muted text-xs font-bold">TEMPO MÉDIO PERCURSO</div>
          <div style={{ fontSize: 22, fontWeight: 900, color: '#67e8f9', marginTop: 4 }}>
            {formatarDuracaoMin(kpis.tempo_medio_min)}
          </div>
          <div className="text-xs text-muted">Média das rotas concluídas</div>
        </div>
      </div>

      {/* MAPA AO VIVO INTERATIVO (OPENSTREETMAP + LEAFLET GRATUITO) */}
      <MapaControlTower rotas={rotas} paradas={paradas} />

      {/* CARDS DOS MOTORISTAS / ROTAS DO DIA */}
      {rotas.length > 0 && (
        <div>
          <div style={{ fontSize: 12, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', marginBottom: 8 }}>
            Motoristas &amp; Rotas Monitoradas ({rotas.length})
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: 12 }}>
            {rotas.map((r, idx) => {
              const st = STATUS_ROTA_CFG[r.status] || STATUS_ROTA_CFG.PLANEJADO
              const cor = ROUTE_COLORS[idx % ROUTE_COLORS.length]
              return (
                <div
                  key={r.id}
                  className="card"
                  style={{
                    padding: 14,
                    borderLeft: `4px solid ${cor}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <Truck size={16} color={cor} />
                      <strong style={{ fontSize: 15 }}>{r.codigo}</strong>
                      <span className="font-mono text-xs text-muted">{r.veiculo_placa || 'Sem placa'}</span>
                    </div>
                    <span className={`badge ${st.cls}`}>{st.label}</span>
                  </div>

                  <div style={{ fontSize: 13, fontWeight: 700 }}>{r.motorista_nome}</div>
                  <div className="text-xs text-muted">{r.titulo || r.rota_nome}</div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr 1fr',
                      gap: 6,
                      background: 'rgba(15,23,42,0.55)',
                      borderRadius: 8,
                      padding: '7px 9px',
                      fontSize: 11.5,
                    }}
                  >
                    <div>
                      <div className="text-muted" style={{ fontSize: 10 }}>INÍCIO → FIM</div>
                      <strong>{fmtHora(r.iniciado_em)} → {fmtHora(r.concluido_em)}</strong>
                    </div>
                    <div>
                      <div className="text-muted" style={{ fontSize: 10 }}>PERCURSO</div>
                      <strong style={{ color: '#38bdf8' }}>{formatarDuracaoMin(r.duracao_min)}</strong>
                    </div>
                    <div>
                      <div className="text-muted" style={{ fontSize: 10 }}>BAÚ / GPS</div>
                      <strong>
                        {r.temperatura_bau != null ? `${r.temperatura_bau}°C` : '—'} • {fmtRelativo(r.ultima_localizacao_em)}
                      </strong>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1, height: 6, background: '#1e293b', borderRadius: 99, overflow: 'hidden' }}>
                      <div style={{ width: `${r.pct}%`, height: '100%', background: r.pct >= 100 ? '#22c55e' : cor }} />
                    </div>
                    <span className="font-mono text-xs font-bold">
                      {r.entregues + r.recusadas}/{r.total_paradas} ({r.pct}%)
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => onAbrirEmbarque?.(r.id)}
                    >
                      <ExternalLink size={12} /> Abrir Embarque
                    </button>
                    {r.ultima_lat != null && r.ultima_lng != null && (
                      <a
                        href={gerarLinkGoogleMapsCoords(r.ultima_lat, r.ultima_lng)}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn--ghost btn--sm"
                      >
                        <MapPin size={12} /> Ver GPS ↗
                      </a>
                    )}
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setFiltroRotaId(filtroRotaId === r.id ? 'TODAS' : r.id)}
                    >
                      {filtroRotaId === r.id ? 'Mostrar Todas' : 'Filtrar Paradas'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* TABELA UNIFICADA DE TODAS AS ENTREGAS DO DIA */}
      <div className="card" style={{ padding: 16 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 12,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 15 }}>
            Todas as Entregas do Dia ({paradasFiltradas.length})
          </h3>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { id: 'TODAS', label: `Todas (${paradas.length})` },
              { id: 'PENDENTES', label: `Em Aberto (${paradas.filter((p) => !['ENTREGUE', 'DEVOLVIDA'].includes(p.status_entrega)).length})` },
              { id: 'ENTREGUE', label: `Entregues (${kpis.entregues})` },
              { id: 'DEVOLVIDA', label: `Recusas (${kpis.recusadas})` },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                className={`btn btn--sm ${filtroStatus === f.id ? 'btn--primary' : 'btn--secondary'}`}
                onClick={() => setFiltroStatus(f.id)}
              >
                {f.label}
              </button>
            ))}
            {rotas.length > 1 && (
              <select
                className="form-input"
                style={{ width: 170, height: 32, fontSize: 12 }}
                value={filtroRotaId}
                onChange={(e) => setFiltroRotaId(e.target.value)}
              >
                <option value="TODAS">Todas as rotas</option>
                {rotas.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.codigo} — {r.motorista_nome}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {loading && !dados ? (
          <div className="text-muted text-center" style={{ padding: 28 }}>Carregando entregas do dia...</div>
        ) : paradasFiltradas.length === 0 ? (
          <div className="text-muted text-center" style={{ padding: 32 }}>
            Nenhuma entrega encontrada para esta data/filtro.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Rota / Motorista</th>
                  <th>Parada / Pedido</th>
                  <th>Cliente &amp; Destino</th>
                  <th>Status</th>
                  <th>Horários (Início / Chegada / Fim)</th>
                  <th style={{ textAlign: 'right' }}>Carga</th>
                  <th style={{ textAlign: 'right' }}>Comprovante &amp; Ações</th>
                </tr>
              </thead>
              <tbody>
                {paradasFiltradas.map((p) => {
                  const st = STATUS_STOP_CFG[p.status_entrega] || STATUS_STOP_CFG.PENDENTE
                  const temPod = Boolean(p.canhoto_foto_url || p.assinatura_url || p.recebedor_nome || p.motivo_recusa)
                  return (
                    <tr key={`${p.embarque_id}-${p.pedido_id}`}>
                      <td>
                        <div className="font-mono font-bold" style={{ color: '#38bdf8' }}>{p.embarque_codigo}</div>
                        <div className="text-xs">{p.motorista_nome}</div>
                        {p.veiculo_placa && <div className="text-muted text-xs font-mono">{p.veiculo_placa}</div>}
                      </td>
                      <td>
                        <div className="font-mono font-bold">#{p.ordem_parada} • {p.pedido_codigo}</div>
                        {p.numero_nf && <span className="badge badge--info" style={{ fontSize: 9.5 }}>NF {p.numero_nf}</span>}
                      </td>
                      <td>
                        <div style={{ fontWeight: 700 }}>{p.cliente}</div>
                        <div className="text-muted text-xs">{p.endereco_entrega}</div>
                        {p.recebedor_nome && (
                          <div className="text-xs" style={{ color: '#86efac', marginTop: 2 }}>
                            Recebedor: <strong>{p.recebedor_nome}</strong>
                          </div>
                        )}
                        {p.motivo_recusa && (
                          <div className="text-xs" style={{ color: '#fca5a5', marginTop: 2 }}>
                            <AlertTriangle size={11} style={{ verticalAlign: 'middle' }} /> {p.motivo_recusa}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${st.cls}`}>{st.label}</span>
                        {p.temperatura_entrega != null && (
                          <div className="text-xs text-muted" style={{ marginTop: 3 }}>
                            <Thermometer size={11} style={{ verticalAlign: 'middle' }} /> {p.temperatura_entrega}°C
                          </div>
                        )}
                      </td>
                      <td className="font-mono text-xs">
                        <div>Início: {fmtHora(p.iniciado_em)}</div>
                        <div>Chegada: {fmtHora(p.chegou_em)}</div>
                        <div>
                          Fim: <strong style={{ color: p.concluido_at ? '#4ade80' : '#94a3b8' }}>{fmtHora(p.concluido_at)}</strong>
                          {p.concluido_at && p.duracao_parada_min != null && (
                            <span className="text-muted"> ({formatarDuracaoMin(p.duracao_parada_min)})</span>
                          )}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div className="font-bold">{p.total_caixas} cx</div>
                        <div className="text-xs text-muted">{Number(p.total_kg || 0).toFixed(2).replace('.', ',')} kg</div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {temPod && (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={() => setPodModal(p)}
                              title="Ver foto do canhoto / ocorrência / assinatura"
                            >
                              <Camera size={13} /> Comprovante
                            </button>
                          )}
                          {p.rastreio_token && (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() => copiarLinkCliente(p)}
                              title="Copiar link de rastreio do cliente"
                            >
                              <Copy size={13} /> Link Cliente
                            </button>
                          )}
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

      {/* MODAL VER COMPROVANTE (FOTO CANHOTO / RECUSA / ASSINATURA / GPS) */}
      {podModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1300,
            background: 'rgba(5, 9, 18, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={(e) => e.target === e.currentTarget && setPodModal(null)}
        >
          <div
            className="card"
            style={{
              width: '100%',
              maxWidth: 540,
              maxHeight: '90dvh',
              overflowY: 'auto',
              padding: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={18} color="#4ade80" /> Comprovante — {podModal.pedido_codigo}
              </h3>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPodModal(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="text-sm" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div><strong>Rota:</strong> {podModal.embarque_codigo} • Motorista: {podModal.motorista_nome}</div>
              <div><strong>Cliente:</strong> {podModal.cliente}</div>
              {podModal.recebedor_nome && <div><strong>Recebedor:</strong> {podModal.recebedor_nome} {podModal.recebedor_documento ? `(${podModal.recebedor_documento})` : ''}</div>}
              {podModal.motivo_recusa && <div style={{ color: '#fca5a5' }}><strong>Motivo Recusa:</strong> {podModal.motivo_recusa}</div>}
              {podModal.observacao_motorista && <div><strong>Observação:</strong> {podModal.observacao_motorista}</div>}
              {podModal.entrega_lat != null && podModal.entrega_lng != null && (
                <a
                  href={gerarLinkGoogleMapsCoords(podModal.entrega_lat, podModal.entrega_lng)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#38bdf8', fontSize: 12 }}
                >
                  Ver local exato GPS da entrega no Google Maps ↗
                </a>
              )}
            </div>
            {podModal.canhoto_foto_url && (
              <div>
                <div className="text-xs text-muted font-bold mb-4">FOTO DO CANHOTO / OCORRÊNCIA</div>
                <img src={podModal.canhoto_foto_url} alt="Foto comprovante" style={{ width: '100%', borderRadius: 10 }} />
              </div>
            )}
            {podModal.assinatura_url && (
              <div>
                <div className="text-xs text-muted font-bold mb-4">ASSINATURA DIGITAL</div>
                <img src={podModal.assinatura_url} alt="Assinatura" style={{ width: '100%', borderRadius: 10, background: '#fff' }} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
