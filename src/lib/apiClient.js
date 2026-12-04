/**
 * Cliente HTTP da API Backend central (Fase 0).
 * Sera ativado progressivamente nas queries quando VITE_API_URL estiver configurado.
 */
import { useAppStore } from '../store/appStore'

const PROD_DEFAULT_API = 'https://wms-erp-api.onrender.com'

const RAW_ENV_API = (() => {
  try {
    const fromEnv = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '')
    if (fromEnv) return fromEnv
    if (typeof window !== 'undefined') {
      const h = (window.location.hostname || '').toLowerCase()
      const isDesktopPackaged = window.location.protocol === 'file:' || Boolean(window.wmsAPI?.isDesktop)
      if (isDesktopPackaged || h.endsWith('.vercel.app') || h.endsWith('.netlify.app')) {
        return PROD_DEFAULT_API
      }
    }
    return ''
  } catch {
    return ''
  }
})()

// Se estiver rodando no servidor local Vite (localhost ou IP de Wi-Fi local ex: 192.168.x.x:5173)
// apontando para localhost:3333, quando aberto pelo celular no Wi-Fi usa o proxy /api do próprio Vite!
const IS_LAN_DEV_PROXY =
  typeof window !== 'undefined' &&
  /^https?:\/\/(localhost|127\.0\.0\.1):3333$/i.test(RAW_ENV_API) &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== '127.0.0.1'

const API_BASE = IS_LAN_DEV_PROXY ? '' : RAW_ENV_API

export function isApiEnabled() {
  return Boolean(RAW_ENV_API)
}

export function getApiBaseUrl() {
  return API_BASE
}

export function isAmbienteTesteLocal() {
  if (typeof window === 'undefined') return false
  const h = window.location.hostname || ''
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) ||
    h.includes('-homolog') ||
    h.includes('-teste')
  )
}

export function buildQueryString(params = {}) {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v))
    }
  }
  const str = qs.toString()
  return str ? `?${str}` : ''
}

const IN_FLIGHT_MUTATIONS = new Map()
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export function gerarIdempotencyKey(prefix = 'req') {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}-${crypto.randomUUID()}`
    }
  } catch {
    // fallback abaixo
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export async function apiRequest(
  path,
  { method = 'GET', body, tokenOverride, skipAuth = false, idempotencyKey, dedupeInFlight = true } = {},
) {
  if (!RAW_ENV_API) {
    throw new Error('VITE_API_URL nao configurada para este ambiente.')
  }

  const upperMethod = String(method || 'GET').toUpperCase()
  const state = useAppStore.getState()
  const token = skipAuth ? null : tokenOverride || state.jwtToken || state.sessionToken
  const filialId = !skipAuth && state.filialAtivaId && !path.startsWith('/api/auth/') ? state.filialAtivaId : ''
  const serializedBody = body !== undefined ? JSON.stringify(body) : undefined

  const headers = {}
  if (serializedBody !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  if (filialId) {
    headers['x-filial-id'] = filialId
  }
  if (idempotencyKey) {
    headers['x-idempotency-key'] = String(idempotencyKey)
  }

  const isMutating = MUTATING_METHODS.has(upperMethod)
  const flightKey =
    isMutating && dedupeInFlight !== false
      ? idempotencyKey
        ? `${upperMethod}:${path}:idemp:${idempotencyKey}`
        : `${upperMethod}:${path}:${filialId}:${serializedBody || ''}`
      : null

  if (flightKey && IN_FLIGHT_MUTATIONS.has(flightKey)) {
    return IN_FLIGHT_MUTATIONS.get(flightKey)
  }

  const execPromise = (async () => {
    const res = await fetch(`${API_BASE}${path}`, {
      method: upperMethod,
      headers,
      body: serializedBody,
    })

    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (!skipAuth && res.status === 401 && state.operador) {
        state.logout()
      }
      const err = new Error(data?.error || `Erro na API (${res.status})`)
      err.status = res.status
      err.code = data?.code
      err.data = data
      throw err
    }
    return data
  })()

  if (flightKey) {
    IN_FLIGHT_MUTATIONS.set(flightKey, execPromise)
    execPromise.finally(() => {
      if (IN_FLIGHT_MUTATIONS.get(flightKey) === execPromise) {
        IN_FLIGHT_MUTATIONS.delete(flightKey)
      }
    })
  }

  return execPromise
}
