import { apiRequest, isApiEnabled } from './apiClient.js'
import { useAppStore } from '../store/appStore.js'
import {
  isMaster,
  isCliente,
  temPermissao,
  temAlgumaPermissao,
  CHAVES_PROIBIDAS_CLIENTE,
} from '../utils/permissoes.js'

let lastCheck = { token: '', ts: 0, operador: null }

export function limparCacheSessao() {
  lastCheck = { token: '', ts: 0, operador: null }
}

/** Mantido como no-op para compatibilidade com chamadas legadas */
export async function ensureAuthSchema() {
  return
}

/** Mantido como no-op (auditoria de acessos ocorre automaticamente no servidor) */
export async function registrarAuditoriaAcesso() {
  return
}

/**
 * Valida a sessão ativa diretamente contra a API central (PostgreSQL).
 * Se a conta foi desativada ou a sessão revogada, encerra a sessão local imediatamente.
 */
export async function validarSessaoServidor({ forceFresh = false } = {}) {
  const state = useAppStore.getState()
  const token = state.sessionToken
  const opLocal = state.operador

  if (!isApiEnabled()) {
    throw new Error('API central não configurada (VITE_API_URL).')
  }

  if (!token || !opLocal?.id) {
    throw new Error('Sessão não autenticada. Faça login para continuar.')
  }

  const now = Date.now()
  if (!forceFresh && lastCheck.token === token && now - lastCheck.ts < 30000 && lastCheck.operador) {
    return lastCheck.operador
  }

  const res = await apiRequest('/api/auth/me')
  const opApi = res?.operador
  if (!opApi) {
    limparCacheSessao()
    state.logout()
    throw new Error('Sessão expirada ou revogada. Faça login novamente.')
  }
  lastCheck = { token, ts: now, operador: opApi }
  state.setOperador(opApi)
  return opApi
}

/**
 * Valida sessão + permissão específica antes de executar operações.
 * @param {string|string[]|null} permissaoRequerida
 * @param {{ write?: boolean, forceFresh?: boolean, bloquearCliente?: boolean }} opcoes
 */
export async function assertPermissao(permissaoRequerida = null, opcoes = {}) {
  const { write = true, forceFresh = false, bloquearCliente = write } = opcoes
  const operador = await validarSessaoServidor({ forceFresh })

  if (isMaster(operador)) {
    return operador
  }

  if (operador.deve_trocar_senha === 1) {
    throw new Error('Altere sua senha inicial antes de realizar operações no sistema.')
  }

  if (isCliente(operador)) {
    if (write || bloquearCliente) {
      throw new Error('Acesso negado: o perfil CLIENTE possui acesso estritamente de consulta.')
    }
    if (typeof permissaoRequerida === 'string' && CHAVES_PROIBIDAS_CLIENTE.has(permissaoRequerida)) {
      throw new Error('Acesso negado: módulo operacional indisponível para o perfil CLIENTE.')
    }
  }

  if (permissaoRequerida) {
    const ok = Array.isArray(permissaoRequerida)
      ? temAlgumaPermissao(operador, permissaoRequerida)
      : temPermissao(operador, permissaoRequerida)
    if (!ok) {
      throw new Error('Acesso negado: seu usuário não possui permissão para esta ação.')
    }
  }

  return operador
}
