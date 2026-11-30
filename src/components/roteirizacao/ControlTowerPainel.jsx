import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CheckSquare,
  Clock,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  Filter,
  LocateFixed,
  MapPin,
  Navigation,
  Package,
  PlayCircle,
  Radio,
  RefreshCw,
  Route,
  Search,
  ShieldCheck,
  Square,
  Thermometer,
  Timer,
  Truck,
  User,
  X,
} from 'lucide-react'
import { roteirizacaoQueries } from '../../queries/roteirizacao'
import { formatarDuracaoMin, gerarLinkGoogleMapsCoords } from '../../utils/motoristaPwa'

const ROUTE_COLORS = ['#10b981', '#38bdf8', '#a855f7', '#f59e0b', '#fb7185', '#14b8a6', '#818cf8']

const FASE_ROTA_CFG = {
  EM_ANDAMENTO: {
    label: 'EM ANDAMENTO',
    shortLabel: 'Iniciadas',
    bg: 'rgba(16, 185, 129, 0.18)',
    border: '#10b981',
    color: '#6ee7b7',
    dot: '#22c55e',
    pulse: true,
  },
  AGUARDANDO_MOTORISTA: {
    label: 'AGUARD. MOTORISTA',
    shortLabel: 'Aguard. Motorista',
    bg: 'rgba(245, 158, 11, 0.18)',
    border: '#f59e0b',
    color: '#fcd34d',
    dot: '#f59e0b',
    pulse: false,
  },
  NA_DOCA: {
    label: 'NA DOCA',
    shortLabel: 'Na Doca / Pendentes',
    bg: 'rgba(56, 189, 248, 0.16)',
    border: '#38bdf8',
    color: '#7dd3fc',
    dot: '#38bdf8',
    pulse: false,
  },
  CONCLUIDA: {
    label: 'CONCLUÍDA',
    shortLabel: 'Concluídas',
    bg: 'rgba(34, 197, 94, 0.14)',
    border: '#22c55e',
    color: '#86efac',
    dot: '#22c55e',
    pulse: false,
  },
}

