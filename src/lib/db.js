// ─── db.js (Stub — Banco legado Turso/SQLite desativado) ────────────────────
// O WMSphere opera exclusivamente conectado à API central na nuvem (PostgreSQL).
const ERR_MSG =
  'O modo banco local/Turso legado foi desativado. Conecte-se à API central (VITE_API_URL / PostgreSQL).'

function notSupported() {
  return Promise.reject(new Error(ERR_MSG))
}

export const db = {
  execute: notSupported,
  batch: notSupported,
  sync: notSupported,
  transaction: notSupported,
}
