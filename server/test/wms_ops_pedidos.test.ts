import test from 'node:test'
import assert from 'node:assert/strict'
import { createDbConnection } from '../src/db/client.js'
import { runMigrationsAndSeed } from '../src/db/migrate.js'
import { buildApp } from '../src/app.js'

const TEST_ENV = {
  NODE_ENV: 'test' as const,
  PG_DRIVER: 'pglite' as const,
  PGLITE_DATA_DIR: 'memory://',
  JWT_SECRET: 'test-jwt-secret-fase0-parte2-wms-erp-2026',
  CORS_ORIGIN: 'http://localhost:5173',
}

async function setupBaseApp() {
  const conn = await createDbConnection(TEST_ENV)
  await runMigrationsAndSeed(conn)
  const app = await buildApp(conn, TEST_ENV)

  const loginRes = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { login: 'Luciano', senha: '7410' },
  })
  assert.equal(loginRes.statusCode, 200)
  const token = loginRes.json().token as string
  const headers = { authorization: `Bearer ${token}` }

  // Criar produtos base (MP + PA + PA Extra)
  const mpRes = await app.inject({
    method: 'POST',
    url: '/api/cadastros/produtos',
    headers,
    payload: {
      codigo: '10010',
      descricao: 'PESCOCO BOVINO T7',
      tipo_produto: 'Materia Prima',
      valor_unitario: 24.5,
      unidade: 'KG',
    },
  })
  assert.equal(mpRes.statusCode, 201)
  const mpId = mpRes.json().id as string

  const paRes = await app.inject({
    method: 'POST',
    url: '/api/cadastros/produtos',
    headers,
    payload: {
      codigo: '10055',
      descricao: 'ACEM (CARNE SEM OSSO)',
      tipo_produto: 'Produto Acabado',
      valor_unitario: 38.9,
      unidade: 'KG',
    },
  })
  assert.equal(paRes.statusCode, 201)
  const paId = paRes.json().id as string

  const extraRes = await app.inject({
    method: 'POST',
    url: '/api/cadastros/produtos',
    headers,
    payload: {
      codigo: '10405',
      descricao: 'FLAT IRON 230G',
      tipo_produto: 'Produto Acabado',
      valor_unitario: 139.9,
      unidade: 'KG',
    },
  })
  assert.equal(extraRes.statusCode, 201)
  const extraProdId = extraRes.json().id as string

  const taraRes = await app.inject({
    method: 'POST',
    url: '/api/cadastros/taras',
    headers,
    payload: { nome: 'Caixa Padrao 1kg', peso_kg: 1.0, padrao: 1, ativo: 1 },
  })
  assert.equal(taraRes.statusCode, 201)
  const taraId = taraRes.json().id as string

  const locA = await app.inject({
    method: 'POST',
    url: '/api/cadastros/locais',
    headers,
    payload: { endereco: 'A-01-01', capacidade_max_caixas: 50, tipo_armazenamento: 'FRIO' },
  })
  assert.equal(locA.statusCode, 201)

  const locB = await app.inject({
    method: 'POST',
    url: '/api/cadastros/locais',
    headers,
    payload: { endereco: 'B-02-01', capacidade_max_caixas: 50, tipo_armazenamento: 'FRIO' },
  })
  assert.equal(locB.statusCode, 201)

  const cliRes = await app.inject({
    method: 'POST',
    url: '/api/cadastros/clientes',
    headers,
    payload: {
      codigo: '822',
      razao_social: 'GALLE RESTAURANTE BAR LTDA',
      nome_fantasia: 'Gale Osteria',
      uf: 'SP',
      cidade: 'CAMPINAS',
      is_padrao: 1,
    },
  })
  assert.equal(cliRes.statusCode, 201)
  const clienteId = cliRes.json().id as string

  return { conn, app, headers, token, mpId, paId, extraProdId, taraId, clienteId }
}

