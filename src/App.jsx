import React, { Suspense, lazy } from 'react'
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { ShieldAlert, Loader2 } from 'lucide-react'
import { Layout } from './components/Layout/Layout'
import { useAppStore } from './store/appStore'
import { isCliente, isMaster, temPermissao, temAlgumaPermissao } from './utils/permissoes'
import { GlobalConfirmDialog } from './components/shared/ModalDialog'
import { Login } from './pages/Login'

// Helper de code-splitting para exports nomeados (carrega cada módulo sob demanda)
const lazyNamed = (loader, name) => lazy(() => loader().then((m) => ({ default: m[name] })))

// Pages (Lazy-loaded — bundle inicial enxuto para carregamento rápido no celular/4G)
const Dashboard = lazyNamed(() => import('./pages/Dashboard'), 'Dashboard')
const PortalCliente = lazyNamed(() => import('./pages/PortalCliente'), 'PortalCliente')
const Relatorios = lazyNamed(() => import('./pages/Relatorios'), 'Relatorios')
const EstoqueEnderecos = lazyNamed(() => import('./pages/EstoqueEnderecos'), 'EstoqueEnderecos')
const Recebimento = lazyNamed(() => import('./pages/Recebimento'), 'Recebimento')
const Movimentacao = lazyNamed(() => import('./pages/Movimentacao'), 'Movimentacao')
const Inventario = lazyNamed(() => import('./pages/Inventario'), 'Inventario')
const InventarioOperador = lazyNamed(() => import('./pages/InventarioOperador'), 'InventarioOperador')
const InventarioConciliacao = lazyNamed(() => import('./pages/InventarioConciliacao'), 'InventarioConciliacao')
const ConsultaEstoque = lazyNamed(() => import('./pages/ConsultaEstoque'), 'ConsultaEstoque')
const Produtos = lazyNamed(() => import('./pages/Produtos'), 'Produtos')
const Rastreabilidade = lazyNamed(() => import('./pages/Rastreabilidade'), 'Rastreabilidade')
const Producao = lazyNamed(() => import('./pages/Producao'), 'Producao')
const Saida = lazyNamed(() => import('./pages/Saida'), 'Saida')
const Pedidos = lazyNamed(() => import('./pages/Pedidos'), 'Pedidos')
const Desmembramento = lazyNamed(() => import('./pages/Desmembramento'), 'Desmembramento')
const Locais = lazyNamed(() => import('./pages/Locais'), 'Locais')
const Operadores = lazyNamed(() => import('./pages/Operadores'), 'Operadores')
const MapaCapacidade = lazyNamed(() => import('./pages/MapaCapacidade'), 'MapaCapacidade')
const ColetorHome = lazyNamed(() => import('./pages/ColetorHome'), 'ColetorHome')
const EstoqueMinimo = lazyNamed(() => import('./pages/EstoqueMinimo'), 'EstoqueMinimo')
const Taras = lazyNamed(() => import('./pages/Taras'), 'Taras')
const ReimpressaoEtiquetas = lazyNamed(() => import('./pages/ReimpressaoEtiquetas'), 'ReimpressaoEtiquetas')
const Clientes = lazyNamed(() => import('./pages/Clientes'), 'Clientes')
const Fornecedores = lazyNamed(() => import('./pages/Fornecedores'), 'Fornecedores')
const Vendedores = lazyNamed(() => import('./pages/Vendedores'), 'Vendedores')
const TransportadorasRotas = lazyNamed(() => import('./pages/TransportadorasRotas'), 'TransportadorasRotas')
const EmpresasFiliais = lazyNamed(() => import('./pages/EmpresasFiliais'), 'EmpresasFiliais')
const ParametrosComerciais = lazyNamed(() => import('./pages/ParametrosComerciais'), 'ParametrosComerciais')
const CentralPendencias = lazyNamed(() => import('./pages/CentralPendencias'), 'CentralPendencias')
const WhatsappInbox = lazyNamed(() => import('./pages/WhatsappInbox'), 'WhatsappInbox')
const Compras = lazyNamed(() => import('./pages/Compras'), 'Compras')
const MapaProducao = lazyNamed(() => import('./pages/MapaProducao'), 'MapaProducao')
const Devolucao = lazyNamed(() => import('./pages/Devolucao'), 'Devolucao')
const Roteirizacao = lazyNamed(() => import('./pages/Roteirizacao'), 'Roteirizacao')
const MotoristaHub = lazyNamed(() => import('./pages/MotoristaHub'), 'MotoristaHub')
const MotoristaRastreio = lazyNamed(() => import('./pages/MotoristaRastreio'), 'MotoristaRastreio')
const PedidoRastreio = lazyNamed(() => import('./pages/PedidoRastreio'), 'PedidoRastreio')
const Financeiro = lazyNamed(() => import('./pages/Financeiro'), 'Financeiro')
const DreGerencial = lazyNamed(() => import('./pages/DreGerencial'), 'DreGerencial')
const Fiscal = lazyNamed(() => import('./pages/Fiscal'), 'Fiscal')
const PdvCaixa = lazyNamed(() => import('./pages/PdvCaixa'), 'PdvCaixa')
const AcougueOperacao = lazyNamed(() => import('./pages/AcougueOperacao'), 'AcougueOperacao')
const GerenciadorAcougue = lazyNamed(() => import('./pages/GerenciadorAcougue'), 'GerenciadorAcougue')
const InventarioLoja = lazyNamed(() => import('./pages/InventarioLoja'), 'InventarioLoja')
const ClientesVarejo = lazyNamed(() => import('./pages/ClientesVarejo'), 'ClientesVarejo')
const TabelasPreco = lazyNamed(() => import('./pages/TabelasPreco'), 'TabelasPreco')
const EmporioEstoque = lazyNamed(() => import('./pages/EmporioEstoque'), 'EmporioEstoque')
const Interunidades = lazyNamed(() => import('./pages/Interunidades'), 'Interunidades')
const InsumosColeta = lazyNamed(() => import('./pages/InsumosColeta'), 'InsumosColeta')
const ForcaVendasMobile = lazyNamed(() => import('./pages/ForcaVendasMobile'), 'ForcaVendasMobile')
const GovernancaPerdas = lazyNamed(() => import('./pages/GovernancaPerdas'), 'GovernancaPerdas')
const ManualGoLive = lazyNamed(() => import('./pages/ManualGoLive'), 'ManualGoLive')

