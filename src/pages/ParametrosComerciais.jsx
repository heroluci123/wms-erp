import React, { useState, useEffect, useCallback } from 'react'
import { Settings2, CreditCard, Landmark, FileSpreadsheet, Layers, Shield, Plus, Trash2, Calculator, Tag, Thermometer, CheckCircle2, Truck } from 'lucide-react'
import { useAppStore } from '../store/appStore'
import { isApiEnabled } from '../lib/apiClient'
import { cadastrosQueries } from '../queries/cadastros'
import { comprasQueries } from '../queries/compras'
import { ApiModeRequiredBanner } from '../components/shared/ApiModeRequiredBanner'

export function ParametrosComerciais() {
  const { toastSuccess, toastError } = useAppStore()
  const [aba, setAba] = useState('pagamentos')
  const [aux, setAux] = useState({
    formasPagamento: [],
    locaisCobranca: [],
    centrosCusto: [],
    naturezasOperacao: [],
    matrizTributaria: [],
    marchantes: [],
  })
  const [loading, setLoading] = useState(true)

  // Forms
  const [fpForm, setFpForm] = useState({ codigo: '', descricao: '', diasTexto: '14, 21', pagamento_na_entrega: false })
  const [bancoForm, setBancoForm] = useState({ codigo: '', nome: '' })
  const [ccForm, setCcForm] = useState({ codigo: '', descricao: '' })
  const [marcForm, setMarcForm] = useState({ codigo: '', nome: '', is_padrao: false })
  const [natForm, setNatForm] = useState({
    tipo_movimento: 'SAIDA',
    finalidade: 'REVENDA',
    descricao: '',
    cfop_estadual: '5102',
    cfop_interestadual: '6102',
    codigo_sub_operacao: '01',
  })
  const [tribForm, setTribForm] = useState({
    ncm: '',
    uf_origem: 'SP',
    uf_destino: 'SP',
    regime_tributario: 'SIMPLES',
    cst_csosn: '',
    aliq_icms: 0,
    reducao_base_icms_pct: 0,
    aliq_icms_st: 0,
    validado_por_contador: '',
  })

  // Simulador CFOP
  const [simUf, setSimUf] = useState('SP')
  const [simTipo, setSimTipo] = useState('SAIDA')
  const [simResultado, setSimResultado] = useState(null)

  // Parâmetros Recebimento, Doca, Empório & Expedição Fiscal + Trava Comercial/Margem
  const [recCfg, setRecCfg] = useState({
    trava_recebimento_sem_pc: true,
    exigir_temperatura_recebimento: false,
    exigir_nf_para_expedir: false,
    permitir_carga_inicial_emporio: true,
    tolerancia_recebimento_pct: 3,
    trava_margem_ativa: false,
    trava_credito_ativa: false,
    margem_minima_padrao_pct: 12,
    desconto_max_vendedor_pct: 5,
    dias_tolerancia_inadimplencia: 3,
    bloquear_venda_abaixo_custo: true,
    rastreio_motorista_ativo: true,
    motorista_foto_canhoto: 'OBRIGATORIO',
    motorista_assinatura_dedo: 'DESATIVADO',
    motorista_foto_recusa_obrigatoria: true,
    motorista_checklist_saida_obrigatorio: true,
    motorista_rastreio_gps_tempo_real: true,
  })
  const [salvandoRecCfg, setSalvandoRecCfg] = useState(false)

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      const [data, modCfg] = await Promise.all([
        cadastrosQueries.listarAuxiliares(),
        isApiEnabled() ? comprasQueries.obterConfigModulos().catch(() => null) : Promise.resolve(null),
      ])
      setAux(data || { formasPagamento: [], locaisCobranca: [], centrosCusto: [], naturezasOperacao: [], matrizTributaria: [] })
      if (modCfg) {
        setRecCfg({
          trava_recebimento_sem_pc: Boolean(modCfg.trava_recebimento_sem_pc),
          exigir_temperatura_recebimento: Boolean(modCfg.exigir_temperatura_recebimento),
          exigir_nf_para_expedir: Boolean(modCfg.exigir_nf_para_expedir),
          permitir_carga_inicial_emporio: modCfg.permitir_carga_inicial_emporio !== false,
          tolerancia_recebimento_pct:
            modCfg.tolerancia_recebimento_pct != null ? Number(modCfg.tolerancia_recebimento_pct) : 3,
          trava_margem_ativa: Boolean(modCfg.trava_margem_ativa),
          trava_credito_ativa: Boolean(modCfg.trava_credito_ativa),
          margem_minima_padrao_pct:
            modCfg.margem_minima_padrao_pct != null ? Number(modCfg.margem_minima_padrao_pct) : 12,
          desconto_max_vendedor_pct:
            modCfg.desconto_max_vendedor_pct != null ? Number(modCfg.desconto_max_vendedor_pct) : 5,
          dias_tolerancia_inadimplencia:
            modCfg.dias_tolerancia_inadimplencia != null ? Number(modCfg.dias_tolerancia_inadimplencia) : 3,
          bloquear_venda_abaixo_custo: modCfg.bloquear_venda_abaixo_custo !== false,
          rastreio_motorista_ativo: modCfg.rastreio_motorista_ativo !== false,
          motorista_foto_canhoto: modCfg.motorista_foto_canhoto || 'OBRIGATORIO',
          motorista_assinatura_dedo: modCfg.motorista_assinatura_dedo || 'DESATIVADO',
          motorista_foto_recusa_obrigatoria: modCfg.motorista_foto_recusa_obrigatoria !== false,
          motorista_checklist_saida_obrigatorio: modCfg.motorista_checklist_saida_obrigatorio !== false,
          motorista_rastreio_gps_tempo_real: modCfg.motorista_rastreio_gps_tempo_real !== false,
        })
      }
    } catch (err) {
      toastError('Erro', err.message)
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    carregar()
  }, [carregar])

  const simularCfop = async (uf, tipo) => {
    try {
      const res = await cadastrosQueries.sugerirCfop({ uf_parceiro: uf, tipo_movimento: tipo })
      setSimResultado(res)
    } catch { /* ignore */ }
  }

  useEffect(() => {
    if (aba === 'naturezas' && isApiEnabled()) simularCfop(simUf, simTipo)
  }, [aba, simUf, simTipo])

  const executar = async (fn, tituloSucesso, descSucesso, onReset) => {
    try {
      await fn()
      if (tituloSucesso) toastSuccess(tituloSucesso, descSucesso)
      if (onReset) onReset()
      await carregar()
    } catch (err) {
      toastError('Erro', err.message)
    }
  }

  // Simulador instantaneo de parcelas (0ms)
  const previewParcelas = (() => {
    const dias = fpForm.diasTexto
      .split(/[,/;\s]+/)
      .map((x) => parseInt(x.trim(), 10))
      .filter((n) => Number.isFinite(n) && n >= 0)
    const lista = dias.length > 0 ? dias : [0]
    const hoje = new Date()
    return lista.map((d, i) => {
      const dt = new Date(hoje.getTime() + d * 86400000)
      return `Parcela ${i + 1} (${d}d): ${dt.toLocaleDateString('pt-BR')}`
    })
  })()

  return (
    <div className="fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-header__title flex items-center gap-12">
            <Settings2 className="text-primary" size={26} /> Parâmetros Comerciais &amp; Fiscais
          </h1>
          <p className="page-header__subtitle">
            Condições de pagamento com simulação instantânea, bancos de cobrança, centros de custo, CFOP automático por UF, matriz tributária e trava fiscal de expedição
          </p>
        </div>
      </div>

      <ApiModeRequiredBanner modulo="Parâmetros Comerciais e Fiscais" />

      <div className="flex gap-8 flex-wrap mb-16">
        {[
          { id: 'pagamentos', label: 'Formas de Pagamento', icon: CreditCard },
          { id: 'bancos', label: 'Locais Cobrança / Bancos', icon: Landmark },
          { id: 'naturezas', label: 'Naturezas & CFOP', icon: FileSpreadsheet },
          { id: 'centros', label: 'Centros de Custo', icon: Layers },
          { id: 'marchantes', label: 'Marchantes', icon: Tag },
          { id: 'matriz', label: 'Matriz Tributária (Contador)', icon: Shield },
          { id: 'comercial', label: 'Trava Comercial & Margem', icon: Calculator },
          { id: 'recebimento', label: 'Doca, Temperatura & Trava Fiscal', icon: Thermometer },
          { id: 'motorista', label: 'Logística & App Motorista', icon: Truck },
        ].map((t) => {
          const Icon = t.icon
          return (
            <button key={t.id} className={`btn ${aba === t.id ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setAba(t.id)}>
              <Icon size={15} /> {t.label}
            </button>
          )
        })}
      </div>

      {loading ? (
        <div className="card p-24 text-center text-muted">Carregando parâmetros...</div>
      ) : (
        <>
          {aba === 'pagamentos' && (
            <div className="grid-responsive">
              <div className="card">
                <h3 className="text-base font-bold mb-12">Nova Condição de Pagamento</h3>
                <form
                  className="flex flex-col gap-12"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const dias_parcelas = fpForm.diasTexto
                      .split(/[,/;\s]+/)
                      .map((x) => parseInt(x.trim(), 10))
                      .filter((n) => Number.isFinite(n) && n >= 0)
                    executar(
                      () =>
                        cadastrosQueries.salvarFormaPagamento({
                          codigo: fpForm.codigo,
                          descricao: fpForm.descricao,
                          dias_parcelas: dias_parcelas.length > 0 ? dias_parcelas : [0],
                          pagamento_na_entrega: fpForm.pagamento_na_entrega ? 1 : 0,
                        }),
                      'Salvo',
                      'Condição de pagamento cadastrada.',
                      () => setFpForm({ codigo: '', descricao: '', diasTexto: '14, 21', pagamento_na_entrega: false })
                    )
                  }}
                >
                  <div className="form-grid form-grid--2">
                    <div>
                      <label className="form-label">Código *</label>
                      <input className="form-input" required value={fpForm.codigo} onChange={(e) => setFpForm({ ...fpForm, codigo: e.target.value })} placeholder="Ex: 155" />
                    </div>
                    <div>
                      <label className="form-label">Descrição *</label>
                      <input className="form-input" required value={fpForm.descricao} onChange={(e) => setFpForm({ ...fpForm, descricao: e.target.value.toUpperCase() })} placeholder="Ex: 14/21 DIAS" />
                    </div>
                  </div>
                  <div>
                    <label className="form-label">Dias das Parcelas (separados por vírgula ou barra)</label>
                    <input className="form-input" value={fpForm.diasTexto} onChange={(e) => setFpForm({ ...fpForm, diasTexto: e.target.value })} placeholder="Ex: 14, 21 ou 7, 14, 21" />
                    <div className="text-xs text-muted mt-4">Simulação de Parcelas: {previewParcelas.join(' | ')}</div>
                  </div>
                  <label className="flex items-center gap-8 cursor-pointer text-sm">
                    <input type="checkbox" checked={fpForm.pagamento_na_entrega} onChange={(e) => setFpForm({ ...fpForm, pagamento_na_entrega: e.target.checked })} />
                    Exige confirmação de pagamento na entrega (motorista / PIX)
                  </label>
                  <button type="submit" className="btn btn--primary" disabled={!isApiEnabled()}>
                    <Plus size={16} /> Adicionar Condição
                  </button>
                </form>
              </div>

              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Descrição</th>
                      <th>Prazos (dias)</th>
                      <th>Entrega</th>
                      <th style={{ textAlign: 'right' }}>Excluir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aux.formasPagamento.map((fp) => (
                      <tr key={fp.id}>
                        <td className="td-mono">{fp.codigo}</td>
                        <td className="font-bold">{fp.descricao}</td>
                        <td className="td-mono">{Array.isArray(fp.dias_parcelas) ? fp.dias_parcelas.join(' / ') : '-'}</td>
                        <td>{Number(fp.pagamento_na_entrega) === 1 ? <span className="badge badge--warning">Na Entrega</span> : 'Faturado'}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            className="btn btn--ghost btn--icon text-danger"
                            disabled={!isApiEnabled()}
                            onClick={() => executar(() => cadastrosQueries.excluirFormaPagamento(fp.id), 'Excluído', 'Forma de pagamento removida.')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {aba === 'bancos' && (
            <div className="grid-responsive">
              <div className="card">
                <h3 className="text-base font-bold mb-12">Novo Local de Cobrança / Banco</h3>
                <form
                  className="flex flex-col gap-12"
                  onSubmit={(e) => {
                    e.preventDefault()
                    executar(
                      () => cadastrosQueries.salvarLocalCobranca(bancoForm),
                      'Salvo',
                      'Local de cobrança adicionado.',
                      () => setBancoForm({ codigo: '', nome: '' })
                    )
                  }}
                >
                  <div>
                    <label className="form-label">Código *</label>
                    <input className="form-input" required value={bancoForm.codigo} onChange={(e) => setBancoForm({ ...bancoForm, codigo: e.target.value })} placeholder="Ex: 2" />
                  </div>
                  <div>
                    <label className="form-label">Nome do Banco / Local *</label>
                    <input className="form-input" required value={bancoForm.nome} onChange={(e) => setBancoForm({ ...bancoForm, nome: e.target.value.toUpperCase() })} placeholder="Ex: BANCO DO BRASIL" />
                  </div>
                  <button type="submit" className="btn btn--primary" disabled={!isApiEnabled()}>
                    <Plus size={16} /> Adicionar Banco
                  </button>
                </form>
              </div>
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Nome</th>
                      <th style={{ textAlign: 'right' }}>Excluir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aux.locaisCobranca.map((b) => (
                      <tr key={b.id}>
                        <td className="td-mono">{b.codigo}</td>
                        <td className="font-bold">{b.nome}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            className="btn btn--ghost btn--icon text-danger"
                            disabled={!isApiEnabled()}
                            onClick={() => executar(() => cadastrosQueries.excluirLocalCobranca(b.id), 'Excluído', 'Local de cobrança removido.')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {aba === 'naturezas' && (
            <div className="flex flex-col gap-16">
              <div className="card flex items-center justify-between flex-wrap gap-12" style={{ background: 'var(--bg-2)' }}>
                <div className="flex items-center gap-8">
                  <Calculator size={18} className="text-primary" />
                  <span className="font-bold text-sm">Teste Automático de CFOP pela UF da Filial Ativa:</span>
                </div>
                <div className="flex items-center gap-8 flex-wrap">
                  <select className="form-input" style={{ width: 150 }} value={simTipo} onChange={(e) => setSimTipo(e.target.value)}>
                    <option value="SAIDA">Venda / Saída</option>
                    <option value="ENTRADA">Compra / Entrada</option>
                    <option value="INDUSTRIALIZACAO">Remessa Ind.</option>
                  </select>
                  <input className="form-input" style={{ width: 80 }} maxLength={2} value={simUf} onChange={(e) => setSimUf(e.target.value.toUpperCase())} placeholder="UF" />
                  {simResultado && (
                    <span className="badge badge--success">
                      Filial {simResultado.uf_filial} → {simResultado.uf_parceiro} ({simResultado.dentro_estado ? 'Dentro UF' : 'Fora UF'}): CFOP{' '}
                      <strong>{simResultado.cfop} {simResultado.codigo_sub_operacao}</strong>
                    </span>
                  )}
                </div>
              </div>

              <div className="grid-responsive">
                <div className="card">
                  <h3 className="text-base font-bold mb-12">Nova Natureza de Operação</h3>
                  <form
                    className="flex flex-col gap-12"
                    onSubmit={(e) => {
                      e.preventDefault()
                      executar(
                        () => cadastrosQueries.salvarNaturezaOperacao(natForm),
                        'Salvo',
                        'Natureza de operação cadastrada.',
                        () => setNatForm({ tipo_movimento: 'SAIDA', finalidade: 'REVENDA', descricao: '', cfop_estadual: '5102', cfop_interestadual: '6102', codigo_sub_operacao: '01' })
                      )
                    }}
                  >
                    <div className="form-grid form-grid--2">
                      <div>
                        <label className="form-label">Movimento</label>
                        <select className="form-input" value={natForm.tipo_movimento} onChange={(e) => setNatForm({ ...natForm, tipo_movimento: e.target.value })}>
                          <option value="SAIDA">Saída / Venda</option>
                          <option value="ENTRADA">Entrada / Compra</option>
                          <option value="INDUSTRIALIZACAO">Industrialização</option>
                        </select>
                      </div>
                      <div>
                        <label className="form-label">Finalidade</label>
                        <input className="form-input" value={natForm.finalidade} onChange={(e) => setNatForm({ ...natForm, finalidade: e.target.value.toUpperCase() })} />
                      </div>
                    </div>
                    <div>
                      <label className="form-label">Descrição *</label>
                      <input className="form-input" required value={natForm.descricao} onChange={(e) => setNatForm({ ...natForm, descricao: e.target.value.toUpperCase() })} placeholder="Ex: VENDA DE MERCADORIA ADQUIRIDA" />
                    </div>
                    <div className="form-grid form-grid--3">
                      <div>
                        <label className="form-label">CFOP Dentro UF</label>
                        <input className="form-input" required value={natForm.cfop_estadual} onChange={(e) => setNatForm({ ...natForm, cfop_estadual: e.target.value })} />
                      </div>
                      <div>
                        <label className="form-label">CFOP Fora UF</label>
                        <input className="form-input" required value={natForm.cfop_interestadual} onChange={(e) => setNatForm({ ...natForm, cfop_interestadual: e.target.value })} />
                      </div>
                      <div>
                        <label className="form-label">Sub-Op.</label>
                        <input className="form-input" value={natForm.codigo_sub_operacao} onChange={(e) => setNatForm({ ...natForm, codigo_sub_operacao: e.target.value })} />
                      </div>
                    </div>
                    <button type="submit" className="btn btn--primary" disabled={!isApiEnabled()}>
                      <Plus size={16} /> Adicionar Natureza
                    </button>
                  </form>
                </div>

                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        <th>Tipo / Finalidade</th>
                        <th>Descrição</th>
                        <th>Dentro UF</th>
                        <th>Fora UF</th>
                        <th style={{ textAlign: 'right' }}>Excluir</th>
                      </tr>
                    </thead>
                    <tbody>
                      {aux.naturezasOperacao.map((n) => (
                        <tr key={n.id}>
                          <td>
                            <span className="badge badge--ghost">{n.tipo_movimento}</span>
                            <div className="td-muted">{n.finalidade}</div>
                          </td>
                          <td className="font-bold">{n.descricao}</td>
                          <td className="td-mono">{n.cfop_estadual} {n.codigo_sub_operacao}</td>
                          <td className="td-mono">{n.cfop_interestadual} {n.codigo_sub_operacao}</td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              className="btn btn--ghost btn--icon text-danger"
                              disabled={!isApiEnabled()}
                              onClick={() => executar(() => cadastrosQueries.excluirNaturezaOperacao(n.id), 'Excluído', 'Natureza removida.')}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {aba === 'centros' && (
            <div className="grid-responsive">
              <div className="card">
                <h3 className="text-base font-bold mb-12">Novo Centro de Custo</h3>
                <form
                  className="flex flex-col gap-12"
                  onSubmit={(e) => {
                    e.preventDefault()
                    executar(
                      () => cadastrosQueries.salvarCentroCusto(ccForm),
                      'Salvo',
                      'Centro de custo criado.',
                      () => setCcForm({ codigo: '', descricao: '' })
                    )
                  }}
                >
                  <div>
                    <label className="form-label">Código *</label>
                    <input className="form-input" required value={ccForm.codigo} onChange={(e) => setCcForm({ ...ccForm, codigo: e.target.value })} placeholder="Ex: 557" />
                  </div>
                  <div>
                    <label className="form-label">Descrição *</label>
                    <input className="form-input" required value={ccForm.descricao} onChange={(e) => setCcForm({ ...ccForm, descricao: e.target.value.toUpperCase() })} placeholder="Ex: COMPRA DE MERCADORIA" />
                  </div>
                  <button type="submit" className="btn btn--primary" disabled={!isApiEnabled()}>
                    <Plus size={16} /> Adicionar Centro de Custo
                  </button>
                </form>
              </div>
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Descrição</th>
                      <th style={{ textAlign: 'right' }}>Excluir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aux.centrosCusto.map((cc) => (
                      <tr key={cc.id}>
                        <td className="td-mono">{cc.codigo}</td>
                        <td className="font-bold">{cc.descricao}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            className="btn btn--ghost btn--icon text-danger"
                            disabled={!isApiEnabled()}
                            onClick={() => executar(() => cadastrosQueries.excluirCentroCusto(cc.id), 'Excluído', 'Centro de custo removido.')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {aba === 'marchantes' && (
            <div className="grid-responsive">
              <div className="card">
                <h3 className="text-base font-bold mb-12">Novo Marchante</h3>
                <form
                  className="flex flex-col gap-12"
                  onSubmit={(e) => {
                    e.preventDefault()
                    executar(
                      () => cadastrosQueries.salvarMarchante(marcForm),
                      'Marchante salvo',
                      `${marcForm.codigo} — ${marcForm.nome}`,
                      () => setMarcForm({ codigo: '', nome: '', is_padrao: false })
                    )
                  }}
                >
                  <div className="form-grid form-grid--2">
                    <div>
                      <label className="form-label">Código *</label>
                      <input className="form-input" required value={marcForm.codigo} onChange={(e) => setMarcForm({ ...marcForm, codigo: e.target.value.toUpperCase() })} placeholder="Ex: 002" />
                    </div>
                    <div>
                      <label className="form-label">Nome / Razão *</label>
                      <input className="form-input" required value={marcForm.nome} onChange={(e) => setMarcForm({ ...marcForm, nome: e.target.value.toUpperCase() })} placeholder="Ex: FRIGORÍFICO X" />
                    </div>
                  </div>
                  <label className="flex items-center gap-8 text-sm cursor-pointer">
                    <input type="checkbox" checked={marcForm.is_padrao} onChange={(e) => setMarcForm({ ...marcForm, is_padrao: e.target.checked })} />
                    Definir como Marchante Padrão nos Pedidos
                  </label>
                  <button type="submit" className="btn btn--primary" disabled={!isApiEnabled()}>
                    <Plus size={16} /> Salvar Marchante
                  </button>
                </form>
              </div>
              <div className="card">
                <h3 className="text-base font-bold mb-12">Marchantes Cadastrados</h3>
                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        <th>Código</th>
                        <th>Nome</th>
                        <th>Padrão</th>
                        <th style={{ textAlign: 'right' }}>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(aux.marchantes || []).map((m) => (
                        <tr key={m.id}>
                          <td className="td-mono font-bold">{m.codigo}</td>
                          <td>{m.nome}</td>
                          <td>
                            {Number(m.is_padrao) === 1 ? (
                              <span className="badge badge--success">PADRÃO</span>
                            ) : (
                              <button
                                className="btn btn--ghost btn--sm"
                                disabled={!isApiEnabled()}
                                onClick={() =>
                                  executar(
                                    () => cadastrosQueries.salvarMarchante({ id: m.id, codigo: m.codigo, nome: m.nome, is_padrao: 1 }),
                                    'Padrão atualizado',
                                    `${m.nome} agora é o marchante padrão.`
                                  )
                                }
                              >
                                Tornar Padrão
                              </button>
                            )}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              className="btn btn--ghost btn--icon text-danger"
                              disabled={!isApiEnabled()}
                              onClick={() => executar(() => cadastrosQueries.excluirMarchante(m.id), 'Excluído', 'Marchante desativado.')}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {aba === 'matriz' && (
            <div className="grid-responsive">
              <div className="card">
                <h3 className="text-base font-bold mb-12">Nova Regra Tributária por NCM</h3>
                <p className="text-xs text-muted mb-12">
                  Toda alíquota é definida pelo cliente/contador com registro de auditoria do responsável que validou.
                </p>
                <form
                  className="flex flex-col gap-12"
                  onSubmit={(e) => {
                    e.preventDefault()
                    executar(
                      () => cadastrosQueries.criarMatrizTributaria(tribForm),
                      'Regra salva',
                      'Matriz tributária atualizada.',
                      () => setTribForm({ ncm: '', uf_origem: 'SP', uf_destino: 'SP', regime_tributario: 'SIMPLES', cst_csosn: '', aliq_icms: 0, reducao_base_icms_pct: 0, aliq_icms_st: 0, validado_por_contador: '' })
                    )
                  }}
                >
                  <div className="form-grid form-grid--3">
                    <div>
                      <label className="form-label">NCM *</label>
                      <input className="form-input" required value={tribForm.ncm} onChange={(e) => setTribForm({ ...tribForm, ncm: e.target.value })} placeholder="Ex: 02013000" />
                    </div>
                    <div>
                      <label className="form-label">UF Origem</label>
                      <input className="form-input" maxLength={2} value={tribForm.uf_origem} onChange={(e) => setTribForm({ ...tribForm, uf_origem: e.target.value.toUpperCase() })} />
                    </div>
                    <div>
                      <label className="form-label">UF Destino</label>
                      <input className="form-input" maxLength={2} value={tribForm.uf_destino} onChange={(e) => setTribForm({ ...tribForm, uf_destino: e.target.value.toUpperCase() })} />
                    </div>
                  </div>
                  <div className="form-grid form-grid--3">
                    <div>
                      <label className="form-label">CST / CSOSN</label>
                      <input className="form-input" value={tribForm.cst_csosn} onChange={(e) => setTribForm({ ...tribForm, cst_csosn: e.target.value })} placeholder="Ex: 102 / 020" />
                    </div>
                    <div>
                      <label className="form-label">Alíq. ICMS (%)</label>
                      <input type="number" step="0.01" className="form-input" value={tribForm.aliq_icms} onChange={(e) => setTribForm({ ...tribForm, aliq_icms: e.target.value })} />
                    </div>
                    <div>
                      <label className="form-label">Redução Base (%)</label>
                      <input type="number" step="0.01" className="form-input" value={tribForm.reducao_base_icms_pct} onChange={(e) => setTribForm({ ...tribForm, reducao_base_icms_pct: e.target.value })} />
                    </div>
                  </div>
                  <div>
                    <label className="form-label">Validado pelo Contador</label>
                    <input className="form-input" value={tribForm.validado_por_contador} onChange={(e) => setTribForm({ ...tribForm, validado_por_contador: e.target.value })} placeholder="Nome / Escritório Contábil" />
                  </div>
                  <button type="submit" className="btn btn--primary" disabled={!isApiEnabled()}>
                    <Plus size={16} /> Salvar Regra NCM
                  </button>
                </form>
              </div>
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>NCM</th>
                      <th>Rota UF</th>
                      <th>CST/CSOSN</th>
                      <th>ICMS / Redução</th>
                      <th>Validado por</th>
                      <th style={{ textAlign: 'right' }}>Excluir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(aux.matrizTributaria || []).map((m) => (
                      <tr key={m.id}>
                        <td className="td-mono font-bold">{m.ncm}</td>
                        <td>{m.uf_origem} → {m.uf_destino}</td>
                        <td className="td-mono">{m.cst_csosn || '-'}</td>
                        <td className="td-mono">{m.aliq_icms}% / red. {m.reducao_base_icms_pct}%</td>
                        <td>{m.validado_por_contador || '-'}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            className="btn btn--ghost btn--icon text-danger"
                            disabled={!isApiEnabled()}
                            onClick={() => executar(() => cadastrosQueries.excluirMatrizTributaria(m.id), 'Excluído', 'Regra tributária removida.')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {aba === 'comercial' && (
            <div className="card" style={{ maxWidth: 700 }}>
              <h3 className="text-base font-bold mb-8 flex items-center gap-8">
                <Calculator size={18} className="text-primary" /> Governança Comercial: Trava de Margem, Desconto &amp; Crédito
              </h3>
              <p className="text-xs text-muted mb-16">
                Defina os pisos automáticos que retêm pedidos em <strong>Trava Comercial (BLOQUEADO_COMERCIAL)</strong> para aprovação gerencial ou liberação via PIN na Mesa Comercial.
              </p>
              <form
                className="flex flex-col gap-16"
                onSubmit={async (e) => {
                  e.preventDefault()
                  setSalvandoRecCfg(true)
                  try {
                    await comprasQueries.salvarConfigModulos({
                      trava_margem_ativa: recCfg.trava_margem_ativa,
                      trava_credito_ativa: recCfg.trava_credito_ativa,
                      margem_minima_padrao_pct: Number(recCfg.margem_minima_padrao_pct || 0),
                      desconto_max_vendedor_pct: Number(recCfg.desconto_max_vendedor_pct || 0),
                      dias_tolerancia_inadimplencia: Number(recCfg.dias_tolerancia_inadimplencia || 0),
                      bloquear_venda_abaixo_custo: recCfg.bloquear_venda_abaixo_custo,
                    })
                    toastSuccess('Travas Comerciais Salvas', 'Regras de margem mínima, desconto e crédito aplicadas ao faturamento e Força de Vendas!')
                  } catch (err) {
                    toastError('Erro', err.message)
                  } finally {
                    setSalvandoRecCfg(false)
                  }
                }}
              >
                <div className="form-grid form-grid--3">
                  <div>
                    <label className="form-label">Margem Bruta Mínima (%)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="90"
                      className="form-input"
                      value={recCfg.margem_minima_padrao_pct}
                      onChange={(e) => setRecCfg((p) => ({ ...p, margem_minima_padrao_pct: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="form-label">Desconto Máx. Vendedor (%)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="100"
                      className="form-input"
                      value={recCfg.desconto_max_vendedor_pct}
                      onChange={(e) => setRecCfg((p) => ({ ...p, desconto_max_vendedor_pct: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="form-label">Tolerância Atraso (dias)</label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="180"
                      className="form-input"
                      value={recCfg.dias_tolerancia_inadimplencia}
                      onChange={(e) => setRecCfg((p) => ({ ...p, dias_tolerancia_inadimplencia: e.target.value }))}
                    />
                  </div>
                </div>

                <label className="flex items-center gap-8 text-sm font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(recCfg.trava_margem_ativa)}
                    onChange={(e) => setRecCfg((p) => ({ ...p, trava_margem_ativa: e.target.checked }))}
                  />
                  Ativar Trava Automática de Margem Mínima e Teto de Desconto nos Pedidos
                </label>

                <label className="flex items-center gap-8 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(recCfg.bloquear_venda_abaixo_custo)}
                    onChange={(e) => setRecCfg((p) => ({ ...p, bloquear_venda_abaixo_custo: e.target.checked }))}
                  />
                  Bloquear sempre qualquer item com preço líquido abaixo do custo médio / última compra
                </label>

                <label className="flex items-center gap-8 text-sm font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(recCfg.trava_credito_ativa)}
                    onChange={(e) => setRecCfg((p) => ({ ...p, trava_credito_ativa: e.target.checked }))}
                  />
                  Ativar Trava Automática de Limite de Crédito &amp; Inadimplência (Clientes com bloqueio ou títulos vencidos)
                </label>

                <div className="flex justify-end">
                  <button type="submit" className="btn btn--primary" disabled={!isApiEnabled() || salvandoRecCfg}>
                    <CheckCircle2 size={16} /> {salvandoRecCfg ? 'Salvando...' : 'Salvar Regras Comerciais'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {aba === 'recebimento' && (
            <div className="card" style={{ maxWidth: 680 }}>
              <h3 className="text-base font-bold mb-8 flex items-center gap-8">
                <Thermometer size={18} className="text-cyan" /> Regras de Doca, Temperatura & Tolerância (Frigorífico)
              </h3>
              <p className="text-xs text-muted mb-16">
                Defina o rigor da conferência física no Recebimento antes que o operador consiga finalizar um Pedido de Compra na doca.
              </p>
              <form
                className="flex flex-col gap-16"
                onSubmit={async (e) => {
                  e.preventDefault()
                  setSalvandoRecCfg(true)
                  try {
                    await comprasQueries.salvarConfigModulos({
                      trava_recebimento_sem_pc: recCfg.trava_recebimento_sem_pc,
                      exigir_temperatura_recebimento: recCfg.exigir_temperatura_recebimento,
                      exigir_nf_para_expedir: recCfg.exigir_nf_para_expedir,
                      permitir_carga_inicial_emporio: recCfg.permitir_carga_inicial_emporio,
                      tolerancia_recebimento_pct: Number(recCfg.tolerancia_recebimento_pct || 3),
                    })
                    toastSuccess('Parâmetros Salvos', 'Regras operacionais, governança do Empório e trava fiscal atualizadas!')
                  } catch (err) {
                    toastError('Erro', err.message)
                  } finally {
                    setSalvandoRecCfg(false)
                  }
                }}
              >
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Tolerância de Peso na Doca para Finalizar Direto (%)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="25"
                    className="form-input"
                    value={recCfg.tolerancia_recebimento_pct}
                    onChange={(e) => setRecCfg((p) => ({ ...p, tolerancia_recebimento_pct: e.target.value }))}
                  />
                  <span className="text-xs text-muted mt-4">
                    Padrão recomendado: <strong>3%</strong>. Se a diferença entre peso recebido e pedido passar dessa margem, exige aprovação gerencial.
                  </span>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Temperatura de Amostragem por Item do Pedido (°C)</label>
                  <select
                    className="form-input"
                    value={recCfg.exigir_temperatura_recebimento ? 'OBRIGATORIA' : 'RECOMENDADA'}
                    onChange={(e) =>
                      setRecCfg((p) => ({ ...p, exigir_temperatura_recebimento: e.target.value === 'OBRIGATORIA' }))
                    }
                  >
                    <option value="RECOMENDADA">Recomendada (Permite finalizar mesmo sem registrar °C)</option>
                    <option value="OBRIGATORIA">Obrigatória (Bloqueia finalizar recebimento se faltar °C em algum item)</option>
                  </select>
                </div>

                <label className="flex items-center gap-8 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(recCfg.trava_recebimento_sem_pc)}
                    onChange={(e) => setRecCfg((p) => ({ ...p, trava_recebimento_sem_pc: e.target.checked }))}
                  />
                  Exigir Pedido de Compra aprovado para qualquer bipagem/recebimento na doca
                </label>

                <div
                  className="p-14 rounded flex flex-col gap-6"
                  style={{
                    background: recCfg.permitir_carga_inicial_emporio ? 'rgba(245,158,11,0.08)' : 'var(--bg-2)',
                    border: recCfg.permitir_carga_inicial_emporio
                      ? '1px solid rgba(245,158,11,0.35)'
                      : '1px solid var(--border)',
                  }}
                >
                  <label className="flex items-center gap-8 text-sm font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(recCfg.permitir_carga_inicial_emporio)}
                      onChange={(e) => setRecCfg((p) => ({ ...p, permitir_carga_inicial_emporio: e.target.checked }))}
                    />
                    Permitir Carga Inicial / Ajustes Manuais no Empório (mediante PIN Gerencial)
                  </label>
                  <span className="text-xs text-muted" style={{ paddingLeft: 24 }}>
                    Mantenha <strong>ATIVADA</strong> durante a implantação para dar a carga inicial do estoque do Empório (sempre exigindo PIN Gerencial e motivo em auditoria). Quando <strong>DESATIVADA</strong>, a entrada de mercadorias no Empório ocorre exclusivamente via <strong>Importação de XML NF-e</strong> ou <strong>Inventário Cego</strong>.
                  </span>
                </div>

                <div
                  className="p-14 rounded flex flex-col gap-6"
                  style={{
                    background: recCfg.exigir_nf_para_expedir ? 'rgba(16,185,129,0.08)' : 'var(--bg-2)',
                    border: recCfg.exigir_nf_para_expedir
                      ? '1px solid rgba(16,185,129,0.35)'
                      : '1px solid var(--border)',
                  }}
                >
                  <label className="flex items-center gap-8 text-sm font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(recCfg.exigir_nf_para_expedir)}
                      onChange={(e) => setRecCfg((p) => ({ ...p, exigir_nf_para_expedir: e.target.checked }))}
                    />
                    Exigir NF-e faturada antes de expedir / despachar caminhão (Trava Fiscal de Carregamento)
                  </label>
                  <span className="text-xs text-muted" style={{ paddingLeft: 24 }}>
                    Quando <strong>ATIVADA</strong>, pedidos separados geram pendência automática no Faturamento e a expedição/despacho do caminhão fica bloqueada até emitir a NF-e no Módulo Fiscal. Mantenha <strong>DESATIVADA</strong> para contas sem faturamento interno.
                  </span>
                </div>

                <div className="flex justify-end">
                  <button type="submit" className="btn btn--primary" disabled={!isApiEnabled() || salvandoRecCfg}>
                    <CheckCircle2 size={16} /> {salvandoRecCfg ? 'Salvando...' : 'Salvar Parâmetros Operacionais'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {aba === 'motorista' && (
            <div className="card" style={{ maxWidth: 700 }}>
              <h3 className="text-base font-bold mb-8 flex items-center gap-8">
                <Truck size={18} className="text-cyan" /> Regras da Logística &amp; App Motorista (por Empresa)
              </h3>
              <p className="text-xs text-muted mb-16">
                Personalize o que será exigido do motorista no aplicativo durante as entregas (foto do canhoto, assinatura de dedo, foto na recusa, checklist de saída e GPS em tempo real na Control Tower).
              </p>
              <form
                className="flex flex-col gap-16"
                onSubmit={async (e) => {
                  e.preventDefault()
                  setSalvandoRecCfg(true)
                  try {
                    await comprasQueries.salvarConfigModulos({
                      rastreio_motorista_ativo: recCfg.rastreio_motorista_ativo,
                      motorista_foto_canhoto: recCfg.motorista_foto_canhoto,
                      motorista_assinatura_dedo: recCfg.motorista_assinatura_dedo,
                      motorista_foto_recusa_obrigatoria: recCfg.motorista_foto_recusa_obrigatoria,
                      motorista_checklist_saida_obrigatorio: recCfg.motorista_checklist_saida_obrigatorio,
                      motorista_rastreio_gps_tempo_real: recCfg.motorista_rastreio_gps_tempo_real,
                    })
                    toastSuccess('Parâmetros Salvos', 'Regras do App Motorista e Control Tower atualizadas para esta empresa!')
                  } catch (err) {
                    toastError('Erro', err.message)
                  } finally {
                    setSalvandoRecCfg(false)
                  }
                }}
              >
                <label className="flex items-center gap-8 text-sm font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recCfg.rastreio_motorista_ativo !== false}
                    onChange={(e) => setRecCfg((p) => ({ ...p, rastreio_motorista_ativo: e.target.checked }))}
                  />
                  Habilitar App Motorista (QR Code) e Rastreio Público do Cliente
                </label>

                <div className="form-grid form-grid--2">
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Foto do Canhoto na Entrega</label>
                    <select
                      className="form-input"
                      value={recCfg.motorista_foto_canhoto || 'OBRIGATORIO'}
                      onChange={(e) => setRecCfg((p) => ({ ...p, motorista_foto_canhoto: e.target.value }))}
                    >
                      <option value="OBRIGATORIO">Obrigatório</option>
                      <option value="OPCIONAL">Opcional</option>
                      <option value="DESATIVADO">Desativado (Ocultar do App)</option>
                    </select>
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label">Assinatura de Dedo na Tela</label>
                    <select
                      className="form-input"
                      value={recCfg.motorista_assinatura_dedo || 'DESATIVADO'}
                      onChange={(e) => setRecCfg((p) => ({ ...p, motorista_assinatura_dedo: e.target.value }))}
                    >
                      <option value="DESATIVADO">Desativado (Ocultar do App)</option>
                      <option value="OPCIONAL">Opcional</option>
                      <option value="OBRIGATORIO">Obrigatório</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center gap-8 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recCfg.motorista_foto_recusa_obrigatoria !== false}
                    onChange={(e) => setRecCfg((p) => ({ ...p, motorista_foto_recusa_obrigatoria: e.target.checked }))}
                  />
                  Exigir foto comprobatória obrigatória em toda Recusa (avaria, validade, divergência ou local fechado)
                </label>

                <label className="flex items-center gap-8 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recCfg.motorista_checklist_saida_obrigatorio !== false}
                    onChange={(e) => setRecCfg((p) => ({ ...p, motorista_checklist_saida_obrigatorio: e.target.checked }))}
                  />
                  Exigir preenchimento do Checklist de Saída antes de liberar as entregas da rota
                </label>

                <label className="flex items-center gap-8 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recCfg.motorista_rastreio_gps_tempo_real !== false}
                    onChange={(e) => setRecCfg((p) => ({ ...p, motorista_rastreio_gps_tempo_real: e.target.checked }))}
                  />
                  Compartilhar GPS em tempo real a cada 30s no mapa da Control Tower
                </label>

                <div className="flex justify-end">
                  <button type="submit" className="btn btn--primary" disabled={!isApiEnabled() || salvandoRecCfg}>
                    <CheckCircle2 size={16} /> {salvandoRecCfg ? 'Salvando...' : 'Salvar Parâmetros do App Motorista'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      )}
    </div>
  )
}
