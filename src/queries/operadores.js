import { apiRequest, buildQueryString } from '../lib/apiClient'
import { limparCacheSessao } from '../lib/authGuard'

export async function autenticar() {
  return { success: false, error: 'Acesso por PIN anônimo desativado. Utilize usuário (login) e senha.' }
}

export async function autenticarComSenha(login, senha) {
  try {
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { login, senha },
    })
    limparCacheSessao()
    return res
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function encerrarSessao(token) {
  if (!token) return
  try {
    await apiRequest('/api/auth/logout', { method: 'POST', tokenOverride: token })
  } catch {
    /* ignore */
  }
  limparCacheSessao()
}

export async function trocarPropriaSenha({ senhaAtual, novaSenha }) {
  const res = await apiRequest('/api/auth/change-password', {
    method: 'POST',
    body: { senhaAtual, novaSenha },
  })
  limparCacheSessao()
  return res.operador
}

export async function listar() {
  return (await apiRequest('/api/operadores')).data
}

export async function criar({
  nome,
  login,
  senha,
  setor = 'Produção',
  perfil = 'OPERADOR',
  nivel = 'OPERACIONAL',
  permissoes = {},
  deve_trocar_senha = true,
  ativo = 1,
  filiais_permitidas,
  filial_padrao_id,
  pin_gerencial,
}) {
  return apiRequest('/api/operadores', {
    method: 'POST',
    body: {
      nome,
      login,
      senha,
      setor,
      perfil,
      nivel,
      permissoes,
      deve_trocar_senha: Boolean(deve_trocar_senha),
      ativo,
      ...(Array.isArray(filiais_permitidas) ? { filiais_permitidas } : {}),
      ...(filial_padrao_id !== undefined ? { filial_padrao_id } : {}),
      ...(pin_gerencial !== undefined && String(pin_gerencial).trim() !== ''
        ? { pin_gerencial: String(pin_gerencial).trim() }
        : {}),
    },
  })
}

export async function atualizar({
  id,
  nome,
  login,
  setor,
  perfil,
  nivel,
  permissoes,
  ativo,
  novaSenha,
  deve_trocar_senha,
  filiais_permitidas,
  filial_padrao_id,
  pin_gerencial,
}) {
  try {
    const res = await apiRequest(`/api/operadores/${id}`, {
      method: 'PUT',
      body: {
        nome,
        login,
        setor,
        perfil,
        nivel,
        permissoes,
        ativo,
        novaSenha,
        deve_trocar_senha,
        ...(Array.isArray(filiais_permitidas) ? { filiais_permitidas } : {}),
        ...(filial_padrao_id !== undefined ? { filial_padrao_id } : {}),
        ...(pin_gerencial !== undefined && String(pin_gerencial).trim() !== ''
          ? { pin_gerencial: String(pin_gerencial).trim() }
          : {}),
      },
    })
    limparCacheSessao()
    return res
  } catch (err) {
    return { success: false, error: err.message }
  }
}

export async function redefinirSenha({ id, novaSenha, exigirTroca = true }) {
  return apiRequest(`/api/operadores/${id}/reset-password`, {
    method: 'POST',
    body: { novaSenha, exigirTroca },
  })
}

export async function alternarStatus(id, novoAtivo) {
  return apiRequest(`/api/operadores/${id}/status`, {
    method: 'PATCH',
    body: { ativo: Number(novoAtivo) === 1 ? 1 : 0 },
  })
}

export async function desativar(id) {
  return alternarStatus(id, 0)
}

export async function excluirUsuario(id) {
  return apiRequest(`/api/operadores/${id}`, { method: 'DELETE' })
}

export async function listarPerfis() {
  return (await apiRequest('/api/perfis')).data
}

export async function salvarPerfil({ codigo, nome, nivel, setor_padrao, descricao, permissoes }) {
  return apiRequest('/api/perfis', {
    method: 'POST',
    body: { codigo, nome, nivel, setor_padrao, descricao, permissoes },
  })
}

export async function excluirPerfil(codigo) {
  return apiRequest(`/api/perfis/${encodeURIComponent(codigo)}`, { method: 'DELETE' })
}

export async function listarAuditoria(limite = 100) {
  return (await apiRequest(`/api/auditoria-acessos${buildQueryString({ limite })}`)).data
}

export const operadoresQueries = {
  autenticar,
  autenticarComSenha,
  encerrarSessao,
  trocarPropriaSenha,
  listar,
  criar,
  atualizar,
  redefinirSenha,
  alternarStatus,
  desativar,
  excluirUsuario,
  listarPerfis,
  salvarPerfil,
  excluirPerfil,
  listarAuditoria,
}
