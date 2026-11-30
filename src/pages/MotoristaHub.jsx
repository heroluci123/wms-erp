import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  History,
  Navigation,
  Package,
  PlayCircle,
  QrCode,
  RefreshCw,
  Smartphone,
  Thermometer,
  Timer,
  Truck,
  XCircle,
} from 'lucide-react'
import { roteirizacaoQueries } from '../queries/roteirizacao'
import { useAppStore } from '../store/appStore'
import { PwaInstallBanner } from '../components/shared/PwaInstallBanner'
import { QrCameraModal } from '../components/shared/QrCameraModal'
import {
  extrairQrTokenDeEntrada,
  formatarDuracaoMin,
  limparRotaAtivaLocal,
  listarRotasRecentes,
  obterRotaAtivaLocal,
  resolverUrlRotaOutroAmbiente,
  salvarRotaAtivaLocal,
} from '../utils/motoristaPwa'

const STATUS_CFG = {
  EM_ANDAMENTO: { label: 'EM ANDAMENTO', bg: 'rgba(16,185,129,0.2)', border: '#10b981', color: '#6ee7b7' },
  AGUARDANDO_MOTORISTA: { label: 'AGUARDANDO INICIAR', bg: 'rgba(245,158,11,0.2)', border: '#f59e0b', color: '#fcd34d' },
  EM_ROTA: { label: 'EM ROTA', bg: 'rgba(168,85,247,0.18)', border: '#a855f7', color: '#d8b4fe' },
  EM_CARREGAMENTO: { label: 'NA DOCA (CARREG.)', bg: 'rgba(245,158,11,0.18)', border: '#f59e0b', color: '#fcd34d' },
  PLANEJADO: { label: 'NA DOCA (PLANEJ.)', bg: 'rgba(56,189,248,0.16)', border: '#38bdf8', color: '#7dd3fc' },
  CONCLUIDO: { label: 'CONCLUÍDA', bg: 'rgba(34,197,94,0.16)', border: '#22c55e', color: '#86efac' },
}

const fmtData = (d) => {
  if (!d) return '-'
  const s = String(d).slice(0, 10)
  const p = s.split('-')
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s
}