const STATUS_STOP_CFG = {
  PENDENTE: { label: 'Aguardando Saída', cls: 'badge--neutral', cor: '#94a3b8' },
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

function fmtHoraSeg(iso) {
  if (!iso) return '—'
  const dt = new Date(iso)
  return Number.isNaN(dt.getTime())
    ? '—'
    : dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function fmtRelativo(iso) {
  if (!iso) return 'Sem GPS'
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (diffMin < 1) return 'agora'
  if (diffMin < 60) return `há ${diffMin} min`
  return `há ${formatarDuracaoMin(diffMin)}`
}

function resolverFaseRota(r) {
  if (r?.fase_rota && FASE_ROTA_CFG[r.fase_rota]) return r.fase_rota
  if (r?.status === 'CONCLUIDO') return 'CONCLUIDA'
  if (r?.status === 'EM_ROTA') {
    return r?.iniciada_motorista || r?.iniciado_em || r?.checklist_concluido
      ? 'EM_ANDAMENTO'
      : 'AGUARDANDO_MOTORISTA'
  }
  return 'NA_DOCA'
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function MapaControlTower({
  rotas = [],
  paradas = [],
  corPorRota,
  seguindoRotaId,
  focoComando,
  onPararSeguir,
  onSelecionarSeguir,
}) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const layerGroupRef = useRef(null)
  const markersByRotaIdRef = useRef(new Map())
  const jaCentralizouRef = useRef(false)
  const onPararSeguirRef = useRef(onPararSeguir)
  onPararSeguirRef.current = onPararSeguir

  const [mostrarTrilhas, setMostrarTrilhas] = useState(true)
  const [mostrarParadas, setMostrarParadas] = useState(true)

  const pontosMotoristas = useMemo(() => {
    const pts = []
    for (const r of rotas) {
      if (r.ultima_lat != null && r.ultima_lng != null) {
        pts.push([Number(r.ultima_lat), Number(r.ultima_lng)])
      }
    }
    return pts
  }, [rotas])

  const pontosTodos = useMemo(() => {
    const pts = [...pontosMotoristas]
    if (mostrarTrilhas) {
      for (const r of rotas) {
        if (Array.isArray(r.gps_trilha)) {
          for (const t of r.gps_trilha) {
            if (t?.lat != null && t?.lng != null) pts.push([Number(t.lat), Number(t.lng)])
          }
        }
      }
    }
    if (mostrarParadas) {
      for (const p of paradas) {
        if (p.entrega_lat != null && p.entrega_lng != null) {
          pts.push([Number(p.entrega_lat), Number(p.entrega_lng)])
        }
      }
    }
    return pts
  }, [pontosMotoristas, rotas, paradas, mostrarTrilhas, mostrarParadas])

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = L.map(containerRef.current, {
      center: [-22.7611, -47.1542],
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

    // Se o gestor arrastar o mapa manualmente, destrava o modo "Seguindo" para não brigar com o mouse
    map.on('dragstart', () => {
      onPararSeguirRef.current?.()
    })

    const resizeTimer = setTimeout(() => map.invalidateSize(), 260)
    return () => {
      clearTimeout(resizeTimer)
      map.remove()
      mapRef.current = null
      layerGroupRef.current = null
      markersByRotaIdRef.current.clear()
      jaCentralizouRef.current = false
    }
  }, [])

  const focarMotoristas = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    onPararSeguirRef.current?.()
    if (pontosMotoristas.length === 1) {
      map.flyTo(pontosMotoristas[0], 15, { duration: 0.7 })
    } else if (pontosMotoristas.length > 1) {
      map.fitBounds(L.latLngBounds(pontosMotoristas), { padding: [52, 52], maxZoom: 15 })
    } else if (pontosTodos.length === 1) {
      map.flyTo(pontosTodos[0], 14, { duration: 0.7 })
    } else if (pontosTodos.length > 1) {
      map.fitBounds(L.latLngBounds(pontosTodos), { padding: [44, 44], maxZoom: 14 })
    }
  }, [pontosMotoristas, pontosTodos])

  const focarTudo = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    onPararSeguirRef.current?.()
    if (pontosTodos.length === 1) {
      map.flyTo(pontosTodos[0], 15, { duration: 0.7 })
    } else if (pontosTodos.length > 1) {
      map.fitBounds(L.latLngBounds(pontosTodos), { padding: [44, 44], maxZoom: 15 })
    }
  }, [pontosTodos])

  // Renderiza trilhas, marcadores de motoristas (prioridade visual!) e marcadores de paradas
  useEffect(() => {
    const map = mapRef.current
    const group = layerGroupRef.current
    if (!map || !group) return

    group.clearLayers()
    markersByRotaIdRef.current.clear()

    // 1. Paradas dos clientes (zIndex menor — nunca esconde o motorista!)
    if (mostrarParadas) {
      paradas.forEach((p) => {
        if (p.entrega_lat == null || p.entrega_lng == null) return
        const st = STATUS_STOP_CFG[p.status_entrega] || STATUS_STOP_CFG.PENDENTE
        const pinIcon = L.divIcon({
          className: 'wms-ct-stop-pin',
          html: `<div style="width:24px;height:24px;border-radius:50%;background:${st.cor};color:#0f172a;border:2px solid #ffffff;font-weight:900;font-size:11px;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 10px rgba(0,0,0,0.45);">${p.ordem_parada}</div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        })
        const popupHtml = `
          <div style="font-family:system-ui,sans-serif;min-width:200px;color:#0f172a;">
            <div style="font-size:10px;font-weight:800;color:#64748b;text-transform:uppercase;">Parada #${p.ordem_parada} • ${escapeHtml(p.embarque_codigo)}</div>
            <div style="font-weight:800;font-size:13px;margin-top:2px;">${escapeHtml(p.cliente)}</div>
            <div style="font-size:11px;color:#475569;margin-top:2px;">Pedido ${escapeHtml(p.pedido_codigo)} • <strong>${escapeHtml(st.label)}</strong></div>
            <div style="font-size:11px;color:#334155;margin-top:2px;">Motorista: <strong>${escapeHtml(p.motorista_nome)}</strong></div>
            ${p.recebedor_nome ? `<div style="font-size:11px;color:#15803d;margin-top:3px;">Recebedor: <strong>${escapeHtml(p.recebedor_nome)}</strong></div>` : ''}
            ${p.motivo_recusa ? `<div style="font-size:11px;color:#b91c1c;margin-top:3px;">Recusa: <strong>${escapeHtml(p.motivo_recusa)}</strong></div>` : ''}
            ${p.concluido_at ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">Horário: ${escapeHtml(fmtHora(p.concluido_at))}</div>` : ''}
          </div>
        `
        L.marker([Number(p.entrega_lat), Number(p.entrega_lng)], {
          icon: pinIcon,
          zIndexOffset: 100,
        })
          .bindPopup(popupHtml)
          .addTo(group)
      })
    }

    // 2. Trilhas GPS & Caminhões/Motoristas em destaque (zIndexOffset alto!)
    rotas.forEach((r) => {
      const cor = corPorRota.get(r.id) || ROUTE_COLORS[0]
      const fase = resolverFaseRota(r)
      const ehSeguido = seguindoRotaId === r.id
      const primeiroNome = String(r.motorista_nome || 'Motorista').split(' ')[0]

      if (mostrarTrilhas && Array.isArray(r.gps_trilha) && r.gps_trilha.length > 1) {
        const coords = r.gps_trilha
          .filter((t) => t?.lat != null && t?.lng != null)
          .map((t) => [Number(t.lat), Number(t.lng)])
        if (coords.length > 1) {
          L.polyline(coords, {
            color: cor,
            weight: ehSeguido ? 5 : 3.5,
            opacity: ehSeguido ? 0.95 : 0.72,
            dashArray: fase === 'CONCLUIDA' ? '6 6' : undefined,
          }).addTo(group)
        }
      }

      if (r.ultima_lat != null && r.ultima_lng != null) {
        const emCampo = fase === 'EM_ANDAMENTO'
        const halo = ehSeguido
          ? `box-shadow:0 0 0 5px ${cor}55, 0 8px 20px rgba(0,0,0,0.55);transform:scale(1.06);`
          : 'box-shadow:0 6px 16px rgba(0,0,0,0.5);'
        const icon = L.divIcon({
          className: 'wms-ct-truck-pin',
          html: `<div style="display:inline-flex;align-items:center;gap:6px;background:#0f172a;color:#ffffff;border:2.5px solid ${cor};border-radius:99px;padding:5px 11px;font-size:11.5px;font-weight:800;white-space:nowrap;${halo}">
            <span style="width:9px;height:9px;border-radius:50%;background:${emCampo ? '#22c55e' : cor};display:inline-block;${emCampo ? 'box-shadow:0 0 0 3px rgba(34,197,94,0.35);' : ''}"></span>
            <span>🚚 ${escapeHtml(primeiroNome)}</span>
            <span style="font-size:10px;color:#94a3b8;font-weight:700;">${escapeHtml(r.codigo)}</span>
          </div>`,
          iconSize: [160, 32],
          iconAnchor: [80, 16],
        })
        const faseCfg = FASE_ROTA_CFG[fase] || FASE_ROTA_CFG.NA_DOCA
        const proxTxt = r.proxima_parada
          ? `<div style="font-size:11px;color:#0369a1;margin-top:4px;">Próxima: <strong>#${r.proxima_parada.ordem_parada} ${escapeHtml(r.proxima_parada.cliente)}</strong></div>`
          : ''
        const popupHtml = `
          <div style="font-family:system-ui,sans-serif;min-width:215px;color:#0f172a;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <span style="font-weight:900;font-size:13px;">🚚 ${escapeHtml(r.motorista_nome)}</span>
              <span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:99px;background:#0f172a;color:#fff;">${escapeHtml(faseCfg.label)}</span>
            </div>
            <div style="font-size:11.5px;color:#475569;margin-top:3px;">
              <strong>${escapeHtml(r.codigo)}</strong> • Placa: <strong>${escapeHtml(r.veiculo_placa || '—')}</strong>
            </div>
            <div style="font-size:11.5px;color:#334155;margin-top:3px;">
              Progresso: <strong>${r.entregues + r.recusadas}/${r.total_paradas}</strong> (${r.pct}%)
              ${r.duracao_min != null ? ` • Percurso: <strong>${escapeHtml(formatarDuracaoMin(r.duracao_min))}</strong>` : ''}
            </div>
            ${r.temperatura_bau != null ? `<div style="font-size:11px;color:#0369a1;margin-top:2px;">Baú: <strong>${r.temperatura_bau}°C</strong></div>` : ''}
            ${proxTxt}
            <div style="font-size:11px;color:#64748b;margin-top:4px;">Último GPS: ${escapeHtml(fmtHora(r.ultima_localizacao_em))} (${escapeHtml(fmtRelativo(r.ultima_localizacao_em))})</div>
            <a href="${gerarLinkGoogleMapsCoords(r.ultima_lat, r.ultima_lng)}" target="_blank" rel="noreferrer" style="display:inline-block;margin-top:6px;font-size:11.5px;font-weight:700;color:#2563eb;">Abrir localização no Google Maps ↗</a>
          </div>
        `
        const marker = L.marker([Number(r.ultima_lat), Number(r.ultima_lng)], {
          icon,
          zIndexOffset: ehSeguido ? 2000 : 1000,
        })
          .bindPopup(popupHtml)
          .on('click', () => onSelecionarSeguir?.(r.id))
          .addTo(group)

        markersByRotaIdRef.current.set(r.id, marker)
      }
    })

    // Se estiver seguindo um motorista específico, mantém a câmera acompanhando suavemente a posição atual dele!
    if (seguindoRotaId) {
      const alvo = rotas.find((r) => r.id === seguindoRotaId)
      if (alvo && alvo.ultima_lat != null && alvo.ultima_lng != null) {
        map.panTo([Number(alvo.ultima_lat), Number(alvo.ultima_lng)], { animate: true, duration: 0.6 })
      }
      return
    }

    // Centralização inicial priorizando MOTORISTAS (não fica preso só nos clientes!)
    if (!jaCentralizouRef.current && (pontosMotoristas.length > 0 || pontosTodos.length > 0)) {
      jaCentralizouRef.current = true
      if (pontosMotoristas.length === 1) {
        map.setView(pontosMotoristas[0], 14)
      } else if (pontosMotoristas.length > 1) {
        map.fitBounds(L.latLngBounds(pontosMotoristas), { padding: [52, 52], maxZoom: 15 })
      } else if (pontosTodos.length === 1) {
        map.setView(pontosTodos[0], 14)
      } else if (pontosTodos.length > 1) {
        map.fitBounds(L.latLngBounds(pontosTodos), { padding: [44, 44], maxZoom: 14 })
      }
    }
  }, [
    rotas,
    paradas,
    corPorRota,
    mostrarTrilhas,
    mostrarParadas,
    seguindoRotaId,
    pontosMotoristas,
    pontosTodos,
    onSelecionarSeguir,
  ])

  // Responde a comandos explícitos de foco ("Localizar Motorista", "Focar Selecionadas", "Focar Iniciadas")
  useEffect(() => {
    if (!focoComando || !mapRef.current) return
    const map = mapRef.current
    if (focoComando.tipo === 'MOTORISTA' && focoComando.rotaId) {
      const alvo = rotas.find((r) => r.id === focoComando.rotaId)
      if (alvo && alvo.ultima_lat != null && alvo.ultima_lng != null) {
        map.flyTo([Number(alvo.ultima_lat), Number(alvo.ultima_lng)], 16, { duration: 0.75 })
        setTimeout(() => {
          const mk = markersByRotaIdRef.current.get(alvo.id)
          if (mk) mk.openPopup()
        }, 420)
      }
    } else if (focoComando.tipo === 'GRUPO_MOTORISTAS') {
      if (pontosMotoristas.length === 1) {
        map.flyTo(pontosMotoristas[0], 15, { duration: 0.7 })
      } else if (pontosMotoristas.length > 1) {
        map.fitBounds(L.latLngBounds(pontosMotoristas), { padding: [52, 52], maxZoom: 15 })
      } else if (pontosTodos.length > 0) {
        map.fitBounds(L.latLngBounds(pontosTodos), { padding: [44, 44], maxZoom: 14 })
      }
    }
  }, [focoComando, rotas, pontosMotoristas, pontosTodos])

  const rotaSeguida = useMemo(
    () => (seguindoRotaId ? rotas.find((r) => r.id === seguindoRotaId) || null : null),
    [rotas, seguindoRotaId],
  )

  return (
    <div
      style={{
        position: 'relative',
        borderRadius: 14,
        overflow: 'hidden',
        border: '1px solid var(--border-color)',
        background: '#0b1224',
        minHeight: 500,
      }}
    >
      <div ref={containerRef} style={{ width: '100%', height: 520, background: '#0b1224', zIndex: 1 }} />

      {/* BANNER SUPERIOR ESQUERDO: MODO SEGUINDO MOTORISTA AO VIVO */}
      {rotaSeguida && (
        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 54,
            zIndex: 450,
            background: 'rgba(6, 78, 59, 0.94)',
            border: '1.5px solid #10b981',
            color: '#ecfdf5',
            borderRadius: 99,
            padding: '6px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12,
            fontWeight: 800,
            boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
            maxWidth: 'calc(100% - 260px)',
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: '#34d399',
              flexShrink: 0,
            }}
          />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Seguindo: {rotaSeguida.motorista_nome} ({rotaSeguida.codigo}) • {fmtRelativo(rotaSeguida.ultima_localizacao_em)}
          </span>
          <button
            type="button"
            onClick={onPararSeguir}
            title="Parar de seguir"
            style={{
              background: 'rgba(255,255,255,0.16)',
              border: 'none',
              borderRadius: '50%',
              width: 20,
              height: 20,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* CONTROLES FLUTUANTES DO MAPA (SUPERIOR DIREITO) */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          right: 12,
          zIndex: 450,
          display: 'flex',
          gap: 6,
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          maxWidth: '75%',
        }}
      >
        <span
          style={{
            background: 'rgba(15, 23, 42, 0.92)',
            color: pontosMotoristas.length > 0 ? '#4ade80' : '#fbbf24',
            border: '1px solid rgba(148,163,184,0.35)',
            borderRadius: 99,
            padding: '5px 11px',
            fontSize: 11.5,
            fontWeight: 800,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Radio size={12} />
          {pontosMotoristas.length > 0
            ? `${pontosMotoristas.length} motorista(s) ao vivo`
            : 'Sem sinal GPS no filtro'}
        </span>

        {pontosMotoristas.length > 0 && (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={focarMotoristas}
            title="Centralizar mapa exclusivamente nos motoristas em campo"
            style={{ boxShadow: '0 4px 12px rgba(0,0,0,0.4)' }}
          >
            <LocateFixed size={13} /> Focar Motoristas
          </button>
        )}

        {pontosTodos.length > 0 && (
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={focarTudo}
            title="Enquadrar motoristas, trilhas e paradas"
            style={{ background: 'rgba(15, 23, 42, 0.92)' }}
          >
            <Crosshair size={13} /> Ver Tudo
          </button>
        )}

        <button
          type="button"
          className={`btn btn--sm ${mostrarTrilhas ? 'btn--secondary' : 'btn--ghost'}`}
          onClick={() => setMostrarTrilhas((v) => !v)}
          style={{
            background: mostrarTrilhas ? 'rgba(14, 165, 233, 0.25)' : 'rgba(15, 23, 42, 0.88)',
            borderColor: mostrarTrilhas ? '#38bdf8' : 'rgba(148,163,184,0.3)',
            color: '#f8fafc',
          }}
        >
          <Route size={12} /> Trilhas
        </button>

        <button
          type="button"
          className={`btn btn--sm ${mostrarParadas ? 'btn--secondary' : 'btn--ghost'}`}
          onClick={() => setMostrarParadas((v) => !v)}
          style={{
            background: mostrarParadas ? 'rgba(34, 197, 94, 0.22)' : 'rgba(15, 23, 42, 0.88)',
            borderColor: mostrarParadas ? '#22c55e' : 'rgba(148,163,184,0.3)',
            color: '#f8fafc',
          }}
        >
          <MapPin size={12} /> Paradas
        </button>
      </div>

      {/* LEGENDA COMPACTA INFERIOR ESQUERDA */}
      <div
        style={{
          position: 'absolute',
          bottom: 12,
          left: 12,
          zIndex: 450,
          background: 'rgba(15, 23, 42, 0.9)',
          border: '1px solid rgba(148,163,184,0.28)',
          borderRadius: 10,
          padding: '6px 10px',
          display: 'flex',
          gap: 12,
          flexWrap: 'wrap',
          fontSize: 11,
          color: '#cbd5e1',
          pointerEvents: 'none',
        }}
      >
        <span>🚚 Motorista ao vivo</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e' }} /> Entregue
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#ef4444' }} /> Recusa
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <span style={{ width: 12, height: 3, background: '#38bdf8', borderRadius: 2 }} /> Trilha GPS
        </span>
      </div>
    </div>
  )
}

export function ControlTowerPainel({ onAbrirEmbarque, onToastSuccess, onToastError }) {
  const [dataFiltro, setDataFiltro] = useState(() => hojeIsoBRT())
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [loading, setLoading] = useState(true)
  const [dados, setDados] = useState(null)
  const [ultimaSyncIso, setUltimaSyncIso] = useState(null)

  // Filtros de fase das rotas + busca + multi-seleção para observação focada
  const [faseFiltro, setFaseFiltro] = useState('TODAS') // TODAS | EM_ANDAMENTO | AGUARDANDO_MOTORISTA | NA_DOCA | CONCLUIDA
  const [buscaTexto, setBuscaTexto] = useState('')
  const [selectedRotaIds, setSelectedRotaIds] = useState([]) // [] = observa todas do filtro de fase; [id1, id2...] = foca só essas!

  // Rastreamento focado em 1 motorista específico no mapa ("Localizar Motorista")
  const [seguindoRotaId, setSeguindoRotaId] = useState(null)
  const [focoComando, setFocoComando] = useState(null)

  // Filtro de paradas na tabela inferior
  const [filtroStatusParada, setFiltroStatusParada] = useState('TODAS') // TODAS | PENDENTES | ENTREGUE | DEVOLVIDA
  const [podModal, setPodModal] = useState(null)

  const carregar = useCallback(
    async (silencioso = false) => {
      if (!silencioso) setLoading(true)
      try {
        const res = await roteirizacaoQueries.obterControlTower(dataFiltro)
        setDados(res)
        setUltimaSyncIso(new Date().toISOString())
      } catch (err) {
        if (!silencioso) onToastError?.('Erro na Control Tower', err.message)
      } finally {
        if (!silencioso) setLoading(false)
      }
    },
    [dataFiltro, onToastError],
  )

  useEffect(() => {
    carregar(false)
  }, [carregar])

  useEffect(() => {
    if (!autoRefresh) return undefined
    const timer = setInterval(() => carregar(true), 10_000)
    return () => clearInterval(timer)
  }, [autoRefresh, carregar])

  const rotas = useMemo(() => (dados?.rotas || []).map((r) => ({ ...r, fase_rota: resolverFaseRota(r) })), [dados?.rotas])
  const paradas = dados?.paradas || []

  // Cor fixa por rota (não muda quando filtra!)
  const corPorRota = useMemo(() => {
    const m = new Map()
    rotas.forEach((r, idx) => {
      m.set(r.id, ROUTE_COLORS[idx % ROUTE_COLORS.length])
    })
    return m
  }, [rotas])

  // Contagens por fase para pílulas e KPIs
  const contadoresFase = useMemo(() => {
    const c = {
      TODAS: rotas.length,
      EM_ANDAMENTO: 0,
      AGUARDANDO_MOTORISTA: 0,
      NA_DOCA: 0,
      CONCLUIDA: 0,
      COM_GPS: 0,
    }
    for (const r of rotas) {
      if (c[r.fase_rota] !== undefined) c[r.fase_rota] += 1
      if (r.ultima_lat != null && r.ultima_lng != null) c.COM_GPS += 1
    }
    return c
  }, [rotas])

  const kpis = dados?.kpis || {
    total_rotas: 0,
    rotas_iniciadas: contadoresFase.EM_ANDAMENTO,
    rotas_aguardando_motorista: contadoresFase.AGUARDANDO_MOTORISTA,
    rotas_na_doca: contadoresFase.NA_DOCA,
    rotas_concluidas: contadoresFase.CONCLUIDA,
    motoristas_com_gps: contadoresFase.COM_GPS,
    total_paradas: 0,
    entregues: 0,
    recusadas: 0,
    a_caminho: 0,
    no_cliente: 0,
    pendentes: 0,
    pct_conclusao: 0,
    tempo_medio_min: null,
  }

  // Rotas exibidas na lista lateral (filtradas por fase + busca)
  const rotasListadas = useMemo(() => {
    const q = buscaTexto.trim().toLowerCase()
    return rotas.filter((r) => {
      if (faseFiltro !== 'TODAS' && r.fase_rota !== faseFiltro) return false
      if (!q) return true
      const alvo = `${r.codigo} ${r.motorista_nome} ${r.veiculo_placa} ${r.titulo} ${r.rota_nome} ${r.proxima_parada?.cliente || ''}`.toLowerCase()
      return alvo.includes(q)
    })
  }, [rotas, faseFiltro, buscaTexto])

  const selectedSet = useMemo(() => new Set(selectedRotaIds), [selectedRotaIds])

  // Rotas efetivamente em foco no Mapa e na Tabela (se marcou checkboxes -> SÓ as marcadas; senão -> todas as rotasListadas!)
  const rotasEmFoco = useMemo(() => {
    if (selectedRotaIds.length > 0) {
      return rotas.filter((r) => selectedSet.has(r.id))
    }
    return rotasListadas
  }, [rotas, rotasListadas, selectedRotaIds.length, selectedSet])

  const rotasEmFocoIds = useMemo(() => new Set(rotasEmFoco.map((r) => r.id)), [rotasEmFoco])

  const paradasEmFoco = useMemo(
    () => paradas.filter((p) => rotasEmFocoIds.has(p.embarque_id)),
    [paradas, rotasEmFocoIds],
  )

  const paradasTabela = useMemo(() => {
    return paradasEmFoco.filter((p) => {
      if (filtroStatusParada === 'PENDENTES') return !['ENTREGUE', 'DEVOLVIDA'].includes(p.status_entrega)
      if (filtroStatusParada === 'ENTREGUE') return p.status_entrega === 'ENTREGUE'
      if (filtroStatusParada === 'DEVOLVIDA') return p.status_entrega === 'DEVOLVIDA'
      return true
    })
  }, [paradasEmFoco, filtroStatusParada])

  const toggleSelecionarRota = (rotaId) => {
    setSelectedRotaIds((prev) =>
      prev.includes(rotaId) ? prev.filter((id) => id !== rotaId) : [...prev, rotaId],
    )
  }

  const handleFocarSoIniciadas = () => {
    setFaseFiltro('EM_ANDAMENTO')
    setSelectedRotaIds([])
    setSeguindoRotaId(null)
    setFocoComando({ tipo: 'GRUPO_MOTORISTAS', ts: Date.now() })
    if (contadoresFase.EM_ANDAMENTO === 0) {
      onToastError?.(
        'Nenhuma rota iniciada ainda',
        'As rotas despachadas só entram em "Iniciadas" quando o motorista lê o QR Code e confirma a saída no celular.',
      )
    }
  }

  const handleLocalizarMotorista = (rota) => {
    if (!rota) return
    if (rota.ultima_lat == null || rota.ultima_lng == null) {
      const fase = resolverFaseRota(rota)
      const motivo =
        fase === 'NA_DOCA'
          ? 'Este embarque ainda está na doca (não saiu para entrega).'
          : fase === 'AGUARDANDO_MOTORISTA'
            ? 'Rota despachada da doca, mas o motorista ainda não leu o QR Code nem iniciou a saída no celular.'
            : 'Este motorista ainda não compartilhou o GPS (lembre-o de tocar em "Ativar Localização GPS" no app em HTTPS).'
      onToastError?.(`Sem sinal GPS de ${rota.motorista_nome}`, motivo)
      return
    }
    // Se havia seleção manual que não incluía esta rota, adiciona para aparecer no mapa!
    if (selectedRotaIds.length > 0 && !selectedSet.has(rota.id)) {
      setSelectedRotaIds((prev) => [...prev, rota.id])
    } else if (faseFiltro !== 'TODAS' && resolverFaseRota(rota) !== faseFiltro) {
      setFaseFiltro('TODAS')
    }
    setSeguindoRotaId(rota.id)
    setFocoComando({ tipo: 'MOTORISTA', rotaId: rota.id, ts: Date.now() })
  }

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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <style>{`
        @keyframes wmsCtPulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.4; transform: scale(0.8); }
        }
        .wms-ct-split {
          display: grid;
          grid-template-columns: minmax(340px, 410px) 1fr;
          gap: 14px;
          align-items: start;
        }
        @media (max-width: 1080px) {
          .wms-ct-split {
            grid-template-columns: 1fr;
          }
        }
      `}</style>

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
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 11,
              background: 'linear-gradient(135deg, #10b981, #0ea5e9)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              flexShrink: 0,
            }}
          >
            <Radio size={21} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 900 }}>Control Tower — Operação ao Vivo</h2>
              {autoRefresh && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 10.5,
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: 99,
                    background: 'rgba(16, 185, 129, 0.16)',
                    color: '#34d399',
                    border: '1px solid rgba(16, 185, 129, 0.4)',
                  }}
                >
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: '#34d399',
                      animation: 'wmsCtPulse 1.5s infinite',
                    }}
                  />
                  AO VIVO {ultimaSyncIso ? `• ${fmtHoraSeg(ultimaSyncIso)}` : ''}
                </span>
              )}
            </div>
            <div className="text-muted text-xs" style={{ marginTop: 2 }}>
              Acompanhe quais rotas já iniciaram, quem está dirigindo, localização GPS em tempo real e cada entrega do dia
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <input
            type="date"
            className="form-input"
            style={{ width: 150, height: 36 }}
            value={dataFiltro}
            onChange={(e) => {
              setDataFiltro(e.target.value)
              setSelectedRotaIds([])
              setSeguindoRotaId(null)
            }}
          />
          <label className="text-xs flex items-center gap-6 cursor-pointer" style={{ padding: '0 4px' }}>
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            Auto (10s)
          </label>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => carregar(false)} disabled={loading}>
            <RefreshCw size={14} /> Atualizar
          </button>
        </div>
      </div>

      {/* KPI STRIP CLICÁVEL (SEPARA INICIADAS vs AGUARDANDO MOTORISTA vs NA DOCA!) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}>
        <button
          type="button"
          className="card"
          onClick={() => {
            setFaseFiltro('EM_ANDAMENTO')
            setSelectedRotaIds([])
            setFocoComando({ tipo: 'GRUPO_MOTORISTAS', ts: Date.now() })
          }}
          style={{
            padding: 14,
            borderTop: '3px solid #10b981',
            textAlign: 'left',
            cursor: 'pointer',
            outline: faseFiltro === 'EM_ANDAMENTO' ? '2px solid #10b981' : 'none',
          }}
        >
          <div className="text-muted text-xs font-bold">INICIADAS EM CAMPO</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#34d399', marginTop: 4 }}>
            {contadoresFase.EM_ANDAMENTO} <span className="text-xs text-muted">/ {contadoresFase.TODAS}</span>
          </div>
          <div className="text-xs" style={{ color: '#6ee7b7', marginTop: 2 }}>
            {contadoresFase.COM_GPS} com GPS ativo no mapa
          </div>
        </button>

        <button
          type="button"
          className="card"
          onClick={() => {
            setFaseFiltro('AGUARDANDO_MOTORISTA')
            setSelectedRotaIds([])
          }}
          style={{
            padding: 14,
            borderTop: '3px solid #f59e0b',
            textAlign: 'left',
            cursor: 'pointer',
            outline: faseFiltro === 'AGUARDANDO_MOTORISTA' ? '2px solid #f59e0b' : 'none',
          }}
        >
          <div className="text-muted text-xs font-bold">AGUARDANDO MOTORISTA</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#fbbf24', marginTop: 4 }}>
            {contadoresFase.AGUARDANDO_MOTORISTA}
          </div>
          <div className="text-xs text-muted" style={{ marginTop: 2 }}>
            Despachadas • sem QR/início ainda
          </div>
        </button>

        <button
          type="button"
          className="card"
          onClick={() => {
            setFaseFiltro('NA_DOCA')
            setSelectedRotaIds([])
          }}
          style={{
            padding: 14,
            borderTop: '3px solid #38bdf8',
            textAlign: 'left',
            cursor: 'pointer',
            outline: faseFiltro === 'NA_DOCA' ? '2px solid #38bdf8' : 'none',
          }}
        >
          <div className="text-muted text-xs font-bold">NA DOCA / PENDENTES</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#38bdf8', marginTop: 4 }}>
            {contadoresFase.NA_DOCA}
          </div>
          <div className="text-xs text-muted" style={{ marginTop: 2 }}>
            Planejadas ou em carregamento
          </div>
        </button>

        <div className="card" style={{ padding: 14, borderTop: '3px solid #22c55e' }}>
          <div className="text-muted text-xs font-bold">ENTREGAS DO DIA</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#4ade80', marginTop: 4 }}>
            {kpis.entregues} <span className="text-xs text-muted">/ {kpis.total_paradas}</span>
          </div>
          <div className="text-xs text-muted" style={{ marginTop: 2 }}>
            {kpis.pct_conclusao}% concluído •{' '}
            <span style={{ color: kpis.recusadas > 0 ? '#f87171' : undefined }}>{kpis.recusadas} recusa(s)</span>
          </div>
        </div>

        <button
          type="button"
          className="card"
          onClick={() => {
            setFaseFiltro('CONCLUIDA')
            setSelectedRotaIds([])
          }}
          style={{
            padding: 14,
            borderTop: '3px solid #06b6d4',
            textAlign: 'left',
            cursor: 'pointer',
            outline: faseFiltro === 'CONCLUIDA' ? '2px solid #06b6d4' : 'none',
          }}
        >
          <div className="text-muted text-xs font-bold">CONCLUÍDAS / PERCURSO</div>
          <div style={{ fontSize: 24, fontWeight: 900, color: '#67e8f9', marginTop: 4 }}>
            {contadoresFase.CONCLUIDA}{' '}
            <span className="text-xs text-muted">({formatarDuracaoMin(kpis.tempo_medio_min)})</span>
          </div>
          <div className="text-xs text-muted" style={{ marginTop: 2 }}>
            Tempo médio das rotas finalizadas
          </div>
        </button>
      </div>

      {/* BARRA DE FILTROS DE FASE + FOCO MULTI-SELEÇÃO */}
      <div
        className="card"
        style={{
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          {/* PÍLULAS DE FASE */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { id: 'TODAS', label: `Todas (${contadoresFase.TODAS})`, cor: '#94a3b8' },
              { id: 'EM_ANDAMENTO', label: `Iniciadas (${contadoresFase.EM_ANDAMENTO})`, cor: '#10b981' },
              { id: 'AGUARDANDO_MOTORISTA', label: `Aguard. Motorista (${contadoresFase.AGUARDANDO_MOTORISTA})`, cor: '#f59e0b' },
              { id: 'NA_DOCA', label: `Na Doca (${contadoresFase.NA_DOCA})`, cor: '#38bdf8' },
              { id: 'CONCLUIDA', label: `Concluídas (${contadoresFase.CONCLUIDA})`, cor: '#22c55e' },
            ].map((pill) => {
              const ativo = faseFiltro === pill.id
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setFaseFiltro(pill.id)
                    setSeguindoRotaId(null)
                    if (pill.id === 'EM_ANDAMENTO' || pill.id === 'TODAS') {
                      setFocoComando({ tipo: 'GRUPO_MOTORISTAS', ts: Date.now() })
                    }
                  }}
                  style={{
                    height: 34,
                    padding: '0 12px',
                    borderRadius: 99,
                    border: `1.5px solid ${ativo ? pill.cor : 'var(--border-color)'}`,
                    background: ativo ? `${pill.cor}26` : 'transparent',
                    color: ativo ? '#ffffff' : '#94a3b8',
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: pill.cor }} />
                  {pill.label}
                </button>
              )
            })}
          </div>

          {/* ATALHOS DE FOCO + BUSCA */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn--success btn--sm"
              onClick={handleFocarSoIniciadas}
              title="Mostrar e focar no mapa somente as rotas que os motoristas já iniciaram"
            >
              <PlayCircle size={14} /> Focar Só Iniciadas
            </button>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                background: 'var(--bg-1)',
                border: '1px solid var(--border-color)',
                borderRadius: 8,
                padding: '0 10px',
                height: 34,
              }}
            >
              <Search size={14} color="#64748b" />
              <input
                type="text"
                placeholder="Buscar motorista, rota, placa..."
                value={buscaTexto}
                onChange={(e) => setBuscaTexto(e.target.value)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: 'var(--text-primary)',
                  fontSize: 12.5,
                  width: 185,
                }}
              />
              {buscaTexto && (
                <button
                  type="button"
                  onClick={() => setBuscaTexto('')}
                  style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', display: 'flex' }}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* BARRA DE MULTI-SELEÇÃO ATIVA (QUANDO O GESTOR MARCOU 1, 2, N ROTAS PARA OBSERVAR) */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            paddingTop: 8,
            borderTop: '1px solid var(--border-color)',
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', color: '#94a3b8' }}>
            <Filter size={13} color="#38bdf8" />
            {selectedRotaIds.length > 0 ? (
              <span style={{ color: '#38bdf8', fontWeight: 800 }}>
                <Eye size={13} style={{ verticalAlign: 'middle' }} /> Observação Focada: exibindo apenas{' '}
                <strong>{selectedRotaIds.length}</strong> rota(s) selecionada(s) no mapa e na tabela
              </span>
            ) : (
              <span>
                Marque os quadrados das rotas abaixo para observar apenas 1, 2 ou quantas quiser no mapa e na lista.
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {selectedRotaIds.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => {
                    setSeguindoRotaId(null)
                    setFocoComando({ tipo: 'GRUPO_MOTORISTAS', ts: Date.now() })
                  }}
                >
                  <LocateFixed size={13} /> Focar {selectedRotaIds.length} no Mapa
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setSelectedRotaIds([])
                    setSeguindoRotaId(null)
                  }}
                >
                  <X size={13} /> Limpar Seleção
                </button>
              </>
            )}
            {rotasListadas.length > 1 && selectedRotaIds.length < rotasListadas.length && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setSelectedRotaIds(rotasListadas.map((r) => r.id))}
              >
                <CheckSquare size={13} /> Selecionar Visíveis ({rotasListadas.length})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* WORKSPACE PRINCIPAL DIVIDIDO: LISTA DE MOTORISTAS/ROTAS (ESQUERDA) + MAPA AO VIVO (DIREITA) */}
      <div className="wms-ct-split">
        {/* PAINEL ESQUERDO: CARDS RICOS DE MOTORISTAS & ROTAS */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            maxHeight: 520,
            overflowY: 'auto',
            paddingRight: 4,
          }}
        >
          {loading && !dados ? (
            <div className="card text-muted text-center" style={{ padding: 36 }}>
              Carregando monitoramento ao vivo...
            </div>
          ) : rotasListadas.length === 0 ? (
            <div className="card text-muted text-center" style={{ padding: 32 }}>
              <Truck size={28} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                Nenhuma rota nesta categoria
              </div>
              <div className="text-xs" style={{ marginTop: 4 }}>
                {faseFiltro === 'EM_ANDAMENTO'
                  ? 'Nenhuma rota foi iniciada pelo motorista ainda. Verifique "Aguard. Motorista" ou "Na Doca".'
                  : 'Altere o filtro acima ou a data para ver outros embarques.'}
              </div>
              {faseFiltro !== 'TODAS' && (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  style={{ marginTop: 12 }}
                  onClick={() => setFaseFiltro('TODAS')}
                >
                  Ver Todas as Rotas ({contadoresFase.TODAS})
                </button>
              )}
            </div>
          ) : (
            rotasListadas.map((r) => {
              const fase = r.fase_rota
              const fCfg = FASE_ROTA_CFG[fase] || FASE_ROTA_CFG.NA_DOCA
              const cor = corPorRota.get(r.id) || ROUTE_COLORS[0]
              const marcada = selectedSet.has(r.id)
              const seguida = seguindoRotaId === r.id
              const temGps = r.ultima_lat != null && r.ultima_lng != null
              const driverInitial = String(r.motorista_nome || 'M').trim().charAt(0).toUpperCase()

              return (
                <div
                  key={r.id}
                  className="card"
                  style={{
                    padding: 13,
                    borderLeft: `4px solid ${cor}`,
                    borderColor: seguida ? '#10b981' : marcada ? '#38bdf8' : undefined,
                    background: seguida
                      ? 'rgba(16, 185, 129, 0.08)'
                      : marcada
                        ? 'rgba(56, 189, 248, 0.07)'
                        : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                  }}
                >
                  {/* CABEÇALHO DO CARD: CHECKBOX + CÓDIGO + FASE REAL */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <button
                        type="button"
                        onClick={() => toggleSelecionarRota(r.id)}
                        title={marcada ? 'Remover da observação focada' : 'Marcar para observar esta rota'}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          color: marcada ? '#38bdf8' : '#64748b',
                          cursor: 'pointer',
                          display: 'flex',
                          flexShrink: 0,
                        }}
                      >
                        {marcada ? <CheckSquare size={18} /> : <Square size={18} />}
                      </button>
                      <strong className="font-mono" style={{ fontSize: 14, color: cor }}>
                        {r.codigo}
                      </strong>
                      {r.veiculo_placa && (
                        <span
                          className="font-mono"
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '2px 6px',
                            borderRadius: 6,
                            background: 'rgba(148,163,184,0.14)',
                            color: '#cbd5e1',
                          }}
                        >
                          {r.veiculo_placa}
                        </span>
                      )}
                    </div>

                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 10,
                        fontWeight: 900,
                        padding: '3px 8px',
                        borderRadius: 99,
                        background: fCfg.bg,
                        border: `1px solid ${fCfg.border}`,
                        color: fCfg.color,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: fCfg.dot,
                          animation: fCfg.pulse ? 'wmsCtPulse 1.4s infinite' : undefined,
                        }}
                      />
                      {fCfg.label}
                    </span>
                  </div>

                  {/* IDENTIDADE DO MOTORISTA EM DESTAQUE */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        background: `${cor}28`,
                        border: `1.5px solid ${cor}`,
                        color: '#ffffff',
                        fontWeight: 900,
                        fontSize: 14,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {driverInitial}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 800,
                          color: 'var(--text-primary)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <User size={13} color={cor} style={{ flexShrink: 0 }} />
                        <span>{r.motorista_nome || 'Motorista não definido'}</span>
                      </div>
                      <div
                        className="text-xs text-muted"
                        style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      >
                        {r.titulo || r.rota_nome || 'Roteiro de Entregas'}
                        {r.tipo_veiculo_nome ? ` • ${r.tipo_veiculo_nome}` : ''}
                      </div>
                    </div>
                  </div>

                  {/* STATUS OPERACIONAL CONTEXTUAL */}
                  {fase === 'AGUARDANDO_MOTORISTA' ? (
                    <div
                      style={{
                        background: 'rgba(245, 158, 11, 0.12)',
                        border: '1px solid rgba(245, 158, 11, 0.35)',
                        borderRadius: 8,
                        padding: '7px 10px',
                        fontSize: 11.5,
                        color: '#fde68a',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                      }}
                    >
                      <Clock size={14} color="#fbbf24" style={{ flexShrink: 0 }} />
                      <span>
                        Despachada da doca — <strong>aguardando motorista ler o QR Code e iniciar</strong> no app.
                      </span>
                    </div>
                  ) : fase === 'NA_DOCA' ? (
                    <div
                      style={{
                        background: 'rgba(56, 189, 248, 0.1)',
                        border: '1px solid rgba(56, 189, 248, 0.3)',
                        borderRadius: 8,
                        padding: '7px 10px',
                        fontSize: 11.5,
                        color: '#bae6fd',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                      }}
                    >
                      <Package size={14} color="#38bdf8" style={{ flexShrink: 0 }} />
                      <span>
                        {r.status === 'EM_CARREGAMENTO' ? 'Em bipagem na doca' : 'Rota planejada'} •{' '}
                        <strong>{r.total_paradas} parada(s)</strong> ({r.total_caixas} cx)
                      </span>
                    </div>
                  ) : (
                    <>
                      {/* PRÓXIMA PARADA ATUAL */}
                      {r.proxima_parada && (
                        <div
                          style={{
                            background: 'rgba(15, 23, 42, 0.65)',
                            border: '1px solid var(--border-color)',
                            borderRadius: 8,
                            padding: '6px 9px',
                            fontSize: 11.5,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Navigation size={13} color="#38bdf8" style={{ flexShrink: 0 }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {r.proxima_parada.status_entrega === 'NO_CLIENTE' ? 'No cliente: ' : 'Próxima: '}
                            <strong>
                              #{r.proxima_parada.ordem_parada} {r.proxima_parada.cliente}
                            </strong>
                          </span>
                        </div>
                      )}

                      {/* TELEMETRIA: HORÁRIO, PERCURSO, BAÚ/GPS */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr 1fr',
                          gap: 6,
                          background: 'rgba(15,23,42,0.55)',
                          borderRadius: 8,
                          padding: '7px 9px',
                          fontSize: 11,
                        }}
                      >
                        <div>
                          <div className="text-muted" style={{ fontSize: 9.5, fontWeight: 700 }}>
                            INÍCIO → FIM
                          </div>
                          <strong>
                            {fmtHora(r.iniciado_em)} → {fmtHora(r.concluido_em)}
                          </strong>
                        </div>
                        <div>
                          <div className="text-muted" style={{ fontSize: 9.5, fontWeight: 700 }}>
                            PERCURSO
                          </div>
                          <strong style={{ color: '#38bdf8' }}>
                            <Timer size={10} style={{ verticalAlign: 'middle' }} /> {formatarDuracaoMin(r.duracao_min)}
                          </strong>
                        </div>
                        <div>
                          <div className="text-muted" style={{ fontSize: 9.5, fontWeight: 700 }}>
                            GPS / BAÚ
                          </div>
                          <strong style={{ color: temGps ? '#4ade80' : '#94a3b8' }}>
                            {fmtRelativo(r.ultima_localizacao_em)}
                            {r.temperatura_bau != null ? ` • ${r.temperatura_bau}°C` : ''}
                          </strong>
                        </div>
                      </div>
                    </>
                  )}

                  {/* PROGRESSO DE ENTREGAS */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1, height: 6, background: '#1e293b', borderRadius: 99, overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${r.pct}%`,
                          height: '100%',
                          background: r.pct >= 100 ? '#22c55e' : cor,
                          transition: 'width 0.3s ease',
                        }}
                      />
                    </div>
                    <span className="font-mono text-xs font-bold">
                      {r.entregues + r.recusadas}/{r.total_paradas} ({r.pct}%)
                    </span>
                  </div>

                  {/* AÇÕES DO CARD: LOCALIZAR MOTORISTA EM DESTAQUE! */}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`btn btn--sm ${seguida ? 'btn--success' : temGps ? 'btn--primary' : 'btn--secondary'}`}
                      style={{ flex: 1, justifyContent: 'center', fontWeight: 800, minWidth: 150 }}
                      onClick={() => (seguida ? setSeguindoRotaId(null) : handleLocalizarMotorista(r))}
                    >
                      <LocateFixed size={14} />
                      {seguida
                        ? 'Seguindo no Mapa ✓'
                        : temGps
                          ? 'Localizar Motorista'
                          : 'Sem GPS Ainda'}
                    </button>

                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => onAbrirEmbarque?.(r.id)}
                      title="Abrir tela do embarque / QR Code"
                    >
                      <ExternalLink size={13} /> Embarque
                    </button>

                    {temGps && (
                      <a
                        href={gerarLinkGoogleMapsCoords(r.ultima_lat, r.ultima_lng)}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn--ghost btn--sm"
                        title="Abrir posição atual do motorista no Google Maps"
                      >
                        <MapPin size={13} /> Maps ↗
                      </a>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* PAINEL DIREITO: MAPA AO VIVO EM DESTAQUE */}
        <MapaControlTower
          rotas={rotasEmFoco}
          paradas={paradasEmFoco}
          corPorRota={corPorRota}
          seguindoRotaId={seguindoRotaId}
          focoComando={focoComando}
          onPararSeguir={() => setSeguindoRotaId(null)}
          onSelecionarSeguir={(id) => setSeguindoRotaId(id)}
        />
      </div>

      {/* TABELA UNIFICADA DE TODAS AS ENTREGAS (SINCRONIZADA COM O FOCO ACIMA!) */}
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>
              Entregas Monitoradas ({paradasTabela.length})
            </h3>
            {selectedRotaIds.length > 0 && (
              <span className="badge badge--info">
                Filtrado para {selectedRotaIds.length} rota(s) selecionada(s)
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { id: 'TODAS', label: `Todas (${paradasEmFoco.length})` },
              {
                id: 'PENDENTES',
                label: `Em Aberto (${paradasEmFoco.filter((p) => !['ENTREGUE', 'DEVOLVIDA'].includes(p.status_entrega)).length})`,
              },
              {
                id: 'ENTREGUE',
                label: `Entregues (${paradasEmFoco.filter((p) => p.status_entrega === 'ENTREGUE').length})`,
              },
              {
                id: 'DEVOLVIDA',
                label: `Recusas (${paradasEmFoco.filter((p) => p.status_entrega === 'DEVOLVIDA').length})`,
              },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                className={`btn btn--sm ${filtroStatusParada === f.id ? 'btn--primary' : 'btn--secondary'}`}
                onClick={() => setFiltroStatusParada(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {loading && !dados ? (
          <div className="text-muted text-center" style={{ padding: 28 }}>
            Carregando entregas do dia...
          </div>
        ) : paradasTabela.length === 0 ? (
          <div className="text-muted text-center" style={{ padding: 32 }}>
            Nenhuma entrega encontrada para esta data/filtro.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Rota &amp; Motorista</th>
                  <th>Parada / Pedido</th>
                  <th>Cliente &amp; Destino</th>
                  <th>Status</th>
                  <th>Horários (Início / Chegada / Fim)</th>
                  <th style={{ textAlign: 'right' }}>Carga</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {paradasTabela.map((p) => {
                  const st = STATUS_STOP_CFG[p.status_entrega] || STATUS_STOP_CFG.PENDENTE
                  const rotaObj = rotas.find((r) => r.id === p.embarque_id)
                  const faseRota = rotaObj ? rotaObj.fase_rota : 'NA_DOCA'
                  const fCfg = FASE_ROTA_CFG[faseRota] || FASE_ROTA_CFG.NA_DOCA
                  const temPod = Boolean(p.canhoto_foto_url || p.assinatura_url || p.recebedor_nome || p.motivo_recusa)
                  return (
                    <tr key={`${p.embarque_id}-${p.pedido_id}`}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              background: corPorRota.get(p.embarque_id) || '#38bdf8',
                              flexShrink: 0,
                            }}
                          />
                          <span className="font-mono font-bold" style={{ color: '#38bdf8' }}>
                            {p.embarque_codigo}
                          </span>
                        </div>
                        <div className="text-xs font-bold" style={{ marginTop: 2 }}>
                          {p.motorista_nome}
                        </div>
                        <div className="text-muted" style={{ fontSize: 10.5 }}>
                          {p.veiculo_placa ? `${p.veiculo_placa} • ` : ''}
                          <span style={{ color: fCfg.color }}>{fCfg.label}</span>
                        </div>
                      </td>
                      <td>
                        <div className="font-mono font-bold">
                          #{p.ordem_parada} • {p.pedido_codigo}
                        </div>
                        {p.numero_nf && (
                          <span className="badge badge--info" style={{ fontSize: 9.5 }}>
                            NF {p.numero_nf}
                          </span>
                        )}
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
                          Fim:{' '}
                          <strong style={{ color: p.concluido_at ? '#4ade80' : '#94a3b8' }}>
                            {fmtHora(p.concluido_at)}
                          </strong>
                          {p.concluido_at && p.duracao_parada_min != null && (
                            <span className="text-muted"> ({formatarDuracaoMin(p.duracao_parada_min)})</span>
                          )}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div className="font-bold">{p.total_caixas} cx</div>
                        <div className="text-xs text-muted">
                          {Number(p.total_kg || 0).toFixed(2).replace('.', ',')} kg
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {rotaObj && (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() => handleLocalizarMotorista(rotaObj)}
                              title={`Localizar motorista ${p.motorista_nome} no mapa`}
                            >
                              <LocateFixed size={13} /> Motorista
                            </button>
                          )}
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
              <div>
                <strong>Rota:</strong> {podModal.embarque_codigo} • Motorista: {podModal.motorista_nome}
              </div>
              <div>
                <strong>Cliente:</strong> {podModal.cliente}
              </div>
              {podModal.recebedor_nome && (
                <div>
                  <strong>Recebedor:</strong> {podModal.recebedor_nome}{' '}
                  {podModal.recebedor_documento ? `(${podModal.recebedor_documento})` : ''}
                </div>
              )}
              {podModal.motivo_recusa && (
                <div style={{ color: '#fca5a5' }}>
                  <strong>Motivo Recusa:</strong> {podModal.motivo_recusa}
                </div>
              )}
              {podModal.observacao_motorista && (
                <div>
                  <strong>Observação:</strong> {podModal.observacao_motorista}
                </div>
              )}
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
                <img
                  src={podModal.assinatura_url}
                  alt="Assinatura"
                  style={{ width: '100%', borderRadius: 10, background: '#fff' }}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
