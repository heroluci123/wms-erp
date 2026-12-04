import React, { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Smartphone,
  Printer,
  ExternalLink,
  ShieldCheck,
  Database,
  PlayCircle,
  Wrench,
  ChevronDown,
  ChevronRight,
  RotateCcw,
} from 'lucide-react'
import { apiRequest, getApiBaseUrl, isApiEnabled } from '../lib/apiClient'
import { useAppStore } from '../store/appStore'
import { PrintDocumentModal } from '../components/shared/PrintDocumentModal'

const STORAGE_KEY_ROTEIROS = 'wmsphere_golive_checklist_v1'

const ROTEIROS_OPERACIONAIS = [
  {
    id: 'compras',
    titulo: '1. Fluxo Compras → Recebimento na Doca (REC) → Endereçamento em Lote',
    badge: 'Entrada & Custo',
    cor: '#38bdf8',
    resumo: 'Controla custo real de entrada, temperatura da carga, cadastro direto por EAN físico e armazenagem rápida.',
    passos: [
      { texto: 'Em Compras / Pedidos de Compra, crie o pedido (ou aprove via Cotação em Governança & Perdas) e importe o .TXT ou XML da NF-e se disponível.', rota: '/compras' },
      { texto: 'Em Recebimento (REC), selecione o pedido, informe a temperatura (°C) e receba via Pesagem Manual, Balança Serial, Bipagem .TXT ou Cadastro Direto (EAN Físico).', rota: '/recebimento' },
      { texto: 'Use o botão "Endereçar em Lote (REC → Câmara)" na própria tela de Recebimento ou no Histórico de Recebimentos para mover todas as caixas para a câmara fria de uma vez.', rota: '/recebimento' },
      { texto: 'Confira o saldo em Consulta Estoque & Endereço (por Produto/EAN ou Raio-X por Endereço).', rota: '/consulta-estoque' },
    ],
  },
  {
    id: 'producao',
    titulo: '2. Fluxo Indústria: Mapa de Produção → OP de Desossa → Retorno & Etiquetas',
    badge: 'Indústria / BOM',
    cor: '#f59e0b',
    resumo: 'Controla rendimento real, quebra de desossa, rateio de custo nos cortes e validade DIPOA.',
    passos: [
      { texto: 'Em Mapa de Produção, planeje o dia a partir dos pedidos ou programação semanal e libere a Ordem de Produção (OP).', rota: '/mapa-producao' },
      { texto: 'Em Produção (OPs), bipe as caixas de Matéria-Prima enviadas para a sala de desossa.', rota: '/producao' },
      { texto: 'No Retorno de Produção, pese os cortes produzidos, aplique a tara e imprima a etiqueta industrial 100×70mm com lote, SIF e validade.', rota: '/producao' },
      { texto: 'Finalize a OP para calcular automaticamente o Rendimento %, Quebra % e Custo Alocado por kg no Dossiê de Produção e em Governança & Perdas.', rota: '/relatorios' },
    ],
  },
  {
    id: 'atacado_logistica',
    titulo: '3. Fluxo Comercial & Logística: Pedido → Separação FEFO → Romaneio → Entrega',
    badge: 'Ponta a Ponta',
    cor: '#22c55e',
    resumo: 'Do pedido comercial até a assinatura do cliente no App do Motorista.',
    passos: [
      { texto: 'Crie um Pedido em Pedidos de Venda (ou pelo Força de Vendas no celular), escolhendo cliente, tabela de preço, forma de pagamento e itens.', rota: '/pedidos' },
      { texto: 'Libere o pedido para Separação e, quando aplicável, emita a NF-e e gere os títulos no Financeiro.', rota: '/fiscal' },
      { texto: 'Em Saída de Materiais, abra o pedido e bipe as caixas na câmara fria (a Trava FEFO impede caixas vencidas e alerta furos de fila).', rota: '/saida' },
      { texto: 'Conclua a Conferência de Expedição do romaneio (dupla checagem de peso e caixas).', rota: '/saida' },
      { texto: 'Em Roteirização / Embarques, monte a carga vinculando veículo, motorista e pedidos, registre temperatura do baú e gere o QR Code do motorista.', rota: '/roteirizacao' },
      { texto: 'No celular (App Motorista em /#/motorista), o motorista inicia a rota, registra foto do canhoto, assinatura digital e temperatura de entrega.', rota: '/motorista' },
    ],
  },
  {
    id: 'varejo_pdv',
    titulo: '4. Fluxo Loja / Varejo: Inter-Unidades → Açougue/Balança QR → Empório → PDV',
    badge: 'Varejo & Loja',
    cor: '#fb923c',
    resumo: 'Operação completa de balcão de carnes, empório/bebidas e frente de caixa integrada ao financeiro.',
    passos: [
      { texto: 'Em Inter-Unidades, transfira caixas de carne ou fardos de empório do CD para a Filial Loja.', rota: '/interunidades' },
      { texto: 'Na Filial Loja, em Açougue, receba a MP no balcão, pese os cortes e emita etiquetas QR de venda com validade e tara travadas.', rota: '/acougue' },
      { texto: 'Em Empório (Estoque), dê entrada em bebidas/mercearia (com conversão automática de fardo → unidade).', rota: '/emporio' },
      { texto: 'Em PDV Frente de Caixa, abra o turno, bipe etiquetas QR ou EAN-13, finalize a venda e feche o turno conferindo quebra de caixa.', rota: '/pdv' },
    ],
  },
  {
    id: 'governanca_bi',
    titulo: '5. Rotina Gerencial: Governança, Perdas, Inventário ABC & Central BI',
    badge: 'Auditoria & Lucro',
    cor: '#f43f5e',
    resumo: 'Blindagem diária contra desvios, vencimentos e margem corroída.',
    passos: [
      { texto: 'Diariamente (2× a 3×/dia): registrar Ronda de Temperatura das Câmaras e Balcões (SIF) em Governança & Perdas.', rota: '/governanca-perdas' },
      { texto: 'Diariamente: verificar Monitor FEFO & Promoção (itens vencendo em 3–7 dias) e Radar Antifraude.', rota: '/governanca-perdas' },
      { texto: 'Semanalmente: abrir Inventário Cíclico por Rua ou Curva A e conciliar eventuais divergências.', rota: '/inventario' },
      { texto: 'Semanalmente/Mensalmente: acompanhar DRE Gerencial e os relatórios da Central de Relatórios & BI.', rota: '/relatorios' },
    ],
  },
]

