import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Barcode,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Layers,
  MapPin,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Scale,
  ScanBarcode,
  Settings2,
  Tag,
  Thermometer,
  Trash2,
  AlertTriangle,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import { useAppStore } from '../../store/appStore'
import { gerarIdempotencyKey } from '../../lib/apiClient'
import { comprasQueries } from '../../queries/compras'
import * as movimentacoesQueries from '../../queries/movimentacoes.js'
import * as locaisQueries from '../../queries/locais.js'
import { tarasQueries } from '../../queries/taras.js'
import { SmartSearchSelect } from '../shared/SmartSearchSelect.jsx'
import PesagemTaraFields, { resolverTaraSelecionada } from '../shared/PesagemTaraFields.jsx'
import EtiquetaZebraModal, { despacharImpressaoEtiqueta } from '../shared/EtiquetaZebraPrint.jsx'
import { RelatorioRecebimentoPrint } from '../shared/RelatorioRecebimentoPrint.jsx'
import { ConfigEstacaoModal } from '../shared/ConfigEstacaoModal.jsx'
import { conectarBalancaSerial, isWebSerialSupported } from '../../utils/balancaSerial.js'
import { lerConfigEstacao } from '../../utils/estacaoConfig.js'
import { feedbackSom } from '../../utils/feedbackSom.js'
import { fmtDataBR, fmtKg2, hojeIsoLocal, validarPesagemTara } from '../../utils/rastreabilidade.js'

const fmtKg = (v) =>
  `${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} kg`

const MOTIVOS_EXCLUSAO_CAIXA = [
  {
    id: 'Pesagem errada',
    titulo: 'Pesagem errada',
    descricao: 'Peso bruto, tara ou peso líquido informado incorretamente.',
  },
  {
    id: 'Etiqueta não pertence ao produto selecionado',
    titulo: 'Etiqueta não pertence ao produto selecionado',
    descricao: 'Código de barras bipado ou lançado no produto/corte errado deste pedido.',
  },
  {
    id: 'Preenchimento incorreto',
    titulo: 'Preenchimento incorreto',
    descricao: 'Data de produção, validade, lote ou quantidade de peças preenchidos errados.',
  },
]