test('WMS Parte 2A: Recebimento (Palete + Bruto/Tara/Pecas) -> Transferencia -> Desmembramento -> Rastreabilidade', async () => {
  const { conn, app, headers, mpId, taraId } = await setupBaseApp()
  try {
    // 1. Abrir Palete
    const palRes = await app.inject({ method: 'POST', url: '/api/paletes', headers })
    assert.equal(palRes.statusCode, 201)
    const paleteId = palRes.json().palete.id as string
    assert.match(palRes.json().palete.codigo, /^PLT-\d+/)

    // Concluir palete vazio deve retornar 400
    const emptyClose = await app.inject({
      method: 'POST',
      url: `/api/paletes/${paleteId}/concluir`,
      headers,
    })
    assert.equal(emptyClose.statusCode, 400)

    // 2. Receber 2 caixas no palete
    const rec1 = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        palete_id: paleteId,
        ean_caixa: '7890001001001',
        produto_id: mpId,
        data_producao: '2026-11-16',
        validade: '2026-12-30',
        peso_bruto_kg: 21.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 4,
      },
    })
    assert.equal(rec1.statusCode, 201)
    assert.equal(rec1.json().caixa.peso_kg, 20)
    assert.equal(rec1.json().caixa.lote, '161126')

    const rec2 = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        palete_id: paleteId,
        ean_caixa: '7890001001002',
        produto_id: mpId,
        data_producao: '2026-11-10',
        validade: '2026-12-15',
        peso_bruto_kg: 26.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 5,
      },
    })
    assert.equal(rec2.statusCode, 201)
    assert.equal(rec2.json().caixa.peso_kg, 25)
    assert.equal(rec2.json().caixa.lote, '101126')

    // Duplicidade de EAN deve retornar 409
    const recDup = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        palete_id: paleteId,
        ean_caixa: '7890001001001',
        produto_id: mpId,
        data_producao: '2026-11-16',
        validade: '2026-12-30',
        peso_bruto_kg: 21.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 4,
      },
    })
    assert.equal(recDup.statusCode, 409)

    // 3. Concluir palete (vai para DOCA) e transferir palete para A-01-01
    const conclRes = await app.inject({
      method: 'POST',
      url: `/api/paletes/${paleteId}/concluir`,
      headers,
    })
    assert.equal(conclRes.statusCode, 200)

    const movPalRes = await app.inject({
      method: 'POST',
      url: '/api/movimentacao/palete',
      headers,
      payload: { palete_id: paleteId, destino: 'A-01-01' },
    })
    assert.equal(movPalRes.statusCode, 200)

    // Verificar posicao em A-01-01 soma 45 kg (2 caixas)
    const posRes = await app.inject({
      method: 'GET',
      url: '/api/estoque/posicoes?endereco=A-01-01',
      headers,
    })
    assert.equal(posRes.statusCode, 200)
    const totalKgA = posRes.json().data.reduce((acc: number, r: { qtd_kg: number }) => acc + r.qtd_kg, 0)
    assert.equal(totalKgA, 45)

    // 4. Desmembrar caixa 1 (20kg, 4 pecas) em 2 caixas (soma 3 pecas -> perda_pecas = 1)
    const desmRes = await app.inject({
      method: 'POST',
      url: '/api/desmembramento',
      headers,
      payload: {
        ean_origem: '7890001001001',
        motivo_diferenca_pecas: 'Apara limpa',
        itens: [
          { peso_bruto_kg: 11.0, tara_id: taraId, tara_kg: 1.0, qtd_pecas: 2 },
          { peso_bruto_kg: 10.5, tara_id: taraId, tara_kg: 1.0, qtd_pecas: 1 },
        ],
      },
    })
    assert.equal(desmRes.statusCode, 200)
    const desmBody = desmRes.json()
    assert.equal(desmBody.success, true)
    assert.equal(desmBody.caixas_geradas.length, 2)
    assert.match(desmBody.caixas_geradas[0].ean_caixa, /^0025\d{12}$/)
    assert.equal(desmBody.caixas_geradas[0].peso_kg, 10)
    assert.equal(desmBody.caixas_geradas[0].lote, '161126')

    // Rastreabilidade da caixa filha e origem
    const rastroRes = await app.inject({
      method: 'GET',
      url: `/api/rastreabilidade/${desmBody.caixas_geradas[0].ean_caixa}`,
      headers,
    })
    assert.equal(rastroRes.statusCode, 200)
    assert.equal(rastroRes.json().caixa.ean_origem, '7890001001001')

    const recentesRes = await app.inject({ method: 'GET', url: '/api/desmembramento/recentes', headers })
    assert.equal(recentesRes.statusCode, 200)
    assert.equal(recentesRes.json().data[0].perda_pecas, 1)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2B: OP Producao (FEFO, Lock Concorrente FOR UPDATE, Auto-Arvore BOM) + Relatorio Executivo CLIENTE', async () => {
  const { conn, app, headers, mpId, paId, taraId } = await setupBaseApp()
  try {
    // Receber 2 caixas MP com validades diferentes para testar FEFO
    await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890002000011',
        produto_id: mpId,
        endereco: 'A-01-01',
        data_producao: '2026-11-10',
        validade: '2026-12-10', // MAIS ANTIGA (FEFO)
        peso_bruto_kg: 26.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 5,
      },
    })
    await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890002000028',
        produto_id: mpId,
        endereco: 'A-01-01',
        data_producao: '2026-11-16',
        validade: '2026-12-28', // MAIS NOVA
        peso_bruto_kg: 21.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 4,
      },
    })

    // Validar /api/ops/produtos-saldo (deve retornar qtd_caixas, saldo_caixas, saldo_kg e peso_medio_cx reais!)
    const saldoOpRes = await app.inject({
      method: 'GET',
      url: '/api/ops/produtos-saldo',
      headers,
    })
    assert.equal(saldoOpRes.statusCode, 200)
    const mpSaldo = (saldoOpRes.json().data as Array<any>).find((x) => x.id === mpId)
    assert.ok(mpSaldo, 'MP deve aparecer em /api/ops/produtos-saldo')
    assert.equal(mpSaldo.qtd_caixas, 2)
    assert.equal(mpSaldo.saldo_caixas, 2)
    assert.equal(mpSaldo.saldo_kg, 45)
    assert.equal(mpSaldo.peso_medio_cx, 22.5)

    // Validar fast-path da migracao (2a execucao deve retornar instantaneamente do schema_migrations_meta)
    const fastSeed = await runMigrationsAndSeed(conn)
    assert.ok(fastSeed.tenantId)

    // Criar OP com previsao de ENTRADA e SAIDA
    const opRes = await app.inject({
      method: 'POST',
      url: '/api/ops',
      headers,
      payload: {
        nome: 'Desossa Pescoco Acem',
        data_producao: '2026-11-16',
        status: 'LIBERADA',
        itensPrevistos: [
          { tipo: 'ENTRADA', produto_id: mpId, qtd_caixas_prevista: 2, unidade_prevista: 'CX' },
          { tipo: 'SAIDA', produto_id: paId, peso_kg_previsto: 18, unidade_prevista: 'KG' },
        ],
      },
    })
    assert.equal(opRes.statusCode, 201)
    const opId = opRes.json().id as string

    // Bipar caixa mais nova primeiro sem confirmar -> deve pedir confirmacao FEFO!
    const fefoCheck = await app.inject({
      method: 'POST',
      url: `/api/ops/${opId}/entrar-caixa`,
      headers,
      payload: { ean: '7890002000028', forcarConfirmacao: false },
    })
    assert.equal(fefoCheck.statusCode, 200)
    assert.equal(fefoCheck.json().requiresConfirmation, true)
    assert.equal(fefoCheck.json().avisoFefo.ean_caixa, '7890002000011')

    // Concorrencia: 2 requisicoes simultaneas na mesma caixa mais antiga -> exatamente 1 entra e 1 e bloqueada!
    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/ops/${opId}/entrar-caixa`,
        headers,
        payload: { ean: '7890002000011' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/ops/${opId}/entrar-caixa`,
        headers,
        payload: { ean: '7890002000011' },
      }),
    ])
    const sucessos = [r1.json(), r2.json()].filter((x) => x.success === true)
    assert.equal(sucessos.length, 1, 'Lock PostgreSQL deve impedir reserva dupla concorrente da mesma caixa')
    assert.ok(sucessos[0].insumo, 'entrar-caixa deve retornar objeto insumo para atualizar UI da OP')
    assert.equal(sucessos[0].insumo.peso_kg, 25)
    assert.equal(sucessos[0].insumo.ean_caixa, '7890002000011')

    // Registrar Retorno da Producao (18.5 kg liquido de ACEM)
    const retRes = await app.inject({
      method: 'POST',
      url: `/api/ops/${opId}/retorno`,
      headers,
      payload: {
        produto_id: paId,
        peso_bruto_kg: 19.5,
        tara_id: taraId,
        tara_kg: 1.0,
        data_producao: '2026-11-16',
        validade: '2026-12-20',
        qtd_pecas: 10,
      },
    })
    assert.equal(retRes.statusCode, 201)
    assert.equal(retRes.json().retorno.peso_kg, 18.5)
    assert.equal(retRes.json().retorno.peso_liquido_kg, 18.5)
    assert.match(retRes.json().retorno.ean_caixa, /^0025\d{12}$/)
    assert.ok(retRes.json().caixa_gerada, 'retorno deve expor caixa_gerada para toast e etiqueta Zebra')
    assert.equal(retRes.json().caixa_gerada.id, retRes.json().retorno.caixa_id)
    assert.equal(retRes.json().caixa_gerada.peso_liquido_kg, 18.5)
    assert.equal(retRes.json().caixa_gerada.qtd_pecas, 10)

    // Finalizar OP -> rendimento = 18.5 / 25.0 = 74% e aprende arvore PESCOCO -> ACEM!
    const finRes = await app.inject({
      method: 'POST',
      url: `/api/ops/${opId}/finalizar`,
      headers,
    })
    assert.equal(finRes.statusCode, 200)
    assert.equal(finRes.json().rendimento_pct, 74)
    assert.equal(finRes.json().perda_pct, 26)

    const arvRes = await app.inject({ method: 'GET', url: '/api/relatorios/arvore', headers })
    assert.equal(arvRes.statusCode, 200)
    assert.equal(arvRes.json().vinculos.length, 1)
    assert.equal(arvRes.json().vinculos[0].pai_id, mpId)
    assert.equal(arvRes.json().vinculos[0].filho_id, paId)
    assert.equal(arvRes.json().vinculos[0].rendimento_aprendido_pct, 74)
    assert.equal(arvRes.json().vinculos[0].amostras_aprendizado, 1)

    // Verificar Dossie de Producao
    const dossieRes = await app.inject({ method: 'GET', url: `/api/ops/dossies?opId=${opId}`, headers })
    assert.equal(dossieRes.statusCode, 200)
    const d0 = dossieRes.json().data[0]
    assert.equal(d0.peso_insumos, 25)
    assert.equal(d0.peso_retornos, 18.5)
    assert.equal(d0.rendimento_calc, 74)
    assert.equal(d0.diferenca_kg, -6.5)
    assert.equal(d0.quebra_kg, 6.5)
    assert.ok(d0.insumos[0].data_entrada, 'insumo deve retornar data_entrada')
    assert.ok(d0.insumos[0].data_entrada_estoque, 'insumo deve retornar data_entrada_estoque')
    assert.equal(d0.insumos[0].data_producao, '2026-11-10')
    assert.ok(d0.retornos[0].data_entrada, 'retorno deve retornar data_entrada')
    assert.equal(d0.retornos[0].data_producao, '2026-11-16')
    assert.equal(d0.retornos[0].caixa_status, 'DISPONIVEL')
    assert.equal(d0.retornos[0].expedida, false)

    // Expedir a caixa de retorno em um romaneio e confirmar que o Dossie marca expedida=true + romaneio_codigo
    const romAvRes = await app.inject({
      method: 'POST',
      url: '/api/romaneios',
      headers,
      payload: { cliente: 'PAVAN', observacoes: 'Teste dossie expedicao' },
    })
    assert.equal(romAvRes.statusCode, 201, `Criar romaneio avulso falhou: ${romAvRes.body}`)
    const romAvId = romAvRes.json().romaneio.id as string
    const romAvCod = romAvRes.json().romaneio.codigo as string
    const eanRet = retRes.json().retorno.ean_caixa as string

    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/romaneios/${romAvId}/caixa`, headers, payload: { ean_caixa: eanRet } })).statusCode,
      200,
    )
    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/romaneios/${romAvId}/finalizar-montagem`, headers })).statusCode,
      200,
    )
    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/romaneios/${romAvId}/conferir`, headers, payload: { codigo: eanRet } })).statusCode,
      200,
    )
    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/romaneios/${romAvId}/expedir`, headers })).statusCode,
      200,
    )

    const dossiePosExp = await app.inject({ method: 'GET', url: `/api/ops/dossies?opId=${opId}`, headers })
    assert.equal(dossiePosExp.statusCode, 200)
    const d1 = dossiePosExp.json().data[0]
    assert.equal(d1.retornos[0].caixa_status, 'SAIDA')
    assert.equal(d1.retornos[0].expedida, true)
    assert.equal(d1.retornos[0].romaneio_status, 'EXPEDIDO')
    assert.equal(d1.retornos[0].romaneio_codigo, romAvCod)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2C: Pedido -> Separacao (+50% e Extra) -> Conferencia -> Expedicao -> Relatorio Executivo CLIENTE', async () => {
  const { conn, app, headers, paId, extraProdId, taraId, clienteId } = await setupBaseApp()
  try {
    // Criar cliente portal (CLIENTE) para validar isolamento de operador_nome no relatorio executivo
    const cliUserRes = await app.inject({
      method: 'POST',
      url: '/api/operadores',
      headers,
      payload: {
        nome: 'Portal Gale',
        login: 'gale_cli',
        senha: '1234',
        perfil: 'CLIENTE',
        nivel: 'CLIENTE',
        deve_trocar_senha: false,
        permissoes: { relatorios_estoque: true },
      },
    })
    assert.equal(cliUserRes.statusCode, 201)
    const cliLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'gale_cli', senha: '1234' },
    })
    const cliToken = cliLogin.json().token as string

    // Estocar caixas
    await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890003000011',
        produto_id: paId,
        endereco: 'A-01-01',
        data_producao: '2026-11-16',
        validade: '2026-12-20',
        peso_bruto_kg: 19.5,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 8,
      },
    })
    await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890003000028',
        produto_id: extraProdId,
        endereco: 'B-02-01',
        data_producao: '2026-11-16',
        validade: '2026-12-20',
        peso_bruto_kg: 5.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 4,
      },
    })

    // 1. Criar Pedido pedindo 10 kg de ACEM
    const pedRes = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers,
      payload: {
        titulo: 'Carga Terça Gale',
        cliente_id: clienteId,
        cliente: 'GALLE RESTAURANTE BAR LTDA',
        previsao_entrega: '2026-11-17',
        liberar: true,
        itens: [{ produto_id: paId, qtd_kg_solicitada: 10.0, preco_unitario: 38.9 }],
      },
    })
    assert.equal(pedRes.statusCode, 201)
    const pedidoId = pedRes.json().id as string

    // 2. Iniciar separacao -> cria ROM-0001
    const iniRes = await app.inject({
      method: 'POST',
      url: `/api/saida/iniciar-pedido/${pedidoId}`,
      headers,
    })
    assert.equal(iniRes.statusCode, 200)
    const romId = iniRes.json().romaneio.id as string

    // Bipar caixa 18.5 kg para pedido de 10 kg (+85% > +50%) -> pede confirmacao EXCESSO_PESO_50
    const excRes = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/caixa`,
      headers,
      payload: { ean_caixa: '7890003000011' },
    })
    assert.equal(excRes.statusCode, 200)
    assert.equal(excRes.json().requiresConfirmation, true)
    assert.equal(excRes.json().reason, 'EXCESSO_PESO_50')

    // Confirmar excesso -> reserva caixa
    const okExc = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/caixa`,
      headers,
      payload: { ean_caixa: '7890003000011', confirmarExcesso: true },
    })
    assert.equal(okExc.statusCode, 200)
    assert.equal(okExc.json().success, true)

    // Bipar item fora do pedido sem confirmarExtra -> pede confirmacao PRODUTO_FORA_PEDIDO
    const extraCheck = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/caixa`,
      headers,
      payload: { ean_caixa: '7890003000028' },
    })
    assert.equal(extraCheck.statusCode, 200)
    assert.equal(extraCheck.json().requiresConfirmation, true)
    assert.equal(extraCheck.json().reason, 'PRODUTO_FORA_PEDIDO')

    // Durante MONTANDO, CLIENTE NAO enxerga esse romaneio no relatorio executivo
    const execAntes = await app.inject({
      method: 'GET',
      url: '/api/relatorios/executivo',
      headers: { authorization: `Bearer ${cliToken}` },
    })
    assert.equal(execAntes.statusCode, 200)
    assert.equal(execAntes.json().romaneios.length, 0)

    // 3. Finalizar montagem -> AGUARDANDO_EXPEDICAO
    const finMont = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/finalizar-montagem`,
      headers,
    })
    assert.equal(finMont.statusCode, 200)

    // Tentar expedir sem conferir 100% -> 409!
    const expSemConf = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/expedir`,
      headers,
    })
    assert.equal(expSemConf.statusCode, 409)

    // Conferir caixa
    const confRes = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/conferir`,
      headers,
      payload: { codigo: '007890003000011' }, // zeros a esquerda testados!
    })
    assert.equal(confRes.statusCode, 200)
    assert.equal(confRes.json().todasConferidas, true)

    // Expedir agora passa!
    const expRes = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/expedir`,
      headers,
    })
    assert.equal(expRes.statusCode, 200)
    assert.equal(expRes.json().total_caixas, 1)
    assert.equal(expRes.json().total_peso, 18.5)

    // Verificar etiquetas & status EXPEDIDO
    const pedFinal = await app.inject({ method: 'GET', url: `/api/pedidos/${pedidoId}`, headers })
    assert.equal(pedFinal.json().data.status, 'EXPEDIDO')

    // CLIENTE agora ve romaneio EXPEDIDO mas com operador_expedicao_nome = null!
    const execDepois = await app.inject({
      method: 'GET',
      url: '/api/relatorios/executivo',
      headers: { authorization: `Bearer ${cliToken}` },
    })
    assert.equal(execDepois.statusCode, 200)
    assert.equal(execDepois.json().romaneios.length, 1)
    assert.equal(execDepois.json().romaneios[0].operador_expedicao_nome, null)

    // 4. Devolução de Caixa Expedida (Físico -> Quarentena/Disponível + Pendência Fiscal Desacoplada)
    const devDispCheck = await app.inject({
      method: 'GET',
      url: '/api/devolucoes/buscar-caixa?ean=7890003000028',
      headers,
    })
    assert.equal(devDispCheck.statusCode, 409, 'Caixa ainda DISPONIVEL nao deve ser aceita como devolucao')

    const devBusca = await app.inject({
      method: 'GET',
      url: '/api/devolucoes/buscar-caixa?ean=007890003000011',
      headers,
    })
    assert.equal(devBusca.statusCode, 200, `Buscar caixa expedida falhou: ${devBusca.body}`)
    const cxDev = devBusca.json().caixa
    assert.equal(cxDev.pedido_id, pedidoId)
    assert.equal(cxDev.romaneio_id, romId)
    assert.equal(cxDev.cliente_nome, 'GALLE RESTAURANTE BAR LTDA')
    assert.equal(Number(cxDev.preco_unitario), 38.9)

    const resDev = await app.inject({
      method: 'POST',
      url: '/api/devolucoes',
      headers,
      payload: {
        eans: ['7890003000011'],
        motivo: 'VALIDADE',
        acao_estoque: 'BLOQUEADO',
        endereco_destino: 'B-02-01',
        observacoes: 'Duas caixas retornadas na rota por validade curta',
      },
    })
    assert.equal(resDev.statusCode, 201, `Finalizar devolucao falhou: ${resDev.body}`)
    const devBody = resDev.json()
    assert.ok(String(devBody.codigo || '').startsWith('DEV-'))
    assert.equal(devBody.qtd_caixas, 1)
    assert.equal(devBody.acao_estoque, 'BLOQUEADO')

    // Pedido original continua EXPEDIDO (fisico e fiscal desacoplados!)
    const pedPosDev = await app.inject({ method: 'GET', url: `/api/pedidos/${pedidoId}`, headers })
    assert.equal(pedPosDev.json().data.status, 'EXPEDIDO')

    // Pendencia para FATURAMENTO criada automaticamente
    const pendFat = await app.inject({ method: 'GET', url: '/api/pendencias?setor=FATURAMENTO', headers })
    assert.equal(pendFat.statusCode, 200)
    assert.ok(
      (pendFat.json().data || []).some((p: any) => p.tipo_pendencia === 'DEVOLUCAO_FISCAL' && p.referencia_id === devBody.id),
      `Esperava pendencia DEVOLUCAO_FISCAL em FATURAMENTO: ${pendFat.body}`,
    )

    // Liberar caixa da quarentena (BLOQUEADO -> DISPONIVEL)
    const resLibQuar = await app.inject({
      method: 'POST',
      url: `/api/devolucoes/caixas/${cxDev.id}/liberar-quarentena`,
      headers,
      payload: { endereco_destino: 'B-02-01' },
    })
    assert.equal(resLibQuar.statusCode, 200, `Liberar quarentena falhou: ${resLibQuar.body}`)

    // Sugestão de agrupamento deve retornar essa devolução em aberto para o mesmo pedido
    const devSugAntes = await app.inject({
      method: 'GET',
      url: `/api/devolucoes/abertas-por-pedido?pedidos=${encodeURIComponent(pedPosDev.json().data.codigo)}`,
      headers,
    })
    assert.equal(devSugAntes.statusCode, 200)
    assert.ok(
      (devSugAntes.json().data || []).some((d: any) => d.id === devBody.id),
      'Esperava devolucao aberta para agrupamento pelo mesmo pedido',
    )

    // Baixa fiscal pelo Faturamento -> conclui pendencia DEVOLUCAO_FISCAL
    const resTratarFiscal = await app.inject({
      method: 'POST',
      url: `/api/devolucoes/${devBody.id}/tratar-fiscal`,
      headers,
      payload: {
        status_fiscal: 'NF_DEVOLUCAO_EMITIDA',
        numero_nf_devolucao: '0004589',
      },
    })
    assert.equal(resTratarFiscal.statusCode, 200)

    const listaDev = await app.inject({ method: 'GET', url: '/api/devolucoes', headers })
    assert.equal(listaDev.statusCode, 200)
    const devItem = listaDev.json().data.find((d: any) => d.id === devBody.id)
    assert.ok(devItem)
    assert.equal(devItem.status_fiscal, 'NF_DEVOLUCAO_EMITIDA')
    assert.equal(devItem.numero_nf_devolucao, '0004589')
    assert.equal(devItem.itens[0].caixa_status_atual, 'DISPONIVEL')

    const pendFatPos = await app.inject({ method: 'GET', url: '/api/pendencias?setor=FATURAMENTO&status=ATIVAS', headers })
    assert.ok(!(pendFatPos.json().data || []).some((p: any) => p.referencia_id === devBody.id))

    // RBAC Operador padrao (ex: Eliel): acessa Registrar Devolucao (devolucao=true), NAO acessa Historico & Fiscal (devolucao_fiscal=false)
    const opRes = await app.inject({
      method: 'POST',
      url: '/api/operadores',
      headers,
      payload: {
        nome: 'Eliel Teste',
        login: 'elielteste',
        senha: '1234',
        perfil: 'OPERADOR',
        nivel: 'OPERACIONAL',
        deve_trocar_senha: false,
        permissoes: { saida: true, expedicao: true, recebimento: true, pedidos: false, pedidos_consultar: true },
      },
    })
    assert.equal(opRes.statusCode, 201)
    const opLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'elielteste', senha: '1234' },
    })
    assert.equal(opLogin.statusCode, 200)
    const opJson = opLogin.json()
    assert.equal(opJson.operador.permissoes.devolucao, true)
    assert.equal(opJson.operador.permissoes.devolucao_fiscal, false)

    const opHeaders = { authorization: `Bearer ${opJson.token}` }
    const opBusca = await app.inject({
      method: 'GET',
      url: '/api/devolucoes/buscar-caixa?ean=7890003000011',
      headers: opHeaders,
    })
    assert.notEqual(opBusca.statusCode, 403, 'Operador padrao deve ter permissao para bipar devolucao')

    const opHist = await app.inject({ method: 'GET', url: '/api/devolucoes', headers: opHeaders })
    assert.equal(opHist.statusCode, 403, 'Operador padrao nao deve acessar Historico & Fiscal de devolucoes')

    const opFiscal = await app.inject({
      method: 'POST',
      url: `/api/devolucoes/${devBody.id}/tratar-fiscal`,
      headers: opHeaders,
      payload: { status_fiscal: 'DISPENSA_FISCAL' },
    })
    assert.equal(opFiscal.statusCode, 403)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2D: Inventario Ciclico (Bloqueio 409, Contagem, Surpresa, IRA e Conciliacao)', async () => {
  const { conn, app, headers, mpId, taraId } = await setupBaseApp()
  try {
    // Colocar caixa em A-01-01
    const recRes = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890004000010',
        produto_id: mpId,
        endereco: 'A-01-01',
        data_producao: '2026-11-16',
        validade: '2026-12-25',
        peso_bruto_kg: 16.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 3,
      },
    })
    const caixaId = recRes.json().caixa.id as string

    // 1. Criar Ciclo + Inventario Rua A
    const cicloRes = await app.inject({
      method: 'POST',
      url: '/api/inventario/ciclos',
      headers,
      payload: { nome: 'Ciclo Novembro 2026', target_pct: 99.5 },
    })
    assert.equal(cicloRes.statusCode, 201)

    const invRes = await app.inject({
      method: 'POST',
      url: '/api/inventario',
      headers,
      payload: { tipo: 'Ciclico', tipo_filtro: 'Rua', identificador_filtro: 'A' },
    })
    assert.equal(invRes.statusCode, 201)
    const invId = invRes.json().inventario_id as string

    // 2. Endereco A-01-01 deve estar bloqueado para movimentacao (409!)
    const blqRes = await app.inject({ method: 'GET', url: '/api/inventario/bloqueados', headers })
    assert.equal(blqRes.statusCode, 200)
    assert.ok(blqRes.json().data.includes('A-01-01'))

    const movBlq = await app.inject({
      method: 'POST',
      url: '/api/movimentacao/caixas',
      headers,
      payload: { caixas_ids: [caixaId], destino: 'B-02-01' },
    })
    assert.equal(movBlq.statusCode, 409)

    // 3. Contar item sem divergencia -> OK, depois conciliar e liberar bloqueio
    const itensRes = await app.inject({
      method: 'GET',
      url: `/api/inventario/${invId}/itens`,
      headers,
    })
    assert.equal(itensRes.statusCode, 200)
    const item = itensRes.json().data[0]
    assert.equal(item.endereco, 'A-01-01')

    const contRes = await app.inject({
      method: 'POST',
      url: '/api/inventario/contagem',
      headers,
      payload: {
        item_id: item.id,
        qtd_contada_caixas: 1,
        qtd_contada_kg: 15.0,
        validade_informada: '2026-12-25',
      },
    })
    assert.equal(contRes.statusCode, 200)

    const concRes = await app.inject({
      method: 'POST',
      url: `/api/inventario/${invId}/conciliar`,
      headers,
    })
    assert.equal(concRes.statusCode, 200)

    const iraRes = await app.inject({ method: 'GET', url: `/api/inventario/${invId}/ira`, headers })
    assert.equal(iraRes.statusCode, 200)
    assert.equal(iraRes.json().ira_geral, 100)

    // Agora movimentacao de A-01-01 -> B-02-01 deve funcionar (200)!
    const movOk = await app.inject({
      method: 'POST',
      url: '/api/movimentacao/caixas',
      headers,
      payload: { caixas_ids: [caixaId], destino: 'B-02-01' },
    })
    assert.equal(movOk.statusCode, 200)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Stage A: Paridade UI (Cadastros, EAN Editor, Consulta, Mover Endereco, Relatorios)', async () => {
  const { conn, app, headers, mpId, paId, taraId } = await setupBaseApp()
  try {
    // 1. Produto filho com pais_ids (BOM via PUT /api/cadastros/produtos/:id)
    const updPa = await app.inject({
      method: 'PUT',
      url: `/api/cadastros/produtos/${paId}`,
      headers,
      payload: {
        codigo: '10055',
        descricao: 'ACEM (CARNE SEM OSSO)',
        tipo_produto: 'Produto Acabado',
        valor_unitario: 38.9,
        unidade: 'KG',
        classificacao: 'SUBPRODUTO',
        pais_ids: [mpId],
      },
    })
    assert.equal(updPa.statusCode, 200)

    // Receber caixa com prefixo INT- para testar EanEditor + saldo_kg + Consulta
    const recInt = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: 'INT-99001',
        produto_id: mpId,
        endereco: 'A-01-01',
        data_producao: '2026-11-16',
        validade: '2026-12-25',
        peso_bruto_kg: 11.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 2,
      },
    })
    assert.equal(recInt.statusCode, 201)
    const intCaixaId = recInt.json().caixa.id as string

    // 2. Produtos list deve trazer pais_ids e saldo_kg
    const prodsRes = await app.inject({ method: 'GET', url: '/api/cadastros/produtos', headers })
    assert.equal(prodsRes.statusCode, 200)
    const prodsList = prodsRes.json().data ?? prodsRes.json()
    const paRow = prodsList.find((p: any) => p.id === paId)
    const mpRow = prodsList.find((p: any) => p.id === mpId)
    assert.ok(paRow)
    assert.ok('pais_ids' in paRow)
    assert.ok(mpRow && Number(mpRow.saldo_kg) >= 10)

    const buscarProd = await app.inject({ method: 'GET', url: '/api/cadastros/produtos/buscar/10010', headers })
    assert.equal(buscarProd.statusCode, 200)

    // 3. EAN Editor: listar INT- -> alterar EAN -> verificar movimentacao por endereco
    const intList = await app.inject({ method: 'GET', url: '/api/ean-editor/caixas-int', headers })
    assert.equal(intList.statusCode, 200)
    assert.ok(intList.json().data.some((c: any) => c.id === intCaixaId))

    const patchEan = await app.inject({
      method: 'PATCH',
      url: `/api/estoque/caixas/${intCaixaId}/ean`,
      headers,
      payload: { ean_caixa: '7890009900011' },
    })
    assert.equal(patchEan.statusCode, 200)

    const moverDePara = await app.inject({
      method: 'POST',
      url: '/api/estoque/mover-caixa-endereco',
      headers,
      payload: { ean_caixa: '7890009900011', destino: 'B-02-01' },
    })
    assert.equal(moverDePara.statusCode, 200)

    // 4. Consulta routes & Estoque posicoes/caixas
    for (const url of [
      `/api/consulta/resumo/${mpId}`,
      `/api/consulta/enderecos/${mpId}`,
      `/api/consulta/caixas/${mpId}/B-02-01`,
      `/api/consulta/historico/${mpId}`,
      '/api/consulta/consolidado',
      '/api/consulta/endereco-fisico/B-02-01',
      '/api/estoque/posicoes',
      '/api/estoque/caixas?status=DISPONIVEL,EXPEDIDA',
      '/api/ops?status=ATIVAS',
      '/api/inventario',
    ]) {
      const r = await app.inject({ method: 'GET', url, headers })
      assert.equal(r.statusCode, 200, `Expected 200 for ${url}`)
    }

    // 5. Relatorios Stage A shapes
    const balRes = await app.inject({ method: 'GET', url: '/api/relatorios/balanco', headers })
    assert.equal(balRes.statusCode, 200)
    const balData = balRes.json().data ?? balRes.json()
    assert.ok(Array.isArray(balData))
    if (balData.length > 0) {
      assert.ok('produto_id' in balData[0])
      assert.ok('total_entrada' in balData[0])
      assert.ok('total_saida' in balData[0])
    }

    const arvRes = await app.inject({ method: 'GET', url: '/api/relatorios/arvore', headers })
    assert.equal(arvRes.statusCode, 200)
    assert.ok('produtos' in arvRes.json() && 'arvore' in arvRes.json())

    const dashExecRes = await app.inject({ method: 'GET', url: '/api/relatorios/dashboard-executivo', headers })
    assert.equal(dashExecRes.statusCode, 200, `dashboard-executivo failed: ${dashExecRes.body}`)

    const execRes = await app.inject({ method: 'GET', url: '/api/relatorios/executivo', headers })
    assert.equal(execRes.statusCode, 200, `executivo failed: ${execRes.body}`)
    const execBody = execRes.json()
    assert.ok(Array.isArray(execBody.estoqueAtual))
    assert.ok(execBody.estoqueAtual.length >= 1)
    assert.ok('ean_caixa' in execBody.estoqueAtual[0])

    const opsRelRes = await app.inject({ method: 'GET', url: '/api/relatorios/ordens-producao', headers })
    assert.equal(opsRelRes.statusCode, 200, `ordens-producao failed: ${opsRelRes.body}`)

    const subprodRes = await app.inject({ method: 'GET', url: '/api/relatorios/op-subprodutos/161126', headers })
    assert.equal(subprodRes.statusCode, 200, `op-subprodutos failed: ${subprodRes.body}`)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2E: Edicao de Pedidos em Separacao/Conferencia + Travas de Bipagem, Estoque e NF-e', async () => {
  const { conn, app, headers, mpId, paId, taraId } = await setupBaseApp()
  try {
    // 1. Receber estoque: PA = 18 kg + 10 kg (28 kg), MP = 20 kg
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890007700011',
        produto_id: paId,
        endereco: 'A-01-01',
        data_producao: '2026-11-16',
        validade: '2026-12-30',
        peso_bruto_kg: 19.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 4,
      },
    })
    assert.equal(r1.statusCode, 201)

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890007700028',
        produto_id: paId,
        endereco: 'A-01-01',
        data_producao: '2026-11-16',
        validade: '2026-12-30',
        peso_bruto_kg: 11.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 2,
      },
    })
    assert.equal(r2.statusCode, 201)

    const r3 = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890007700035',
        produto_id: mpId,
        endereco: 'A-01-01',
        data_producao: '2026-11-16',
        validade: '2026-12-30',
        peso_bruto_kg: 21.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 4,
      },
    })
    assert.equal(r3.statusCode, 201)

    // 2. Criar pedido liberado com PA (20kg) + MP (10kg) e iniciar separacao (EM_SEPARACAO, 0kg bipado)
    const pedRes = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers,
      payload: {
        titulo: 'Carga Edicao Separacao',
        cliente: 'BEEF CONTAINER LIMITADA',
        liberar: true,
        itens: [
          { produto_id: paId, qtd_kg_solicitada: 20, qtd_caixas_solicitada: 1, preco_unitario: 45 },
          { produto_id: mpId, qtd_kg_solicitada: 10, qtd_caixas_solicitada: 1, preco_unitario: 30 },
        ],
      },
    })
    assert.equal(pedRes.statusCode, 201)
    const pedId = pedRes.json().id

    const iniRes = await app.inject({
      method: 'POST',
      url: `/api/saida/iniciar-pedido/${pedId}`,
      headers,
    })
    assert.equal(iniRes.statusCode, 200)
    const romId = iniRes.json().romaneio.id

    // 3. Ainda com 0kg bipado em EM_SEPARACAO -> pode remover MP e manter PA
    const editZeroRes = await app.inject({
      method: 'PUT',
      url: `/api/pedidos/${pedId}`,
      headers,
      payload: {
        titulo: 'Carga Edicao Separacao',
        cliente: 'BEEF CONTAINER LIMITADA',
        itens: [{ produto_id: paId, qtd_kg_solicitada: 20, qtd_caixas_solicitada: 1, preco_unitario: 45 }],
      },
    })
    assert.equal(editZeroRes.statusCode, 200, editZeroRes.body)
    assert.equal(editZeroRes.json().status, 'EM_SEPARACAO')

    // 4. Bipar 1 caixa de 18kg de PA no romaneio
    const bip1 = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/caixa`,
      headers,
      payload: { ean_caixa: '7890007700011' },
    })
    assert.equal(bip1.statusCode, 200, bip1.body)
    assert.equal(bip1.json().success, true)

    // 5. TRAVA: tentar reduzir PA de 20kg para 17kg (< 18kg bipado) -> 409
    const editMenorRes = await app.inject({
      method: 'PUT',
      url: `/api/pedidos/${pedId}`,
      headers,
      payload: {
        titulo: 'Carga Edicao Separacao',
        cliente: 'BEEF CONTAINER LIMITADA',
        itens: [{ produto_id: paId, qtd_kg_solicitada: 17, qtd_caixas_solicitada: 1, preco_unitario: 45 }],
      },
    })
    assert.equal(editMenorRes.statusCode, 409)
    assert.match(editMenorRes.json().error, /Trava de Separação/i)

    // 6. TRAVA: tentar excluir item PA que ja tem 18kg bipado -> 409
    const editDelRes = await app.inject({
      method: 'PUT',
      url: `/api/pedidos/${pedId}`,
      headers,
      payload: {
        titulo: 'Carga Edicao Separacao',
        cliente: 'BEEF CONTAINER LIMITADA',
        itens: [{ produto_id: mpId, qtd_kg_solicitada: 10, qtd_caixas_solicitada: 1, preco_unitario: 30 }],
      },
    })
    assert.equal(editDelRes.statusCode, 409)
    assert.match(editDelRes.json().error, /Trava de Separação/i)

    // 7. PERMITIDO: reduzir PA para 19kg (>= 18kg bipado) e incluir MP (10kg, tem 20kg em estoque)
    const editOkRes = await app.inject({
      method: 'PUT',
      url: `/api/pedidos/${pedId}`,
      headers,
      payload: {
        titulo: 'Carga Edicao Separacao Atualizada',
        cliente: 'BEEF CONTAINER LIMITADA',
        itens: [
          { produto_id: paId, qtd_kg_solicitada: 19, qtd_caixas_solicitada: 1, preco_unitario: 45 },
          { produto_id: mpId, qtd_kg_solicitada: 10, qtd_caixas_solicitada: 1, preco_unitario: 30 },
        ],
      },
    })
    assert.equal(editOkRes.statusCode, 200, editOkRes.body)
    assert.equal(editOkRes.json().status, 'EM_SEPARACAO')
    assert.equal(editOkRes.json().trava_estoque, false)

    // 8. TRAVA ESTOQUE NA EDICAO: aumentar PA para 50kg (falta 32kg, so tem 10kg disponivel) -> BLOQUEADO_ESTOQUE
    const editTravaEstRes = await app.inject({
      method: 'PUT',
      url: `/api/pedidos/${pedId}`,
      headers,
      payload: {
        titulo: 'Carga Edicao Separacao Atualizada',
        cliente: 'BEEF CONTAINER LIMITADA',
        itens: [{ produto_id: paId, qtd_kg_solicitada: 50, qtd_caixas_solicitada: 3, preco_unitario: 45 }],
      },
    })
    assert.equal(editTravaEstRes.statusCode, 200, editTravaEstRes.body)
    assert.equal(editTravaEstRes.json().status, 'BLOQUEADO_ESTOQUE')
    assert.equal(editTravaEstRes.json().trava_estoque, true)
    assert.ok(editTravaEstRes.json().motivo_trava.length > 0)

    // Enquanto BLOQUEADO_ESTOQUE, nao pode bipar novas caixas no romaneio
    const bipBloq = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/caixa`,
      headers,
      payload: { ean_caixa: '7890007700028' },
    })
    assert.equal(bipBloq.statusCode, 409)
    assert.match(bipBloq.json().error, /Trava de Estoque/i)

    // 9. Liberar Cadeado deve restaurar para EM_SEPARACAO (pois ja possui romaneio ativo)
    const libCadeado = await app.inject({
      method: 'POST',
      url: `/api/pedidos/${pedId}/liberar`,
      headers,
      payload: { ignorar_trava_estoque: true },
    })
    assert.equal(libCadeado.statusCode, 200, libCadeado.body)
    assert.equal(libCadeado.json().status, 'EM_SEPARACAO')

    // 10. Ajustar PA para 18kg exatos (= bipado) e finalizar separacao -> AGUARDANDO_CONFERENCIA
    const editExato = await app.inject({
      method: 'PUT',
      url: `/api/pedidos/${pedId}`,
      headers,
      payload: {
        titulo: 'Carga Edicao Separacao Atualizada',
        cliente: 'BEEF CONTAINER LIMITADA',
        itens: [{ produto_id: paId, qtd_kg_solicitada: 18, qtd_caixas_solicitada: 1, preco_unitario: 45 }],
      },
    })
    assert.equal(editExato.statusCode, 200, editExato.body)

    const finRes = await app.inject({
      method: 'POST',
      url: `/api/romaneios/${romId}/finalizar-montagem`,
      headers,
    })
    assert.equal(finRes.statusCode, 200, finRes.body)

    // 11. Em AGUARDANDO_CONFERENCIA, incluir novo item MP (10kg) reabre para EM_SEPARACAO
    const editReabrir = await app.inject({
      method: 'PUT',
      url: `/api/pedidos/${pedId}`,
      headers,
      payload: {
        titulo: 'Carga Edicao Separacao Atualizada',
        cliente: 'BEEF CONTAINER LIMITADA',
        itens: [
          { produto_id: paId, qtd_kg_solicitada: 18, qtd_caixas_solicitada: 1, preco_unitario: 45 },
          { produto_id: mpId, qtd_kg_solicitada: 10, qtd_caixas_solicitada: 1, preco_unitario: 30 },
        ],
      },
    })
    assert.equal(editReabrir.statusCode, 200, editReabrir.body)
    assert.equal(editReabrir.json().status, 'EM_SEPARACAO')
    assert.equal(editReabrir.json().reaberto_para_separacao, true)

    // 12. Emitir NF-e autorizada -> bloqueia novas edicoes (409)
    const nfRes = await app.inject({
      method: 'POST',
      url: `/api/fiscal/notas/emitir-pedido/${pedId}`,
      headers,
      payload: {
        modelo: '55',
        mod_frete: '9',
      },
    })
    assert.equal(nfRes.statusCode, 201, nfRes.body)

    const editAposNf = await app.inject({
      method: 'PUT',
      url: `/api/pedidos/${pedId}`,
      headers,
      payload: {
        titulo: 'Tentativa Pos NF',
        cliente: 'BEEF CONTAINER LIMITADA',
        itens: [
          { produto_id: paId, qtd_kg_solicitada: 18, qtd_caixas_solicitada: 1, preco_unitario: 45 },
          { produto_id: mpId, qtd_kg_solicitada: 10, qtd_caixas_solicitada: 1, preco_unitario: 30 },
        ],
      },
    })
    assert.equal(editAposNf.statusCode, 409)
    assert.match(editAposNf.json().error, /NF-e\/NFC-e autorizada/i)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2F: Titulo Automatico no Pedido, Desconto (% e R$) + Obs NF-e refletidos na DANFE/XML', async () => {
  const { conn, app, headers, paId, taraId } = await setupBaseApp()
  try {
    // 1. Receber 20kg de PA
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '7890008800011',
        produto_id: paId,
        endereco: 'A-01-01',
        data_producao: '2026-11-16',
        validade: '2026-12-30',
        peso_bruto_kg: 21.0,
        tara_id: taraId,
        tara_kg: 1.0,
        qtd_pecas: 4,
      },
    })
    assert.equal(r1.statusCode, 201)

    // 2. Criar pedido SEM titulo (vazio), com desconto 10% + R$ 50 e observacao_nf
    const pedRes = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers,
      payload: {
        titulo: '',
        cliente: 'BEEF CONTAINER LIMITADA',
        previsao_entrega: '2026-11-21',
        observacao_nf: 'PEDIDO COMPRA CLIENTE #9981 - ENTREGAR DOCA FUNDOS',
        liberar: true,
        itens: [
          {
            produto_id: paId,
            qtd_kg_solicitada: 20,
            qtd_caixas_solicitada: 1,
            preco_unitario: 100,
            desconto_pct: 10,
            desconto_valor: 50,
          },
        ],
      },
    })
    assert.equal(pedRes.statusCode, 201, pedRes.body)
    const pedId = pedRes.json().id

    // Verificar titulo gerado automaticamente e valor liquido (2000 - 200 - 50 = 1750)
    const getPed = await app.inject({ method: 'GET', url: `/api/pedidos/${pedId}`, headers })
    assert.equal(getPed.statusCode, 200)
    const pedData = getPed.json().data
    assert.equal(pedData.titulo, 'BEEF CONT. 21/11')
    assert.equal(pedData.observacao_nf, 'PEDIDO COMPRA CLIENTE #9981 - ENTREGAR DOCA FUNDOS')
    assert.equal(Number(pedData.valor_total), 1750)

    // 3. Preview fiscal deve trazer desconto (250) e observacao_nf
    const prevRes = await app.inject({
      method: 'POST',
      url: `/api/fiscal/notas/preview-pedido/${pedId}`,
      headers,
      payload: { modelo: '55' },
    })
    assert.equal(prevRes.statusCode, 200, prevRes.body)
    const prevJson = prevRes.json()
    assert.equal(prevJson.observacao_nf, 'PEDIDO COMPRA CLIENTE #9981 - ENTREGAR DOCA FUNDOS')
    assert.equal(Number(prevJson.totais.valor_desconto), 250)
    assert.equal(Number(prevJson.totais.valor_total_nf), 1750)

    // 4. Emitir NF-e -> consultar detalhe completo da nota e verificar valor_desconto, valor_total_nf, inf_complementar e XML
    const emitRes = await app.inject({
      method: 'POST',
      url: `/api/fiscal/notas/emitir-pedido/${pedId}`,
      headers,
      payload: { modelo: '55', mod_frete: '9' },
    })
    assert.equal(emitRes.statusCode, 201, emitRes.body)
    const nfId = emitRes.json().id

    const detNfRes = await app.inject({ method: 'GET', url: `/api/fiscal/notas/${nfId}`, headers })
    assert.equal(detNfRes.statusCode, 200, detNfRes.body)
    const nf = detNfRes.json().nota ?? detNfRes.json().data ?? detNfRes.json()
    assert.equal(Number(nf.valor_desconto), 250)
    assert.equal(Number(nf.valor_total_nf), 1750)
    assert.match(String(nf.inf_complementar || ''), /PEDIDO COMPRA CLIENTE #9981/)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2G: Inventario Ciclico por Caixa (EAN/SSCC) sem falsas sobras/perdas + contagem-lote atomica', async () => {
  const { conn, app, headers, mpId, taraId } = await setupBaseApp()
  try {
    // Criar enderecos 1R-01-1 e 1R-02-1
    for (const end of ['1R-01-1', '1R-02-1']) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/cadastros/locais',
        headers,
        payload: { endereco: end, capacidade_max_caixas: 50, tipo_armazenamento: 'FRIO' },
      })
      assert.equal(r.statusCode, 201)
    }

    // Receber 2 caixas em 1R-01-1 e 2 caixas em 1R-02-1
    const eansOrig1 = ['0025732001005897', '0025732002005897']
    const eansOrig2 = ['0025732003005897', '0025732004005897']
    const idsOrig2: string[] = []
    for (const ean of eansOrig1) {
      const rec = await app.inject({
        method: 'POST',
        url: '/api/recebimento/caixa',
        headers,
        payload: {
          ean_caixa: ean,
          produto_id: mpId,
          endereco: '1R-01-1',
          data_producao: '2026-12-01',
          validade: '2027-10-21',
          peso_bruto_kg: 21.0,
          tara_id: taraId,
          tara_kg: 1.0,
        },
      })
      assert.equal(rec.statusCode, 201, rec.body)
    }
    for (const ean of eansOrig2) {
      const rec = await app.inject({
        method: 'POST',
        url: '/api/recebimento/caixa',
        headers,
        payload: {
          ean_caixa: ean,
          produto_id: mpId,
          endereco: '1R-02-1',
          data_producao: '2026-12-01',
          validade: '2027-10-28',
          peso_bruto_kg: 19.0,
          tara_id: taraId,
          tara_kg: 1.0,
        },
      })
      assert.equal(rec.statusCode, 201, rec.body)
      idsOrig2.push(rec.json().caixa.id)
    }

    // Transferir todas as caixas de 1R-02-1 para 1R-01-1
    const mov = await app.inject({
      method: 'POST',
      url: '/api/movimentacao/caixas',
      headers,
      payload: { caixas_ids: idsOrig2, destino: '1R-01-1' },
    })
    assert.equal(mov.statusCode, 200, mov.body)

    // Abrir inventario ciclico em 1R-01-1
    const invRes = await app.inject({
      method: 'POST',
      url: '/api/inventario',
      headers,
      payload: { tipo: 'Ciclico', tipo_filtro: 'Rua', identificador_filtro: '1R-01-1' },
    })
    assert.equal(invRes.statusCode, 201, invRes.body)
    const invId = invRes.json().inventario_id as string

    // Verificar snapshot caixa-a-caixa com ean_caixa preenchido
    const itensRes = await app.inject({ method: 'GET', url: `/api/inventario/${invId}/itens`, headers })
    assert.equal(itensRes.statusCode, 200)
    const itens = itensRes.json().data as Array<any>
    assert.equal(itens.length, 4, 'Deve gerar 1 linha por caixa disponivel em 1R-01-1')
    for (const it of itens) {
      assert.ok(it.ean_caixa, 'Cada linha do snapshot deve possuir ean_caixa preenchido')
      assert.equal(Number(it.qtd_sistema_caixas), 1)
    }

    // Contar todas as 4 caixas via contagem-lote -> deve fechar 100% OK sem divergencias!
    const loteRes = await app.inject({
      method: 'POST',
      url: '/api/inventario/contagem-lote',
      headers,
      payload: {
        inventario_id: invId,
        contagens: itens.map((it) => ({
          item_id: it.id,
          qtd_contada_caixas: 1,
          qtd_contada_kg: Number(it.qtd_sistema_kg),
          validade_informada: it.validade,
        })),
      },
    })
    assert.equal(loteRes.statusCode, 200, loteRes.body)
    assert.equal(loteRes.json().atualizados, 4)

    const invAfter = await app.inject({ method: 'GET', url: `/api/inventario/${invId}`, headers })
    assert.equal(invAfter.json().data.status, 'Finalizado OK')
    assert.equal(invAfter.json().data.codigo, 'INV-0001')

    const iraRes = await app.inject({ method: 'GET', url: `/api/inventario/${invId}/ira`, headers })
    assert.equal(iraRes.json().ira_geral, 100)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2H: Codigo amigavel INV-XXXX + Bipar Complemento (caixa faltante encontrada antes de aplicar ajustes)', async () => {
  const { conn, app, headers, mpId, taraId } = await setupBaseApp()
  try {
    const loc = await app.inject({
      method: 'POST',
      url: '/api/cadastros/locais',
      headers,
      payload: { endereco: '1R-01-1', capacidade_max_caixas: 50, tipo_armazenamento: 'FRIO' },
    })
    assert.equal(loc.statusCode, 201)

    for (const ean of ['0025739001005897', '0025739002005897']) {
      const rec = await app.inject({
        method: 'POST',
        url: '/api/recebimento/caixa',
        headers,
        payload: {
          ean_caixa: ean,
          produto_id: mpId,
          endereco: '1R-01-1',
          data_producao: '2026-12-01',
          validade: '2027-10-28',
          peso_bruto_kg: 22.0,
          tara_id: taraId,
          tara_kg: 1.0,
        },
      })
      assert.equal(rec.statusCode, 201, rec.body)
    }

    const invRes = await app.inject({
      method: 'POST',
      url: '/api/inventario',
      headers,
      payload: { tipo: 'Ciclico', tipo_filtro: 'Rua', identificador_filtro: '1R-01-1' },
    })
    assert.equal(invRes.statusCode, 201)
    assert.equal(invRes.json().codigo, 'INV-0001')
    const invId = invRes.json().inventario_id as string

    const itens = (await app.inject({ method: 'GET', url: `/api/inventario/${invId}/itens`, headers })).json().data as Array<any>
    assert.equal(itens.length, 2)
    const itOk = itens.find((x) => x.ean_caixa === '0025739001005897')!
    const itFalta = itens.find((x) => x.ean_caixa === '0025739002005897')!

    // Finaliza contagem com 1 caixa bipada e 1 faltando -> status vira 'Aguardando Ajuste'
    const lote = await app.inject({
      method: 'POST',
      url: '/api/inventario/contagem-lote',
      headers,
      payload: {
        inventario_id: invId,
        contagens: [
          { item_id: itOk.id, qtd_contada_caixas: 1, qtd_contada_kg: 21, validade_informada: itOk.validade },
          { item_id: itFalta.id, qtd_contada_caixas: 0, qtd_contada_kg: 0, validade_informada: itFalta.validade },
        ],
      },
    })
    assert.equal(lote.statusCode, 200)

    const invPend = (await app.inject({ method: 'GET', url: `/api/inventario/${invId}`, headers })).json().data
    assert.equal(invPend.status, 'Aguardando Ajuste')
    assert.equal(invPend.codigo, 'INV-0001')

    // 1. Tentar digitar codigo interno do produto ('10010') -> bloqueia com 400!
    const badCod = await app.inject({
      method: 'POST',
      url: `/api/inventario/${invId}/bipar-complemento`,
      headers,
      payload: { ean_caixa: '10010' },
    })
    assert.equal(badCod.statusCode, 400)

    // 2. Tentar bipar caixa que ja estava OK -> bloqueia duplicidade com 409!
    const dup = await app.inject({
      method: 'POST',
      url: `/api/inventario/${invId}/bipar-complemento`,
      headers,
      payload: { ean_caixa: '0025739001005897' },
    })
    assert.equal(dup.statusCode, 409)

    // 3. Bipar a caixa que faltava (mesmo sem zeros a esquerda!) -> vira OK e fecha inventario 100% automaticamente!
    const comp = await app.inject({
      method: 'POST',
      url: `/api/inventario/${invId}/bipar-complemento`,
      headers,
      payload: { ean_caixa: '25739002005897' },
    })
    assert.equal(comp.statusCode, 200, comp.body)
    const compJson = comp.json()
    assert.equal(compJson.success, true)
    assert.equal(compJson.acao, 'FALTA_ENCONTRADA')
    assert.equal(compJson.finalizado_ok, true)
    assert.equal(compJson.divergentes_restantes, 0)
    assert.equal(compJson.inventario_status, 'Finalizado OK')

    const iraFinal = (await app.inject({ method: 'GET', url: `/api/inventario/${invId}/ira`, headers })).json()
    assert.equal(iraFinal.ira_geral, 100)

    // 4. Apos Finalizado OK nao aceita mais bipagens -> 409
    const posFin = await app.inject({
      method: 'POST',
      url: `/api/inventario/${invId}/bipar-complemento`,
      headers,
      payload: { ean_caixa: '0025739002005897' },
    })
    assert.equal(posFin.statusCode, 409)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2I: Saldo disponivel p/ OP e Pedido desconta reservas de OPs abertas e Pedidos sem dupla subtracao', async () => {
  const { conn, app, headers, mpId, taraId, clienteId } = await setupBaseApp()
  try {
    // 1. Estocar 2 caixas de MP (26.00 kg e 26.65 kg liquidos -> total 52.65 kg, media 26.325 kg/cx)
    const rec1 = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '0025999001003235',
        produto_id: mpId,
        endereco: 'REC',
        data_producao: '2026-12-07',
        validade: '2027-12-01',
        peso_bruto_kg: 27.0,
        tara_id: taraId,
        tara_kg: 1.0,
      },
    })
    assert.equal(rec1.statusCode, 201, rec1.body)

    const rec2 = await app.inject({
      method: 'POST',
      url: '/api/recebimento/caixa',
      headers,
      payload: {
        ean_caixa: '0025999002003235',
        produto_id: mpId,
        endereco: 'REC',
        data_producao: '2026-12-07',
        validade: '2027-12-01',
        peso_bruto_kg: 27.65,
        tara_id: taraId,
        tara_kg: 1.0,
      },
    })
    assert.equal(rec2.statusCode, 201, rec2.body)

    const getSaldoOp = async (ignoreOpId?: string) => {
      const url = ignoreOpId
        ? `/api/ops/produtos-saldo?ignoreOpId=${ignoreOpId}`
        : '/api/ops/produtos-saldo'
      const res = await app.inject({ method: 'GET', url, headers })
      assert.equal(res.statusCode, 200, res.body)
      return (res.json().data as Array<any>).find((p) => p.id === mpId)
    }

    const getSaldoPed = async (ignorePedidoId?: string) => {
      const url = ignorePedidoId
        ? `/api/pedidos/saldos-produtos?ignorePedidoId=${ignorePedidoId}`
        : '/api/pedidos/saldos-produtos'
      const res = await app.inject({ method: 'GET', url, headers })
      assert.equal(res.statusCode, 200, res.body)
      return (res.json().data as Array<any>).find((p) => p.id === mpId)
    }

    // Inicialmente: 2 cx / 52.65 kg disponiveis
    const s0 = await getSaldoOp()
    assert.equal(s0.saldo_caixas, 2)
    assert.equal(s0.saldo_kg, 52.65)

    // 2. Criar OP #1 prevendo 1 cx de entrada -> saldo livre cai para 1 cx (~26.325 kg)
    const op1Res = await app.inject({
      method: 'POST',
      url: '/api/ops',
      headers,
      payload: {
        nome: 'OP 1 Contra File',
        status: 'LIBERADA',
        itensPrevistos: [
          {
            tipo: 'ENTRADA',
            produto_id: mpId,
            unidade_prevista: 'CX',
            qtd_caixas_prevista: 1,
            peso_kg_previsto: 26.32,
          },
        ],
      },
    })
    assert.equal(op1Res.statusCode, 201, op1Res.body)
    const op1Id = op1Res.json().id as string

    const s1 = await getSaldoOp()
    assert.equal(s1.saldo_caixas, 1, 'Ao criar OP #1 com 1 cx, deve restar apenas 1 cx disponivel')
    assert.equal(s1.qtd_caixas, 1)
    assert.equal(s1.saldo_kg, 26.325)
    assert.equal(s1.reservado_op_caixas, 1)

    // Editando a propria OP #1 (?ignoreOpId=op1Id): ve novamente 2 cx
    const s1Edit = await getSaldoOp(op1Id)
    assert.equal(s1Edit.saldo_caixas, 2)
    assert.equal(s1Edit.saldo_kg, 52.65)

    // Tela de Pedidos tambem enxerga apenas 1 cx disponivel
    const sPed1 = await getSaldoPed()
    assert.equal(sPed1.saldo_caixas, 1)
    assert.equal(sPed1.reservado_op_caixas, 1)

    // 3. Bipar 1 caixa fisica na OP #1 -> caixa vira RESERVADA, mas saldo livre CONTINUA 1 cx (sem dupla subtracao!)
    const bip1 = await app.inject({
      method: 'POST',
      url: `/api/ops/${op1Id}/entrar-caixa`,
      headers,
      payload: { ean: '0025999001003235', forcarConfirmacao: true },
    })
    assert.equal(bip1.statusCode, 200, bip1.body)
    assert.equal(bip1.json().success, true)

    const s2 = await getSaldoOp()
    assert.equal(s2.saldo_caixas, 1, 'Apos bipar a caixa da OP #1, nao pode descontar duas vezes')
    assert.equal(s2.saldo_kg, 26.65)
    assert.equal(s2.reservado_op_caixas, 0)

    // 4. Criar OP #2 prevendo 1 cx -> saldo livre zera (0 cx / 0 kg)
    const op2Res = await app.inject({
      method: 'POST',
      url: '/api/ops',
      headers,
      payload: {
        nome: 'OP 2 Contra File Porcionado',
        status: 'LIBERADA',
        itensPrevistos: [
          {
            tipo: 'ENTRADA',
            produto_id: mpId,
            unidade_prevista: 'CX',
            qtd_caixas_prevista: 1,
            peso_kg_previsto: 26.65,
          },
        ],
      },
    })
    assert.equal(op2Res.statusCode, 201, op2Res.body)
    const op2Id = op2Res.json().id as string

    const s3 = await getSaldoOp()
    assert.equal(s3.saldo_caixas, 0)
    assert.equal(s3.saldo_kg, 0)

    // Tentar liberar Pedido dessa MP enquanto OP #2 reserva a ultima caixa -> deve bloquear estoque!
    const pedBloqRes = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers,
      payload: {
        titulo: 'Pedido bloqueado por OP aberta',
        cliente_id: clienteId,
        liberar: true,
        itens: [{ produto_id: mpId, qtd_kg_solicitada: 20, preco_unitario: 45 }],
      },
    })
    assert.equal(pedBloqRes.statusCode, 201, pedBloqRes.body)
    assert.equal(pedBloqRes.json().status, 'BLOQUEADO_ESTOQUE')

    // 5. Cancelar OP #2 -> saldo livre volta para 1 cx (26.65 kg)
    const cancOp2 = await app.inject({
      method: 'POST',
      url: `/api/ops/${op2Id}/cancelar`,
      headers,
    })
    assert.equal(cancOp2.statusCode, 200, cancOp2.body)

    const s4 = await getSaldoOp()
    assert.equal(s4.saldo_caixas, 1)
    assert.equal(s4.saldo_kg, 26.65)

    // 6. Criar Pedido LIBERADO pedindo 1 cx -> saldo livre para nova OP zera novamente
    const pedOkRes = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers,
      payload: {
        titulo: 'Pedido reservando ultima caixa',
        cliente_id: clienteId,
        liberar: true,
        itens: [
          {
            produto_id: mpId,
            unidade_solicitada: 'CX',
            qtd_caixas_solicitada: 1,
            qtd_kg_solicitada: 26.65,
            preco_unitario: 45,
          },
        ],
      },
    })
    assert.equal(pedOkRes.statusCode, 201, pedOkRes.body)
    assert.equal(pedOkRes.json().status, 'LIBERADO')
    const pedOkId = pedOkRes.json().id as string

    const s5 = await getSaldoOp()
    assert.equal(s5.saldo_caixas, 0)
    assert.equal(s5.saldo_kg, 0)
    assert.equal(s5.reservado_pedido_caixas, 1)

    // Editando o proprio pedido (?ignorePedidoId=pedOkId) ve 1 cx disponivel
    const sPedEdit = await getSaldoPed(pedOkId)
    assert.equal(sPedEdit.saldo_caixas, 1)
    assert.equal(sPedEdit.saldo_kg, 26.65)
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2J: Devolucao resiste a sequencia ean_sequencias dessincronizada e mantem trava p/ nao expedidas', async () => {
  const { conn, app, headers, paId, taraId, clienteId } = await setupBaseApp()
  try {
    // 1. Estocar 2 caixas: uma fica DISPONIVEL, outra sera expedida
    for (const ean of ['0025767468003126', '0025767469003126']) {
      const rec = await app.inject({
        method: 'POST',
        url: '/api/recebimento/caixa',
        headers,
        payload: {
          ean_caixa: ean,
          produto_id: paId,
          endereco: 'A-01-01',
          data_producao: '2026-12-04',
          validade: '2027-12-04',
          peso_bruto_kg: 27.64,
          tara_id: taraId,
          tara_kg: 1.0,
          qtd_pecas: 4,
        },
      })
      assert.equal(rec.statusCode, 201, rec.body)
    }

    // 2. Criar Pedido, separar, conferir e expedir apenas a primeira caixa
    const pedRes = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers,
      payload: {
        titulo: 'Beef Cont Test Devolucao',
        cliente_id: clienteId,
        cliente: 'BEEF CONTAINER LIMITADA',
        previsao_entrega: '2026-12-11',
        liberar: true,
        itens: [{ produto_id: paId, qtd_kg_solicitada: 26.64, preco_unitario: 68.25 }],
      },
    })
    assert.equal(pedRes.statusCode, 201, pedRes.body)
    const pedidoId = pedRes.json().id as string

    const iniRes = await app.inject({
      method: 'POST',
      url: `/api/saida/iniciar-pedido/${pedidoId}`,
      headers,
    })
    assert.equal(iniRes.statusCode, 200, iniRes.body)
    const romId = iniRes.json().romaneio.id as string

    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: `/api/romaneios/${romId}/caixa`,
          headers,
          payload: { ean_caixa: '0025767468003126', confirmarExcesso: true },
        })
      ).statusCode,
      200,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: `/api/romaneios/${romId}/finalizar-montagem`,
          headers,
        })
      ).statusCode,
      200,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: `/api/romaneios/${romId}/conferir`,
          headers,
          payload: { codigo: '0025767468003126' },
        })
      ).statusCode,
      200,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: `/api/romaneios/${romId}/expedir`,
          headers,
        })
      ).statusCode,
      200,
    )

    // 3. Trava: caixa ainda DISPONIVEL (nao expedida) NAO pode ser devolvida -> 409
    const tentativaNaoExp = await app.inject({
      method: 'POST',
      url: '/api/devolucoes',
      headers,
      payload: {
        eans: ['0025767469003126'],
        motivo: 'DIVERGENCIA_PEDIDO',
        acao_estoque: 'DISPONIVEL',
        endereco_destino: 'A-01-01',
      },
    })
    assert.equal(tentativaNaoExp.statusCode, 409)

    // 4. Simular cenario real de DEV-0001 ja existente na tabela devolucoes com ean_sequencias DEVOLUCAO ausente/zerado
    const devSeed = await app.inject({
      method: 'POST',
      url: '/api/devolucoes',
      headers,
      payload: {
        eans: ['0025767468003126'],
        motivo: 'DIVERGENCIA_PEDIDO',
        acao_estoque: 'DISPONIVEL',
        endereco_destino: 'A-01-01',
      },
    })
    assert.equal(devSeed.statusCode, 201, devSeed.body)
    assert.equal(devSeed.json().codigo, 'DEV-0001')

    // Apagar a linha de sequencia DEVOLUCAO para simular dessincronizacao (proximo nextSequenceNumber tentaria DEV-0001 de novo)
    await conn.queryRaw(`DELETE FROM ean_sequencias WHERE chave = 'DEVOLUCAO'`)

    // Expedir a segunda caixa e tentar devolver mesmo com a sequencia DEVOLUCAO apagada -> deve gerar DEV-0002 sem 409!
    const ped2Res = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers,
      payload: {
        titulo: 'Beef Cont Test Devolucao 2',
        cliente_id: clienteId,
        liberar: true,
        itens: [{ produto_id: paId, qtd_kg_solicitada: 26.64, preco_unitario: 68.25 }],
      },
    })
    assert.equal(ped2Res.statusCode, 201, ped2Res.body)
    const rom2Id = (
      await app.inject({
        method: 'POST',
        url: `/api/saida/iniciar-pedido/${ped2Res.json().id}`,
        headers,
      })
    ).json().romaneio.id as string

    await app.inject({
      method: 'POST',
      url: `/api/romaneios/${rom2Id}/caixa`,
      headers,
      payload: { ean_caixa: '0025767469003126', confirmarExcesso: true },
    })
    await app.inject({ method: 'POST', url: `/api/romaneios/${rom2Id}/finalizar-montagem`, headers })
    await app.inject({
      method: 'POST',
      url: `/api/romaneios/${rom2Id}/conferir`,
      headers,
      payload: { codigo: '0025767469003126' },
    })
    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/romaneios/${rom2Id}/expedir`, headers })).statusCode,
      200,
    )

    // Devolver sem zeros a esquerda tambem deve funcionar e gerar DEV-0002!
    const dev2Res = await app.inject({
      method: 'POST',
      url: '/api/devolucoes',
      headers,
      payload: {
        eans: ['25767469003126'],
        motivo: 'DIVERGENCIA_PEDIDO',
        acao_estoque: 'DISPONIVEL',
        endereco_destino: 'A-01-01',
      },
    })
    assert.equal(dev2Res.statusCode, 201, dev2Res.body)
    assert.equal(dev2Res.json().codigo, 'DEV-0002')
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2K: Trava rigida contra devolucao em outra filial (409) + Entrada por Devolucao no Relatorio Executivo', async () => {
  const { conn, app, headers, paId, taraId, clienteId } = await setupBaseApp()
  try {
    // 1. Descobrir filial 1 e criar filial 2 (1/2)
    const filiaisRes = await app.inject({ method: 'GET', url: '/api/cadastros/filiais', headers })
    assert.equal(filiaisRes.statusCode, 200)
    const filial1Id = filiaisRes.json().data[0].id as string

    const fil2Create = await app.inject({
      method: 'POST',
      url: '/api/cadastros/filiais',
      headers,
      payload: {
        codigo: '2',
        nome: 'Estoque / Distribuicao Principal',
        tipo_unidade: 'DISTRIBUICAO',
        uf: 'SP',
      },
    })
    assert.equal(fil2Create.statusCode, 201, fil2Create.body)
    const filial2Id = fil2Create.json().id as string

    const headersF1 = { ...headers, 'x-filial-id': filial1Id }
    const headersF2 = { ...headers, 'x-filial-id': filial2Id }

    // 2. Criar endereco 1R-01-1 na filial 2 e receber + expedir caixa na filial 2
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/cadastros/locais',
          headers: headersF2,
          payload: { endereco: '1R-01-1', capacidade_max_caixas: 50, tipo_armazenamento: 'FRIO' },
        })
      ).statusCode,
      201,
    )

    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/recebimento/caixa',
          headers: headersF2,
          payload: {
            ean_caixa: '0025767468009999',
            produto_id: paId,
            endereco: '1R-01-1',
            data_producao: '2026-12-04',
            validade: '2027-12-04',
            peso_bruto_kg: 27.64,
            tara_id: taraId,
            tara_kg: 1.0,
            qtd_pecas: 4,
          },
        })
      ).statusCode,
      201,
    )

    const pedRes = await app.inject({
      method: 'POST',
      url: '/api/pedidos',
      headers: headersF2,
      payload: {
        titulo: 'Pedido Filial 2',
        cliente_id: clienteId,
        cliente: 'BEEF CONTAINER LIMITADA',
        previsao_entrega: '2026-12-11',
        liberar: true,
        itens: [{ produto_id: paId, qtd_kg_solicitada: 26.64, preco_unitario: 68.25 }],
      },
    })
    assert.equal(pedRes.statusCode, 201, pedRes.body)
    const pedidoId = pedRes.json().id as string

    const iniRes = await app.inject({
      method: 'POST',
      url: `/api/saida/iniciar-pedido/${pedidoId}`,
      headers: headersF2,
    })
    assert.equal(iniRes.statusCode, 200, iniRes.body)
    const romId = iniRes.json().romaneio.id as string

    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: `/api/romaneios/${romId}/caixa`,
          headers: headersF2,
          payload: { ean_caixa: '0025767468009999', confirmarExcesso: true },
        })
      ).statusCode,
      200,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: `/api/romaneios/${romId}/finalizar-montagem`,
          headers: headersF2,
        })
      ).statusCode,
      200,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: `/api/romaneios/${romId}/conferir`,
          headers: headersF2,
          payload: { codigo: '0025767468009999' },
        })
      ).statusCode,
      200,
    )
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: `/api/romaneios/${romId}/expedir`,
          headers: headersF2,
        })
      ).statusCode,
      200,
    )

    // 3. Tentar bipar na Filial 1 -> deve bloquear com 409 informando a filial correta (1/2)
    const buscaDiv = await app.inject({
      method: 'GET',
      url: '/api/devolucoes/buscar-caixa?ean=0025767468009999',
      headers: headersF1,
    })
    assert.equal(buscaDiv.statusCode, 409, buscaDiv.body)
    assert.match(buscaDiv.json().error, /1\/2|expe/i)

    // 4. Tentar gravar devolucao na Filial 1 -> tambem deve bloquear com 409 e manter caixa EXPEDIDA na Filial 2
    const devErrada = await app.inject({
      method: 'POST',
      url: '/api/devolucoes',
      headers: headersF1,
      payload: {
        eans: ['0025767468009999'],
        motivo: 'DIVERGENCIA_PEDIDO',
        acao_estoque: 'DISPONIVEL',
        endereco_destino: 'A-01-01',
      },
    })
    assert.equal(devErrada.statusCode, 409, devErrada.body)

    const cxIntacta = await conn.queryRaw(`SELECT filial_id, status FROM estoque_caixas WHERE ean_caixa = '0025767468009999'`)
    assert.equal(cxIntacta[0].filial_id, filial2Id)
    assert.equal(cxIntacta[0].status, 'SAIDA')

    // 5. Trocar para a Filial 2 -> buscar-caixa (200) e registrar devolucao (201) funcionam normalmente
    const buscaOk = await app.inject({
      method: 'GET',
      url: '/api/devolucoes/buscar-caixa?ean=0025767468009999',
      headers: headersF2,
    })
    assert.equal(buscaOk.statusCode, 200, buscaOk.body)

    const devOk = await app.inject({
      method: 'POST',
      url: '/api/devolucoes',
      headers: headersF2,
      payload: {
        eans: ['0025767468009999'],
        motivo: 'DIVERGENCIA_PEDIDO',
        acao_estoque: 'DISPONIVEL',
        endereco_destino: '1R-01-1',
      },
    })
    assert.equal(devOk.statusCode, 201, devOk.body)
    const devId = devOk.json().id as string

    const cxDepois = await conn.queryRaw(`SELECT filial_id, endereco, status FROM estoque_caixas WHERE ean_caixa = '0025767468009999'`)
    assert.equal(cxDepois[0].filial_id, filial2Id)
    assert.equal(cxDepois[0].endereco, '1R-01-1')
    assert.equal(cxDepois[0].status, 'DISPONIVEL')

    const listF1 = await app.inject({ method: 'GET', url: '/api/devolucoes', headers: headersF1 })
    const listF2 = await app.inject({ method: 'GET', url: '/api/devolucoes', headers: headersF2 })
    assert.equal(listF1.json().data.some((d: any) => d.id === devId), false)
    assert.equal(listF2.json().data.some((d: any) => d.id === devId), true)

    // 6. Relatorio Executivo na Filial 2 deve conter Entrada por Devolucao; na Filial 1 nao deve conter
    const hojeBrt = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
    const execF2 = await app.inject({
      method: 'GET',
      url: `/api/relatorios/executivo?dataInicio=${hojeBrt}&dataFim=${hojeBrt}`,
      headers: headersF2,
    })
    assert.equal(execF2.statusCode, 200, execF2.body)
    const entDevF2 = (execF2.json().entradasCaixas as any[]).find(
      (e) => e.ean_caixa === '0025767468009999' && e.origem_operacao === 'DEVOLUCAO',
    )
    assert.ok(entDevF2, 'Relatorio Executivo da filial 2 deve listar a entrada por devolucao')
    assert.equal(entDevF2.origem_tipo, 'DEVOLUCAO')
    assert.equal(entDevF2.devolucao_codigo, 'DEV-0001')

    const execF1 = await app.inject({
      method: 'GET',
      url: `/api/relatorios/executivo?dataInicio=${hojeBrt}&dataFim=${hojeBrt}`,
      headers: headersF1,
    })
    assert.equal(execF1.statusCode, 200, execF1.body)
    const entDevF1 = (execF1.json().entradasCaixas as any[]).find(
      (e) => e.ean_caixa === '0025767468009999' && e.origem_operacao === 'DEVOLUCAO',
    )
    assert.equal(entDevF1, undefined, 'Relatorio Executivo da filial 1 nao deve conter a devolucao')
  } finally {
    await app.close()
    await conn.close()
  }
})