const CHECKLIST_HARDWARE = [
  {
    item: 'Etiquetas de Caixa / Açougue (100×70mm)',
    config: 'Impressora térmica Zebra / Elgin / Argox / Bematech • Papel 100×70mm • Margens: Nenhuma (0mm) • Escala: 100% • Cabeçalhos/rodapés do navegador desmarcados.',
  },
  {
    item: 'Cupom Não Fiscal PDV (80mm)',
    config: 'Impressora térmica 80mm (Epson TM-T20X / Elgin i8 / Bematech MP-4200) • Papel 80mm contínuo • Margens: Nenhuma.',
  },
  {
    item: 'Pedidos, Romaneios & Relatórios BI (A4)',
    config: 'Impressora A4 ou "Salvar como PDF" • Orientação Paisagem automática • Gráficos de fundo ativados.',
  },
  {
    item: 'Leitor de Código de Barras / QR Code',
    config: 'Leitor 2D USB ou Bluetooth em modo Teclado (HID) com sufixo Enter (CR) ativado — funciona direto nos campos de bipagem do Recebimento, Separação, Inventário e PDV.',
  },
  {
    item: 'Celular iPhone (iOS) — App Motorista & Coletor',
    config: 'Abrir a URL do WMSphere no Safari → botão Compartilhar (↑) → "Adicionar à Tela de Início". Abre em tela cheia como aplicativo nativo.',
  },
  {
    item: 'Celular Android — PWA Instalável',
    config: 'Abrir no Chrome → menu (⋮) → "Instalar aplicativo" / "Adicionar à tela inicial".',
  },
]