export function RecebimentoPedidoDoca({ onPedidoAbertoChange } = {}) {
  const { operador, toastSuccess, toastError, toastWarning, confirmar } = useAppStore()

  // Lista de PCs liberados + Configs
  const [pcs, setPcs] = useState([])
  const [loadingLista, setLoadingLista] = useState(true)
  const [tolPct, setTolPct] = useState(3)
  const [exigirTemp, setExigirTemp] = useState(false)

  // PC selecionado aberto na doca
  const [pcDetalhe, setPcDetalhe] = useState(null)
  const [txtDisponiveisFornecedor, setTxtDisponiveisFornecedor] = useState(0)
  const [itemAtivoId, setItemAtivoId] = useState('')
  const [modoDoca, setModoDoca] = useState('MANUAL') // 'MANUAL' | 'BALANCA' | 'BIPAGEM'

  useEffect(() => {
    onPedidoAbertoChange?.(Boolean(pcDetalhe))
  }, [pcDetalhe, onPedidoAbertoChange])

  useEffect(() => {
    return () => onPedidoAbertoChange?.(false)
  }, [onPedidoAbertoChange])

  // Palete opcional + Endereço Doca + NF
  const [paletesAbertos, setPaletesAbertos] = useState([])
  const [paleteId, setPaleteId] = useState('')
  const [enderecoDoca, setEnderecoDoca] = useState('REC')
  const [numeroNf, setNumeroNf] = useState('')

  // Taras & Formulário Pesagem Manual / Automática
  const [taras, setTaras] = useState([])
  const [boxData, setBoxData] = useState({
    data_producao: hojeIsoLocal(),
    validade: '',
    lote: '',
    tara_modo: 'CADASTRADA',
    tara_id: '',
    tara_manual_kg: '',
    peso_bruto: '',
    qtd_pecas: '',
  })
  const [metaPesagem, setMetaPesagem] = useState(null)
  const [salvandoCaixa, setSalvandoCaixa] = useState(false)
  const salvandoCaixaRef = useRef(false)
  const pesoBrutoRef = useRef(null)

  // Balança Serial (Pesagem Automática)
  const [balancaStatus, setBalancaStatus] = useState('DESCONECTADA') // 'DESCONECTADA' | 'CONECTADA'
  const [balancaPeso, setBalancaPeso] = useState(0)
  const [balancaEstavel, setBalancaEstavel] = useState(false)
  const [autoGravarEstavel, setAutoGravarEstavel] = useState(false)
  const balancaConnRef = useRef(null)
  const ultimoPesoAutoRef = useRef(0)

  // Bipagem (.TXT em fila contínua/lote ou Cadastro Direto com EAN físico)
  const [subModoBipagem, setSubModoBipagem] = useState('TXT') // 'TXT' | 'DIRETO'
  const [scanTxt, setScanTxt] = useState('')
  const [pendentesSyncTxt, setPendentesSyncTxt] = useState(0)
  const [preCaixasFornecedor, setPreCaixasFornecedor] = useState([])
  const [ultimoBipadoTxt, setUltimoBipadoTxt] = useState(null)
  const scanTxtRef = useRef(null)
  const reloadTxtTimerRef = useRef(null)
  const filaBipagemRef = useRef([])
  const emVooOuFilaSetRef = useRef(new Set())
  const drenandoFilaRef = useRef(false)
  const debounceEnvioRef = useRef(null)

  // Cadastro Direto por EAN físico da etiqueta
  const [scanDireto, setScanDireto] = useState('')
  const [eanDiretoConfirmado, setEanDiretoConfirmado] = useState('')
  const [imprimirNoCadastroDireto, setImprimirNoCadastroDireto] = useState(false)
  const scanDiretoRef = useRef(null)
  const pesoBrutoDiretoRef = useRef(null)

  // Modal interno de exclusão de caixa recebida (com motivo obrigatório)
  const [caixaParaExcluir, setCaixaParaExcluir] = useState(null)
  const [motivoExclusao, setMotivoExclusao] = useState('')
  const [obsExclusao, setObsExclusao] = useState('')
  const [excluindoCaixa, setExcluindoCaixa] = useState(false)
  const excluindoCaixaRef = useRef(false)

  // Endereçamento em lote direto da Doca (REC -> Câmara)
  const [locaisDestino, setLocaisDestino] = useState([])
  const [modalEnderecarOpen, setModalEnderecarOpen] = useState(false)
  const [destinoEnderecar, setDestinoEnderecar] = useState('')
  const [enderecandoLote, setEnderecandoLote] = useState(false)
  const enderecandoLoteRef = useRef(false)

  // Temperaturas por item { [itemId]: string }
  const [tempEdits, setTempEdits] = useState({})
  const [salvandoTempId, setSalvandoTempId] = useState('')

  // Impressão & Configuração de Estação
  const [etiquetaPreview, setEtiquetaPreview] = useState(null)
  const [relatorioPrint, setRelatorioPrint] = useState(null)
  const [configEstacaoOpen, setConfigEstacaoOpen] = useState(false)
  const [cfgEstacao, setCfgEstacao] = useState(lerConfigEstacao)
  const [finalizandoDoca, setFinalizandoDoca] = useState(false)

  const carregarLista = useCallback(async () => {
    setLoadingLista(true)
    try {
      const [resPcs, resPals, resTaras, resLocais] = await Promise.all([
        comprasQueries.listarPedidosLiberadosParaDoca(),
        movimentacoesQueries.listarPaletesAbertos().catch(() => []),
        tarasQueries.listar(true).catch(() => []),
        locaisQueries.listar().catch(() => []),
      ])
      setPcs(resPcs?.data || [])
      setTolPct(resPcs?.tolerancia_recebimento_pct ?? 3)
      setExigirTemp(Boolean(resPcs?.exigir_temperatura_recebimento))
      setPaletesAbertos(resPals || [])
      setTaras(resTaras || [])
      setLocaisDestino(
        (resLocais || []).filter(
          (l) => !['REC', 'DOCA', 'EXPEDICAO', 'SAIDA', 'PERDIDO'].includes(String(l.endereco || '').toUpperCase()),
        ),
      )
      const padrao = resolverTaraSelecionada(resTaras || [], '')
      if (padrao) {
        setBoxData((prev) => (prev.tara_id ? prev : { ...prev, tara_id: String(padrao.id) }))
      }
    } catch (err) {
      toastError('Erro ao carregar pedidos liberados', err.message)
    } finally {
      setLoadingLista(false)
    }
  }, [toastError])

  const limparFilaBipagem = useCallback(() => {
    if (debounceEnvioRef.current) {
      clearTimeout(debounceEnvioRef.current)
      debounceEnvioRef.current = null
    }
    if (reloadTxtTimerRef.current) {
      clearTimeout(reloadTxtTimerRef.current)
      reloadTxtTimerRef.current = null
    }
    filaBipagemRef.current = []
    emVooOuFilaSetRef.current.clear()
    setPendentesSyncTxt(0)
  }, [])

  useEffect(() => {
    carregarLista()
    return () => {
      balancaConnRef.current?.disconnect?.()
      limparFilaBipagem()
    }
  }, [carregarLista, limparFilaBipagem])

  const recarregarPcAberto = useCallback(
    async (pcId) => {
      try {
        const [det, resPcs, resPre] = await Promise.all([
          comprasQueries.obterCompra(pcId),
          comprasQueries.listarPedidosLiberadosParaDoca(),
          comprasQueries.listarPreCaixasRecebimento({ pedido_compra_id: pcId, status: 'PENDENTE' }).catch(() => ({
            resumo: { pendentes: 0 },
            data: [],
          })),
        ])
        if (det) {
          setPcDetalhe(det)
          setNumeroNf((prev) => prev || det.recebimento?.numeroNf || '')
          const tempInit = {}
          for (const it of det.itens || []) {
            tempInit[it.id] = it.temperatura_c != null ? String(it.temperatura_c) : ''
          }
          setTempEdits(tempInit)
        }
        const pcRow = (resPcs?.data || []).find((x) => x.id === pcId)
        setTxtDisponiveisFornecedor(pcRow?.txt_disponiveis_fornecedor ?? (resPre?.data || []).length ?? 0)
        setPreCaixasFornecedor(resPre?.data || [])
        setPcs(resPcs?.data || [])
        setTolPct(resPcs?.tolerancia_recebimento_pct ?? 3)
        setExigirTemp(Boolean(resPcs?.exigir_temperatura_recebimento))
      } catch (err) {
        toastError('Erro ao atualizar pedido na doca', err.message)
      }
    },
    [toastError],
  )

  const abrirPedido = async (pc) => {
    await recarregarPcAberto(pc.id)
    const primeiroPendente = (pc.itens || []).find((it) => {
      const sol = Number(it.qtd_kg_solicitada || 0)
      const rec = Number(it.qtd_kg_recebida || 0)
      return rec <= 0 || rec < sol * (1 - tolPct / 100)
    })
    setItemAtivoId(primeiroPendente?.id || pc.itens?.[0]?.id || '')
    const temTxt = (pc.txt_disponiveis_fornecedor || 0) > 0
    setModoDoca(temTxt ? 'BIPAGEM' : 'MANUAL')
    setSubModoBipagem(temTxt ? 'TXT' : 'DIRETO')
    setScanDireto('')
    setEanDiretoConfirmado('')
    setUltimoBipadoTxt(null)
    if (temTxt) {
      setTimeout(() => scanTxtRef.current?.focus(), 80)
    }
  }

  // Ordenação automática: Pendentes no topo -> Concluídos (dentro de >= 100% - tolPct) descem para baixo!
  const itensOrdenados = useMemo(() => {
    if (!pcDetalhe?.itens) return []
    const cxList = pcDetalhe.caixas_bipadas || []
    return [...pcDetalhe.itens]
      .map((it) => {
        const sol = Number(it.qtd_kg_solicitada || 0)
        const rec = Number(it.qtd_kg_recebida || 0)
        const faltaKg = Number(Math.max(0, sol - rec).toFixed(3))
        const pct = sol > 0 ? Math.min(100, Number(((rec / sol) * 100).toFixed(1))) : 100
        const concluido = rec > 0 && sol > 0 && rec >= sol * (1 - tolPct / 100)
        const dentroTolerancia = rec > 0 && (sol <= 0 || Math.abs(rec - sol) / sol <= tolPct / 100)
        const qtdCaixas = cxList.filter((c) => c.produto_id === it.produto_id).length
        return {
          ...it,
          sol,
          rec,
          faltaKg,
          pct,
          concluido,
          dentroTolerancia,
          qtdCaixas,
        }
      })
      .sort((a, b) => {
        if (a.concluido !== b.concluido) return a.concluido ? 1 : -1
        return String(a.produto_descricao || '').localeCompare(String(b.produto_descricao || ''), 'pt-BR')
      })
  }, [pcDetalhe, tolPct])

  const itemAtivo = useMemo(
    () => itensOrdenados.find((i) => i.id === itemAtivoId) || itensOrdenados.find((i) => !i.concluido) || itensOrdenados[0] || null,
    [itensOrdenados, itemAtivoId],
  )

  // Selecionar automaticamente próximo item pendente quando o ativo conclui
  useEffect(() => {
    if (!pcDetalhe) return
    const atual = itensOrdenados.find((i) => i.id === itemAtivoId)
    if (!atual || atual.concluido) {
      const proxPendente = itensOrdenados.find((i) => !i.concluido)
      if (proxPendente && proxPendente.id !== itemAtivoId) {
        setItemAtivoId(proxPendente.id)
      }
    }
  }, [itensOrdenados, itemAtivoId, pcDetalhe])

  const diagnosticoFechamento = useMemo(() => {
    if (itensOrdenados.length === 0) return { tudoOk: false, pendenciasPeso: [], pendenciasTemp: [] }
    const pendenciasPeso = itensOrdenados.filter((it) => !it.dentroTolerancia)
    const pendenciasTemp = exigirTemp ? itensOrdenados.filter((it) => it.rec > 0 && it.temperatura_c == null) : []
    return {
      tudoOk: pendenciasPeso.length === 0 && pendenciasTemp.length === 0,
      pendenciasPeso,
      pendenciasTemp,
    }
  }, [itensOrdenados, exigirTemp])

  const handleSalvarTemperaturaItem = async (it) => {
    const raw = tempEdits[it.id]
    setSalvandoTempId(it.id)
    try {
      await comprasQueries.registrarTemperaturaItemPc(pcDetalhe.id, it.id, raw === '' ? null : raw)
      toastSuccess('Temperatura Registrada', `${it.produto_descricao}: ${raw === '' ? 'removida' : `${raw} °C`}`)
      await recarregarPcAberto(pcDetalhe.id)
    } catch (err) {
      toastError('Temperatura inválida', err.message)
    } finally {
      setSalvandoTempId('')
    }
  }

  const handleGravarCaixaPesada = useCallback(
    async (pesoBrutoOverride = null, { eanCustom = null, imprimirAutoOverride = null } = {}) => {
      if (salvandoCaixaRef.current) return
      if (!pcDetalhe || !itemAtivo) {
        return toastWarning('Selecione um item', 'Clique em um produto pendente do Pedido acima.')
      }
      const isCadastroDireto = Boolean(eanCustom && String(eanCustom).trim())
      const eanEnviar = isCadastroDireto ? String(eanCustom).trim() : 'AUTO'

      const brutoUsar = pesoBrutoOverride != null ? pesoBrutoOverride : boxData.peso_bruto
      const taraModo = boxData.tara_modo === 'MANUAL' ? 'MANUAL' : 'CADASTRADA'
      const taraAtual = taraModo === 'CADASTRADA' ? resolverTaraSelecionada(taras, boxData.tara_id) : null
      const taraKgUsar =
        metaPesagem?.tara_kg ??
        (taraModo === 'MANUAL' ? Number(String(boxData.tara_manual_kg || '0').replace(',', '.')) : Number(taraAtual?.peso_kg || 0))

      const valid = validarPesagemTara({
        dataProducao: boxData.data_producao,
        validade: boxData.validade,
        taraId: taraAtual?.id || null,
        taraKg: taraKgUsar,
        pesoBruto: brutoUsar,
        qtdPecas: boxData.qtd_pecas,
      })
      if (!valid.ok) return toastWarning('Dados da Caixa', valid.erro)

      const loteFinal = String(boxData.lote || '').trim() || valid.lote
      salvandoCaixaRef.current = true
      setSalvandoCaixa(true)
      try {
        const res = await movimentacoesQueries.receberCaixaSerializada({
          ean_caixa: eanEnviar,
          produto_id: itemAtivo.produto_id,
          palete_id: paleteId || null,
          pedido_compra_id: pcDetalhe.id,
          numero_nf: numeroNf || '',
          exigir_pedido_compra: true,
          peso_kg: valid.peso_liquido_kg,
          peso_bruto_kg: valid.peso_bruto_kg,
          tara_id: taraAtual?.id || null,
          tara_kg: valid.tara_kg,
          qtd_pecas: valid.qtd_pecas,
          data_producao: valid.data_producao,
          validade: valid.validade,
          lote: loteFinal,
          endereco: enderecoDoca || 'REC',
          operador_id: operador?.id,
          operador_nome: operador?.nome || 'Sistema',
          idempotencyKey: gerarIdempotencyKey(isCadastroDireto ? 'rec-dir' : 'rec-cx'),
        })
        if (!res.success) return toastError('Erro ao gravar caixa', res.error)

        toastSuccess(
          isCadastroDireto ? 'Caixa Cadastrada c/ EAN Original ✅' : 'Caixa Registrada ✅',
          `${itemAtivo.produto_descricao} • Líq ${fmtKg2(valid.peso_liquido_kg)} • EAN ${res.caixa.ean_caixa}`,
        )
        setBoxData((prev) => ({ ...prev, peso_bruto: '' }))

        if (isCadastroDireto) {
          setEanDiretoConfirmado('')
          setScanDireto('')
        }

        const deveImprimir = imprimirAutoOverride != null ? imprimirAutoOverride : cfgEstacao.imprimirAutoAoSalvar
        if (deveImprimir) {
          const impRes = await despacharImpressaoEtiqueta([res.caixa], {
            onAbrirModal: (ets) => setEtiquetaPreview(ets),
          })
          if (impRes.erroUsb) {
            toastWarning('Impressora Zebra WebUSB', `Impresso via fallback do navegador (${impRes.erroUsb}).`)
          }
        }

        await recarregarPcAberto(pcDetalhe.id)
        if (isCadastroDireto) {
          setTimeout(() => scanDiretoRef.current?.focus(), 70)
        } else if (modoDoca === 'MANUAL') {
          setTimeout(() => pesoBrutoRef.current?.focus(), 70)
        }
      } catch (err) {
        toastError('Erro na pesagem', err.message)
      } finally {
        salvandoCaixaRef.current = false
        setSalvandoCaixa(false)
      }
    },
    [pcDetalhe, itemAtivo, boxData, taras, metaPesagem, paleteId, numeroNf, enderecoDoca, operador, cfgEstacao, modoDoca, recarregarPcAberto, toastSuccess, toastError, toastWarning],
  )

  const handleToggleBalanca = async () => {
    if (balancaStatus === 'CONECTADA') {
      await balancaConnRef.current?.disconnect?.()
      balancaConnRef.current = null
      setBalancaStatus('DESCONECTADA')
      setBalancaPeso(0)
      setBalancaEstavel(false)
      return
    }
    try {
      const conn = await conectarBalancaSerial({
        baudRate: cfgEstacao.balancaBaudRate || 9600,
        leiturasEstaveis: cfgEstacao.balancaLeiturasEstaveis || 3,
        onStatus: (st) => setBalancaStatus(st),
        onPeso: (kg, { estavel }) => {
          setBalancaPeso(kg)
          setBalancaEstavel(estavel)
          setBoxData((prev) => ({ ...prev, peso_bruto: String(kg) }))
        },
        onError: (err) => toastError('Leitura da Balança', err?.message || 'Porta serial desconectada.'),
      })
      balancaConnRef.current = conn
      toastSuccess('Balança Conectada ✅', 'Aguardando peso na plataforma...')
    } catch (err) {
      toastError('Erro ao conectar balança', err.message)
    }
  }

  // Captura automática quando peso estabiliza (se checkbox marcada e novo peso > 0)
  useEffect(() => {
    if (
      modoDoca === 'BALANCA' &&
      autoGravarEstavel &&
      balancaStatus === 'CONECTADA' &&
      balancaEstavel &&
      balancaPeso > 0 &&
      !salvandoCaixa &&
      Math.abs(balancaPeso - ultimoPesoAutoRef.current) > 0.01
    ) {
      ultimoPesoAutoRef.current = balancaPeso
      handleGravarCaixaPesada(balancaPeso)
    }
  }, [modoDoca, autoGravarEstavel, balancaStatus, balancaEstavel, balancaPeso, salvandoCaixa, handleGravarCaixaPesada])

  const drenarFilaBipagem = useCallback(async () => {
    if (drenandoFilaRef.current) return
    drenandoFilaRef.current = true
    let houveErro = false
    let pcIdRef = null

    try {
      while (filaBipagemRef.current.length > 0) {
        const lote = filaBipagemRef.current.splice(0, 50)
        const base = lote[0]
        pcIdRef = base.pcId

        try {
          const res = await comprasQueries.biparPreCaixasLote({
            eans: lote.map((x) => x.ean),
            pedido_compra_id: base.pcId,
            palete_id: base.paleteId || null,
            endereco: base.endereco || 'REC',
          })

          const lotePorNorm = new Map(lote.map((x) => [x.norm, x]))
          const caixasOk = Array.isArray(res?.caixas) ? res.caixas : []
          const errosLote = Array.isArray(res?.erros) ? res.erros : []

          if (caixasOk.length > 0) {
            const pendentesEstado = caixasOk.filter((cx) => {
              const n = String(cx.ean_caixa || '').replace(/^0+/, '') || String(cx.ean_caixa || '')
              return !lotePorNorm.get(n)?.otimista
            })

            if (pendentesEstado.length > 0) {
              feedbackSom.sucesso()
              const ultima = pendentesEstado[pendentesEstado.length - 1]
              setUltimoBipadoTxt({
                produto_id: ultima.produto_id,
                produto_codigo: ultima.produto_codigo,
                produto_descricao: ultima.produto_descricao,
                ean_caixa: ultima.ean_caixa,
                peso_kg: Number(ultima.peso_kg || 0),
                qtd_pecas: ultima.qtd_pecas,
                lote: ultima.lote,
              })
              setPcDetalhe((prev) => {
                if (!prev || prev.id !== base.pcId) return prev
                const somaPorProd = new Map()
                for (const c of pendentesEstado) {
                  somaPorProd.set(c.produto_id, (somaPorProd.get(c.produto_id) || 0) + Number(c.peso_kg || 0))
                }
                const itensAt = (prev.itens || []).map((it) => {
                  const addKg = somaPorProd.get(it.produto_id) || 0
                  return addKg > 0
                    ? { ...it, qtd_kg_recebida: Number((Number(it.qtd_kg_recebida || 0) + addKg).toFixed(3)) }
                    : it
                })
                const existentesIds = new Set((prev.caixas_bipadas || []).map((x) => x.id))
                const novas = pendentesEstado.filter((c) => !existentesIds.has(c.id))
                return { ...prev, itens: itensAt, caixas_bipadas: [...novas.reverse(), ...(prev.caixas_bipadas || [])] }
              })
            } else {
              // Troca IDs temporários ('tmp_...') pelos IDs definitivos gravados no banco
              setPcDetalhe((prev) => {
                if (!prev || prev.id !== base.pcId) return prev
                const realByNorm = new Map(
                  caixasOk.map((c) => [
                    String(c.ean_caixa || '').replace(/^0+/, '') || String(c.ean_caixa || ''),
                    c,
                  ]),
                )
                const caixasAt = (prev.caixas_bipadas || []).map((c) => {
                  const n = String(c.ean_caixa || '').replace(/^0+/, '') || String(c.ean_caixa || '')
                  return realByNorm.get(n) || c
                })
                return { ...prev, caixas_bipadas: caixasAt }
              })
            }

            if (caixasOk.length > 1) {
              const totalLoteKg = caixasOk.reduce((s, c) => s + Number(c.peso_kg || 0), 0)
              toastSuccess(
                `${caixasOk.length} caixas bipadas em lote ✅`,
                `Peso total confirmado: ${fmtKg2(totalLoteKg)}`,
              )
            } else {
              const cx = caixasOk[0]
              toastSuccess(
                'Caixa TXT Bipada ✅',
                `${cx.produto_descricao} • ${fmtKg2(cx.peso_kg)}${cx.qtd_pecas ? ` (${cx.qtd_pecas} pç)` : ''}`,
              )
            }
          }

          if (errosLote.length > 0) {
            houveErro = true
            feedbackSom.erro()
            for (const er of errosLote.slice(0, 3)) {
              toastError('Erro na bipagem TXT', `${er.ean}: ${er.error}`)
            }
            if (errosLote.length > 3) {
              toastError('Mais erros na bipagem TXT', `+${errosLote.length - 3} etiqueta(s) não processadas.`)
            }
          }
        } catch (err) {
          houveErro = true
          feedbackSom.erro()
          toastError('Erro na bipagem TXT', err.message)
        } finally {
          for (const item of lote) {
            emVooOuFilaSetRef.current.delete(item.norm)
          }
          setPendentesSyncTxt(filaBipagemRef.current.length + emVooOuFilaSetRef.current.size)
        }
      }
    } finally {
      drenandoFilaRef.current = false
      setPendentesSyncTxt(filaBipagemRef.current.length + emVooOuFilaSetRef.current.size)
      if (pcIdRef && filaBipagemRef.current.length === 0) {
        if (reloadTxtTimerRef.current) clearTimeout(reloadTxtTimerRef.current)
        reloadTxtTimerRef.current = setTimeout(
          () => {
            recarregarPcAberto(pcIdRef)
          },
          houveErro ? 50 : 450,
        )
      }
    }
  }, [recarregarPcAberto, toastError, toastSuccess])

  const enfileirarBipagemTxt = (eanRaw) => {
    if (!pcDetalhe) return
    const cod = String(eanRaw || '').trim()
    if (!cod) return
    const norm = cod.replace(/^0+/, '') || cod

    // Limpa e devolve foco imediatamente para aceitar o próximo bipe sem esperar rede
    setScanTxt('')
    setTimeout(() => scanTxtRef.current?.focus(), 0)

    if (txtDisponiveisFornecedor <= 0 && preCaixasFornecedor.length === 0) {
      feedbackSom.erro()
      return toastError(
        'Sem TXT pré-importado',
        `Este fornecedor (${pcDetalhe.fornecedor_nome}) não possui etiquetas TXT pendentes no banco. Use Cadastro Direto (EAN Físico), Pesagem Manual ou importe os arquivos TXT em Compras.`,
      )
    }

    if (emVooOuFilaSetRef.current.has(norm)) {
      return
    }

    // Verifica no pool em memória se podemos dar feedback visual & sonoro instantâneo (0ms)
    const preMatch = preCaixasFornecedor.find((p) => {
      const pn = String(p.ean_caixa || '').replace(/^0+/, '') || String(p.ean_caixa || '')
      return pn === norm
    })
    const prodNoPedido = preMatch && (pcDetalhe.itens || []).some((it) => it.produto_id === preMatch.produto_id)
    const otimista = Boolean(preMatch && prodNoPedido)

    if (otimista) {
      const pesoLiq = Number(preMatch.peso_liquido_kg || 0)
      feedbackSom.sucesso()
      setPcDetalhe((prev) => {
        if (!prev || prev.id !== pcDetalhe.id) return prev
        const itensAt = (prev.itens || []).map((it) =>
          it.produto_id === preMatch.produto_id
            ? { ...it, qtd_kg_recebida: Number((Number(it.qtd_kg_recebida || 0) + pesoLiq).toFixed(3)) }
            : it,
        )
        const novaPrevia = {
          id: `tmp_${preMatch.id}`,
          ean_caixa: preMatch.ean_caixa,
          produto_id: preMatch.produto_id,
          produto_codigo: preMatch.produto_codigo,
          produto_descricao: preMatch.produto_descricao,
          peso_bruto_kg: preMatch.peso_bruto_kg ?? pesoLiq,
          tara_kg: 0,
          peso_kg: pesoLiq,
          qtd_pecas: preMatch.qtd_pecas,
          data_producao: preMatch.data_producao,
          validade: preMatch.validade,
          lote: preMatch.lote,
          endereco: enderecoDoca || 'REC',
          custo_unitario_kg: preMatch.custo_unitario_kg || 0,
        }
        return { ...prev, itens: itensAt, caixas_bipadas: [novaPrevia, ...(prev.caixas_bipadas || [])] }
      })
      setPreCaixasFornecedor((prev) => prev.filter((p) => p.id !== preMatch.id))
      setTxtDisponiveisFornecedor((prev) => Math.max(0, Number(prev || 0) - 1))
      setUltimoBipadoTxt({
        produto_id: preMatch.produto_id,
        produto_codigo: preMatch.produto_codigo,
        produto_descricao: preMatch.produto_descricao,
        ean_caixa: preMatch.ean_caixa,
        peso_kg: pesoLiq,
        qtd_pecas: preMatch.qtd_pecas,
        lote: preMatch.lote,
      })
    }

    emVooOuFilaSetRef.current.add(norm)
    filaBipagemRef.current.push({
      ean: cod,
      norm,
      pcId: pcDetalhe.id,
      paleteId: paleteId || null,
      endereco: enderecoDoca || 'REC',
      otimista,
    })
    setPendentesSyncTxt(emVooOuFilaSetRef.current.size)

    if (debounceEnvioRef.current) clearTimeout(debounceEnvioRef.current)
    debounceEnvioRef.current = setTimeout(() => {
      debounceEnvioRef.current = null
      drenarFilaBipagem()
    }, 120)
  }

  const handleBiparModoTxt = (e) => {
    e?.preventDefault()
    enfileirarBipagemTxt(scanTxt)
  }

  const handleConfirmarEanDireto = (e) => {
    e?.preventDefault()
    const cod = String(scanDireto || '').trim()
    if (!cod) return
    if (!itemAtivo) {
      return toastWarning('Selecione um produto', 'Clique no produto desejado na lista à esquerda antes de bipar a caixa.')
    }
    const norm = cod.replace(/^0+/, '')
    const jaExiste = (pcDetalhe?.caixas_bipadas || []).some(
      (c) => String(c.ean_caixa || '').trim() === cod || String(c.ean_caixa || '').trim().replace(/^0+/, '') === norm,
    )
    if (jaExiste) {
      setScanDireto('')
      setTimeout(() => scanDiretoRef.current?.focus(), 60)
      return toastError('EAN já lançado neste pedido', `A caixa "${cod}" já está nas Caixas Recebidas deste pedido.`)
    }
    setEanDiretoConfirmado(cod)
    setTimeout(() => pesoBrutoDiretoRef.current?.focus(), 70)
  }

  const abrirModalExcluirCaixa = (caixa) => {
    setCaixaParaExcluir(caixa)
    setMotivoExclusao('')
    setObsExclusao('')
  }

  const handleConfirmarExclusaoCaixa = async (e) => {
    e?.preventDefault()
    if (excluindoCaixaRef.current || !caixaParaExcluir || !pcDetalhe) return
    if (!motivoExclusao) {
      return toastWarning('Selecione o motivo', 'Escolha o motivo da exclusão para registrar na auditoria.')
    }
    excluindoCaixaRef.current = true
    setExcluindoCaixa(true)
    try {
      const res = await movimentacoesQueries.removerCaixaSerializada(
        caixaParaExcluir.id,
        operador?.id,
        operador?.nome || 'Operador',
        { motivo: motivoExclusao, observacao: obsExclusao },
      )
      if (!res.success) {
        return toastError('Não foi possível excluir a caixa', res.error || 'Falha ao estornar caixa recebida.')
      }
      toastSuccess(
        'Caixa Excluída do Recebimento ✅',
        `EAN ${caixaParaExcluir.ean_caixa} (${fmtKg(caixaParaExcluir.peso_kg)}) estornado • Motivo: ${motivoExclusao}.`,
      )
      setCaixaParaExcluir(null)
      setMotivoExclusao('')
      setObsExclusao('')
      await recarregarPcAberto(pcDetalhe.id)
    } catch (err) {
      toastError('Erro ao excluir caixa', err.message)
    } finally {
      excluindoCaixaRef.current = false
      setExcluindoCaixa(false)
    }
  }

  const handleCriarPaleteRapido = async () => {
    try {
      const novo = await movimentacoesQueries.criarPalete()
      toastSuccess('Palete Aberto', `Palete ${novo.codigo} selecionado para este recebimento.`)
      const lista = await movimentacoesQueries.listarPaletesAbertos()
      setPaletesAbertos(lista || [])
      setPaleteId(String(novo.id))
    } catch (err) {
      toastError('Erro', err.message)
    }
  }

  const handleEnderecarCaixasDoPedido = async (e) => {
    e?.preventDefault()
    if (enderecandoLoteRef.current || !pcDetalhe) return
    const dst = String(destinoEnderecar || '').trim().toUpperCase()
    if (!dst) return toastWarning('Endereço obrigatório', 'Selecione o endereço de destino na câmara (ex: 1R-01-1).')

    const idsDoca = (pcDetalhe.caixas_bipadas || [])
      .filter((c) => ['REC', 'DOCA'].includes(String(c.endereco || 'REC').toUpperCase()))
      .map((c) => c.id)
    if (idsDoca.length === 0) {
      setModalEnderecarOpen(false)
      return toastWarning('Sem caixas em REC', 'Todas as caixas deste pedido já foram endereçadas.')
    }

    enderecandoLoteRef.current = true
    setEnderecandoLote(true)
    try {
      const res = await movimentacoesQueries.transferirCaixasSSCC({
        caixas_ids: idsDoca,
        destino: dst,
        operador_id: operador?.id,
        operador_nome: operador?.nome || 'Operador',
      })
      if (!res?.success) {
        return toastError('Erro ao endereçar', res?.error || 'Não foi possível transferir as caixas.')
      }
      toastSuccess('Caixas Endereçadas ✅', `${idsDoca.length} caixa(s) do ${pcDetalhe.codigo} movidas de REC para ${dst}!`)
      setModalEnderecarOpen(false)
      setDestinoEnderecar('')
      await recarregarPcAberto(pcDetalhe.id)
    } catch (err) {
      toastError('Erro ao endereçar', err.message)
    } finally {
      enderecandoLoteRef.current = false
      setEnderecandoLote(false)
    }
  }

  const handleFinalizarPedidoDoca = async (enviarParaAnalista = false) => {
    const msg = enviarParaAnalista
      ? `Existem itens fora da tolerância de ±${tolPct}% em relação ao Pedido ${pcDetalhe.codigo}. Deseja enviar a divergência para aprovação do Analista em Compras?`
      : `Confirmar fechamento final do Recebimento do Pedido ${pcDetalhe.codigo}? Todas as mercadorias já estão conferidas.`
    const ok = await confirmar({
      title: enviarParaAnalista ? 'Enviar Divergência para Analista' : 'Finalizar Recebimento na Doca',
      message: msg,
      type: enviarParaAnalista ? 'confirm' : 'success',
      confirmLabel: enviarParaAnalista ? 'Enviar p/ Analista' : 'Finalizar Recebimento',
    })
    if (!ok) return

    setFinalizandoDoca(true)
    try {
      const res = await comprasQueries.finalizarDocaPedido(pcDetalhe.id, {
        numero_nf: numeroNf,
        enviar_para_analista: enviarParaAnalista,
      })
      if (res.enviado_analista) {
        toastWarning('Enviado para Análise ⚠️', `Recebimento ${res.recebimento_codigo} encaminhado para aprovação do Analista.`)
      } else {
        toastSuccess('Pedido Recebido ✅', `${pcDetalhe.codigo} concluído e validado com sucesso!`)
      }
      setPcDetalhe(null)
      await carregarLista()
    } catch (err) {
      toastError('Não foi possível finalizar', err.message)
    } finally {
      setFinalizandoDoca(false)
    }
  }

  // ── RENDER: LISTA DE PEDIDOS LIBERADOS ─────────────────────────────────────
  if (!pcDetalhe) {
    return (
      <div className="flex flex-col gap-16">
        <div className="card">
          <div className="flex justify-between items-center flex-wrap gap-10 mb-12">
            <div>
              <h2 className="text-base font-bold flex items-center gap-8 text-primary">
                <ClipboardCheck size={18} /> Pedidos de Compra Liberados para Recebimento na Doca
              </h2>
              <p className="text-xs text-muted mt-4">
                Entrada física permitida exclusivamente vinculada a um Pedido de Compra liberado (Tolerância: <strong>±{tolPct}%</strong> • Temperatura:{' '}
                <strong>{exigirTemp ? 'Obrigatória' : 'Recomendada'}</strong>).
              </p>
            </div>
            <div className="flex gap-8 flex-wrap">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfigEstacaoOpen(true)}>
                <Settings2 size={15} /> Configurar Zebra & Balança
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={carregarLista} disabled={loadingLista}>
                <RefreshCw size={15} className={loadingLista ? 'animate-spin' : ''} /> Atualizar
              </button>
            </div>
          </div>

          {loadingLista ? (
            <div className="p-24 text-center text-muted">Carregando pedidos liberados...</div>
          ) : pcs.length === 0 ? (
            <div className="p-32 text-center text-muted" style={{ border: '2px dashed var(--border)', borderRadius: 10 }}>
              <Package size={34} style={{ margin: '0 auto 10px', opacity: 0.4 }} />
              <div className="font-bold mb-4">Nenhum Pedido de Compra liberado para a operação.</div>
              <div className="text-xs">Peça ao comprador/analista para criar e aprovar um Pedido de Compra no módulo de Compras.</div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 14 }}>
              {pcs.map((pc) => {
                const sol = (pc.itens || []).reduce((s, i) => s + Number(i.qtd_kg_solicitada || 0), 0)
                const rec = (pc.itens || []).reduce((s, i) => s + Number(i.qtd_kg_recebida || 0), 0)
                const pct = sol > 0 ? Math.min(100, Number(((rec / sol) * 100).toFixed(1))) : 0
                return (
                  <div
                    key={pc.id}
                    className="card"
                    style={{ borderTop: '3px solid var(--primary)', display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    <div className="flex justify-between items-center">
                      <span className="font-mono font-bold text-primary text-base">{pc.codigo}</span>
                      <div className="flex gap-6">
                        {pc.txt_disponiveis_fornecedor > 0 && (
                          <span className="badge badge--info">{pc.txt_disponiveis_fornecedor} TXT(s) disponíveis</span>
                        )}
                        <span className={`badge ${pc.status === 'PARCIAL' ? 'badge--warning' : 'badge--success'}`}>{pc.status}</span>
                      </div>
                    </div>

                    <div>
                      <div className="font-bold text-sm">{pc.fornecedor_nome}</div>
                      <div className="text-xs text-muted">
                        {pc.fornecedor_sif ? `SIF ${pc.fornecedor_sif} • ` : ''}
                        {(pc.itens || []).length} item(ns) • Prev: {fmtDataBR(pc.previsao_entrega)}
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-4">
                        <span className="text-muted">Recebido: <strong className="text-cyan">{fmtKg(rec)}</strong></span>
                        <span className="text-muted">Pedido: <strong>{fmtKg(sol)}</strong> ({pct}%)</span>
                      </div>
                      <div style={{ height: 8, background: 'var(--bg-1)', borderRadius: 99, overflow: 'hidden', border: '1px solid var(--border)' }}>
                        <div
                          style={{
                            width: `${pct}%`,
                            height: '100%',
                            background: pct >= 100 - tolPct ? '#22c55e' : 'linear-gradient(90deg, #3b82f6, #06b6d4)',
                            transition: 'width 0.25s ease',
                          }}
                        />
                      </div>
                    </div>

                    <button type="button" className="btn btn--primary w-full" onClick={() => abrirPedido(pc)}>
                      Abrir Pedido na Doca →
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <ConfigEstacaoModal
          isOpen={configEstacaoOpen}
          onClose={() => setConfigEstacaoOpen(false)}
          onSaved={(newCfg) => setCfgEstacao(newCfg)}
        />
      </div>
    )
  }

  // ── RENDER: PEDIDO ABERTO NA DOCA (COCKPIT WIDESCREEN EM 2 COLUNAS) ─────────
  const solTotal = itensOrdenados.reduce((s, i) => s + i.sol, 0)
  const recTotal = itensOrdenados.reduce((s, i) => s + i.rec, 0)
  const pctTotal = solTotal > 0 ? Math.min(100, Number(((recTotal / solTotal) * 100).toFixed(1))) : 0
  const modoTxtLivre = modoDoca === 'BIPAGEM' && subModoBipagem === 'TXT'

  return (
    <div className="flex flex-col gap-12">
      {/* Barra Superior Compacta do Pedido na Doca */}
      <div
        className="card"
        style={{
          padding: '10px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ minWidth: 260 }}>
          <div className="flex items-center gap-8 flex-wrap">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                balancaConnRef.current?.disconnect?.()
                limparFilaBipagem()
                setPcDetalhe(null)
                carregarLista()
              }}
            >
              <ArrowLeft size={14} /> Voltar
            </button>
            <h2 className="text-base font-bold text-primary font-mono m-0">{pcDetalhe.codigo}</h2>
            <span className="font-bold text-sm">{pcDetalhe.fornecedor_nome}</span>
            {pcDetalhe.fornecedor_sif && <span className="badge badge--neutral">SIF {pcDetalhe.fornecedor_sif}</span>}
            {pcDetalhe.recebimento?.codigo && <span className="badge badge--info">{pcDetalhe.recebimento.codigo}</span>}
          </div>
          <div className="text-xs text-muted mt-4">
            Total: <strong>{fmtKg(solTotal)}</strong> • Recebido: <strong className="text-cyan">{fmtKg(recTotal)}</strong> ({pctTotal}%) •{' '}
            Tol.: <strong>±{tolPct}%</strong> • Temp.: <strong>{exigirTemp ? 'Obrigatória' : 'Recomendada'}</strong>
          </div>
          <div style={{ height: 6, background: 'var(--bg-0)', borderRadius: 99, overflow: 'hidden', marginTop: 6, border: '1px solid rgba(148,163,184,0.18)' }}>
            <div
              style={{
                width: `${pctTotal}%`,
                height: '100%',
                background: pctTotal >= 100 - tolPct ? 'linear-gradient(90deg, #16a34a, #22c55e)' : 'linear-gradient(90deg, #3b82f6, #06b6d4)',
                transition: 'width 0.25s ease',
              }}
            />
          </div>
        </div>

        <div className="flex items-end gap-8 flex-wrap">
          <div style={{ width: 82 }}>
            <label className="form-label" style={{ fontSize: 10, marginBottom: 2 }}>End. Doca</label>
            <input
              type="text"
              className="form-input font-mono"
              style={{ height: 32, padding: '4px 8px', fontSize: 12 }}
              value={enderecoDoca}
              onChange={(e) => setEnderecoDoca(e.target.value.toUpperCase())}
              placeholder="REC"
            />
          </div>

          <div style={{ width: 195 }}>
            <label className="form-label flex justify-between" style={{ fontSize: 10, marginBottom: 2 }}>
              <span>Palete LPN</span>
              <button
                type="button"
                className="text-cyan cursor-pointer"
                style={{ background: 'none', border: 'none', padding: 0, fontSize: 10 }}
                onClick={handleCriarPaleteRapido}
              >
                + Novo
              </button>
            </label>
            <select
              className="form-input"
              style={{ height: 32, padding: '4px 8px', fontSize: 12 }}
              value={paleteId}
              onChange={(e) => setPaleteId(e.target.value)}
            >
              <option value="">Sem palete (direto)</option>
              {paletesAbertos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.codigo} ({p.qtd_caixas || 0} cx)
                </option>
              ))}
            </select>
          </div>

          <div style={{ width: 105 }}>
            <label className="form-label" style={{ fontSize: 10, marginBottom: 2 }}>Nº NF (Opc.)</label>
            <input
              type="text"
              className="form-input font-mono"
              style={{ height: 32, padding: '4px 8px', fontSize: 12 }}
              value={numeroNf}
              onChange={(e) => setNumeroNf(e.target.value)}
              placeholder="Ex: 10293"
            />
          </div>

          <button type="button" className="btn btn--ghost btn--sm" style={{ height: 32 }} onClick={() => setConfigEstacaoOpen(true)}>
            <Settings2 size={14} /> Zebra & Balança
          </button>
          <button type="button" className="btn btn--secondary btn--sm" style={{ height: 32 }} onClick={() => setRelatorioPrint(pcDetalhe)}>
            <Printer size={14} /> Relatório (c/ Temp.)
          </button>
        </div>
      </div>

      {/* GRID COCKPIT EM 2 COLUNAS LADO A LADO */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))',
          gap: 12,
          alignItems: 'start',
        }}
      >
        {/* COLUNA ESQUERDA: ITENS DO PEDIDO + TEMPERATURA + FECHAMENTO */}
        <div className="flex flex-col gap-12" style={{ minWidth: 0 }}>
          <div className="card" style={{ padding: '12px 14px' }}>
            <div className="flex justify-between items-center flex-wrap gap-6 mb-8">
              <h3 className="text-xs font-bold uppercase text-muted m-0">
                {modoTxtLivre
                  ? `Itens do Pedido (${itensOrdenados.length}) — Bipagem TXT livre (qualquer ordem)`
                  : `Itens do Pedido (${itensOrdenados.length}) — Clique p/ pesar & informe °C`}
              </h3>
              <span className="text-xs text-muted">Concluídos descem p/ baixo</span>
            </div>

            <div className="flex flex-col gap-8" style={{ maxHeight: 'calc(100vh - 300px)', overflowY: 'auto', paddingRight: 2 }}>
              {itensOrdenados.map((it) => {
                const ativo = !modoTxtLivre && itemAtivo?.id === it.id
                const recemBipado = modoTxtLivre && ultimoBipadoTxt?.produto_id === it.produto_id
                const faltaTemp = exigirTemp && it.rec > 0 && it.temperatura_c == null
                return (
                  <div
                    key={it.id}
                    onClick={() => {
                      if (!modoTxtLivre) setItemAtivoId(it.id)
                    }}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      cursor: modoTxtLivre ? 'default' : 'pointer',
                      border: `1.5px solid ${
                        recemBipado
                          ? '#06b6d4'
                          : ativo
                            ? '#3b82f6'
                            : it.concluido
                              ? 'rgba(34,197,94,0.45)'
                              : it.rec > 0
                                ? 'rgba(59,130,246,0.45)'
                                : 'var(--border)'
                      }`,
                      background: recemBipado
                        ? 'rgba(6,182,212,0.12)'
                        : it.concluido
                          ? 'rgba(34,197,94,0.10)'
                          : ativo
                            ? 'rgba(56,189,248,0.08)'
                            : 'var(--bg-1)',
                      transition: 'all 0.15s',
                    }}
                  >
                    <div className="flex justify-between items-center flex-wrap gap-8">
                      <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                        <div className="flex items-center gap-6 flex-wrap">
                          <span className="font-mono text-xs text-muted">{it.produto_codigo}</span>
                          <strong className="text-sm">{it.produto_descricao}</strong>
                          {it.concluido ? (
                            <span className="badge badge--success">
                              <Check size={11} /> Concluído ({it.pct}%)
                            </span>
                          ) : (
                            <>
                              {it.rec > 0 && (
                                <span
                                  className="badge"
                                  style={{
                                    background: 'rgba(59,130,246,0.18)',
                                    color: '#60a5fa',
                                    border: '1px solid rgba(59,130,246,0.4)',
                                  }}
                                >
                                  {it.pct}%
                                </span>
                              )}
                              <span className="badge badge--warning">Falta {fmtKg(it.faltaKg)}</span>
                            </>
                          )}
                          {ativo && <span className="badge badge--info">Selecionado</span>}
                          {recemBipado && (
                            <span
                              className="badge"
                              style={{
                                background: 'rgba(6,182,212,0.2)',
                                color: '#22d3ee',
                                border: '1px solid rgba(6,182,212,0.45)',
                              }}
                            >
                              Último bipado
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted mt-4">
                          Pedido: <strong>{fmtKg(it.sol)}</strong> • Recebido: <strong className="text-cyan">{fmtKg(it.rec)}</strong> ({it.qtdCaixas} cx)
                        </div>
                        <div
                          style={{
                            height: 7,
                            background: 'var(--bg-0)',
                            borderRadius: 99,
                            overflow: 'hidden',
                            marginTop: 6,
                            border: '1px solid rgba(148,163,184,0.16)',
                          }}
                        >
                          <div
                            style={{
                              width: `${it.pct}%`,
                              height: '100%',
                              background: it.concluido
                                ? 'linear-gradient(90deg, #16a34a, #22c55e)'
                                : it.rec > 0
                                  ? 'linear-gradient(90deg, #3b82f6, #06b6d4)'
                                  : 'transparent',
                              borderRadius: 99,
                              transition: 'width 0.25s ease',
                            }}
                          />
                        </div>
                      </div>

                      {/* Amostragem Temperatura 1x por item */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-6"
                        style={{
                          padding: '5px 8px',
                          borderRadius: 8,
                          background: 'var(--bg-2)',
                          border: `1px solid ${faltaTemp ? 'var(--warning)' : 'var(--border)'}`,
                        }}
                      >
                        <Thermometer size={14} className={it.temperatura_c != null ? 'text-cyan' : 'text-muted'} />
                        <input
                          type="number"
                          step="0.1"
                          className="form-input"
                          style={{ width: 68, padding: '3px 6px', fontSize: 12, height: 28 }}
                          placeholder="Temp °C"
                          value={tempEdits[it.id] ?? ''}
                          onChange={(e) => setTempEdits((p) => ({ ...p, [it.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleSalvarTemperaturaItem(it)
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          style={{ padding: '4px 8px', fontSize: 11, height: 28 }}
                          disabled={salvandoTempId === it.id}
                          onClick={() => handleSalvarTemperaturaItem(it)}
                        >
                          {it.temperatura_c != null ? 'Atualizar °C' : 'Salvar °C'}
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* FECHAMENTO NA DOCA SEMPRE VISÍVEL LOGO ABAIXO DOS ITENS */}
          <div className="card" style={{ padding: '12px 14px' }}>
            <div className="flex flex-col gap-10">
              <div className="text-xs">
                {diagnosticoFechamento.tudoOk ? (
                  <span className="text-success font-bold flex items-center gap-6">
                    <CheckCircle2 size={16} /> Todos os itens dentro da tolerância (±{tolPct}%)! Pronto para finalizar.
                  </span>
                ) : (
                  <div className="text-warning flex items-start gap-6">
                    <AlertTriangle size={16} className="shrink-0 mt-2" />
                    <div>
                      <strong>Bloqueio operador (±{tolPct}%):</strong>{' '}
                      {diagnosticoFechamento.pendenciasPeso.length > 0 &&
                        `${diagnosticoFechamento.pendenciasPeso.length} item(ns) fora da margem. `}
                      {diagnosticoFechamento.pendenciasTemp.length > 0 &&
                        `Falta °C obrigatório em ${diagnosticoFechamento.pendenciasTemp.length} item(ns). `}
                      <span>Complete a pesagem/bipagem ou envie para o Analista.</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-8 flex-wrap justify-end">
                {!diagnosticoFechamento.tudoOk && (
                  <button
                    type="button"
                    className="btn btn--warning btn--sm"
                    disabled={finalizandoDoca || recTotal <= 0}
                    onClick={() => handleFinalizarPedidoDoca(true)}
                  >
                    <AlertTriangle size={14} /> Enviar Divergência p/ Analista
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--success"
                  disabled={finalizandoDoca || !diagnosticoFechamento.tudoOk}
                  onClick={() => handleFinalizarPedidoDoca(false)}
                >
                  <CheckCircle2 size={16} /> Finalizar Recebimento na Doca
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* COLUNA DIREITA: MESA DE OPERAÇÃO (3 MODOS) + CAIXAS RECEBIDAS */}
        <div className="flex flex-col gap-12" style={{ minWidth: 0 }}>
          <div className="card" style={{ padding: '12px 14px' }}>
            <div className="flex gap-6 flex-wrap mb-12 pb-10 border-b border-border">
              <button
                type="button"
                className={`btn btn--sm ${modoDoca === 'MANUAL' ? 'btn--primary' : 'btn--ghost'}`}
                style={{ flex: 1, minWidth: 165, justifyContent: 'center' }}
                onClick={() => {
                  setModoDoca('MANUAL')
                  setTimeout(() => pesoBrutoRef.current?.focus(), 60)
                }}
              >
                <Plus size={15} /> 1. Pesagem Manual
              </button>
              <button
                type="button"
                className={`btn btn--sm ${modoDoca === 'BALANCA' ? 'btn--primary' : 'btn--ghost'}`}
                style={{ flex: 1, minWidth: 165, justifyContent: 'center' }}
                onClick={() => setModoDoca('BALANCA')}
              >
                <Scale size={15} /> 2. Balança Serial
              </button>
              <button
                type="button"
                className={`btn btn--sm ${modoDoca === 'BIPAGEM' ? 'btn--primary' : 'btn--ghost'}`}
                style={{ flex: 1, minWidth: 165, justifyContent: 'center' }}
                onClick={() => {
                  const proxSub = txtDisponiveisFornecedor > 0 ? 'TXT' : 'DIRETO'
                  setModoDoca('BIPAGEM')
                  setSubModoBipagem(proxSub)
                  setTimeout(() => (proxSub === 'TXT' ? scanTxtRef.current?.focus() : scanDiretoRef.current?.focus()), 60)
                }}
              >
                <ScanBarcode size={15} /> 3. Bipagem (.TXT: {txtDisponiveisFornecedor})
              </button>
            </div>

            {/* MODO 1 e 2: PESAGEM MANUAL ou PESAGEM AUTOMÁTICA BALANÇA */}
            {(modoDoca === 'MANUAL' || modoDoca === 'BALANCA') && itemAtivo && (
              <div className="flex flex-col gap-10">
                <div className="p-8 rounded flex justify-between items-center flex-wrap gap-8" style={{ background: 'rgba(56,189,248,0.1)', border: '1px solid rgba(56,189,248,0.35)' }}>
                  <div>
                    <span className="text-xs text-cyan uppercase font-bold">Item Ativo:</span>{' '}
                    <strong className="text-sm">{itemAtivo.produto_codigo} — {itemAtivo.produto_descricao}</strong>
                  </div>
                  <span className="text-xs font-mono font-bold text-warning">
                    Falta: {fmtKg(itemAtivo.faltaKg)} (de {fmtKg(itemAtivo.sol)})
                  </span>
                </div>

                {modoDoca === 'BALANCA' && (
                  <div
                    className="p-12 rounded flex justify-between items-center flex-wrap gap-10"
                    style={{
                      background: balancaStatus === 'CONECTADA' ? 'rgba(16,185,129,0.1)' : 'var(--bg-1)',
                      border: `1px solid ${balancaStatus === 'CONECTADA' ? 'rgba(16,185,129,0.45)' : 'var(--border)'}`,
                    }}
                  >
                    <div className="flex items-center gap-10">
                      {balancaStatus === 'CONECTADA' ? <Wifi size={20} className="text-success" /> : <WifiOff size={20} className="text-muted" />}
                      <div>
                        <div className="text-xs font-bold uppercase text-muted">
                          Balança Serial ({cfgEstacao.balancaBaudRate || 9600} bps)
                        </div>
                        <div className="flex items-center gap-8">
                          <strong className="text-lg font-mono text-cyan">{balancaPeso.toFixed(3).replace('.', ',')} kg</strong>
                          {balancaStatus === 'CONECTADA' && (
                            <span className={`badge ${balancaEstavel ? 'badge--success' : 'badge--warning'}`}>
                              {balancaEstavel ? 'PESO ESTÁVEL' : 'OSCILANDO'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-8 flex-wrap">
                      <label className="flex items-center gap-6 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoGravarEstavel}
                          onChange={(e) => setAutoGravarEstavel(e.target.checked)}
                        />
                        Gravar ao estabilizar
                      </label>
                      <button
                        type="button"
                        className={`btn btn--sm ${balancaStatus === 'CONECTADA' ? 'btn--danger' : 'btn--info'}`}
                        disabled={!isWebSerialSupported() && balancaStatus !== 'CONECTADA'}
                        onClick={handleToggleBalanca}
                      >
                        <Scale size={14} /> {balancaStatus === 'CONECTADA' ? 'Desconectar' : 'Conectar Balança'}
                      </button>
                    </div>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleGravarCaixaPesada()
                  }}
                  className="flex flex-col gap-10"
                >
                  <PesagemTaraFields
                    taras={taras}
                    value={boxData}
                    onChange={(next, meta) => {
                      setBoxData(next)
                      setMetaPesagem(meta)
                    }}
                    permitirTaraManual
                    permitirLoteManual
                    pesoBrutoRef={pesoBrutoRef}
                    onEnterPesoBruto={() => handleGravarCaixaPesada()}
                  />

                  <div className="flex justify-between items-center flex-wrap gap-8 pt-4">
                    <div className="text-xs text-muted">
                      Impressão: <strong>{cfgEstacao.modoImpressao}</strong> • Auto:{' '}
                      <strong>{cfgEstacao.imprimirAutoAoSalvar ? 'Sim' : 'Não'}</strong>
                    </div>
                    <button type="submit" className="btn btn--primary" disabled={salvandoCaixa}>
                      <Printer size={16} />{' '}
                      {salvandoCaixa ? 'Salvando...' : 'Gravar Caixa & Imprimir Etiqueta'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* MODO 3: BIPAGEM (.TXT OU CADASTRO DIRETO POR EAN FÍSICO) */}
            {modoDoca === 'BIPAGEM' && (
              <div className="flex flex-col gap-12">
                {/* Alternador entre Bipagem TXT e Cadastro Direto por EAN Físico */}
                <div
                  className="flex gap-6 p-4 rounded"
                  style={{ background: 'var(--bg-1)', border: '1px solid var(--border)' }}
                >
                  <button
                    type="button"
                    className={`btn btn--sm ${subModoBipagem === 'TXT' ? 'btn--info' : 'btn--ghost'}`}
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => {
                      setSubModoBipagem('TXT')
                      setTimeout(() => scanTxtRef.current?.focus(), 60)
                    }}
                  >
                    <Barcode size={14} /> Via Arquivo .TXT ({txtDisponiveisFornecedor})
                  </button>
                  <button
                    type="button"
                    className={`btn btn--sm ${subModoBipagem === 'DIRETO' ? 'btn--primary' : 'btn--ghost'}`}
                    style={{ flex: 1, justifyContent: 'center' }}
                    onClick={() => {
                      setSubModoBipagem('DIRETO')
                      setTimeout(() => (eanDiretoConfirmado ? pesoBrutoDiretoRef.current?.focus() : scanDiretoRef.current?.focus()), 60)
                    }}
                  >
                    <Tag size={14} /> Cadastro Direto (EAN Físico)
                  </button>
                </div>

                {subModoBipagem === 'TXT' ? (
                  <>
                    {txtDisponiveisFornecedor === 0 ? (
                      <div
                        className="p-12 rounded flex justify-between items-center flex-wrap gap-10 text-xs font-bold"
                        style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.4)', color: '#fca5a5' }}
                      >
                        <div className="flex items-center gap-10" style={{ flex: '1 1 260px' }}>
                          <AlertTriangle size={18} className="shrink-0" />
                          <div>
                            Este fornecedor ({pcDetalhe.fornecedor_nome}) não possui arquivos TXT pré-importados pendentes.
                            Importe os arquivos `.txt` em <strong>Compras</strong> ou use o <strong>Cadastro Direto (EAN Físico)</strong> para bipar a etiqueta da caixa.
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() => {
                            setSubModoBipagem('DIRETO')
                            setTimeout(() => scanDiretoRef.current?.focus(), 60)
                          }}
                        >
                          <Tag size={14} /> Usar Cadastro Direto
                        </button>
                      </div>
                    ) : (
                      <div
                        className="p-10 rounded text-xs flex justify-between items-center flex-wrap gap-8"
                        style={{ background: 'rgba(6,182,212,0.1)', border: '1px solid rgba(6,182,212,0.35)' }}
                      >
                        <div>
                          <strong className="text-cyan">Bipagem Contínua (.TXT) — Não precisa esperar nem selecionar item!</strong>{' '}
                          Bipe todas as caixas em sequência rápida: o leitor limpa na hora e envia em lote automático.{' '}
                          (<strong>{txtDisponiveisFornecedor}</strong> pendente(s) no pool de {pcDetalhe.fornecedor_nome}.)
                        </div>
                        {pendentesSyncTxt > 0 && (
                          <span className="badge badge--info flex items-center gap-4">
                            <RefreshCw size={11} className="animate-spin" /> Sincronizando {pendentesSyncTxt} caixa(s)...
                          </span>
                        )}
                      </div>
                    )}

                    <form onSubmit={handleBiparModoTxt} className="flex gap-8 items-center">
                      <input
                        ref={scanTxtRef}
                        type="text"
                        autoFocus
                        className="form-input form-input--scanner"
                        style={{ flex: 1 }}
                        placeholder="Bipe várias caixas seguidas (qualquer ordem) sem precisar esperar..."
                        value={scanTxt}
                        onChange={(e) => setScanTxt(e.target.value)}
                      />
                      <button type="submit" className="btn btn--primary" disabled={!scanTxt.trim()}>
                        <Barcode size={16} /> Bipar Caixa
                      </button>
                    </form>

                    {ultimoBipadoTxt && (
                      <div
                        className="p-10 rounded flex justify-between items-center flex-wrap gap-8 text-xs"
                        style={{ background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.4)', color: '#bbf7d0' }}
                      >
                        <div className="flex items-center gap-8">
                          <CheckCircle2 size={16} color="#4ade80" className="shrink-0" />
                          <span>
                            <strong>Última bipada:</strong> {ultimoBipadoTxt.produto_codigo} — {ultimoBipadoTxt.produto_descricao} •{' '}
                            <strong>{fmtKg2(ultimoBipadoTxt.peso_kg)}</strong>
                            {ultimoBipadoTxt.qtd_pecas ? ` (${ultimoBipadoTxt.qtd_pecas} pç)` : ''} • EAN{' '}
                            <span className="font-mono">{ultimoBipadoTxt.ean_caixa}</span>
                          </span>
                        </div>
                        {(() => {
                          const itMatch = itensOrdenados.find((x) => x.produto_id === ultimoBipadoTxt.produto_id)
                          if (!itMatch) return null
                          return (
                            <span className="font-mono font-bold" style={{ color: itMatch.concluido ? '#4ade80' : '#38bdf8' }}>
                              {fmtKg(itMatch.rec)} / {fmtKg(itMatch.sol)} ({itMatch.pct}%)
                            </span>
                          )
                        })()}
                      </div>
                    )}

                    {preCaixasFornecedor.length > 0 && (
                      <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
                        <table className="table">
                          <thead>
                            <tr>
                              <th>EAN TXT</th>
                              <th>Produto</th>
                              <th style={{ textAlign: 'right' }}>Peso Líq.</th>
                              <th style={{ textAlign: 'right' }}>Peças</th>
                              <th>Lote / Validade</th>
                              <th style={{ textAlign: 'right' }}>Ação</th>
                            </tr>
                          </thead>
                          <tbody>
                            {preCaixasFornecedor.slice(0, 80).map((cx) => (
                              <tr key={cx.id}>
                                <td className="font-mono text-cyan font-bold">{cx.ean_caixa}</td>
                                <td className="text-sm">{cx.produto_codigo} — {cx.produto_descricao}</td>
                                <td style={{ textAlign: 'right' }} className="font-mono font-bold">{fmtKg(cx.peso_liquido_kg)}</td>
                                <td style={{ textAlign: 'right' }}>{cx.qtd_pecas ?? '-'}</td>
                                <td className="text-xs font-mono">{cx.lote || '-'} • {fmtDataBR(cx.validade)}</td>
                                <td style={{ textAlign: 'right' }}>
                                  <button
                                    type="button"
                                    className="btn btn--ghost btn--sm text-cyan"
                                    onClick={() => enfileirarBipagemTxt(cx.ean_caixa)}
                                    title="Confirmar recebimento desta caixa (caso etiqueta física esteja ilegível)"
                                  >
                                    <Barcode size={13} /> Bipar
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex flex-col gap-10">
                    {itemAtivo ? (
                      <div
                        className="p-8 rounded flex justify-between items-center flex-wrap gap-8"
                        style={{ background: 'rgba(56,189,248,0.1)', border: '1px solid rgba(56,189,248,0.35)' }}
                      >
                        <div>
                          <span className="text-xs text-cyan uppercase font-bold">Item Ativo:</span>{' '}
                          <strong className="text-sm">{itemAtivo.produto_codigo} — {itemAtivo.produto_descricao}</strong>
                        </div>
                        <span className="text-xs font-mono font-bold text-warning">
                          Falta: {fmtKg(itemAtivo.faltaKg)} (de {fmtKg(itemAtivo.sol)})
                        </span>
                      </div>
                    ) : (
                      <div className="p-10 rounded text-xs text-warning" style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)' }}>
                        Selecione um produto do pedido na coluna à esquerda para iniciar o cadastro direto.
                      </div>
                    )}

                    {!eanDiretoConfirmado ? (
                      <div className="flex flex-col gap-8">
                        <form onSubmit={handleConfirmarEanDireto} className="flex gap-8 items-center">
                          <input
                            ref={scanDiretoRef}
                            type="text"
                            className="form-input form-input--scanner"
                            style={{ flex: 1 }}
                            placeholder="Bipe o código de barras (EAN) original da caixa física e pressione Enter..."
                            value={scanDireto}
                            onChange={(e) => setScanDireto(e.target.value)}
                            disabled={!itemAtivo}
                          />
                          <button type="submit" className="btn btn--primary" disabled={!itemAtivo || !scanDireto.trim()}>
                            <ScanBarcode size={16} /> Ler Etiqueta
                          </button>
                        </form>
                        <div className="text-xs text-muted">
                          Sem arquivo `.txt`? Bipe a etiqueta que já veio na caixa — o sistema mantém o <strong>EAN original</strong> e abre logo abaixo a tara, peso, peças, data e validade para gravar direto.
                        </div>
                      </div>
                    ) : (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          handleGravarCaixaPesada(null, {
                            eanCustom: eanDiretoConfirmado,
                            imprimirAutoOverride: imprimirNoCadastroDireto,
                          })
                        }}
                        className="flex flex-col gap-10"
                      >
                        <div
                          className="p-10 rounded flex justify-between items-center flex-wrap gap-8"
                          style={{ background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.45)' }}
                        >
                          <div className="flex items-center gap-8 flex-wrap">
                            <span className="badge badge--success">EAN Original Bipado</span>
                            <strong className="font-mono text-sm text-cyan">{eanDiretoConfirmado}</strong>
                          </div>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            disabled={salvandoCaixa}
                            onClick={() => {
                              setEanDiretoConfirmado('')
                              setScanDireto('')
                              setTimeout(() => scanDiretoRef.current?.focus(), 60)
                            }}
                          >
                            <X size={14} /> Trocar EAN
                          </button>
                        </div>

                        <PesagemTaraFields
                          taras={taras}
                          value={boxData}
                          onChange={(next, meta) => {
                            setBoxData(next)
                            setMetaPesagem(meta)
                          }}
                          permitirTaraManual
                          permitirLoteManual
                          pesoBrutoRef={pesoBrutoDiretoRef}
                          onEnterPesoBruto={() =>
                            handleGravarCaixaPesada(null, {
                              eanCustom: eanDiretoConfirmado,
                              imprimirAutoOverride: imprimirNoCadastroDireto,
                            })
                          }
                        />

                        <div className="flex justify-between items-center flex-wrap gap-8 pt-4">
                          <label className="flex items-center gap-6 text-xs cursor-pointer text-muted">
                            <input
                              type="checkbox"
                              checked={imprimirNoCadastroDireto}
                              onChange={(e) => setImprimirNoCadastroDireto(e.target.checked)}
                            />
                            Imprimir etiqueta Zebra ao salvar (opcional — caixa já tem etiqueta física)
                          </label>
                          <div className="flex gap-8">
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              disabled={salvandoCaixa}
                              onClick={() => {
                                setEanDiretoConfirmado('')
                                setScanDireto('')
                                setTimeout(() => scanDiretoRef.current?.focus(), 60)
                              }}
                            >
                              Cancelar
                            </button>
                            <button type="submit" className="btn btn--success" disabled={salvandoCaixa}>
                              {salvandoCaixa ? (
                                <>
                                  <RefreshCw size={15} className="animate-spin" /> Gravando Caixa...
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 size={16} /> Gravar Caixa c/ EAN Original
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* CAIXAS RECEBIDAS NESTE PEDIDO SEMPRE VISÍVEL ABAIXO DA MESA */}
          <div className="card" style={{ padding: '12px 14px' }}>
            <div className="flex justify-between items-center flex-wrap gap-8 mb-8">
              <h4 className="text-xs font-bold uppercase text-muted flex items-center gap-8 m-0">
                <Layers size={15} className="text-success" /> Caixas Recebidas Neste Pedido ({(pcDetalhe.caixas_bipadas || []).length})
              </h4>
              {(() => {
                const qtdEmRec = (pcDetalhe.caixas_bipadas || []).filter((c) =>
                  ['REC', 'DOCA'].includes(String(c.endereco || 'REC').toUpperCase()),
                ).length
                if (qtdEmRec === 0) return null
                return (
                  <button
                    type="button"
                    className="btn btn--info btn--sm"
                    onClick={() => setModalEnderecarOpen(true)}
                  >
                    <MapPin size={13} /> Endereçar em Lote ({qtdEmRec} cx em REC)
                  </button>
                )
              })()}
            </div>
            {(pcDetalhe.caixas_bipadas || []).length === 0 ? (
              <div className="text-xs text-muted py-8">
                Nenhuma caixa lançada neste pedido ainda. Pese ou bipe uma caixa acima para vê-la aqui instantaneamente.
              </div>
            ) : (
              <div className="table-wrap mt-8" style={{ maxHeight: 220, overflowY: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>EAN / Etiqueta</th>
                      <th>Produto</th>
                      <th>Lote / Val.</th>
                      <th style={{ textAlign: 'right' }}>Pç</th>
                      <th style={{ textAlign: 'right' }}>Peso Líq.</th>
                      <th>End.</th>
                      <th style={{ textAlign: 'right' }}>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pcDetalhe.caixas_bipadas.map((c) => (
                      <tr key={c.id}>
                        <td className="font-mono font-bold text-cyan text-xs">{c.ean_caixa}</td>
                        <td className="text-xs">{c.produto_codigo} — {c.produto_descricao}</td>
                        <td className="text-xs font-mono">{c.lote || '-'} • {fmtDataBR(c.validade)}</td>
                        <td style={{ textAlign: 'right' }} className="text-xs">{c.qtd_pecas ?? '-'}</td>
                        <td style={{ textAlign: 'right' }} className="font-mono font-bold text-xs">{fmtKg(c.peso_kg)}</td>
                        <td className="font-mono text-xs">{c.endereco || 'REC'}</td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="flex justify-end gap-6">
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() => despacharImpressaoEtiqueta([c], { onAbrirModal: (ets) => setEtiquetaPreview(ets) })}
                              title="Imprimir etiqueta Zebra desta caixa"
                            >
                              <Printer size={13} /> Imprimir
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm text-danger"
                              onClick={() => abrirModalExcluirCaixa(c)}
                              title="Excluir/estornar esta caixa do recebimento"
                            >
                              <Trash2 size={13} /> Excluir
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      <EtiquetaZebraModal
        isOpen={Boolean(etiquetaPreview)}
        etiquetas={etiquetaPreview || []}
        autoPrint={false}
        onClose={() => setEtiquetaPreview(null)}
        titulo="Etiqueta da Caixa Recebida"
      />

      {relatorioPrint && (
        <RelatorioRecebimentoPrint
          pedido={relatorioPrint}
          onClose={() => setRelatorioPrint(null)}
          autoPrint
        />
      )}

      <ConfigEstacaoModal
        isOpen={configEstacaoOpen}
        onClose={() => setConfigEstacaoOpen(false)}
        onSaved={(newCfg) => setCfgEstacao(newCfg)}
      />

      {/* MODAL INTERNO DE ENDEREÇAMENTO EM LOTE (REC -> CÂMARA) */}
      {modalEnderecarOpen && (
        <div
          className="modal-overlay"
          style={{ padding: 14, zIndex: 1100 }}
          onClick={(e) => !enderecandoLote && e.target === e.currentTarget && setModalEnderecarOpen(false)}
        >
          <div className="card" style={{ width: '96vw', maxWidth: 470, padding: 0, overflow: 'hidden', background: 'var(--bg-1)', border: '1px solid rgba(56,189,248,0.45)' }}>
            <div className="flex justify-between items-center p-16" style={{ background: 'var(--bg-2)', borderBottom: '1px solid var(--border)' }}>
              <div>
                <h3 className="text-base font-bold m-0 flex items-center gap-8 text-cyan">
                  <MapPin size={18} /> Endereçar Caixas do {pcDetalhe.codigo}
                </h3>
                <div className="text-xs text-muted mt-2">
                  Move todas as caixas deste pedido que estão na Doca (REC) direto para a câmara, sem bipar uma por uma.
                </div>
              </div>
              <button type="button" className="btn-icon" disabled={enderecandoLote} onClick={() => setModalEnderecarOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleEnderecarCaixasDoPedido} className="p-16 flex flex-col gap-14">
              <div>
                <label className="form-label">Endereço de Destino *</label>
                <SmartSearchSelect
                  items={locaisDestino}
                  value={destinoEnderecar}
                  onChange={(val) => setDestinoEnderecar(val)}
                  icon="location"
                  getValue={(l) => String(l.endereco || '')}
                  getCode={(l) => String(l.endereco || '')}
                  getLabel={(l) => `${l.endereco}${l.tipo_armazenamento ? ` (${l.tipo_armazenamento})` : ''}`}
                  emptyLabel="-- Selecione o endereço (ex: 1R-01-1) --"
                  placeholder="Pesquisar endereço da câmara..."
                  modalTitle="Selecionar Endereço de Destino"
                />
              </div>
              <div className="flex justify-end gap-8 pt-6 border-t border-border">
                <button type="button" className="btn btn--ghost" disabled={enderecandoLote} onClick={() => setModalEnderecarOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn--success" disabled={enderecandoLote || !destinoEnderecar}>
                  {enderecandoLote ? (
                    <>
                      <RefreshCw size={15} className="animate-spin" /> Endereçando...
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

      {/* MODAL INTERNO DE CONFIRMAÇÃO DE EXCLUSÃO DE CAIXA RECEBIDA (COM MOTIVO OBRIGATÓRIO) */}
      {caixaParaExcluir && (
        <div
          className="modal-overlay"
          style={{ padding: 14, zIndex: 1100 }}
          onClick={(e) => !excluindoCaixa && e.target === e.currentTarget && setCaixaParaExcluir(null)}
        >
          <div
            className="card"
            style={{
              width: '96vw',
              maxWidth: 500,
              padding: 0,
              background: 'var(--bg-1)',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              overflow: 'hidden',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
            }}
          >
            {/* Header Perigo */}
            <div
              className="flex justify-between items-center p-16"
              style={{
                background: 'linear-gradient(135deg, rgba(239,68,68,0.18), rgba(15,23,42,0.92))',
                borderBottom: '1px solid rgba(239,68,68,0.28)',
              }}
            >
              <div className="flex items-center gap-10">
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: 'rgba(239,68,68,0.2)',
                    border: '1px solid rgba(239,68,68,0.45)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#f87171',
                  }}
                >
                  <Trash2 size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold m-0" style={{ color: '#fecaca' }}>
                    Excluir Caixa do Recebimento
                  </h3>
                  <div className="text-xs text-muted">
                    O peso será estornado do pedido {pcDetalhe.codigo} e registrado na auditoria.
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn-icon"
                disabled={excluindoCaixa}
                onClick={() => setCaixaParaExcluir(null)}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleConfirmarExclusaoCaixa} className="p-16 flex flex-col gap-14">
              {/* Resumo da Caixa */}
              <div
                className="p-12 rounded flex flex-col gap-4"
                style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}
              >
                <div className="flex justify-between items-center gap-8 flex-wrap">
                  <span className="font-mono font-bold text-cyan text-sm">{caixaParaExcluir.ean_caixa}</span>
                  <span className="badge badge--warning font-mono">{fmtKg(caixaParaExcluir.peso_kg)}</span>
                </div>
                <div className="text-sm font-bold">
                  {caixaParaExcluir.produto_codigo} — {caixaParaExcluir.produto_descricao}
                </div>
                <div className="text-xs text-muted font-mono">
                  Lote {caixaParaExcluir.lote || '-'} • Val {fmtDataBR(caixaParaExcluir.validade)} •{' '}
                  {caixaParaExcluir.qtd_pecas ? `${caixaParaExcluir.qtd_pecas} pç • ` : ''}
                  End. {caixaParaExcluir.endereco || 'REC'}
                </div>
              </div>

              {/* Seleção do Motivo Obrigatório */}
              <div className="flex flex-col gap-8">
                <label className="form-label m-0">Selecione o motivo da exclusão *</label>
                {MOTIVOS_EXCLUSAO_CAIXA.map((m) => {
                  const ativo = motivoExclusao === m.id
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={excluindoCaixa}
                      onClick={() => setMotivoExclusao(m.id)}
                      style={{
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: 10,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: 10,
                        background: ativo ? 'rgba(239, 68, 68, 0.16)' : 'var(--bg-2)',
                        border: `1.5px solid ${ativo ? '#ef4444' : 'var(--border)'}`,
                        transition: 'all 0.15s',
                      }}
                    >
                      <div>
                        <div className="text-sm font-bold" style={{ color: ativo ? '#fecaca' : 'var(--text-primary)' }}>
                          {m.titulo}
                        </div>
                        <div className="text-xs text-muted mt-2">{m.descricao}</div>
                      </div>
                      <div
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          flexShrink: 0,
                          marginTop: 2,
                          border: `2px solid ${ativo ? '#ef4444' : 'var(--border)'}`,
                          background: ativo ? '#ef4444' : 'transparent',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#fff',
                        }}
                      >
                        {ativo && <Check size={12} />}
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="form-group m-0">
                <label className="form-label">Observação adicional (opcional)</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ex: Pesagem correta era 20,45 kg..."
                  value={obsExclusao}
                  onChange={(e) => setObsExclusao(e.target.value)}
                  disabled={excluindoCaixa}
                />
              </div>

              <div className="flex justify-end gap-8 pt-6 border-t border-border">
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={excluindoCaixa}
                  onClick={() => setCaixaParaExcluir(null)}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn--danger"
                  disabled={excluindoCaixa || !motivoExclusao}
                >
                  {excluindoCaixa ? (
                    <>
                      <RefreshCw size={15} className="animate-spin" /> Excluindo...
                    </>
                  ) : (
                    <>
                      <Trash2 size={15} /> Confirmar Exclusão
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

export default RecebimentoPedidoDoca