test('WMS Parte 2L: Caixas perdidas (PERDIDA / endereco PERDIDO legado) nao aparecem em Estoque por Endereco ou consultas ativas', async () => {
  const { conn, app, headers, mpId, taraId } = await setupBaseApp()
  try {
    // 1. Receber 3 caixas em A-01-01:
    //    - 0025732128005897: sera perdida na conciliacao de inventario (deve virar PERDIDA em PERDIDO)
    //    - 0025732129005897: simular legado antigo perdido (endereco=PERDIDO, status=BLOQUEADO)
    //    - 0025732130005897: permanece ativa DISPONIVEL em A-01-01
    for (const ean of ['0025732128005897', '0025732129005897', '0025732130005897']) {
      const rec = await app.inject({
        method: 'POST',
        url: '/api/recebimento/caixa',
        headers,
        payload: {
          ean_caixa: ean,
          produto_id: mpId,
          endereco: 'A-01-01',
          data_producao: '2026-12-02',
          validade: '2027-10-28',
          peso_bruto_kg: 21.0,
          tara_id: taraId,
          tara_kg: 1.0,
        },
      })
      assert.equal(rec.statusCode, 201, rec.body)
    }

    // Simular legado antigo com PERDIDO + BLOQUEADO
    await conn.queryRaw(
      `UPDATE estoque_caixas SET endereco = 'PERDIDO', status = 'BLOQUEADO' WHERE ean_caixa = '0025732129005897'`,
    )

    // 2. Abrir inventario na Rua A (A-01-01), contar apenas 0025732130005897 (1 cx) e zerar 0025732128005897
    const invRes = await app.inject({
      method: 'POST',
      url: '/api/inventario',
      headers,
      payload: { tipo: 'Ciclico', tipo_filtro: 'Rua', identificador_filtro: 'A' },
    })
    assert.equal(invRes.statusCode, 201, invRes.body)
    const invId = invRes.json().inventario_id as string

    const itensRes = await app.inject({ method: 'GET', url: `/api/inventario/${invId}/itens`, headers })
    assert.equal(itensRes.statusCode, 200)
    const itens = itensRes.json().data as Array<any>

    const contRes = await app.inject({
      method: 'POST',
      url: '/api/inventario/contagem-lote',
      headers,
      payload: {
        inventario_id: invId,
        contagens: itens.map((it) =>
          it.ean_caixa === '0025732128005897'
            ? { item_id: it.id, qtd_contada_caixas: 0, qtd_contada_kg: 0, validade_informada: it.validade }
            : { item_id: it.id, qtd_contada_caixas: 1, qtd_contada_kg: Number(it.qtd_sistema_kg), validade_informada: it.validade },
        ),
      },
    })
    assert.equal(contRes.statusCode, 200, contRes.body)

    const concRes = await app.inject({
      method: 'POST',
      url: `/api/inventario/${invId}/conciliar`,
      headers,
    })
    assert.equal(concRes.statusCode, 200, concRes.body)

    // Caixa perdida na conciliacao agora deve estar com status PERDIDA e endereco PERDIDO
    const cxPerdida = await conn.queryRaw(
      `SELECT endereco, status FROM estoque_caixas WHERE ean_caixa = '0025732128005897'`,
    )
    assert.equal(cxPerdida[0].endereco, 'PERDIDO')
    assert.equal(cxPerdida[0].status, 'PERDIDA')

    // 3. Nenhuma das duas caixas perdidas (PERDIDA ou legado BLOQUEADO em PERDIDO) pode aparecer nas consultas ativas
    const cxsAtivasRes = await app.inject({
      method: 'GET',
      url: '/api/estoque/caixas?status=DISPONIVEL,RESERVADA,BLOQUEADO&limit=2000',
      headers,
    })
    assert.equal(cxsAtivasRes.statusCode, 200)
    const eansAtivos = (cxsAtivasRes.json().data as Array<any>).map((c) => c.ean_caixa)
    assert.equal(eansAtivos.includes('0025732128005897'), false, 'Caixa PERDIDA nao deve constar em /api/estoque/caixas')
    assert.equal(eansAtivos.includes('0025732129005897'), false, 'Caixa legado PERDIDO+BLOQUEADO nao deve constar em /api/estoque/caixas')
    assert.equal(eansAtivos.includes('0025732130005897'), true, 'Caixa ativa deve constar em /api/estoque/caixas')

    const posRes = await app.inject({ method: 'GET', url: '/api/estoque/posicoes?incluirInsumos=all', headers })
    assert.equal(posRes.statusCode, 200)
    assert.equal(
      (posRes.json().data as Array<any>).some((p) => String(p.endereco || '').toUpperCase() === 'PERDIDO'),
      false,
    )

    const consEndRes = await app.inject({ method: 'GET', url: `/api/consulta/enderecos/${mpId}`, headers })
    assert.equal(consEndRes.statusCode, 200)
    assert.equal(
      (consEndRes.json().data as Array<any>).some((e) => String(e.endereco || '').toUpperCase() === 'PERDIDO'),
      false,
    )

    const consTotRes = await app.inject({ method: 'GET', url: `/api/consulta/consolidado?produto_id=${mpId}`, headers })
    assert.equal(consTotRes.statusCode, 200)
    assert.equal(Number(consTotRes.json().data[0]?.total_kg || 0), 20)

    // 4. Rastreabilidade individual por EAN continua funcionando
    const rastRes = await app.inject({ method: 'GET', url: '/api/estoque/caixa/0025732128005897', headers })
    assert.equal(rastRes.statusCode, 200)
    assert.equal(rastRes.json().data.status, 'PERDIDA')
  } finally {
    await app.close()
    await conn.close()
  }
})