const TROUBLESHOOTING = [
  {
    problema: 'Primeira requisição após inatividade demora alguns segundos',
    solucao: 'No plano gratuito da hospedagem de API, o servidor hiberna após 15 minutos sem uso. A tela de login já faz pré-aquecimento automático; para resposta instantânea 24/7, utilize plano Starter dedicado.',
  },
  {
    problema: 'PWA no iPhone/Android não atualizou após uma melhoria',
    solucao: 'Feche o aplicativo completamente na barra de apps recentes e abra novamente (o Service Worker busca automaticamente a versão mais nova).',
  },
  {
    problema: 'Trava FEFO bloqueou a expedição de uma caixa',
    solucao: 'Comportamento intencional de prevenção de perdas: caixas vencidas têm bloqueio rígido. Para furo de fila (caixa válida porém mais nova que outra disponível), um supervisor precisa autorizar com PIN gerencial.',
  },
  {
    problema: 'Movimentar tudo que acabou de chegar na doca REC para a câmara fria',
    solucao: 'Use o botão "Endereçar em Lote (REC → Câmara)" direto em Recebimento ou Histórico de Recebimentos, ou digite REC / REC-XXXX na tela de Movimentação Interna.',
  },
]

export function ManualGoLive() {
  const navigate = useNavigate()
  const { toastSuccess, toastError } = useAppStore()
  const [aba, setAba] = useState('DIAGNOSTICO')
  const [statusData, setStatusData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [imprimindoManual, setImprimindoManual] = useState(false)
  const [abertos, setAbertos] = useState({ compras: true, atacado_logistica: true })
  const [concluidos, setConcluidos] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_ROTEIROS) || '{}')
    } catch {
      return {}
    }
  })

  const carregarDiagnostico = useCallback(async () => {
    if (!isApiEnabled()) return
    setLoading(true)
    try {
      const res = await apiRequest('/api/system/golive-status')
      setStatusData(res)
    } catch (err) {
      toastError('Falha ao consultar diagnóstico', err.message)
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    carregarDiagnostico()
  }, [carregarDiagnostico])

  const togglePasso = (roteiroId, idx) => {
    const k = `${roteiroId}:${idx}`
    setConcluidos((prev) => {
      const next = { ...prev, [k]: !prev[k] }
      try {
        localStorage.setItem(STORAGE_KEY_ROTEIROS, JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

  const limparChecklist = () => {
    setConcluidos({})
    try {
      localStorage.removeItem(STORAGE_KEY_ROTEIROS)
    } catch {
      // ignore
    }
    toastSuccess('Checklist reiniciado', 'Todos os passos dos roteiros foram desmarcados.')
  }

  const totalPassos = ROTEIROS_OPERACIONAIS.reduce((s, r) => s + r.passos.length, 0)
  const totalMarcados = ROTEIROS_OPERACIONAIS.reduce(
    (s, r) => s + r.passos.filter((_, idx) => Boolean(concluidos[`${r.id}:${idx}`])).length,
    0,
  )

  const apiUrlAtual = getApiBaseUrl() || '(não configurada)'

  const renderBadgeStatus = (st) => {
    if (st === 'OK') {
      return (
        <span className="badge badge--success" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <CheckCircle2 size={12} /> Pronto
        </span>
      )
    }
    if (st === 'ALERTA') {
      return (
        <span className="badge badge--warning" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <AlertTriangle size={12} /> Atenção
        </span>
      )
    }
    return (
      <span className="badge badge--danger" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <XCircle size={12} /> Pendente
      </span>
    )
  }

  return (
    <div className="fade-in" style={{ maxWidth: 1360, margin: '0 auto', paddingBottom: 32 }}>
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div>
          <h1 className="page-header__title flex items-center gap-10">
            <BookOpen className="text-primary" size={24} /> Diagnóstico do Sistema &amp; Ajuda
          </h1>
          <p className="page-header__subtitle">
            Saúde do ambiente ao vivo, roteiros operacionais de treinamento por setor e configuração de impressoras, coletores e celular
          </p>
        </div>

        <div className="flex gap-8 flex-wrap no-print">
          <button type="button" className="btn btn--secondary" onClick={carregarDiagnostico} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> Atualizar Diagnóstico
          </button>
          <button type="button" className="btn btn--primary" onClick={() => setImprimindoManual(true)}>
            <Printer size={15} /> Imprimir / Salvar PDF
          </button>
        </div>
      </div>

      {/* ABAS */}
      <div
        className="card no-print"
        style={{
          padding: 8,
          marginBottom: 16,
          display: 'flex',
          gap: 8,
          flexWrap: 'wrap',
          background: 'var(--bg-2)',
        }}
      >
        {[
          { id: 'DIAGNOSTICO', label: '1. Diagnóstico do Sistema (Ao Vivo)', icon: ShieldCheck },
          { id: 'ROTEIROS', label: `2. Roteiros de Treinamento (${totalMarcados}/${totalPassos})`, icon: PlayCircle },
          { id: 'HARDWARE', label: '3. Impressoras, Coletores & Celular (PWA)', icon: Wrench },
        ].map((t) => {
          const Icon = t.icon
          const ativo = aba === t.id
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setAba(t.id)}
              className={`btn btn--sm ${ativo ? 'btn--primary' : 'btn--ghost'}`}
              style={{ flex: '1 1 220px', justifyContent: 'center' }}
            >
              <Icon size={15} /> {t.label}
            </button>
          )
        })}
      </div>

      {/* ABA 1: DIAGNÓSTICO AO VIVO */}
      {aba === 'DIAGNOSTICO' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <div className="card" style={{ padding: 16, borderLeft: '4px solid #22c55e' }}>
              <div className="text-xs text-muted uppercase">Score de Saúde do Sistema</div>
              <div className="font-mono font-bold" style={{ fontSize: 28, color: '#4ade80', marginTop: 4 }}>
                {statusData ? `${statusData.score_prontidao_pct}%` : '—'}
              </div>
              <div className="text-xs text-muted" style={{ marginTop: 4 }}>
                {statusData
                  ? `${statusData.resumo_checks.ok} prontos • ${statusData.resumo_checks.alertas} alertas • ${statusData.resumo_checks.pendentes} pendentes`
                  : 'Verificando ambiente...'}
              </div>
            </div>

            <div className="card" style={{ padding: 16, borderLeft: '4px solid #38bdf8' }}>
              <div className="text-xs text-muted uppercase">API &amp; Banco de Dados</div>
              <div className="font-mono font-bold text-sm" style={{ marginTop: 6, color: '#38bdf8' }}>
                {statusData?.ambiente?.driver === 'pg' ? 'PostgreSQL Nuvem (Produção)' : 'PostgreSQL Local'}
              </div>
              <div className="text-xs text-muted truncate" style={{ marginTop: 4 }} title={apiUrlAtual}>
                Endpoint: {apiUrlAtual}
              </div>
            </div>

            <div className="card" style={{ padding: 16, borderLeft: '4px solid #f59e0b' }}>
              <div className="text-xs text-muted uppercase">Pulso Operacional</div>
              <div className="font-mono font-bold text-sm" style={{ marginTop: 6 }}>
                {statusData?.pulso_operacional?.caixas_em_estoque ?? 0} caixas ativas
              </div>
              <div className="text-xs text-muted" style={{ marginTop: 4 }}>
                {statusData?.pulso_operacional?.ops_abertas ?? 0} OP(s) abertas • {statusData?.pulso_operacional?.pedidos_abertos ?? 0} pedido(s) em curso
              </div>
            </div>

            <div className="card" style={{ padding: 16, borderLeft: '4px solid #a78bfa' }}>
              <div className="text-xs text-muted uppercase">Controle Térmico SIF (24h)</div>
              <div className="font-mono font-bold text-sm" style={{ marginTop: 6 }}>
                {statusData?.pulso_operacional?.rondas_temperatura_24h ?? 0} leitura(s)
              </div>
              <div className="text-xs text-muted" style={{ marginTop: 4 }}>
                Ambiente: {statusData?.ambiente?.node_env || 'production'}
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="p-16 border-b border-border flex items-center justify-between flex-wrap gap-8" style={{ background: 'var(--bg-2)' }}>
              <div>
                <div className="font-bold text-sm flex items-center gap-8">
                  <Database size={16} className="text-primary" /> Checklist Automático de Saúde &amp; Cadastros
                </div>
                <div className="text-xs text-muted" style={{ marginTop: 2 }}>
                  Verificação em tempo real da infraestrutura, segurança e cadastros mestres do ambiente atual.
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {(statusData?.checks || []).map((c) => (
                <div
                  key={c.id}
                  style={{
                    padding: '13px 18px',
                    borderBottom: '1px solid var(--border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ flex: '1 1 360px' }}>
                    <div className="flex items-center gap-8 flex-wrap">
                      {renderBadgeStatus(c.status)}
                      <span className="badge badge--neutral" style={{ fontSize: 10 }}>{c.categoria}</span>
                      <span className="font-bold text-sm">{c.titulo}</span>
                    </div>
                    <div className="text-xs text-muted" style={{ marginTop: 4 }}>
                      {c.detalhe}
                    </div>
                  </div>
                  {c.rota && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm no-print"
                      onClick={() => navigate(c.rota)}
                    >
                      Abrir tela <ExternalLink size={13} />
                    </button>
                  )}
                </div>
              ))}
              {!loading && (!statusData || (statusData.checks || []).length === 0) && (
                <div className="p-24 text-center text-muted text-sm">
                  Clique em &quot;Atualizar Diagnóstico&quot; para consultar a API.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ABA 2: ROTEIROS OPERACIONAIS */}
      {aba === 'ROTEIROS' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card p-14 flex items-center justify-between flex-wrap gap-10" style={{ background: 'var(--bg-2)' }}>
            <div>
              <div className="font-bold text-sm">
                Progresso dos Roteiros de Treinamento: {totalMarcados} de {totalPassos} passos concluídos
              </div>
              <div className="text-xs text-muted">
                Marque os itens conforme treina a equipe. O progresso fica salvo neste navegador.
              </div>
            </div>
            <div className="flex gap-8 no-print">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  const todos = {}
                  ROTEIROS_OPERACIONAIS.forEach((r) => { todos[r.id] = true })
                  setAbertos(todos)
                }}
              >
                Expandir Todos
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={limparChecklist}>
                <RotateCcw size={13} /> Zerar Marcações
              </button>
            </div>
          </div>

          {ROTEIROS_OPERACIONAIS.map((rot) => {
            const aberto = Boolean(abertos[rot.id])
            const feitosRot = rot.passos.filter((_, i) => Boolean(concluidos[`${rot.id}:${i}`])).length
            return (
              <div key={rot.id} className="card" style={{ padding: 0, overflow: 'hidden', borderLeft: `4px solid ${rot.cor}` }}>
                <div
                  onClick={() => setAbertos((prev) => ({ ...prev, [rot.id]: !prev[rot.id] }))}
                  style={{
                    padding: '14px 18px',
                    cursor: 'pointer',
                    background: 'var(--bg-2)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div className="flex items-center gap-10">
                    {aberto ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    <div>
                      <div className="font-bold text-sm">{rot.titulo}</div>
                      <div className="text-xs text-muted" style={{ marginTop: 2 }}>{rot.resumo}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-8">
                    <span className="badge badge--neutral">{rot.badge}</span>
                    <span className={`badge ${feitosRot === rot.passos.length ? 'badge--success' : 'badge--info'}`}>
                      {feitosRot}/{rot.passos.length}
                    </span>
                  </div>
                </div>

                {aberto && (
                  <div style={{ padding: '10px 18px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {rot.passos.map((p, idx) => {
                      const marcado = Boolean(concluidos[`${rot.id}:${idx}`])
                      return (
                        <div
                          key={idx}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 12,
                            padding: '9px 12px',
                            borderRadius: 8,
                            background: marcado ? 'rgba(34,197,94,0.08)' : 'var(--bg-1)',
                            border: `1px solid ${marcado ? 'rgba(34,197,94,0.35)' : 'var(--border)'}`,
                          }}
                        >
                          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', flex: 1 }}>
                            <input
                              type="checkbox"
                              checked={marcado}
                              onChange={() => togglePasso(rot.id, idx)}
                              style={{ marginTop: 3 }}
                            />
                            <span
                              className="text-sm"
                              style={{
                                lineHeight: 1.5,
                                textDecoration: marcado ? 'line-through' : 'none',
                                color: marcado ? 'var(--text-muted)' : 'var(--text-primary)',
                              }}
                            >
                              <strong className="font-mono" style={{ marginRight: 6 }}>{idx + 1}.</strong>
                              {p.texto}
                            </span>
                          </label>
                          {p.rota && (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm no-print"
                              style={{ flexShrink: 0 }}
                              onClick={() => navigate(p.rota)}
                            >
                              Ir <ExternalLink size={12} />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* ABA 3: IMPRESSORAS, EQUIPAMENTOS, PWA & SUPORTE */}
      {aba === 'HARDWARE' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card" style={{ padding: 18 }}>
            <h3 className="font-bold text-base flex items-center gap-8" style={{ marginTop: 0, marginBottom: 10 }}>
              <Smartphone size={18} className="text-success" /> Como Instalar no iPhone (iOS) e Android (PWA)
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
              <div style={{ padding: 14, borderRadius: 10, background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.3)' }}>
                <div className="font-bold text-sm" style={{ color: '#4ade80' }}>iPhone / iPad (Safari)</div>
                <ol className="text-xs" style={{ marginTop: 8, paddingLeft: 18, lineHeight: 1.7, color: 'var(--text-secondary)' }}>
                  <li>Abra o WMSphere no <strong>Safari</strong>.</li>
                  <li>Para instalar direto no App Motorista, abra <code>/#/motorista</code> (ou <code>/#/forca-vendas</code>).</li>
                  <li>Toque em <strong>Compartilhar</strong> (↑) → <strong>&quot;Adicionar à Tela de Início&quot;</strong> → <strong>Adicionar</strong>.</li>
                </ol>
              </div>
              <div style={{ padding: 14, borderRadius: 10, background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.3)' }}>
                <div className="font-bold text-sm" style={{ color: '#38bdf8' }}>Android (Chrome)</div>
                <ol className="text-xs" style={{ marginTop: 8, paddingLeft: 18, lineHeight: 1.7, color: 'var(--text-secondary)' }}>
                  <li>Abra o WMSphere no <strong>Google Chrome</strong>.</li>
                  <li>Toque em <strong>&quot;Instalar aplicativo&quot;</strong> (ou menu <strong>⋮</strong> → <em>Adicionar à tela inicial</em>).</li>
                </ol>
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="p-16 border-b border-border" style={{ background: 'var(--bg-2)' }}>
              <div className="font-bold text-sm flex items-center gap-8">
                <Printer size={16} className="text-primary" /> Padrão de Impressoras, Coletores &amp; Dispositivos Móveis
              </div>
            </div>
            <div className="table-wrap" style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '32%' }}>Equipamento / Dispositivo</th>
                    <th>Configuração Recomendada em Produção</th>
                  </tr>
                </thead>
                <tbody>
                  {CHECKLIST_HARDWARE.map((h, i) => (
                    <tr key={i}>
                      <td className="font-bold text-sm">{h.item}</td>
                      <td className="text-sm text-secondary" style={{ lineHeight: 1.55 }}>{h.config}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="p-16 border-b border-border" style={{ background: 'var(--bg-2)' }}>
              <div className="font-bold text-sm flex items-center gap-8">
                <Wrench size={16} className="text-warning" /> Solução Rápida de Problemas
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {TROUBLESHOOTING.map((t, idx) => (
                <div key={idx} style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)' }}>
                  <div className="font-bold text-sm" style={{ color: '#fbbf24' }}>
                    {t.problema}
                  </div>
                  <div className="text-sm text-secondary" style={{ marginTop: 4, lineHeight: 1.55 }}>
                    {t.solucao}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {imprimindoManual && (
        <PrintDocumentModal
          title="Manual de Operação & Diagnóstico — WMSphere ERP"
          orientation="landscape"
          onClose={() => setImprimindoManual(false)}
        >
          <div className="wms-print-header">
            <div>
              <div className="wms-print-brand">WMSphere ERP — Manual Operacional &amp; Diagnóstico</div>
              <div className="wms-print-brand-sub">Saúde do Sistema, Roteiros por Setor e Padrão de Equipamentos</div>
            </div>
            <div className="wms-print-doc-title">
              SAÚDE: {statusData ? `${statusData.score_prontidao_pct}%` : '—'}
            </div>
          </div>

          {statusData?.checks?.length > 0 && (
            <>
              <div className="wms-print-section-title">1. Diagnóstico do Ambiente</div>
              <table className="wms-print-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Categoria</th>
                    <th>Item Verificado</th>
                    <th>Detalhe Atual</th>
                  </tr>
                </thead>
                <tbody>
                  {statusData.checks.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontWeight: 800 }}>{c.status}</td>
                      <td>{c.categoria}</td>
                      <td style={{ fontWeight: 700 }}>{c.titulo}</td>
                      <td>{c.detalhe}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          <div className="wms-print-section-title">2. Roteiros Operacionais Ponta a Ponta</div>
          {ROTEIROS_OPERACIONAIS.map((rot) => (
            <div key={rot.id} style={{ marginBottom: 10 }}>
              <div style={{ fontWeight: 800, fontSize: 11, marginBottom: 4 }}>{rot.titulo}</div>
              <table className="wms-print-table">
                <tbody>
                  {rot.passos.map((p, idx) => (
                    <tr key={idx}>
                      <td className="wms-print-mono" style={{ width: 34, textAlign: 'center' }}>
                        {concluidos[`${rot.id}:${idx}`] ? '[X]' : '[ ]'}
                      </td>
                      <td>
                        <strong>{idx + 1}.</strong> {p.texto}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

          <div className="wms-print-section-title">3. Padrão de Impressoras &amp; Dispositivos</div>
          <table className="wms-print-table">
            <thead>
              <tr>
                <th>Equipamento</th>
                <th>Configuração Recomendada</th>
              </tr>
            </thead>
            <tbody>
              {CHECKLIST_HARDWARE.map((h, i) => (
                <tr key={i}>
                  <td style={{ fontWeight: 700 }}>{h.item}</td>
                  <td>{h.config}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="wms-print-footer">
            <span>WMSphere ERP — Manual Operacional</span>
            <span>Emitido em {new Date().toLocaleString('pt-BR')}</span>
          </div>
        </PrintDocumentModal>
      )}
    </div>
  )
}
