import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Navigation,
  ShieldCheck,
  Truck,
  User,
} from 'lucide-react'
import { operadoresQueries } from '../queries/operadores'
import { useAppStore } from '../store/appStore'
import { getApiBaseUrl, isApiEnabled } from '../lib/apiClient'
import { isCliente } from '../utils/permissoes'
import { listarRotasRecentes, obterRotaAtivaLocal } from '../utils/motoristaPwa'

export function Login() {
  const navigate = useNavigate()
  const { operador, sessionToken, setSessao, setFiliaisDisponiveis, setFilialAtiva, logout, toastSuccess, toastError } = useAppStore()

  const [loginInput, setLoginInput] = useState('')
  const [senha, setSenha] = useState('')
  const [mostrarSenha, setMostrarSenha] = useState(false)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState('')

  // Estado para troca obrigatória de senha no primeiro acesso
  const [trocaObrigatoria, setTrocaObrigatoria] = useState(false)
  const [senhaAtualTroca, setSenhaAtualTroca] = useState('')
  const [novaSenha, setNovaSenha] = useState('')
  const [confirmarSenha, setConfirmarSenha] = useState('')
  const [mostrarNovaSenha, setMostrarNovaSenha] = useState(false)
  const [salvandoSenha, setSalvandoSenha] = useState(false)
  const [erroTroca, setErroTroca] = useState('')
  const [servidorStatus, setServidorStatus] = useState(() => (isApiEnabled() ? 'VERIFICANDO' : 'ONLINE')) // VERIFICANDO | ONLINE | ACORDANDO
  const [loginDemorando, setLoginDemorando] = useState(false)
  const [rotaMotoristaAtiva] = useState(() => {
    const token = obterRotaAtivaLocal()
    if (!token) return null
    const rec = listarRotasRecentes().find((r) => r.qr_token === token)
    if (rec && rec.status === 'CONCLUIDO') return null
    return { qr_token: token, codigo: rec?.codigo || 'ROTA ATIVA', titulo: rec?.titulo || 'Retomar entregas em andamento' }
  })

  // Pré-aquece o servidor da nuvem (Render) assim que a tela de login abre, enquanto o usuário digita login/senha
  useEffect(() => {
    if (!isApiEnabled()) return undefined
    let cancelado = false
    const timerAcordando = setTimeout(() => {
      if (!cancelado) setServidorStatus('ACORDANDO')
    }, 2500)
    fetch(`${getApiBaseUrl()}/api/health`, { method: 'GET', cache: 'no-store' })
      .then((r) => {
        if (!cancelado && r.ok) setServidorStatus('ONLINE')
      })
      .catch(() => {
        if (!cancelado) setServidorStatus('ACORDANDO')
      })
      .finally(() => clearTimeout(timerAcordando))
    return () => {
      cancelado = true
      clearTimeout(timerAcordando)
    }
  }, [])

  useEffect(() => {
    if (!loading) {
      setLoginDemorando(false)
      return undefined
    }
    const t = setTimeout(() => setLoginDemorando(true), 3000)
    return () => clearTimeout(t)
  }, [loading])

  useEffect(() => {
    if (operador && operador.deve_trocar_senha === 1) {
      setTrocaObrigatoria(true)
      return
    }
    if (operador && !trocaObrigatoria) {
      navigate(isCliente(operador) ? '/portal-cliente' : '/', { replace: true })
    }
  }, [operador, trocaObrigatoria, navigate])

  const handleLogin = async (e) => {
    e.preventDefault()
    setErro('')

    const loginLimpo = loginInput.trim()
    if (!loginLimpo) {
      setErro('Informe o usuário (login).')
      return
    }
    if (!senha) {
      setErro('Informe sua senha.')
      return
    }

    setLoading(true)
    try {
      const res = await operadoresQueries.autenticarComSenha(loginLimpo, senha)
      if (!res?.success) {
        throw new Error(res?.error || 'Usuário ou senha inválidos.')
      }
      const op = res?.operador
      const token = res?.token || res?.sessionToken
      if (!op || !token) {
        throw new Error('Falha ao iniciar sessão do usuário.')
      }

      setSessao(op, token)
      if (Array.isArray(res?.contexto?.filiais) && res.contexto.filiais.length > 0) {
        setFiliaisDisponiveis(res.contexto.filiais)
        setFilialAtiva(res.contexto.filial_id || res.contexto.filiais[0].id)
      }

      if (Number(op.deve_trocar_senha) === 1) {
        setSenhaAtualTroca(senha)
        setTrocaObrigatoria(true)
        setErroTroca('')
        toastSuccess(`Bem-vindo, ${op.nome}! Defina uma nova senha pessoal para continuar.`)
        return
      }

      toastSuccess(`Bem-vindo, ${op.nome}!`)
      navigate(isCliente(op) ? '/portal-cliente' : '/', { replace: true })
    } catch (err) {
      const msg = err?.message || 'Usuário ou senha inválidos.'
      setErro(msg)
      toastError(msg)
    } finally {
      setLoading(false)
    }
  }

  const handleTrocarSenhaObrigatoria = async (e) => {
    e.preventDefault()
    setErroTroca('')

    if (!senhaAtualTroca) {
      setErroTroca('Informe sua senha inicial/atual.')
      return
    }
    if (!novaSenha || novaSenha.length < 4) {
      setErroTroca('A nova senha deve ter pelo menos 4 caracteres.')
      return
    }
    if (novaSenha === senhaAtualTroca) {
      setErroTroca('A nova senha deve ser diferente da senha inicial.')
      return
    }
    if (novaSenha !== confirmarSenha) {
      setErroTroca('A confirmação da nova senha não confere.')
      return
    }

    setSalvandoSenha(true)
    try {
      const resTroca = await operadoresQueries.trocarPropriaSenha({
        senhaAtual: senhaAtualTroca,
        novaSenha,
      })
      const atualizado = resTroca?.operador || (resTroca?.id ? resTroca : { ...operador, deve_trocar_senha: 0 })
      setSessao({ ...atualizado, deve_trocar_senha: 0 }, resTroca?.sessionToken || sessionToken)
      toastSuccess('Senha alterada com sucesso! Acesso liberado.')
      setTrocaObrigatoria(false)
      navigate(isCliente(atualizado) ? '/portal-cliente' : '/', { replace: true })
    } catch (err) {
      const msg = err?.message || 'Não foi possível atualizar a senha.'
      setErroTroca(msg)
      toastError(msg)
    } finally {
      setSalvandoSenha(false)
    }
  }

  const handleCancelarTroca = async () => {
    try {
      if (sessionToken) {
        await operadoresQueries.encerrarSessao(sessionToken)
      }
    } catch {
      // ignora erro no cancelamento
    }
    logout()
    setTrocaObrigatoria(false)
    setSenhaAtualTroca('')
    setNovaSenha('')
    setConfirmarSenha('')
    setSenha('')
  }

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'radial-gradient(circle at top, #10203a 0%, #09101d 55%, #060b14 100%)',
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 20px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)',
        paddingLeft: 16,
        paddingRight: 16,
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 440,
          background: 'rgba(15, 23, 42, 0.92)',
          border: '1px solid rgba(59, 130, 246, 0.22)',
          borderRadius: 18,
          padding: '28px 22px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
          backdropFilter: 'blur(12px)',
        }}
      >
        {/* Cabeçalho / Marca */}
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div
            style={{
              width: 58,
              height: 58,
              borderRadius: 14,
              background: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 14,
              boxShadow: '0 8px 24px rgba(37, 99, 235, 0.35)',
            }}
          >
            {trocaObrigatoria ? (
              <KeyRound size={28} color="#fff" />
            ) : (
              <ShieldCheck size={28} color="#fff" />
            )}
          </div>
          <h1
            style={{
              margin: 0,
              fontSize: 22,
              fontWeight: 800,
              color: '#f8fafc',
              letterSpacing: '-0.02em',
            }}
          >
            WMSphere ERP
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: '#94a3b8' }}>
            {trocaObrigatoria
              ? 'Primeiro Acesso — Defina sua nova senha pessoal'
              : 'Tricarnes Alimentos • Autenticação Individual de Acesso'}
          </p>
        </div>

        {!trocaObrigatoria && rotaMotoristaAtiva && (
          <button
            type="button"
            onClick={() => navigate(`/motorista/${encodeURIComponent(rotaMotoristaAtiva.qr_token)}`, { replace: true })}
            style={{
              width: '100%',
              marginBottom: 18,
              padding: '13px 14px',
              borderRadius: 12,
              background: 'linear-gradient(135deg, rgba(16,185,129,0.22), rgba(6,182,212,0.18))',
              border: '1.5px solid #10b981',
              color: '#f8fafc',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              textAlign: 'left',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <Truck size={20} color="#34d399" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 900, color: '#34d399' }}>
                  ROTA ATIVA NO APARELHO — CONTINUAR
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {rotaMotoristaAtiva.codigo} • {rotaMotoristaAtiva.titulo}
                </div>
              </div>
            </div>
            <Navigation size={18} color="#34d399" style={{ flexShrink: 0 }} />
          </button>
        )}

        {!trocaObrigatoria ? (
          <form onSubmit={handleLogin} noValidate>
            {erro && (
              <div
                role="alert"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                  color: '#fecaca',
                  fontSize: 13,
                  marginBottom: 18,
                  lineHeight: 1.4,
                }}
              >
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1, color: '#f87171' }} />
                <span>{erro}</span>
              </div>
            )}

            <div className="form-group" style={{ marginBottom: 16 }}>
              <label
                htmlFor="login-usuario"
                style={{
                  display: 'block',
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#cbd5e1',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  marginBottom: 7,
                }}
              >
                Usuário (Login)
              </label>
              <div style={{ position: 'relative' }}>
                <User
                  size={17}
                  style={{
                    position: 'absolute',
                    left: 13,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#64748b',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  id="login-usuario"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  value={loginInput}
                  onChange={(e) => setLoginInput(e.target.value)}
                  placeholder="Digite seu usuário..."
                  disabled={loading}
                  style={{
                    width: '100%',
                    padding: '12px 14px 12px 40px',
                    borderRadius: 10,
                    background: '#0b1220',
                    border: '1px solid #26354f',
                    color: '#f8fafc',
                    fontSize: 15,
                    outline: 'none',
                  }}
                />
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 22 }}>
              <label
                htmlFor="login-senha"
                style={{
                  display: 'block',
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#cbd5e1',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                  marginBottom: 7,
                }}
              >
                Senha
              </label>
              <div style={{ position: 'relative' }}>
                <Lock
                  size={17}
                  style={{
                    position: 'absolute',
                    left: 13,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#64748b',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  id="login-senha"
                  type={mostrarSenha ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={senha}
                  onChange={(e) => setSenha(e.target.value)}
                  placeholder="Digite sua senha..."
                  disabled={loading}
                  style={{
                    width: '100%',
                    padding: '12px 44px 12px 40px',
                    borderRadius: 10,
                    background: '#0b1220',
                    border: '1px solid #26354f',
                    color: '#f8fafc',
                    fontSize: 15,
                    outline: 'none',
                  }}
                />
                <button
                  type="button"
                  onClick={() => setMostrarSenha((v) => !v)}
                  title={mostrarSenha ? 'Ocultar senha' : 'Visualizar senha'}
                  aria-label={mostrarSenha ? 'Ocultar senha' : 'Visualizar senha'}
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'transparent',
                    border: 'none',
                    color: '#94a3b8',
                    cursor: 'pointer',
                    padding: 6,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {mostrarSenha ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn btn--primary"
              style={{
                width: '100%',
                padding: '13px 18px',
                fontSize: 15,
                fontWeight: 700,
                borderRadius: 10,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              <LogIn size={18} />
              {loading
                ? loginDemorando
                  ? 'Acordando servidor na nuvem... aguarde'
                  : 'Validando credenciais...'
                : 'Entrar no Sistema'}
            </button>

            {isApiEnabled() && (servidorStatus === 'ACORDANDO' || loginDemorando) && (
              <div
                style={{
                  marginTop: 10,
                  padding: '8px 11px',
                  borderRadius: 9,
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  color: '#fde68a',
                  fontSize: 11.5,
                  textAlign: 'center',
                  lineHeight: 1.4,
                }}
              >
                O servidor na nuvem estava em hibernação após 15 min sem uso e está inicializando — leva alguns segundos só no 1º acesso.
              </div>
            )}

            <div
              style={{
                marginTop: 18,
                paddingTop: 14,
                borderTop: '1px solid rgba(148, 163, 184, 0.14)',
                fontSize: 12,
                color: '#64748b',
                textAlign: 'center',
              }}
            >
              Acesso protegido por usuário, senha criptografada e controle de sessão.
            </div>
          </form>
        ) : (
          <form onSubmit={handleTrocarSenhaObrigatoria} noValidate>
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 10,
                background: 'rgba(245, 158, 11, 0.14)',
                border: '1px solid rgba(245, 158, 11, 0.4)',
                color: '#fde68a',
                fontSize: 13,
                lineHeight: 1.45,
                marginBottom: 18,
              }}
            >
              Olá, <strong>{operador?.nome}</strong>! Por segurança, a senha inicial precisa ser alterada antes de acessar o sistema.
            </div>

            {erroTroca && (
              <div
                role="alert"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: '11px 13px',
                  borderRadius: 10,
                  background: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                  color: '#fecaca',
                  fontSize: 13,
                  marginBottom: 16,
                }}
              >
                <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1, color: '#f87171' }} />
                <span>{erroTroca}</span>
              </div>
            )}

            {!senha && (
              <div className="form-group" style={{ marginBottom: 14 }}>
                <label
                  style={{
                    display: 'block',
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#cbd5e1',
                    marginBottom: 6,
                  }}
                >
                  Senha Inicial / Atual
                </label>
                <input
                  type={mostrarNovaSenha ? 'text' : 'password'}
                  value={senhaAtualTroca}
                  onChange={(e) => setSenhaAtualTroca(e.target.value)}
                  placeholder="Digite a senha inicial"
                  disabled={salvandoSenha}
                  style={{
                    width: '100%',
                    padding: '11px 14px',
                    borderRadius: 10,
                    background: '#0b1220',
                    border: '1px solid #26354f',
                    color: '#f8fafc',
                    fontSize: 14,
                  }}
                />
              </div>
            )}

            <div className="form-group" style={{ marginBottom: 14 }}>
              <label
                htmlFor="nova-senha"
                style={{
                  display: 'block',
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#cbd5e1',
                  marginBottom: 6,
                }}
              >
                Nova Senha (mín. 4 caracteres)
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="nova-senha"
                  type={mostrarNovaSenha ? 'text' : 'password'}
                  autoFocus
                  value={novaSenha}
                  onChange={(e) => setNovaSenha(e.target.value)}
                  placeholder="Crie uma nova senha..."
                  disabled={salvandoSenha}
                  style={{
                    width: '100%',
                    padding: '11px 42px 11px 14px',
                    borderRadius: 10,
                    background: '#0b1220',
                    border: '1px solid #26354f',
                    color: '#f8fafc',
                    fontSize: 14,
                  }}
                />
                <button
                  type="button"
                  onClick={() => setMostrarNovaSenha((v) => !v)}
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'transparent',
                    border: 'none',
                    color: '#94a3b8',
                    cursor: 'pointer',
                    padding: 4,
                  }}
                >
                  {mostrarNovaSenha ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 20 }}>
              <label
                htmlFor="confirmar-nova-senha"
                style={{
                  display: 'block',
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#cbd5e1',
                  marginBottom: 6,
                }}
              >
                Confirmar Nova Senha
              </label>
              <input
                id="confirmar-nova-senha"
                type={mostrarNovaSenha ? 'text' : 'password'}
                value={confirmarSenha}
                onChange={(e) => setConfirmarSenha(e.target.value)}
                placeholder="Repita a nova senha..."
                disabled={salvandoSenha}
                style={{
                  width: '100%',
                  padding: '11px 14px',
                  borderRadius: 10,
                  background: '#0b1220',
                  border: '1px solid #26354f',
                  color: '#f8fafc',
                  fontSize: 14,
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={handleCancelarTroca}
                disabled={salvandoSenha}
                style={{ flex: 1 }}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="btn btn--primary"
                disabled={salvandoSenha}
                style={{
                  flex: 2,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  fontWeight: 700,
                }}
              >
                <CheckCircle2 size={17} />
                {salvandoSenha ? 'Salvando...' : 'Confirmar Nova Senha'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}

export default Login
