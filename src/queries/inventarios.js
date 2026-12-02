import { db } from '../lib/db.js';
import { apiRequest, buildQueryString, isApiEnabled } from '../lib/apiClient.js';
import { ensureRastreabilidadeSchema } from './taras.js';
import { gerarLotePorData } from '../utils/rastreabilidade.js';
import { assertPermissao } from '../lib/authGuard.js';

const PERM_INV_READ = ['inventario_coletor', 'inventario_divergencias', 'inventario_gestao', 'inventario_carga_inicial', 'relatorios_estoque'];

/** Queries de Inventário — Cíclico, Geral (Wall-to-Wall), Carga Inicial e Ciclos */

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/** Retorna lista de endereços bloqueados (em inventário aberto) */
export async function enderecosBloqueados() {
  if (isApiEnabled()) {
    return (await apiRequest('/api/inventario/bloqueados')).data;
  }
  await assertPermissao(['inventario_coletor', 'inventario_divergencias', 'inventario_gestao', 'inventario_carga_inicial', 'movimentacao', 'desmembramento', 'recebimento', 'retorno_producao', 'saida', 'expedicao'], { write: false, bloquearCliente: true });
  const { rows } = await db.execute({
    sql: `
    SELECT DISTINCT ii.endereco
    FROM inventario_itens ii
    JOIN inventarios i ON i.id = ii.inventario_id
    WHERE i.status NOT IN ('Finalizado OK', 'Cancelado')
  `, args: []});
  return rows.map(r => r.endereco)
}

/** Verifica se um endereço está bloqueado */
export async function verificarEnderecoBloqueado(endereco) {
  if (isApiEnabled()) {
    const res = await apiRequest(`/api/inventario/verificar-bloqueio/${encodeURIComponent(String(endereco || '').trim().toUpperCase())}`);
    return res.bloqueado ? (res.inventario || { endereco }) : null;
  }
  await assertPermissao(['inventario_coletor', 'inventario_divergencias', 'inventario_gestao', 'inventario_carga_inicial', 'movimentacao', 'desmembramento', 'recebimento', 'retorno_producao', 'saida', 'expedicao'], { write: false, bloquearCliente: true });
  const { rows } = await db.execute({
    sql: `
    SELECT i.id, i.tipo, i.nome, i.tipo_filtro, i.identificador_filtro
    FROM inventario_itens ii
    JOIN inventarios i ON i.id = ii.inventario_id
    WHERE ii.endereco = ? AND i.status NOT IN ('Finalizado OK', 'Cancelado')
    LIMIT 1
  `, args: [endereco]});
  return rows[0] || null
}

// ─────────────────────────────────────────────────────────────────────────────
// CICLOS
// ─────────────────────────────────────────────────────────────────────────────