function PageLoader() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 260, gap: 10, color: 'var(--text-muted)' }}>
      <Loader2 size={26} className="spin" style={{ color: 'var(--primary)' }} />
      <span className="text-xs font-semibold">Carregando módulo...</span>
    </div>
  )
}

function AcessoNegado({ mensagem }) {
  return (
    <div className="p-24">
      <div className="card p-32 text-center border border-danger/30 bg-danger/5 max-w-[520px] mx-auto mt-32">
        <ShieldAlert size={40} className="text-danger mx-auto mb-12" />
        <h2 className="text-lg font-bold mb-8">Acesso não autorizado</h2>
        <p className="text-sm text-muted">
          {mensagem || 'Seu usuário não possui permissão para acessar esta funcionalidade.'}
        </p>
      </div>
    </div>
  )
}

function RequirePermissao({ permissoes = null, allowCliente = false, masterOnly = false, element }) {
  const { operador } = useAppStore()
  if (!operador) return <Navigate to="/login" replace />

  if (isCliente(operador) && !allowCliente) {
    return <Navigate to="/portal-cliente" replace />
  }

  if (masterOnly && !isMaster(operador)) {
    return <AcessoNegado />
  }

  if (Array.isArray(permissoes) && permissoes.length > 0 && !temAlgumaPermissao(operador, permissoes)) {
    return <AcessoNegado />
  }

  return element
}

function HomeWrapper() {
  const { operador } = useAppStore()
  if (isCliente(operador)) {
    return <Navigate to="/portal-cliente" replace />
  }
  const perfilUp = String(operador?.perfil || '').toUpperCase()
  if (perfilUp === 'CAIXA_PDV') {
    return <Navigate to="/pdv" replace />
  }
  if (perfilUp === 'ACOUGUE_BALCAO') {
    return <Navigate to="/acougue" replace />
  }
  const isMobile = window.innerWidth <= 768
  if (isMobile || !temPermissao(operador, 'dashboard_executivo')) {
    return <ColetorHome />
  }
  return <Dashboard />
}