const fmtHora = (iso) => {
  if (!iso) return '—'
  const dt = new Date(iso)
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

export function MotoristaHub() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const permanecerNoHub = searchParams.get('hub') === '1'
  const abaInicial = String(searchParams.get('aba') || '').toUpperCase() === 'HISTORICO' ? 'HISTORICO' : 'ATIVAS'

  const { operador, sessionToken } = useAppStore()
  const autenticado = Boolean(operador && sessionToken)

  const [aba, setAba] = useState(abaInicial)
  const [linkOuToken, setLinkOuToken] = useState('')
  const [rotasApi, setRotasApi] = useState([])
  const [rotasRecentes, setRotasRecentes] = useState(() => listarRotasRecentes())
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState('')
  const [cameraAberta, setCameraAberta] = useState(false)
  const [mostrarLeitorQrManual, setMostrarLeitorQrManual] = useState(false)
  const [histExpandido, setHistExpandido] = useState(null)
  const autoRedirectFeitoRef = useRef(false)

  useEffect(() => {
    if (String(searchParams.get('aba') || '').toUpperCase() === 'HISTORICO') {
      setAba('HISTORICO')
    }
  }, [searchParams])

  // Retomada automática sem login: se o motorista fechou o app no meio de uma rota ativa, volta direto para ela
  useEffect(() => {
    if (permanecerNoHub || autoRedirectFeitoRef.current) return
    const tokenAtivo = obterRotaAtivaLocal()
    if (!tokenAtivo) return
    const localRec = listarRotasRecentes().find((r) => r.qr_token === tokenAtivo)
    if (localRec && localRec.status === 'CONCLUIDO') {
      limparRotaAtivaLocal(tokenAtivo)
      return
    }
    autoRedirectFeitoRef.current = true
    navigate(`/motorista/${encodeURIComponent(tokenAtivo)}`, { replace: true })
  }, [permanecerNoHub, navigate])

  const carregar = useCallback(async () => {
    setRotasRecentes(listarRotasRecentes())
    if (!autenticado) return
    setLoading(true)
    setErro('')
    try {
      const res = await roteirizacaoQueries.listarMinhasRotas()
      const list = res?.data || []
      setRotasApi(list)

      // Se a rota salva no localStorage já concluiu no servidor, limpa para não ficar presa
      const tokenLocal = obterRotaAtivaLocal()
      if (tokenLocal) {
        const match = list.find((r) => r.qr_token === tokenLocal)
        if (match && match.status === 'CONCLUIDO') {
          limparRotaAtivaLocal(tokenLocal)
        }
      }

      // Retomada automática pela conta do motorista: prioriza rota iniciada vinculada ao usuário
      if (!permanecerNoHub && !autoRedirectFeitoRef.current) {
        const emRotaList = list.filter((r) => r.status === 'EM_ROTA' && r.qr_token)
        const iniciadasList = emRotaList.filter((r) => r.iniciada_motorista)
        const nomeOp = String(operador?.nome || '').trim().toLowerCase()
        const ehMeu = (r) =>
          (r.motorista_id && String(r.motorista_id) === String(operador?.id)) ||
          (nomeOp && String(r.motorista_nome || '').toLowerCase().includes(nomeOp))

        const minha =
          iniciadasList.find((r) => r.motorista_id && String(r.motorista_id) === String(operador?.id)) ||
          iniciadasList.find(ehMeu) ||
          emRotaList.find((r) => r.motorista_id && String(r.motorista_id) === String(operador?.id)) ||
          emRotaList.find(ehMeu) ||
          (iniciadasList.length === 1 ? iniciadasList[0] : null) ||
          (emRotaList.length === 1 ? emRotaList[0] : null)

        if (minha?.qr_token) {
          salvarRotaAtivaLocal(minha.qr_token)
          autoRedirectFeitoRef.current = true
          navigate(`/motorista/${encodeURIComponent(minha.qr_token)}`, { replace: true })
          return
        }
      }
    } catch (err) {
      setErro(err.message || 'Não foi possível carregar as rotas.')
    } finally {
      setLoading(false)
    }
  }, [autenticado, operador?.id, operador?.nome, permanecerNoHub, navigate])

  useEffect(() => {
    carregar()
  }, [carregar])

  // Unifica rotas da API (quando logado) + rotas recentes do aparelho (sem duplicar por qr_token)
  const todasRotasUnificadas = useMemo(() => {
    const map = new Map()
    for (const r of rotasApi) {
      const key = r.qr_token || r.id
      map.set(key, { ...r, origem: 'API' })
    }
    for (const r of rotasRecentes) {
      if (!r.qr_token) continue
      if (!map.has(r.qr_token)) {
        map.set(r.qr_token, { ...r, id: r.qr_token, origem: 'LOCAL' })
      }
    }
    return Array.from(map.values())
  }, [rotasApi, rotasRecentes])

  const rotasEmAndamento = useMemo(
    () => todasRotasUnificadas.filter((r) => r.status !== 'CONCLUIDO'),
    [todasRotasUnificadas],
  )

  const rotasHistorico = useMemo(
    () =>
      todasRotasUnificadas
        .filter((r) => r.status === 'CONCLUIDO')
        .sort((a, b) => String(b.concluido_em || b.data_embarque || '').localeCompare(String(a.concluido_em || a.data_embarque || ''))),
    [todasRotasUnificadas],
  )

  const rotaAtivaDestaque = useMemo(() => {
    const tokenLocal = obterRotaAtivaLocal()
    if (tokenLocal) {
      const found = rotasEmAndamento.find((r) => r.qr_token === tokenLocal)
      if (found) return found
      const concluida = rotasHistorico.find((r) => r.qr_token === tokenLocal)
      if (!concluida) {
        return {
          qr_token: tokenLocal,
          codigo: 'ROTA ATIVA',
          titulo: 'Continuar entregas em andamento',
          status: 'EM_ROTA',
        }
      }
    }
    return (
      rotasEmAndamento.find((r) => r.status === 'EM_ROTA' && r.iniciada_motorista && r.qr_token) ||
      rotasEmAndamento.find((r) => r.status === 'EM_ROTA' && r.qr_token) ||
      null
    )
  }, [rotasEmAndamento, rotasHistorico])

  const resumoHistorico = useMemo(() => {
    const totalRotas = rotasHistorico.length
    const totalEntregues = rotasHistorico.reduce((s, r) => s + Number(r.entregues || 0), 0)
    const totalRecusas = rotasHistorico.reduce((s, r) => s + Number(r.devolvidas || 0), 0)
    const duracoes = rotasHistorico.filter((r) => r.duracao_min != null).map((r) => Number(r.duracao_min))
    const mediaMin = duracoes.length > 0 ? Math.round(duracoes.reduce((a, b) => a + b, 0) / duracoes.length) : null
    return { totalRotas, totalEntregues, totalRecusas, mediaMin }
  }, [rotasHistorico])

  const handleAbrirPorToken = (e) => {
    e.preventDefault()
    const urlOutroAmbiente = resolverUrlRotaOutroAmbiente(linkOuToken)
    if (urlOutroAmbiente) {
      setErro('')
      window.location.href = urlOutroAmbiente
      return
    }
    const token = extrairQrTokenDeEntrada(linkOuToken)
    if (!token) {
      setErro('Cole o link recebido no WhatsApp ou leia o QR Code da rota com a câmera.')
      return
    }
    setErro('')
    salvarRotaAtivaLocal(token)
    navigate(`/motorista/${encodeURIComponent(token)}`)
  }

  const handleQrLidoCamera = (rawText) => {
    setCameraAberta(false)
    const urlOutroAmbiente = resolverUrlRotaOutroAmbiente(rawText)
    if (urlOutroAmbiente) {
      setErro('')
      window.location.href = urlOutroAmbiente
      return
    }
    const token = extrairQrTokenDeEntrada(rawText)
    if (!token) {
      setErro('QR Code lido, mas não corresponde a uma rota do WMSphere (use o QR Code gerado dentro do Embarque).')
      return
    }
    setErro('')
    setLinkOuToken(rawText)
    salvarRotaAtivaLocal(token)
    navigate(`/motorista/${encodeURIComponent(token)}`)
  }

  return (
    <div
      style={{
        minHeight: '100dvh',
        background: '#0b1120',
        color: '#f8fafc',
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 36px)',
        paddingLeft: 14,
        paddingRight: 14,
      }}
    >
      <div style={{ maxWidth: 560, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* HEADER MOBILE APP */}
        <div
          style={{
            background: '#111c33',
            border: '1px solid #1e293b',
            borderRadius: 14,
            padding: 16,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                background: 'linear-gradient(135deg, #2563eb, #06b6d4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Truck size={23} color="#ffffff" />
            </div>
            <div>
              <div style={{ fontSize: 11, color: '#38bdf8', fontWeight: 800, letterSpacing: '0.06em' }}>
                WMSPHERE • APP MOTORISTA
              </div>
              <h1 style={{ margin: 0, fontSize: 19, fontWeight: 800 }}>Central de Entregas</h1>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            {autenticado && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  try {
                    sessionStorage.setItem('wmsphere_home_manual', '1')
                  } catch { /* ignore */ }
                  navigate(window.innerWidth <= 768 ? '/' : '/roteirizacao')
                }}
                title="Voltar ao ERP"
              >
                <ArrowLeft size={14} /> Início
              </button>
            )}
            <button type="button" className="btn btn--ghost btn--sm" onClick={carregar} disabled={loading}>
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        {/* BANNER INSTALAÇÃO PWA (iPhone Safari / Android Chrome) */}
        <PwaInstallBanner />

        {/* BANNER RETOMAR ROTA ATIVA EM ANDAMENTO */}
        {rotaAtivaDestaque && (
          <button
            type="button"
            onClick={() => navigate(`/motorista/${encodeURIComponent(rotaAtivaDestaque.qr_token)}`)}
            style={{
              width: '100%',
              textAlign: 'left',
              background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.22), rgba(6, 182, 212, 0.16))',
              border: '1.5px solid #10b981',
              borderRadius: 14,
              padding: 15,
              color: '#f8fafc',
              cursor: 'pointer',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              boxShadow: '0 8px 24px rgba(16, 185, 129, 0.22)',
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 900, color: '#34d399', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: 6 }}>
                <PlayCircle size={14} /> ROTA EM ANDAMENTO — TOQUE PARA CONTINUAR
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, marginTop: 3 }}>
                {rotaAtivaDestaque.codigo} • {rotaAtivaDestaque.titulo || rotaAtivaDestaque.rota_nome || 'Roteiro'}
              </div>
              <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 2 }}>
                {Number(rotaAtivaDestaque.entregues || 0) + Number(rotaAtivaDestaque.devolvidas || 0)}/{Number(rotaAtivaDestaque.total_paradas || 0)} paradas
                {rotaAtivaDestaque.iniciado_em ? ` • Início ${fmtHora(rotaAtivaDestaque.iniciado_em)}` : ''}
                {rotaAtivaDestaque.duracao_min != null ? ` (${formatarDuracaoMin(rotaAtivaDestaque.duracao_min)})` : ''}
              </div>
            </div>
            <Navigation size={22} color="#34d399" style={{ flexShrink: 0 }} />
          </button>
        )}

        {/* ABAS PRINCIPAIS: EM ANDAMENTO vs HISTÓRICO DO MOTORISTA */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            onClick={() => setAba('ATIVAS')}
            style={{
              height: 44,
              borderRadius: 12,
              border: `1.5px solid ${aba === 'ATIVAS' ? '#38bdf8' : '#1e293b'}`,
              background: aba === 'ATIVAS' ? 'rgba(56,189,248,0.18)' : '#111c33',
              color: aba === 'ATIVAS' ? '#ffffff' : '#94a3b8',
              fontSize: 13,
              fontWeight: 800,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
            }}
          >
            <Truck size={15} /> Em Andamento ({rotasEmAndamento.length})
          </button>
          <button
            type="button"
            onClick={() => setAba('HISTORICO')}
            style={{
              height: 44,
              borderRadius: 12,
              border: `1.5px solid ${aba === 'HISTORICO' ? '#22c55e' : '#1e293b'}`,
              background: aba === 'HISTORICO' ? 'rgba(34,197,94,0.18)' : '#111c33',
              color: aba === 'HISTORICO' ? '#ffffff' : '#94a3b8',
              fontSize: 13,
              fontWeight: 800,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 7,
            }}
          >
            <History size={15} /> Histórico ({rotasHistorico.length})
          </button>
        </div>

        {/* ABA 1: EM ANDAMENTO + LEITOR QR */}
        {aba === 'ATIVAS' && (
          <>
            {rotaAtivaDestaque && !mostrarLeitorQrManual ? (
              <button
                type="button"
                onClick={() => setMostrarLeitorQrManual(true)}
                style={{
                  width: '100%',
                  height: 42,
                  borderRadius: 12,
                  border: '1px dashed #334155',
                  background: '#111c33',
                  color: '#94a3b8',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 7,
                }}
              >
                <QrCode size={15} color="#38bdf8" /> Ler QR Code ou Link de Outra Rota
              </button>
            ) : (
              <form
                onSubmit={handleAbrirPorToken}
                style={{
                  background: '#111c33',
                  border: '1px solid #1e293b',
                  borderRadius: 14,
                  padding: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: '#e2e8f0', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <QrCode size={16} color="#38bdf8" /> Abrir Rota por QR Code ou Link
                  </div>
                  {rotaAtivaDestaque && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setMostrarLeitorQrManual(false)}
                    >
                      Ocultar
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setErro('')
                    setCameraAberta(true)
                  }}
                  style={{
                    width: '100%',
                    height: 48,
                    borderRadius: 12,
                    border: 'none',
                    background: 'linear-gradient(135deg, #2563eb, #06b6d4)',
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: 14,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    cursor: 'pointer',
                    boxShadow: '0 6px 18px rgba(37, 99, 235, 0.35)',
                  }}
                >
                  <Camera size={18} /> Ler QR Code com a Câmera
                </button>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>
                  Ou cole abaixo o link enviado no WhatsApp / código do roteiro:
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="text"
                    className="form-input"
                    style={{ flex: 1, height: 44, fontSize: 13 }}
                    placeholder="Cole o link da rota ou código QR..."
                    value={linkOuToken}
                    onChange={(e) => setLinkOuToken(e.target.value)}
                  />
                  <button type="submit" className="btn btn--primary" style={{ height: 44, padding: '0 16px' }}>
                    <Navigation size={15} /> Abrir
                  </button>
                </div>
                {erro && <div style={{ fontSize: 12, color: '#fca5a5' }}>{erro}</div>}
              </form>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px' }}>
                <span style={{ fontSize: 12, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>
                  Rotas Ativas ({rotasEmAndamento.length})
                </span>
                {autenticado && <span style={{ fontSize: 11, color: '#64748b' }}>Usuário: {operador?.nome}</span>}
              </div>

              {loading ? (
                <div style={{ padding: 24, textAlign: 'center', color: '#94a3b8', fontSize: 13 }}>
                  Carregando rotas...
                </div>
              ) : rotasEmAndamento.length === 0 ? (
                <div
                  style={{
                    background: '#111c33',
                    border: '1px solid #1e293b',
                    borderRadius: 12,
                    padding: 20,
                    textAlign: 'center',
                    color: '#94a3b8',
                    fontSize: 13,
                  }}
                >
                  Nenhuma rota ativa no momento. Leia um QR Code acima ou consulte o <strong>Histórico</strong>.
                </div>
              ) : (
                rotasEmAndamento.map((r) => {
                  const stKey = r.fase_rota && STATUS_CFG[r.fase_rota] ? r.fase_rota : r.status
                  const st = STATUS_CFG[stKey] || STATUS_CFG.PLANEJADO
                  const concluidas = Number(r.entregues || 0) + Number(r.devolvidas || 0)
                  const total = Number(r.total_paradas || 0)
                  const pct = total > 0 ? Math.round((concluidas / total) * 100) : 0
                  return (
                    <button
                      key={r.id || r.qr_token}
                      type="button"
                      disabled={!r.qr_token}
                      onClick={() => {
                        if (!r.qr_token) return
                        salvarRotaAtivaLocal(r.qr_token)
                        navigate(`/motorista/${encodeURIComponent(r.qr_token)}`)
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        background: '#111c33',
                        border: `1.5px solid ${stKey === 'EM_ANDAMENTO' ? 'rgba(16,185,129,0.65)' : r.status === 'EM_ROTA' ? 'rgba(245,158,11,0.55)' : '#1e293b'}`,
                        borderRadius: 14,
                        padding: 15,
                        color: '#f8fafc',
                        cursor: r.qr_token ? 'pointer' : 'not-allowed',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 800, fontSize: 15, color: '#38bdf8' }}>
                          {r.codigo} {r.rota_nome ? `• ${r.rota_nome}` : ''}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 800,
                            padding: '3px 9px',
                            borderRadius: 99,
                            background: st.bg,
                            border: `1px solid ${st.border}`,
                            color: st.color,
                          }}
                        >
                          {st.label}
                        </span>
                      </div>

                      <div style={{ fontSize: 13.5, fontWeight: 700 }}>{r.titulo || 'Roteiro de Entrega'}</div>

                      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, color: '#94a3b8' }}>
                        <span>
                          <Clock size={12} style={{ verticalAlign: 'middle' }} /> {fmtData(r.data_embarque)}
                          {r.iniciado_em ? ` • Início ${fmtHora(r.iniciado_em)}` : r.horario_saida ? ` às ${r.horario_saida}` : ''}
                        </span>
                        {r.duracao_min != null && (
                          <span style={{ color: '#38bdf8', fontWeight: 700 }}>
                            <Timer size={12} style={{ verticalAlign: 'middle' }} /> {formatarDuracaoMin(r.duracao_min)}
                          </span>
                        )}
                        {r.veiculo_placa && <span>Placa: <strong style={{ color: '#e2e8f0' }}>{r.veiculo_placa}</strong></span>}
                        {r.motorista_nome && <span>Mot.: <strong style={{ color: '#e2e8f0' }}>{r.motorista_nome}</strong></span>}
                        {r.temperatura_bau != null && (
                          <span>
                            <Thermometer size={12} style={{ verticalAlign: 'middle' }} /> {r.temperatura_bau}°C
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 2 }}>
                        <div style={{ flex: 1, height: 6, background: '#1e293b', borderRadius: 99, overflow: 'hidden' }}>
                          <div style={{ width: `${pct}%`, height: '100%', background: pct >= 100 ? '#22c55e' : '#38bdf8' }} />
                        </div>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: '#cbd5e1', fontFamily: 'var(--font-mono)' }}>
                          {concluidas}/{total} ({pct}%)
                        </span>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </>
        )}

        {/* ABA 2: HISTÓRICO DE ROTAS E ENTREGAS DO MOTORISTA */}
        {aba === 'HISTORICO' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* KPIs DO HISTÓRICO DO MOTORISTA */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              <div style={{ background: '#111c33', border: '1px solid #1e293b', borderRadius: 12, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10.5, color: '#94a3b8', fontWeight: 700 }}>ROTAS FEITAS</div>
                <div style={{ fontSize: 20, fontWeight: 900, color: '#38bdf8', marginTop: 2 }}>{resumoHistorico.totalRotas}</div>
              </div>
              <div style={{ background: '#111c33', border: '1px solid #1e293b', borderRadius: 12, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10.5, color: '#94a3b8', fontWeight: 700 }}>ENTREGUES</div>
                <div style={{ fontSize: 20, fontWeight: 900, color: '#4ade80', marginTop: 2 }}>
                  {resumoHistorico.totalEntregues}
                  {resumoHistorico.totalRecusas > 0 && (
                    <span style={{ fontSize: 12, color: '#fca5a5', marginLeft: 4 }}>({resumoHistorico.totalRecusas} rec.)</span>
                  )}
                </div>
              </div>
              <div style={{ background: '#111c33', border: '1px solid #1e293b', borderRadius: 12, padding: 12, textAlign: 'center' }}>
                <div style={{ fontSize: 10.5, color: '#94a3b8', fontWeight: 700 }}>TEMPO MÉDIO</div>
                <div style={{ fontSize: 18, fontWeight: 900, color: '#f8fafc', marginTop: 4 }}>
                  {formatarDuracaoMin(resumoHistorico.mediaMin)}
                </div>
              </div>
            </div>

            {rotasHistorico.length === 0 ? (
              <div
                style={{
                  background: '#111c33',
                  border: '1px solid #1e293b',
                  borderRadius: 14,
                  padding: 26,
                  textAlign: 'center',
                  color: '#94a3b8',
                  fontSize: 13,
                }}
              >
                Nenhuma rota finalizada ainda. Assim que você concluir uma viagem, o resumo completo (início, fim, tempo de percurso e comprovantes) ficará salvo aqui!
              </div>
            ) : (
              rotasHistorico.map((r) => {
                const key = r.id || r.qr_token
                const expandido = histExpandido === key
                const paradas = Array.isArray(r.paradas_resumo) ? r.paradas_resumo : []
                return (
                  <div
                    key={key}
                    style={{
                      background: '#111c33',
                      border: '1px solid rgba(34,197,94,0.35)',
                      borderRadius: 14,
                      padding: 14,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 9,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: 15, color: '#4ade80' }}>
                          {r.codigo} • {fmtData(r.data_embarque)}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc', marginTop: 1 }}>
                          {r.titulo || r.rota_nome || 'Roteiro Concluído'}
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 800,
                          padding: '3px 9px',
                          borderRadius: 99,
                          background: 'rgba(34,197,94,0.16)',
                          border: '1px solid #22c55e',
                          color: '#86efac',
                        }}
                      >
                        CONCLUÍDA
                      </span>
                    </div>

                    {/* MÉTRICAS DA VIAGEM: INÍCIO, FIM, DURAÇÃO, CARGA */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, 1fr)',
                        gap: 8,
                        background: '#0b1224',
                        border: '1px solid #1e293b',
                        borderRadius: 10,
                        padding: '9px 10px',
                        fontSize: 11.5,
                      }}
                    >
                      <div>
                        <div style={{ color: '#64748b', fontSize: 10, fontWeight: 700 }}>INÍCIO → FIM</div>
                        <div style={{ fontWeight: 800, color: '#e2e8f0', marginTop: 2 }}>
                          {fmtHora(r.iniciado_em)} → {fmtHora(r.concluido_em)}
                        </div>
                      </div>
                      <div>
                        <div style={{ color: '#64748b', fontSize: 10, fontWeight: 700 }}>PERCURSO</div>
                        <div style={{ fontWeight: 800, color: '#38bdf8', marginTop: 2 }}>
                          {formatarDuracaoMin(r.duracao_min)}
                        </div>
                      </div>
                      <div>
                        <div style={{ color: '#64748b', fontSize: 10, fontWeight: 700 }}>ENTREGAS</div>
                        <div style={{ fontWeight: 800, color: '#4ade80', marginTop: 2 }}>
                          {Number(r.entregues || 0)} ok
                          {Number(r.devolvidas || 0) > 0 && (
                            <span style={{ color: '#fca5a5' }}> • {r.devolvidas} rec.</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11.5, color: '#94a3b8' }}>
                      {r.motorista_nome && <span>Mot.: <strong style={{ color: '#e2e8f0' }}>{r.motorista_nome}</strong></span>}
                      {r.veiculo_placa && <span>Placa: <strong style={{ color: '#e2e8f0' }}>{r.veiculo_placa}</strong></span>}
                      {Number(r.total_caixas || 0) > 0 && (
                        <span>
                          <Package size={11} style={{ verticalAlign: 'middle' }} /> {r.total_caixas} cx • {Number(r.peso_total_kg || 0).toFixed(1).replace('.', ',')} kg
                        </span>
                      )}
                    </div>

                    {/* PARADAS DA VIAGEM EXPANSÍVEL */}
                    {paradas.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setHistExpandido(expandido ? null : key)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: '#60a5fa',
                            fontSize: 12,
                            fontWeight: 700,
                            padding: 0,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          {expandido ? 'Ocultar paradas' : `Ver ${paradas.length} parada(s) desta viagem`}
                          {expandido ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>

                        {expandido && (
                          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {paradas.map((p, idx) => {
                              const ok = p.status_entrega === 'ENTREGUE'
                              return (
                                <div
                                  key={`${p.pedido_id || idx}`}
                                  style={{
                                    background: '#0b1224',
                                    border: `1px solid ${ok ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.35)'}`,
                                    borderRadius: 9,
                                    padding: '8px 10px',
                                    fontSize: 12,
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 8,
                                  }}
                                >
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: 700, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 5 }}>
                                      {ok ? <CheckCircle2 size={13} color="#4ade80" /> : <XCircle size={13} color="#f87171" />}
                                      <span>#{p.ordem_parada} {p.cliente}</span>
                                    </div>
                                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                                      {ok
                                        ? `Recebedor: ${p.recebedor_nome || '—'}`
                                        : `Recusa: ${p.motivo_recusa || 'Registrada'}`}
                                    </div>
                                  </div>
                                  <span style={{ fontSize: 11, color: '#cbd5e1', fontFamily: 'var(--font-mono)', flexShrink: 0 }}>
                                    {fmtHora(p.concluido_at)}
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {r.qr_token && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        style={{ justifyContent: 'center', height: 38 }}
                        onClick={() => navigate(`/motorista/${encodeURIComponent(r.qr_token)}`)}
                      >
                        <ExternalLink size={14} /> Abrir Detalhes & Comprovantes
                      </button>
                    )}
                  </div>
                )
              })
            )}
          </div>
        )}

        {!autenticado && (
          <div style={{ textAlign: 'center', paddingTop: 6 }}>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate('/login')}>
              <Smartphone size={14} /> Entrar com usuário do sistema
            </button>
          </div>
        )}
      </div>

      <QrCameraModal
        open={cameraAberta}
        onClose={() => setCameraAberta(false)}
        onDetected={handleQrLidoCamera}
        titulo="Ler QR Code do Roteiro"
      />
    </div>
  )
}
