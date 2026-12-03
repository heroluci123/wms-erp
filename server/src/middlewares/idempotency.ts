import crypto from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'

interface CompletedEntry {
  state: 'COMPLETED'
  statusCode: number
  contentType: string
  payload: unknown
  expiresAt: number
}

interface InFlightEntry {
  state: 'IN_FLIGHT'
  promise: Promise<CompletedEntry | null>
  resolve: (result: CompletedEntry | null) => void
  startedAt: number
}

type IdempotencyEntry = CompletedEntry | InFlightEntry

const TTL_MS = 5 * 60 * 1000
const IN_FLIGHT_MAX_MS = 60 * 1000
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

declare module 'fastify' {
  interface FastifyRequest {
    __idempotencyCacheKey?: string
    __idempotencyOwner?: InFlightEntry
  }
}

function buildScopeKey(req: FastifyRequest, rawKey: string): string {
  const auth = String(req.headers.authorization || '')
  const authHash = auth ? crypto.createHash('sha256').update(auth).digest('hex').slice(0, 16) : 'anon'
  const filial = String(req.headers['x-filial-id'] || '')
  return `${authHash}|${filial}|${req.method}|${req.url}|${rawKey}`
}

/**
 * Middleware global de idempotência para operações mutáveis (POST/PUT/PATCH/DELETE).
 * Quando o frontend envia o header `x-idempotency-key`, cliques duplos simultâneos ou retries
 * dentro de 5 minutos retornam exatamente a primeira resposta 2xx sem duplicar registros no banco.
 */
export function registerIdempotencyMiddleware(app: FastifyInstance): void {
  const store = new Map<string, IdempotencyEntry>()

  const prune = () => {
    const now = Date.now()
    for (const [k, v] of store.entries()) {
      if (v.state === 'COMPLETED' && v.expiresAt <= now) {
        store.delete(k)
      } else if (v.state === 'IN_FLIGHT' && now - v.startedAt > IN_FLIGHT_MAX_MS) {
        v.resolve(null)
        store.delete(k)
      }
    }
  }

  app.addHook('onRequest', async (req, reply) => {
    if (!MUTATING_METHODS.has(req.method)) return
    const rawHeader = req.headers['x-idempotency-key']
    const idempKey = String(Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || '').trim()
    if (!idempKey || idempKey.length < 6 || idempKey.length > 128) return

    if (store.size > 500) prune()

    const cacheKey = buildScopeKey(req, idempKey)
    const now = Date.now()
    const existing = store.get(cacheKey)

    if (existing) {
      if (existing.state === 'COMPLETED') {
        if (existing.expiresAt > now) {
          reply.header('x-idempotent-replay', 'true')
          if (existing.contentType) reply.type(existing.contentType)
          return reply.status(existing.statusCode).send(existing.payload)
        }
        store.delete(cacheKey)
      } else if (existing.state === 'IN_FLIGHT') {
        const settled = await existing.promise
        if (settled) {
          reply.header('x-idempotent-replay', 'true')
          if (settled.contentType) reply.type(settled.contentType)
          return reply.status(settled.statusCode).send(settled.payload)
        }
      }
    }

    let resolveFn!: (result: CompletedEntry | null) => void
    const promise = new Promise<CompletedEntry | null>((resolve) => {
      resolveFn = resolve
    })
    const owner: InFlightEntry = {
      state: 'IN_FLIGHT',
      promise,
      resolve: resolveFn,
      startedAt: now,
    }
    store.set(cacheKey, owner)
    req.__idempotencyCacheKey = cacheKey
    req.__idempotencyOwner = owner
  })

  app.addHook('onSend', async (req, reply, payload) => {
    const cacheKey = req.__idempotencyCacheKey
    const owner = req.__idempotencyOwner
    if (!cacheKey || !owner) return payload

    req.__idempotencyCacheKey = undefined
    req.__idempotencyOwner = undefined

    if (reply.statusCode >= 200 && reply.statusCode < 300) {
      const ct = String(reply.getHeader('content-type') || 'application/json; charset=utf-8')
      const completed: CompletedEntry = {
        state: 'COMPLETED',
        statusCode: reply.statusCode,
        contentType: ct,
        payload,
        expiresAt: Date.now() + TTL_MS,
      }
      store.set(cacheKey, completed)
      owner.resolve(completed)
    } else {
      if (store.get(cacheKey) === owner) {
        store.delete(cacheKey)
      }
      owner.resolve(null)
    }
    return payload
  })

  app.addHook('onResponse', async (req) => {
    const cacheKey = req.__idempotencyCacheKey
    const owner = req.__idempotencyOwner
    if (!cacheKey || !owner) return
    req.__idempotencyCacheKey = undefined
    req.__idempotencyOwner = undefined
    if (store.get(cacheKey) === owner) {
      store.delete(cacheKey)
    }
    owner.resolve(null)
  })
}