function App() {
  return (
    <Router>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/motorista" element={<MotoristaHub />} />
          <Route path="/motorista/:qrToken" element={<MotoristaRastreio />} />
          <Route path="/rastreio-pedido/:rastreioToken" element={<PedidoRastreio />} />

          {/* Rotas protegidas (dentro do Layout principal) */}
          <Route path="/" element={<Layout />}>
            <Route index element={<HomeWrapper />} />
            <Route path="dashboard" element={<RequirePermissao permissoes={['dashboard_executivo']} element={<Dashboard />} />} />
            <Route path="portal-cliente" element={<RequirePermissao allowCliente={true} element={<PortalCliente />} />} />
            <Route path="estoque" element={<RequirePermissao permissoes={['estoque_enderecos']} element={<EstoqueEnderecos />} />} />
            <Route path="estoque-enderecos" element={<Navigate to="/estoque" replace />} />
            <Route path="recebimento" element={<RequirePermissao permissoes={['recebimento', 'recebimento_consultar']} element={<Recebimento />} />} />
            <Route path="compras" element={<RequirePermissao permissoes={['compras']} element={<Compras />} />} />
            <Route path="governanca-perdas" element={<RequirePermissao permissoes={['compras', 'relatorios_estoque', 'dashboard_executivo', 'financeiro']} element={<GovernancaPerdas />} />} />
            <Route path="movimentacao" element={<RequirePermissao permissoes={['movimentacao', 'movimentacao_consultar']} element={<Movimentacao />} />} />
            <Route path="mapa-producao" element={<RequirePermissao permissoes={['mapa_producao', 'producao_criar_op']} element={<MapaProducao />} />} />
            <Route path="producao" element={<RequirePermissao permissoes={['retorno_producao', 'producao_entrada', 'producao_saida', 'producao_criar_op']} element={<Producao />} />} />
            <Route path="desmembramento" element={<RequirePermissao permissoes={['desmembramento']} element={<Desmembramento />} />} />
            <Route path="reimpressao" element={<RequirePermissao permissoes={['reimpressao']} element={<ReimpressaoEtiquetas />} />} />
            <Route path="taras" element={<RequirePermissao permissoes={['taras']} element={<Taras />} />} />
            <Route path="pendencias" element={<RequirePermissao permissoes={['pedidos', 'financeiro', 'financeiro_pedidos', 'compras', 'producao_criar_op', 'roteirizacao', 'dashboard_executivo']} element={<CentralPendencias />} />} />
            <Route path="whatsapp-inbox" element={<RequirePermissao masterOnly={true} element={<WhatsappInbox />} />} />
            <Route path="pedidos" element={<RequirePermissao permissoes={['pedidos', 'financeiro_pedidos']} element={<Pedidos />} />} />
            <Route path="forca-vendas" element={<RequirePermissao permissoes={['pedidos', 'financeiro_pedidos', 'clientes', 'vendedores']} element={<ForcaVendasMobile />} />} />
            <Route path="fiscal" element={<RequirePermissao permissoes={['fiscal', 'devolucao_fiscal', 'parametros_comerciais']} element={<Fiscal />} />} />
            <Route path="pdv" element={<RequirePermissao permissoes={['pdv_caixa', 'varejo_acougue']} element={<PdvCaixa />} />} />
            <Route path="acougue" element={<RequirePermissao permissoes={['varejo_acougue']} element={<AcougueOperacao />} />} />
            <Route path="gerenciador-acougue" element={<RequirePermissao permissoes={['varejo_acougue', 'pdv_caixa']} element={<GerenciadorAcougue />} />} />
            <Route path="inventario-loja" element={<RequirePermissao permissoes={['varejo_acougue', 'inventario_gestao', 'inventario_coletor']} element={<InventarioLoja />} />} />
            <Route path="clientes-varejo" element={<RequirePermissao permissoes={['pdv_caixa', 'varejo_acougue', 'clientes']} element={<ClientesVarejo />} />} />
            <Route path="tabelas-preco" element={<RequirePermissao permissoes={['varejo_acougue', 'pdv_caixa', 'produtos', 'pedidos', 'parametros_comerciais']} element={<TabelasPreco />} />} />
            <Route path="emporio" element={<RequirePermissao permissoes={['varejo_acougue', 'pdv_caixa', 'compras']} element={<EmporioEstoque />} />} />
            <Route path="loja" element={<Navigate to="/gerenciador-acougue" replace />} />
            <Route path="interunidades" element={<RequirePermissao permissoes={['interunidades', 'fiscal', 'varejo_acougue']} element={<Interunidades />} />} />
            <Route path="insumos-coleta" element={<RequirePermissao permissoes={['insumos_coleta', 'compras', 'varejo_acougue']} element={<InsumosColeta />} />} />
            <Route path="financeiro" element={<RequirePermissao permissoes={['financeiro', 'financeiro_pedidos']} element={<Financeiro />} />} />
            <Route path="dre" element={<RequirePermissao permissoes={['financeiro', 'financeiro_pedidos', 'dashboard_executivo']} element={<DreGerencial />} />} />
            <Route path="roteirizacao" element={<RequirePermissao permissoes={['roteirizacao', 'roteirizacao_carregamento', 'pedidos', 'saida', 'expedicao', 'transportadoras']} element={<Roteirizacao />} />} />
            <Route path="saida" element={<RequirePermissao permissoes={['saida', 'expedicao']} element={<Saida />} />} />
            <Route path="devolucao" element={<RequirePermissao permissoes={['devolucao', 'devolucao_fiscal', 'saida', 'expedicao', 'recebimento', 'pedidos', 'financeiro_pedidos']} element={<Devolucao />} />} />
            <Route path="inventario" element={<RequirePermissao permissoes={['inventario_coletor', 'inventario_divergencias', 'inventario_gestao', 'inventario_carga_inicial']} element={<Inventario />} />} />
            <Route path="inventario/coletor" element={<RequirePermissao permissoes={['inventario_coletor']} element={<InventarioOperador />} />} />
            <Route path="inventario/conciliacao/:id" element={<RequirePermissao permissoes={['inventario_gestao', 'inventario_divergencias']} element={<InventarioConciliacao />} />} />
            <Route path="rastreabilidade" element={<RequirePermissao permissoes={['rastreabilidade']} element={<Rastreabilidade />} />} />
            <Route path="produtos" element={<RequirePermissao permissoes={['produtos']} element={<Produtos />} />} />
            <Route path="locais" element={<RequirePermissao permissoes={['locais']} element={<Locais />} />} />
            <Route path="operadores" element={<RequirePermissao permissoes={['operadores', 'perfis_gerenciar']} element={<Operadores />} />} />
            <Route path="mapa" element={<RequirePermissao permissoes={['estoque_enderecos']} element={<MapaCapacidade />} />} />
            <Route path="ean-editor" element={<Navigate to="/" replace />} />
            <Route path="consulta-estoque" element={<RequirePermissao permissoes={['consulta_estoque', 'consulta_endereco']} element={<ConsultaEstoque />} />} />
            <Route path="consulta-endereco" element={<Navigate to="/consulta-estoque?aba=endereco" replace />} />
            <Route path="relatorios" element={<RequirePermissao permissoes={['relatorios_producao', 'relatorios_estoque']} allowCliente={true} element={<Relatorios />} />} />
            <Route path="estoque-minimo" element={<RequirePermissao permissoes={['relatorios_estoque', 'compras', 'dashboard_executivo']} element={<EstoqueMinimo />} />} />
            <Route path="clientes" element={<RequirePermissao permissoes={['clientes', 'pedidos', 'financeiro_pedidos']} element={<Clientes />} />} />
            <Route path="fornecedores" element={<RequirePermissao permissoes={['fornecedores']} element={<Fornecedores />} />} />
            <Route path="vendedores" element={<RequirePermissao permissoes={['vendedores', 'operadores']} element={<Vendedores />} />} />
            <Route path="transportadoras" element={<RequirePermissao permissoes={['transportadoras', 'roteirizacao']} element={<TransportadorasRotas />} />} />
            <Route path="tipos-veiculo" element={<Navigate to="/transportadoras?aba=veiculos" replace />} />
            <Route path="filiais" element={<RequirePermissao permissoes={['empresas_filiais']} element={<EmpresasFiliais />} />} />
            <Route path="parametros-comerciais" element={<RequirePermissao permissoes={['parametros_comerciais']} element={<ParametrosComerciais />} />} />
            <Route path="golive-manual" element={<RequirePermissao permissoes={['dashboard_executivo', 'operadores', 'empresas_filiais', 'configurar_sistema']} element={<ManualGoLive />} />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <GlobalConfirmDialog />
    </Router>
  )
}

export default App