export async function ciclos_listar() {
  if (isApiEnabled()) {
    return (await apiRequest('/api/inventario/ciclos')).data;
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  const { rows } = await db.execute({ sql: `SELECT * FROM inventario_ciclos ORDER BY data_criacao DESC`, args: [] })
  return rows
}

export async function ciclos_buscarAtivo() {
  if (isApiEnabled()) {
    return (await apiRequest('/api/inventario/ciclos/ativo')).data;
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  const { rows } = await db.execute({ sql: `SELECT * FROM inventario_ciclos WHERE status = 'Ativo' LIMIT 1`, args: [] })
  return rows[0]
}

export async function ciclos_criar({ nome, target_pct = 99.9 }) {
  if (isApiEnabled()) {
    try {
      return await apiRequest('/api/inventario/ciclos', {
        method: 'POST',
        body: { nome, target_pct },
      });
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
  try {
    await assertPermissao('inventario_gestao');
    const { rows: ativoRows } = await db.execute({ sql: `SELECT id FROM inventario_ciclos WHERE status = 'Ativo' LIMIT 1`, args: [] })
    const ativo = ativoRows[0]
    if (ativo) return { success: false, error: 'Já existe um ciclo ativo. Encerre-o antes de criar um novo.' }
    const res = await db.execute({ sql: `INSERT INTO inventario_ciclos (nome, target_pct) VALUES (?, ?)`, args: [nome, target_pct] })
    return { success: true, id: res.lastInsertRowid.toString() }
  } catch (e) {
    return { success: false, error: e.message }
  }
}

export async function ciclos_encerrar({ ciclo_id, forcar = false }) {
  if (isApiEnabled()) {
    try {
      return await apiRequest(`/api/inventario/ciclos/${ciclo_id}/encerrar`, {
        method: 'POST',
        body: { forcar },
      });
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
  await assertPermissao('inventario_gestao');
  const tx = await db.transaction('write')
  try {
    // 1. Verificar se há inventários ativos para este ciclo
    const { rows: ativosRows } = await tx.execute({ sql: `SELECT COUNT(*) as count FROM inventarios WHERE ciclo_id = ? AND status NOT IN ('Finalizado OK', 'Cancelado')`, args: [ciclo_id] })
    const ativos = ativosRows[0].count
    if (ativos > 0 && !forcar) {
      await tx.rollback()
      return { success: false, error: 'Existem inventários não finalizados vinculados a este ciclo.', inventarios_ativos: true }
    }

    // 2. Calcular endereços contados vs total do armazém
    const { rows: contadosRows } = await tx.execute({
      sql: `
      SELECT COUNT(DISTINCT ii.endereco) as contados
      FROM inventario_itens ii
      JOIN inventarios i ON i.id = ii.inventario_id
      WHERE i.ciclo_id = ?
    `, args: [ciclo_id] })
    const contados = contadosRows[0].contados

    // Total de endereços físicos válidos no armazém
    const { rows: totalRows } = await tx.execute({
      sql: `
      SELECT COUNT(endereco) as total FROM locais WHERE endereco NOT IN ('REC','EXPEDICAO','SAIDA','PERDIDO')
    `, args: [] })
    const totalEnderecos = totalRows[0].total

    if (contados < totalEnderecos && !forcar) {
      await tx.rollback()
      return { 
        success: false, 
        error: `Faltam ${totalEnderecos - contados} endereços físicos para contar. Deseja realmente encerrar o ciclo? Os endereços não contados serão desconsiderados.`,
        enderecos_faltantes: true
      }
    }

    await tx.execute({ sql: `UPDATE inventario_ciclos SET status = 'Encerrado', data_encerramento = CURRENT_TIMESTAMP WHERE id = ?`, args: [ciclo_id] })
    await tx.commit()
    return { success: true }
  } catch (e) { 
    await tx.rollback()
    return { success: false, error: e.message } 
  }
}

export async function registrarContagem({
  item_id,
  qtd_contada_caixas,
  qtd_contada_kg,
  validade_informada,
  peso_bruto_contado_kg = null,
  tara_id = null,
  tara_kg = 0,
  data_producao_contada = null,
  lote_contado = null,
  qtd_pecas_contada = null
}) {
  if (isApiEnabled()) {
    try {
      return await apiRequest('/api/inventario/contagem', {
        method: 'POST',
        body: {
          item_id,
          qtd_contada_caixas,
          qtd_contada_kg,
          validade_informada,
          peso_bruto_contado_kg,
          tara_id,
          tara_kg,
          data_producao_contada,
          lote_contado,
          qtd_pecas_contada,
        },
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  try {
    await assertPermissao(['inventario_coletor', 'inventario_gestao', 'inventario_carga_inicial']);
    await ensureRastreabilidadeSchema()
    const { rows } = await db.execute({
      sql: `SELECT * FROM inventario_itens WHERE id = ?`,
      args: [item_id]
    })
    const item = rows[0]
    if (!item) return { success: false, error: 'Item não encontrado' }

    const isOk = Math.abs((qtd_contada_caixas || 0) - (item.qtd_sistema_caixas || 0)) < 0.001
    const status_item = isOk ? 'OK' : 'Aguardando Ajuste'

    const valNorm = validade_informada ? validade_informada.toString().substring(0, 10) : (item.validade_contada || item.validade || null)
    const dataProdNorm = data_producao_contada ? data_producao_contada.toString().substring(0, 10) : (item.data_producao_contada || null)
    const loteFinal = lote_contado || (dataProdNorm ? gerarLotePorData(dataProdNorm) : item.lote || '')
    const pecasContadas = qtd_pecas_contada != null && Number(qtd_pecas_contada) > 0 ? Math.trunc(Number(qtd_pecas_contada)) : null

    await db.execute({
      sql: `UPDATE inventario_itens 
            SET qtd_contada_caixas = ?,
                qtd_contada_kg = ?,
                validade_contada = ?,
                peso_bruto_contado_kg = COALESCE(?, peso_bruto_contado_kg),
                tara_id = COALESCE(?, tara_id),
                tara_kg = CASE WHEN ? IS NOT NULL THEN ? ELSE tara_kg END,
                data_producao_contada = COALESCE(?, data_producao_contada),
                lote = CASE WHEN COALESCE(?, '') != '' THEN ? ELSE lote END,
                qtd_pecas_contada = COALESCE(?, qtd_pecas_contada),
                status_item = ?
            WHERE id = ?`,
      args: [
        qtd_contada_caixas,
        qtd_contada_kg,
        valNorm,
        peso_bruto_contado_kg,
        tara_id,
        tara_kg,
        Number(tara_kg || 0),
        dataProdNorm,
        loteFinal,
        loteFinal,
        pecasContadas,
        status_item,
        item_id
      ]
    })

    // Atualizar status do inventario se não houver pendentes
    const { rows: pendentesRows } = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM inventario_itens WHERE inventario_id = ? AND status_item IN ('Pendente','2ª Contagem','3ª Contagem')`,
      args: [item.inventario_id]
    })
    if (pendentesRows[0]?.cnt === 0) {
      const { rows: divRows } = await db.execute({
        sql: `SELECT COUNT(*) as cnt FROM inventario_itens WHERE inventario_id = ? AND status_item = 'Aguardando Ajuste'`,
        args: [item.inventario_id]
      })
      const novoStatusInv = divRows[0]?.cnt > 0 ? 'Aguardando Ajuste' : 'Finalizado OK'
      await db.execute({
        sql: `UPDATE inventarios SET status = ?, data_finalizacao = CASE WHEN ? = 'Finalizado OK' THEN CURRENT_TIMESTAMP ELSE data_finalizacao END WHERE id = ?`,
        args: [novoStatusInv, novoStatusInv, item.inventario_id]
      })
    }

    return { success: true }
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function registrarContagemLote({ inventario_id, contagens = [] }) {
  if (!Array.isArray(contagens) || contagens.length === 0) return { success: true }
  if (isApiEnabled()) {
    try {
      return await apiRequest('/api/inventario/contagem-lote', {
        method: 'POST',
        body: { inventario_id, contagens },
      })
    } catch (err) {
      // Fallback caso o servidor ainda não tenha o endpoint de lote
      if (err?.status === 404) {
        for (const c of contagens) {
          const r = await registrarContagem(c)
          if (r && r.success === false) return r
        }
        return { success: true }
      }
      return { success: false, error: err.message }
    }
  }
  for (const c of contagens) {
    const r = await registrarContagem(c)
    if (r && r.success === false) return r
  }
  return { success: true }
}

export async function recontarItem(item_id) {
  if (isApiEnabled()) {
    try {
      return await apiRequest(`/api/inventario/item/${item_id}/recontar`, { method: 'POST' });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  try {
    await assertPermissao('inventario_gestao');
    await db.execute({ sql: `UPDATE inventario_itens SET qtd_contada_caixas = NULL, qtd_contada_kg = NULL, status_item = 'Pendente', contagem_atual = contagem_atual + 1 WHERE id = ?`, args: [item_id] })
    return { success: true }
  } catch (err) { return { success: false, error: err.message } }
}

// Recontar endereço inteiro — reseta TODOS os itens de um endereço para Pendente
// O coletor vai carregar todos os itens deste endereço na próxima vez que bipá-lo
export async function recontarEndereco(inventario_id, endereco) {
  if (isApiEnabled()) {
    try {
      return await apiRequest(`/api/inventario/${inventario_id}/recontar-endereco`, {
        method: 'POST',
        body: { endereco },
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  try {
    await assertPermissao('inventario_gestao');
    await db.execute({
      sql: `UPDATE inventario_itens 
            SET qtd_contada_caixas = NULL, qtd_contada_kg = NULL, 
                status_item = 'Pendente', contagem_atual = contagem_atual + 1
            WHERE inventario_id = ? AND endereco = ? AND status_item IN ('Aguardando Ajuste', '2ª Contagem', '3ª Contagem')`,
      args: [inventario_id, endereco]
    })
    // Também reabrir o inventário caso esteja em 'Aguardando Ajuste'
    await db.execute({
      sql: `UPDATE inventarios SET status = 'Em Contagem' WHERE id = ? AND status = 'Aguardando Ajuste'`,
      args: [inventario_id]
    })
    return { success: true }
  } catch (err) { return { success: false, error: err.message } }
}

export async function validarEstoqueSemAjuste(item_id, operador_id, operador_nome) {
  if (isApiEnabled()) {
    try {
      return await apiRequest(`/api/inventario/item/${item_id}/validar-sem-ajuste`, { method: 'POST' });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  await assertPermissao('inventario_gestao');
  const tx = await db.transaction('write')
  try {
    const { rows: itemRows } = await tx.execute({ sql: `SELECT * FROM inventario_itens WHERE id = ?`, args: [item_id] })
    const item = itemRows[0]
    if (!item) throw new Error('Item não encontrado.')
    if (item.status_item !== 'Aguardando Ajuste') throw new Error('Apenas itens divergentes podem ser validados sem ajuste.')
    
    await tx.execute({
      sql: `
      UPDATE inventario_itens 
      SET qtd_contada_caixas = qtd_sistema_caixas, 
          qtd_contada_kg = qtd_sistema_kg, 
          status_item = 'OK' 
      WHERE id = ?
    `, args: [item_id]})
    
    // Log de auditoria (Registro de validação)
    await tx.execute({
      sql: `
      INSERT INTO inventario_ajustes_log 
      (inventario_id, ciclo_id, produto_id, endereco, lote, qtd_ajustada_caixas, qtd_ajustada_kg, tipo_ajuste, usuario_aprovou_id, usuario_aprovou_nome)
      VALUES (?, (SELECT ciclo_id FROM inventarios WHERE id = ?), ?, ?, ?, 0, 0, 'Validado Físico (Sem Ajuste)', ?, ?)
    `, args: [item.inventario_id, item.inventario_id, item.produto_id, item.endereco, item.lote, operador_id, operador_nome]})
    
    // Verificar se o inventário como um todo pode ser finalizado
    const { rows: pendentesRows } = await tx.execute({ sql: `SELECT COUNT(*) as v FROM inventario_itens WHERE inventario_id = ? AND status_item IN ('Pendente','2ª Contagem','3ª Contagem')`, args: [item.inventario_id] })
    const pendentes = pendentesRows[0].v
    const { rows: ajustesRows } = await tx.execute({ sql: `SELECT COUNT(*) as v FROM inventario_itens WHERE inventario_id = ? AND status_item = 'Aguardando Ajuste'`, args: [item.inventario_id] })
    const ajustes = ajustesRows[0].v
    
    if (pendentes === 0 && ajustes === 0) {
      await tx.execute({ sql: `UPDATE inventarios SET status = 'Finalizado OK', data_finalizacao = CURRENT_TIMESTAMP WHERE id = ?`, args: [item.inventario_id] })
    }
    
    await tx.commit()
    return { success: true }
  } catch (err) {
    await tx.rollback()
    return { success: false, error: err.message }
  }
}

export async function ciclos_dashboard(ciclo_id) {
  if (isApiEnabled()) {
    return apiRequest(`/api/inventario/ciclos/${ciclo_id}/dashboard`);
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  // Todos os inventários finalizados do ciclo
  const { rows: inventariosFinalizados } = await db.execute({
    sql: `
    SELECT id FROM inventarios 
    WHERE ciclo_id = ? AND status = 'Finalizado OK'
  `, args: [ciclo_id] })
  const ids = inventariosFinalizados.map(i => i.id)

  // Contagem de endereços no ciclo (total de locais cadastrados não especiais)
  const { rows: enderecosTotalRows } = await db.execute({ sql: `SELECT COUNT(*) as v FROM locais WHERE ativo = 1 AND endereco NOT IN ('REC','EXPEDICAO','SAIDA','PERDIDO')`, args: [] })
  const enderecos_total = enderecosTotalRows[0].v

  if (ids.length === 0) {
    return { ira: 0, ila: 0, perdas: 0, ganhos: 0, saldo: 0, enderecos_contados: 0, enderecos_total, itens_acurados: 0, itens_total: 0, ajustes: [] }
  }

  const placeholders = ids.map(() => '?').join(',')

  // IRA: porcentagem de itens com qtd_contada === qtd_sistema
  const { rows: iraItensRows } = await db.execute({
    sql: `
    SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN ABS(COALESCE(qtd_contada_caixas,0) - qtd_sistema_caixas) < 0.001 THEN 1 ELSE 0 END) as acurados
    FROM inventario_itens
    WHERE inventario_id IN (${placeholders}) AND qtd_contada_caixas IS NOT NULL
  `, args: [...ids] })
  const iraItens = iraItensRows[0]

  const ira = iraItens.total > 0 ? ((iraItens.acurados / iraItens.total) * 100) : 0

  // ILA: % de endereços onde TODOS os itens estavam corretos
  const { rows: enderecoStats } = await db.execute({
    sql: `
    SELECT endereco,
      COUNT(*) as total,
      SUM(CASE WHEN ABS(COALESCE(qtd_contada_caixas,0) - qtd_sistema_caixas) < 0.001 THEN 1 ELSE 0 END) as acurados
    FROM inventario_itens
    WHERE inventario_id IN (${placeholders}) AND qtd_contada_caixas IS NOT NULL
    GROUP BY endereco
  `, args: [...ids] })

  const totalEnderecos = enderecoStats.length
  const enderecos100 = enderecoStats.filter(e => e.total === e.acurados).length
  const ila = totalEnderecos > 0 ? ((enderecos100 / totalEnderecos) * 100) : 0

  // Perdas e Ganhos do log de ajustes
  const { rows: financeiroRows } = await db.execute({
    sql: `
    SELECT 
      SUM(CASE WHEN qtd_ajustada_caixas < 0 THEN ABS(qtd_ajustada_caixas) * custo_unitario_data ELSE 0 END) as perdas,
      SUM(CASE WHEN qtd_ajustada_caixas > 0 THEN qtd_ajustada_caixas * custo_unitario_data ELSE 0 END) as ganhos
    FROM inventario_ajustes_log
    WHERE ciclo_id = ?
  `, args: [ciclo_id] })
  const financeiro = financeiroRows[0]

  const { rows: ajustes } = await db.execute({
    sql: `
    SELECT al.*, p.codigo, p.descricao
    FROM inventario_ajustes_log al
    JOIN produtos p ON p.id = al.produto_id
    WHERE al.ciclo_id = ?
    ORDER BY al.data_ajuste DESC
    LIMIT 100
  `, args: [ciclo_id] })

  return {
    ira: Math.round(ira * 100) / 100,
    ila: Math.round(ila * 100) / 100,
    perdas: financeiro.perdas || 0,
    ganhos: financeiro.ganhos || 0,
    saldo: (financeiro.ganhos || 0) - (financeiro.perdas || 0),
    enderecos_contados: totalEnderecos,
    enderecos_total,
    itens_acurados: iraItens.acurados || 0,
    itens_total: iraItens.total || 0,
    ajustes
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// LISTAR INVENTÁRIOS
// ─────────────────────────────────────────────────────────────────────────────

export async function listar() {
  if (isApiEnabled()) {
    return (await apiRequest('/api/inventario')).data;
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  const { rows } = await db.execute({
    sql: `
    SELECT
      i.*,
      COUNT(ii.id) as total_itens,
      SUM(CASE WHEN ii.status_item = 'OK' THEN 1 ELSE 0 END) as ok,
      SUM(CASE WHEN ii.status_item = 'OK' THEN 1 ELSE 0 END) as itens_ok,
      SUM(CASE WHEN ii.status_item = 'Aguardando Ajuste' THEN 1 ELSE 0 END) as divergentes,
      SUM(CASE WHEN ii.status_item = 'Aguardando Ajuste' THEN 1 ELSE 0 END) as itens_divergentes,
      SUM(CASE WHEN ii.status_item IN ('Pendente','2ª Contagem','3ª Contagem') THEN 1 ELSE 0 END) as pendentes,
      SUM(CASE WHEN ii.status_item IN ('Pendente','2ª Contagem','3ª Contagem') THEN 1 ELSE 0 END) as itens_pendentes
    FROM inventarios i
    LEFT JOIN inventario_itens ii ON ii.inventario_id = i.id
    GROUP BY i.id
    ORDER BY i.id DESC
    LIMIT 200
  `, args: []
  })
  return rows
}

// Busca um inventário pelo ID
export async function buscar(inventario_id) {
  if (isApiEnabled()) {
    try {
      return (await apiRequest(`/api/inventario/${inventario_id}`)).data;
    } catch {
      return null;
    }
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  const { rows } = await db.execute({
    sql: `SELECT * FROM inventarios WHERE id = ?`,
    args: [inventario_id]
  })
  return rows[0] || null
}

// Lista todos os itens de um inventário com dados do produto
export async function listarItens(inventario_id) {
  if (isApiEnabled()) {
    return (await apiRequest(`/api/inventario/${inventario_id}/itens`)).data;
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  const { rows } = await db.execute({
    sql: `
    SELECT
      ii.*,
      p.codigo, p.descricao, p.tipo_produto, p.status_curva, p.valor_unitario, p.grupo
    FROM inventario_itens ii
    JOIN produtos p ON p.id = ii.produto_id
    WHERE ii.inventario_id = ?
    ORDER BY ii.endereco, p.descricao, ii.validade
    `,
    args: [inventario_id]
  })
  return rows
}

// Conciliação para Carga Inicial
export async function conciliarCargaInicial({ inventario_id, operador_id, operador_nome }) {
  if (isApiEnabled()) {
    try {
      return await apiRequest(`/api/inventario/${inventario_id}/conciliar-carga-inicial`, {
        method: 'POST',
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  await assertPermissao('inventario_carga_inicial');
  await ensureRastreabilidadeSchema()
  const tx = await db.transaction('write')
  try {
    const { rows: invRows } = await tx.execute({ sql: `SELECT * FROM inventarios WHERE id = ?`, args: [inventario_id] })
    const inv = invRows[0]
    if (!inv) throw new Error('Inventário não encontrado.')
    const { rows: itens } = await tx.execute({
      sql: `SELECT ii.*, p.valor_unitario FROM inventario_itens ii JOIN produtos p ON p.id = ii.produto_id WHERE ii.inventario_id = ? AND ii.qtd_contada_caixas > 0`,
      args: [inventario_id]
    })
    let inseridos = 0
    for (const item of itens) {
      if (!item.ean_caixa) continue
      const loteFinal = item.lote || (item.data_producao_contada ? gerarLotePorData(item.data_producao_contada) : '')
      const liqVal = Number(item.qtd_contada_kg || 0)
      const taraVal = Number(item.tara_kg || 0)
      const brutoVal = item.peso_bruto_contado_kg != null ? Number(item.peso_bruto_contado_kg) : Number((liqVal + taraVal).toFixed(3))
      const pecasVal = item.qtd_pecas_contada != null && Number(item.qtd_pecas_contada) > 0 ? Math.trunc(Number(item.qtd_pecas_contada)) : null

      const { rows: existe } = await tx.execute({
        sql: `SELECT id FROM estoque_caixas WHERE LTRIM(ean_caixa,'0') = LTRIM(?,'0')`,
        args: [item.ean_caixa]
      })
      if (existe.length === 0) {
        const ins = await tx.execute({
          sql: `INSERT INTO estoque_caixas (
                  ean_caixa, produto_id, endereco, lote, data_producao, validade,
                  peso_kg, peso_bruto_kg, tara_id, tara_kg, qtd_pecas, origem_tipo, operador_cadastro_nome, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INVENTARIO', ?, 'DISPONIVEL')`,
          args: [
            item.ean_caixa, item.produto_id, item.endereco, loteFinal,
            item.data_producao_contada || null, item.validade_contada || item.validade,
            liqVal, brutoVal, item.tara_id || null, taraVal, pecasVal, operador_nome || 'Inventário'
          ]
        })
        await tx.execute({
          sql: `INSERT INTO caixas_historico (caixa_id, ean_caixa, operacao, detalhes, operador_nome)
                VALUES (?, ?, 'RECEBIMENTO_INVENTARIO', ?, ?)`,
          args: [
            Number(ins.lastInsertRowid),
            item.ean_caixa,
            `Carga Inicial ${item.endereco} • Lote ${loteFinal || '-'} • ${pecasVal ? `${pecasVal} pç • ` : ''}Bruto ${brutoVal.toFixed(2)}kg | Tara ${taraVal.toFixed(3)}kg | Líq ${liqVal.toFixed(2)}kg`,
            operador_nome || 'Inventário'
          ]
        })
        inseridos++
      } else {
        await tx.execute({
          sql: `UPDATE estoque_caixas
                SET endereco = ?,
                    status = 'DISPONIVEL',
                    lote = COALESCE(NULLIF(?, ''), lote),
                    data_producao = COALESCE(?, data_producao),
                    peso_kg = ?,
                    peso_bruto_kg = COALESCE(?, peso_bruto_kg),
                    tara_id = COALESCE(?, tara_id),
                    tara_kg = CASE WHEN ? IS NOT NULL THEN ? ELSE tara_kg END,
                    qtd_pecas = COALESCE(?, qtd_pecas),
                    validade = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?`,
          args: [
            item.endereco, loteFinal, item.data_producao_contada || null,
            liqVal, item.peso_bruto_contado_kg ?? null, item.tara_id ?? null, item.tara_kg ?? null, taraVal,
            pecasVal, item.validade_contada || item.validade, existe[0].id
          ]
        })
      }
      await tx.execute({ sql: `UPDATE inventario_itens SET status_item = 'OK' WHERE id = ?`, args: [item.id] })
    }
    await tx.execute({ sql: `UPDATE inventarios SET status = 'Finalizado OK', data_finalizacao = CURRENT_TIMESTAMP WHERE id = ?`, args: [inventario_id] })
    await tx.commit()
    return { success: true, inseridos }
  } catch (err) {
    await tx.rollback()
    return { success: false, error: err.message }
  }
}

// Retorna ou cria o produto dummy para endereços vazios
export async function getProdutoVazio() {
  let { rows: pRows } = await db.execute({ sql: `SELECT id FROM produtos WHERE codigo = 'VAZIO'`, args: [] })
  let p = pRows[0]
  if (!p) {
    const res = await db.execute({ sql: `INSERT INTO produtos (codigo, descricao, tipo_produto) VALUES ('VAZIO', 'Endereço Vazio (Para Contagem)', 'Insumos')`, args: [] })
    return res.lastInsertRowid.toString()
  }
  return p.id
}

// ─────────────────────────────────────────────────────────────────────────────
// INVENTÁRIO CÍCLICO (rotativo)
// ─────────────────────────────────────────────────────────────────────────────

export async function criar({ tipo_filtro, identificador_filtro }) {
  if (isApiEnabled()) {
    try {
      return await apiRequest('/api/inventario', {
        method: 'POST',
        body: { tipo: 'Ciclico', tipo_filtro, identificador_filtro },
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  await assertPermissao('inventario_gestao');
  const tx = await db.transaction('write')
  try {
    const { rows: ativoRows } = await tx.execute({
      sql: `
      SELECT id FROM inventarios 
      WHERE status NOT IN ('Finalizado OK', 'Cancelado') 
        AND tipo_filtro = ? AND identificador_filtro = ? AND tipo = 'Ciclico'
    `, args: [tipo_filtro, identificador_filtro] })
    const ativo = ativoRows[0]
    if (ativo) throw new Error('Já existe um inventário em andamento para este filtro.')

    // Vincular ao ciclo ativo automaticamente
    const { rows: cicloAtivoRows } = await tx.execute({ sql: `SELECT id FROM inventario_ciclos WHERE status = 'Ativo' LIMIT 1`, args: [] })
    const cicloAtivo = cicloAtivoRows[0]

    const result = await tx.execute({
      sql: `
      INSERT INTO inventarios (tipo_filtro, identificador_filtro, tipo, ciclo_id, status)
      VALUES (?, ?, 'Ciclico', ?, 'Aberto')
    `, args: [tipo_filtro, identificador_filtro, cicloAtivo ? cicloAtivo.id : null] })

    const inventario_id = result.lastInsertRowid.toString()
    let saldos = []
    if (tipo_filtro === 'Curva') {
      const { rows: cxRows } = await tx.execute({
        sql: `
        SELECT ec.ean_caixa, ec.endereco, ec.produto_id, COALESCE(ec.lote, '') as lote, ec.validade, 1 as qtd_caixas, COALESCE(ec.peso_kg, 0) as qtd_kg
        FROM estoque_caixas ec
        JOIN produtos p ON p.id = ec.produto_id
        WHERE p.status_curva = ? AND ec.status = 'DISPONIVEL'
          AND ec.endereco NOT IN ('REC', 'EXPEDICAO', 'SAIDA', 'PERDIDO')
        ORDER BY ec.endereco, p.descricao, ec.ean_caixa
      `, args: [identificador_filtro] })
      if (cxRows.length > 0) {
        saldos = cxRows
      } else {
        const { rows } = await tx.execute({
          sql: `
          SELECT NULL as ean_caixa, ep.endereco, ep.produto_id, ep.lote, ep.validade, ep.qtd_caixas, ep.qtd_kg
          FROM estoque_posicao ep
          JOIN produtos p ON p.id = ep.produto_id
          WHERE p.status_curva = ? AND ep.qtd_caixas > 0
            AND ep.endereco NOT IN ('REC', 'EXPEDICAO', 'SAIDA', 'PERDIDO')
          ORDER BY ep.endereco, p.descricao
        `, args: [identificador_filtro] })
        saldos = rows
      }
    } else if (tipo_filtro === 'Rua') {
      const pVazio = await getProdutoVazio(tx)
      const { rows: locRows } = await tx.execute({
        sql: `
        SELECT endereco FROM locais
        WHERE endereco LIKE ? AND endereco NOT IN ('REC', 'EXPEDICAO', 'SAIDA', 'PERDIDO')
        ORDER BY endereco
      `, args: [identificador_filtro + '%'] })
      const { rows: cxRows } = await tx.execute({
        sql: `
        SELECT ec.ean_caixa, ec.endereco, ec.produto_id, COALESCE(ec.lote, '') as lote, ec.validade, 1 as qtd_caixas, COALESCE(ec.peso_kg, 0) as qtd_kg
        FROM estoque_caixas ec
        WHERE ec.status = 'DISPONIVEL' AND ec.endereco LIKE ?
          AND ec.endereco NOT IN ('REC', 'EXPEDICAO', 'SAIDA', 'PERDIDO')
        ORDER BY ec.endereco, ec.ean_caixa
      `, args: [identificador_filtro + '%'] })
      const cxPorEnd = new Map()
      for (const c of cxRows) {
        if (!cxPorEnd.has(c.endereco)) cxPorEnd.set(c.endereco, [])
        cxPorEnd.get(c.endereco).push(c)
      }
      for (const l of locRows) {
        const cxs = cxPorEnd.get(l.endereco) || []
        if (cxs.length > 0) {
          saldos.push(...cxs)
        } else {
          const { rows: posRows } = await tx.execute({
            sql: `SELECT NULL as ean_caixa, endereco, produto_id, COALESCE(lote, '') as lote, validade, qtd_caixas, qtd_kg FROM estoque_posicao WHERE endereco = ? AND qtd_caixas > 0`,
            args: [l.endereco]
          })
          if (posRows.length > 0) saldos.push(...posRows)
          else saldos.push({ ean_caixa: null, endereco: l.endereco, produto_id: pVazio, lote: '', validade: null, qtd_caixas: 0, qtd_kg: 0 })
        }
      }
    }

    if (saldos.length === 0) throw new Error('Nenhum item ou endereço encontrado para os critérios selecionados.')

    for (const s of saldos) {
      await tx.execute({
        sql: `
        INSERT INTO inventario_itens
          (inventario_id, ean_caixa, endereco, produto_id, lote, validade, qtd_sistema_caixas, qtd_sistema_kg, qtd_contada_caixas, qtd_contada_kg, status_item)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'Pendente')
      `, args: [inventario_id, s.ean_caixa || null, s.endereco, s.produto_id, s.lote, s.validade, s.qtd_caixas, s.qtd_kg] })
    }
    await tx.execute({ sql: `UPDATE inventarios SET status = 'Em Contagem' WHERE id = ?`, args: [inventario_id] })
    
    await tx.commit()
    return { success: true, inventario_id, total_itens: saldos.length }
  } catch (err) {
    await tx.rollback()
    return { success: false, error: err.message }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// INVENTÁRIO GERAL (Wall-to-Wall)
// ─────────────────────────────────────────────────────────────────────────────

export async function criarGeral({ nome, zonas = [] }) {
  if (isApiEnabled()) {
    try {
      return await apiRequest('/api/inventario', {
        method: 'POST',
        body: { tipo: 'Geral', nome, zonas },
      });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  await assertPermissao('inventario_gestao');
  const tx = await db.transaction('write')
  try {
    const result = await tx.execute({
      sql: `
      INSERT INTO inventarios (nome, tipo, status) VALUES (?, 'Geral', 'Em Contagem')
    `, args: [nome] })
    const inventario_id = result.lastInsertRowid.toString()

    for (const zona of zonas) {
      const pVazio = await getProdutoVazio(tx)
      const { rows: locRows } = await tx.execute({
        sql: `SELECT endereco FROM locais WHERE endereco LIKE ? AND endereco NOT IN ('REC', 'EXPEDICAO', 'SAIDA', 'PERDIDO') ORDER BY endereco`,
        args: [zona + '%']
      })
      const { rows: cxRows } = await tx.execute({
        sql: `SELECT ec.ean_caixa, ec.endereco, ec.produto_id, COALESCE(ec.lote, '') as lote, ec.validade, 1 as qtd_caixas, COALESCE(ec.peso_kg, 0) as qtd_kg
              FROM estoque_caixas ec
              WHERE ec.status = 'DISPONIVEL' AND ec.endereco LIKE ? AND ec.endereco NOT IN ('REC', 'EXPEDICAO', 'SAIDA', 'PERDIDO')
              ORDER BY ec.endereco, ec.ean_caixa`,
        args: [zona + '%']
      })
      const cxPorEnd = new Map()
      for (const c of cxRows) {
        if (!cxPorEnd.has(c.endereco)) cxPorEnd.set(c.endereco, [])
        cxPorEnd.get(c.endereco).push(c)
      }
      const saldos = []
      for (const l of locRows) {
        const cxs = cxPorEnd.get(l.endereco) || []
        if (cxs.length > 0) {
          saldos.push(...cxs)
        } else {
          const { rows: posRows } = await tx.execute({
            sql: `SELECT NULL as ean_caixa, endereco, produto_id, COALESCE(lote, '') as lote, validade, qtd_caixas, qtd_kg FROM estoque_posicao WHERE endereco = ? AND qtd_caixas > 0`,
            args: [l.endereco]
          })
          if (posRows.length > 0) saldos.push(...posRows)
          else saldos.push({ ean_caixa: null, endereco: l.endereco, produto_id: pVazio, lote: '', validade: null, qtd_caixas: 0, qtd_kg: 0 })
        }
      }

      const zonaRes = await tx.execute({ sql: `INSERT INTO inventario_zonas (inventario_id, nome_zona) VALUES (?, ?)`, args: [inventario_id, zona] })
      
      for (const s of saldos) {
        await tx.execute({
          sql: `
          INSERT INTO inventario_itens
            (inventario_id, ean_caixa, endereco, produto_id, lote, validade, qtd_sistema_caixas, qtd_sistema_kg, status_item)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pendente')
        `, args: [inventario_id, s.ean_caixa || null, s.endereco, s.produto_id, s.lote, s.validade, s.qtd_caixas, s.qtd_kg] })
      }
    }
    await tx.commit()
    return { success: true, inventario_id }
  } catch (err) {
    await tx.rollback()
    return { success: false, error: err.message }
  }
}

export async function listarZonas(inventario_id) {
  if (isApiEnabled()) {
    return (await apiRequest(`/api/inventario/${inventario_id}/zonas`)).data;
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  const { rows: zonas } = await db.execute({ sql: `SELECT * FROM inventario_zonas WHERE inventario_id = ? ORDER BY id`, args: [inventario_id] })
  const result = []
  for (const z of zonas) {
    const { rows: statsRows } = await db.execute({
      sql: `
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status_item NOT IN ('Pendente','2ª Contagem','3ª Contagem') THEN 1 ELSE 0 END) as contados,
        SUM(CASE WHEN status_item = 'OK' THEN 1 ELSE 0 END) as ok,
        SUM(CASE WHEN status_item = 'Aguardando Ajuste' THEN 1 ELSE 0 END) as divergentes
      FROM inventario_itens
      WHERE inventario_id = ? AND endereco LIKE ?
    `, args: [inventario_id, z.nome_zona + '%'] })
    const stats = statsRows[0]
    result.push({ ...z, ...stats, pct: stats.total > 0 ? Math.round((stats.contados / stats.total) * 100) : 0 })
  }
  return result
}

// ─────────────────────────────────────────────────────────────────────────────
// INVENTÁRIO CARGA INICIAL
// ─────────────────────────────────────────────────────────────────────────────

export async function criarCargaInicial() {
  if (isApiEnabled()) {
    try {
      return await apiRequest('/api/inventario', {
        method: 'POST',
        body: { tipo: 'CargaInicial' },
      });
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
  try {
    await assertPermissao('inventario_carga_inicial');
    const { rows: existeRows } = await db.execute({ sql: `SELECT id FROM inventarios WHERE tipo = 'CargaInicial' AND status NOT IN ('Finalizado OK','Cancelado') LIMIT 1`, args: [] })
    const existe = existeRows[0]
    if (existe) return { success: false, error: 'Já existe uma carga inicial em andamento.' }

    // Buscar todos os locais cadastrados (exceto especiais)
    const { rows: locais } = await db.execute({ sql: `SELECT endereco FROM locais WHERE ativo = 1 AND endereco NOT IN ('REC','EXPEDICAO','SAIDA','PERDIDO') ORDER BY endereco`, args: [] })
    if (locais.length === 0) return { success: false, error: 'Cadastre endereços antes de iniciar a carga inicial.' }

    const result = await db.execute({ sql: `INSERT INTO inventarios (nome, tipo, status) VALUES ('Carga Inicial do Sistema', 'CargaInicial', 'Em Contagem')`, args: [] })
    const inventario_id = result.lastInsertRowid.toString()

    // Para a carga inicial, inserimos 1 item-slot por endereço SEM produto (produto_id fictício)
    // Na verdade, o coletor adiciona itens surpresa. Retornamos apenas o ID
    return { success: true, inventario_id, total_locais: locais.length }
  } catch (e) {
    return { success: false, error: e.message }
  }
}

export async function conciliar({ inventario_id, operador_id, operador_nome }) {
  if (isApiEnabled()) {
    try {
      return await apiRequest(`/api/inventario/${inventario_id}/conciliar`, { method: 'POST' });
    } catch (err) {
      return { success: false, error: err.message };
    }
  }
  await assertPermissao('inventario_gestao');
  const tx = await db.transaction('write')
  try {
    const { rows: invRows } = await tx.execute({ sql: `SELECT * FROM inventarios WHERE id = ?`, args: [inventario_id] })
    const inv = invRows[0]
    if (!inv) throw new Error('Inventário não encontrado.')

    // Obter todos os endereços distintos que foram parte deste inventário
    const { rows: endRows } = await tx.execute({
      sql: `SELECT DISTINCT endereco FROM inventario_itens WHERE inventario_id = ?`,
      args: [inventario_id]
    })
    const enderecos = endRows.map(r => r.endereco).filter(Boolean)

    let atualizados = 0

    for (const endereco of enderecos) {
      // Itens contados / registrados neste endereço
      const { rows: itensEnd } = await tx.execute({
        sql: `SELECT ii.*, p.valor_unitario
              FROM inventario_itens ii
              JOIN produtos p ON p.id = ii.produto_id
              WHERE ii.inventario_id = ? AND ii.endereco = ?`,
        args: [inventario_id, endereco]
      })

      // 1. Mapear EANs SSCC que foram efetivamente contados (com qtd_contada_caixas > 0)
      const eansContados = new Set()
      const caixasContadas = []

      for (const item of itensEnd) {
        const qtd = item.qtd_contada_caixas || 0
        const kg = item.qtd_contada_kg || 0
        const val = item.validade_contada || item.validade

        if (item.ean_caixa && qtd > 0) {
          const loteItem = item.lote || (item.data_producao_contada ? gerarLotePorData(item.data_producao_contada) : '')
          const taraItem = Number(item.tara_kg || 0)
          const brutoItem = item.peso_bruto_contado_kg != null ? Number(item.peso_bruto_contado_kg) : Number((Number(kg) + taraItem).toFixed(3))
          const pecasItem = item.qtd_pecas_contada != null && Number(item.qtd_pecas_contada) > 0 ? Math.trunc(Number(item.qtd_pecas_contada)) : null
          eansContados.add(item.ean_caixa.trim())
          caixasContadas.push({
            ean_caixa: item.ean_caixa.trim(),
            produto_id: item.produto_id,
            lote: loteItem,
            data_producao: item.data_producao_contada || null,
            validade: val,
            peso_kg: kg,
            peso_bruto_kg: brutoItem,
            tara_id: item.tara_id || null,
            tara_kg: taraItem,
            qtd_pecas: pecasItem
          })
        }
      }

      // 2. Caixas que o sistema dizia estarem em `endereco` com status DISPONIVEL
      const { rows: caixasSistema } = await tx.execute({
        sql: `SELECT id, ean_caixa FROM estoque_caixas WHERE endereco = ? AND status = 'DISPONIVEL'`,
        args: [endereco]
      })

      // Qualquer caixa do sistema neste endereço que NÃO foi contada -> Marca como PERDIDO
      for (const cx of caixasSistema) {
        if (!eansContados.has(cx.ean_caixa.trim())) {
          await tx.execute({
            sql: `UPDATE estoque_caixas SET endereco = 'PERDIDO', status = 'BLOQUEADO', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            args: [cx.id]
          })
          await tx.execute({
            sql: `INSERT INTO caixas_historico (ean_caixa, operacao, detalhes, operador_nome) VALUES (?, 'INVENTARIO_PERDA', 'Caixa não encontrada no inventário #' || ?, ?)`,
            args: [cx.ean_caixa, inventario_id, operador_nome || 'Sistema']
          })
        }
      }

      // Caixas que foram contadas -> Garantir que estão em estoque_caixas com endereco = endereco e status = DISPONIVEL
      for (const cx of caixasContadas) {
        const { rows: existe } = await tx.execute({
          sql: `SELECT id FROM estoque_caixas WHERE LTRIM(ean_caixa, '0') = LTRIM(?, '0')`,
          args: [cx.ean_caixa]
        })
        if (existe.length > 0) {
          await tx.execute({
            sql: `UPDATE estoque_caixas
                  SET endereco = ?,
                      lote = COALESCE(NULLIF(?, ''), lote),
                      data_producao = COALESCE(?, data_producao),
                      validade = ?,
                      peso_kg = ?,
                      peso_bruto_kg = COALESCE(?, peso_bruto_kg),
                      tara_id = COALESCE(?, tara_id),
                      tara_kg = CASE WHEN ? IS NOT NULL THEN ? ELSE tara_kg END,
                      qtd_pecas = COALESCE(?, qtd_pecas),
                      status = 'DISPONIVEL',
                      updated_at = CURRENT_TIMESTAMP
                  WHERE id = ?`,
            args: [
              endereco, cx.lote, cx.data_producao, cx.validade, cx.peso_kg,
              cx.peso_bruto_kg, cx.tara_id, cx.tara_kg, cx.tara_kg, cx.qtd_pecas ?? null, existe[0].id
            ]
          })
        } else {
          await tx.execute({
            sql: `INSERT INTO estoque_caixas (
                    ean_caixa, produto_id, endereco, lote, data_producao, validade,
                    peso_kg, peso_bruto_kg, tara_id, tara_kg, qtd_pecas, origem_tipo, operador_cadastro_nome, status
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INVENTARIO', ?, 'DISPONIVEL')`,
            args: [
              cx.ean_caixa, cx.produto_id, endereco, cx.lote, cx.data_producao,
              cx.validade, cx.peso_kg, cx.peso_bruto_kg, cx.tara_id, cx.tara_kg,
              cx.qtd_pecas ?? null, operador_nome || 'Inventário'
            ]
          })
        }
      }

      // 3. Posição Agregada (estoque_posicao):
      // Limpar totalmente o saldo antigo deste endereço
      await tx.execute({
        sql: `DELETE FROM estoque_posicao WHERE endereco = ?`,
        args: [endereco]
      })

      // Reconstruir estoque_posicao para este endereço baseado nos itens contados
      const mapaPosicao = new Map()
      const { rows: dummyRows } = await tx.execute({ sql: `SELECT id FROM produtos WHERE codigo = 'VAZIO'`, args: [] })
      const dummyId = dummyRows[0]?.id

      for (const item of itensEnd) {
        if (dummyId && item.produto_id === dummyId) continue

        const qtd = item.qtd_contada_caixas || 0
        const kg = item.qtd_contada_kg || 0
        if (qtd <= 0 && kg <= 0) continue

        const val = item.validade_contada || item.validade || ''
        const key = `${item.produto_id}__${item.lote || ''}__${val}`

        if (mapaPosicao.has(key)) {
          const prev = mapaPosicao.get(key)
          prev.qtd_caixas += qtd
          prev.qtd_kg += kg
        } else {
          mapaPosicao.set(key, {
            produto_id: item.produto_id,
            lote: item.lote || '',
            validade: val || null,
            qtd_caixas: qtd,
            qtd_kg: kg
          })
        }
      }

      for (const pos of mapaPosicao.values()) {
        await tx.execute({
          sql: `INSERT INTO estoque_posicao (produto_id, endereco, lote, validade, qtd_caixas, qtd_kg) VALUES (?, ?, ?, ?, ?, ?)`,
          args: [pos.produto_id, endereco, pos.lote, pos.validade, pos.qtd_caixas, pos.qtd_kg]
        })
      }

      // Log de auditoria e atualização de status dos itens
      for (const item of itensEnd) {
        if (item.status_item === 'Aguardando Ajuste') {
          const diffCx = (item.qtd_contada_caixas || 0) - (item.qtd_sistema_caixas || 0)
          const diffKg = (item.qtd_contada_kg || 0) - (item.qtd_sistema_kg || 0)
          let tipoAjuste = 'Divergência'
          if (diffCx < 0) tipoAjuste = 'Perda'
          else if (diffCx > 0) tipoAjuste = 'Sobra'

          await tx.execute({
            sql: `
            INSERT INTO inventario_ajustes_log
              (inventario_id, ciclo_id, item_id, produto_id, endereco, lote, custo_unitario_data,
               qtd_ajustada_caixas, qtd_ajustada_kg, tipo_ajuste, usuario_aprovou_id, usuario_aprovou_nome)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `, args: [
            inventario_id, inv.ciclo_id, item.id, item.produto_id,
            endereco, item.lote, item.valor_unitario || 0,
            diffCx, diffKg, tipoAjuste,
            operador_id || null, operador_nome || ''
          ] })
          atualizados++
        }
        await tx.execute({ sql: `UPDATE inventario_itens SET status_item = 'OK' WHERE id = ?`, args: [item.id] })
      }
    }

    await tx.execute({ sql: `UPDATE inventarios SET status = 'Finalizado OK', data_finalizacao = CURRENT_TIMESTAMP WHERE id = ?`, args: [inventario_id] })
    await tx.commit()
    return { success: true, atualizados }
  } catch (err) {
    await tx.rollback()
    return { success: false, error: err.message }
  }
}

export async function cancelar(id) {
  if (isApiEnabled()) {
    return apiRequest(`/api/inventario/${id}/cancelar`, { method: 'POST' });
  }
  await assertPermissao('inventario_gestao');
  await db.execute({ sql: `UPDATE inventarios SET status = 'Cancelado', data_finalizacao = CURRENT_TIMESTAMP WHERE id = ?`, args: [id] })
  return { success: true }
}

export async function cancelarItem(item_id) {
  if (isApiEnabled()) {
    try {
      return await apiRequest(`/api/inventario/item/${item_id}/cancelar`, { method: 'POST' });
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
  try {
    await assertPermissao('inventario_gestao');
    const { rows: itemRows } = await db.execute({ sql: `SELECT inventario_id FROM inventario_itens WHERE id = ?`, args: [item_id] })
    const item = itemRows[0]
    if (!item) return { success: false, error: 'Item não encontrado.' }
    await db.execute({ sql: `DELETE FROM inventario_itens WHERE id = ?`, args: [item_id] })
    // Verificar se inventário ficou vazio
    const { rows: restantesRows } = await db.execute({ sql: `SELECT COUNT(*) as v FROM inventario_itens WHERE inventario_id = ?`, args: [item.inventario_id] })
    const restantes = restantesRows[0]
    if (restantes.v === 0) {
      await db.execute({ sql: `UPDATE inventarios SET status = 'Cancelado', data_finalizacao = CURRENT_TIMESTAMP WHERE id = ?`, args: [item.inventario_id] })
    }
    return { success: true }
  } catch (e) {
    return { success: false, error: e.message }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// IRA E ITENS SURPRESA
// ─────────────────────────────────────────────────────────────────────────────

export async function calcularIRA(inventario_id) {
  if (isApiEnabled()) {
    return apiRequest(`/api/inventario/${inventario_id}/ira`);
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  const { rows: itens } = await db.execute({
    sql: `
    SELECT
      ii.endereco, p.codigo, p.descricao, p.status_curva,
      ii.lote, ii.validade,
      ii.qtd_sistema_caixas, ii.qtd_contada_caixas,
      ii.qtd_sistema_kg, ii.qtd_contada_kg, ii.status_item,
      ROUND(
        CASE
          WHEN ii.qtd_sistema_caixas = 0 AND COALESCE(ii.qtd_contada_caixas,0) = 0 THEN 100
          WHEN ii.qtd_sistema_caixas = 0 THEN 0
          ELSE MAX(0, (1.0 - ABS(COALESCE(ii.qtd_contada_caixas,0) - ii.qtd_sistema_caixas) / ii.qtd_sistema_caixas) * 100)
        END, 2
      ) as ira_pct
    FROM inventario_itens ii
    JOIN produtos p ON p.id = ii.produto_id
    WHERE ii.inventario_id = ? AND ii.qtd_contada_caixas IS NOT NULL
    ORDER BY ira_pct ASC, ii.endereco
  `, args: [inventario_id] })

  const totalItens = itens.length
  const iraGeral = totalItens > 0 ? (itens.reduce((acc, i) => acc + i.ira_pct, 0) / totalItens).toFixed(2) : 100
  return { itens, ira_geral: parseFloat(iraGeral) }
}

export async function adicionarItemSurpresa({
  inventario_id,
  endereco,
  produto_id,
  validade,
  ean_caixa,
  lote = '',
  data_producao_contada = null,
  tara_id = null,
  tara_kg = 0,
  peso_bruto_contado_kg = null,
  qtd_pecas_contada = null
}) {
  if (isApiEnabled()) {
    return apiRequest('/api/inventario/surpresa', {
      method: 'POST',
      body: {
        inventario_id,
        endereco,
        produto_id,
        validade,
        ean_caixa,
        lote,
        data_producao_contada,
        tara_id,
        tara_kg,
        peso_bruto_contado_kg,
        qtd_pecas_contada,
      },
    });
  }
  await assertPermissao(['inventario_coletor', 'inventario_gestao', 'inventario_carga_inicial']);
  await ensureRastreabilidadeSchema()
  // Se o endereço recebeu um item surpresa, ele não está mais vazio.
  const { rows: dummyProdRows } = await db.execute({ sql: `SELECT id FROM produtos WHERE codigo = 'VAZIO'`, args: [] })
  const dummyProd = dummyProdRows[0]
  if (dummyProd) {
    await db.execute({ sql: `DELETE FROM inventario_itens WHERE inventario_id = ? AND endereco = ? AND produto_id = ?`, args: [inventario_id, endereco, dummyProd.id] })
  }

  const validadeNorm = validade ? validade.toString().substring(0, 10) : null
  const dataProdNorm = data_producao_contada ? data_producao_contada.toString().substring(0, 10) : null
  const loteFinal = lote || (dataProdNorm ? gerarLotePorData(dataProdNorm) : '')
  const pecasContadas = qtd_pecas_contada != null && Number(qtd_pecas_contada) > 0 ? Math.trunc(Number(qtd_pecas_contada)) : null

  const { rows: existenteRows } = await db.execute({
    sql: `
    SELECT * FROM inventario_itens 
    WHERE inventario_id = ? AND endereco = ? AND LTRIM(ean_caixa, '0') = LTRIM(?, '0')
  `, args: [inventario_id, endereco, ean_caixa] })
  const existente = existenteRows[0]
  
  if (existente) return { success: true, item_id: existente.id, status_item: existente.status_item, contagem_atual: existente.contagem_atual }
  
  const res = await db.execute({
    sql: `
    INSERT INTO inventario_itens (
      inventario_id, ean_caixa, endereco, produto_id, lote, validade, validade_contada,
      data_producao_contada, tara_id, tara_kg, peso_bruto_contado_kg, qtd_pecas_contada,
      qtd_sistema_caixas, qtd_sistema_kg, status_item
    )
    VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, 0, 'Pendente')
  `,
    args: [
      inventario_id,
      ean_caixa,
      endereco,
      produto_id,
      loteFinal,
      validadeNorm,
      dataProdNorm,
      tara_id || null,
      Number(tara_kg || 0),
      peso_bruto_contado_kg ?? null,
      pecasContadas
    ]
  })
  return { success: true, item_id: res.lastInsertRowid.toString(), status_item: 'Pendente', contagem_atual: 1 }
}

// ─────────────────────────────────────────────────────────────────────────────
// LOG DE AJUSTES
// ─────────────────────────────────────────────────────────────────────────────

export function formatarCodigoInventario(inv) {
  if (!inv) return 'INV'
  if (typeof inv === 'object') {
    if (inv.codigo && String(inv.codigo).trim()) return String(inv.codigo).trim()
    if (inv.legacy_id != null && Number(inv.legacy_id) > 0) {
      return `INV-${String(inv.legacy_id).padStart(4, '0')}`
    }
    const rawId = String(inv.id || '').trim()
    if (/^\d+$/.test(rawId)) return `INV-${rawId.padStart(4, '0')}`
    return rawId ? `INV-${rawId.slice(-4).toUpperCase()}` : 'INV'
  }
  const s = String(inv).trim()
  if (/^INV-/i.test(s)) return s.toUpperCase()
  if (/^\d+$/.test(s)) return `INV-${s.padStart(4, '0')}`
  return s ? `INV-${s.slice(-4).toUpperCase()}` : 'INV'
}

export async function biparComplemento({ inventario_id, ean_caixa, endereco = '' }) {
  if (isApiEnabled()) {
    try {
      return await apiRequest(`/api/inventario/${inventario_id}/bipar-complemento`, {
        method: 'POST',
        body: { ean_caixa, ...(endereco ? { endereco } : {}) },
      })
    } catch (e) {
      return { success: false, error: e.message }
    }
  }
  return { success: false, error: 'Recurso disponível apenas na versão conectada à API na nuvem.' }
}

export async function listarAjustesLog({ ciclo_id, inventario_id } = {}) {
  if (isApiEnabled()) {
    return (await apiRequest(`/api/inventario/ajustes-log${buildQueryString({ ciclo_id, inventario_id })}`)).data;
  }
  await assertPermissao(PERM_INV_READ, { write: false, bloquearCliente: true });
  let sql = `
    SELECT al.*, p.codigo, p.descricao, p.tipo_produto
    FROM inventario_ajustes_log al
    JOIN produtos p ON p.id = al.produto_id
    WHERE 1=1
  `
  const params = []
  if (ciclo_id) { sql += ' AND al.ciclo_id = ?'; params.push(ciclo_id) }
  if (inventario_id) { sql += ' AND al.inventario_id = ?'; params.push(inventario_id) }
  sql += ' ORDER BY al.data_ajuste DESC LIMIT 500'
  const { rows } = await db.execute({ sql, args: params })
  return rows
}
