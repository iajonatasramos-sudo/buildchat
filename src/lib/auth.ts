// Sessão do usuário (Supabase Auth do BuildClinic — login único) + perfil.
//
// Regras de produto:
//   * a extensão funciona offline; o servidor é para sincronizar;
//   * o perfil é lido do BuildClinic (/api/buildchat/me) com TOLERÂNCIA OFFLINE:
//     sem rede, vale o cache por alguns dias.
//   * não existe mais cadastro pela extensão: a conta é a do BuildClinic.

import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js';
import { PAINEL_URL, SUPABASE_ANON_KEY, SUPABASE_URL, servidorConfigurado } from './config';

export type Empresa = {
  id: string;
  nome: string;
  status: 'trial' | 'ativa' | 'inadimplente' | 'cancelada';
  trial_ate: string | null;
  assentos: number;
};

export type Perfil = {
  id: string;
  nome: string;
  email: string;
  papel: 'admin' | 'usuario';
  empresa: Empresa;
};

const CHAVE_PERFIL = 'bc2_perfil_cache';
/** Dias que o perfil em cache continua valendo sem conseguir falar com o servidor. */
const TOLERANCIA_OFFLINE_DIAS = 7;

// A sessão vive em chrome.storage (o localStorage da página é do WhatsApp).
const storageChrome = {
  getItem: (k: string) =>
    new Promise<string | null>((r) => chrome.storage.local.get(k, (res) => r(res[k] ?? null))),
  setItem: (k: string, v: string) =>
    new Promise<void>((r) => chrome.storage.local.set({ [k]: v }, () => r())),
  removeItem: (k: string) => new Promise<void>((r) => chrome.storage.local.remove(k, () => r())),
};

let cliente: SupabaseClient | null = null;

export function supabase(): SupabaseClient | null {
  if (!servidorConfigurado()) return null;
  cliente ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage: storageChrome,
      storageKey: 'bc2_sessao',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  return cliente;
}

// ───────────────────────────── Sessão ─────────────────────────────

export async function sessaoAtual(): Promise<Session | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session;
}

export function observarSessao(cb: (s: Session | null) => void): () => void {
  const sb = supabase();
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange((_evento, sessao) => cb(sessao));
  return () => data.subscription.unsubscribe();
}

export async function entrar(email: string, senha: string): Promise<{ ok: true } | { ok: false; erro: string }> {
  const sb = supabase();
  if (!sb) return { ok: false, erro: 'Servidor não configurado nesta build.' };
  const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: senha });
  if (error) return { ok: false, erro: traduzir(error.message) };
  await new Promise<void>((r) => chrome.storage.local.remove(CHAVE_SSO_DESLIGADO, () => r()));
  return { ok: true };
}

/** Depois de "Sair" na extensão, ela não volta a entrar sozinha até a pessoa pedir. */
const CHAVE_SSO_DESLIGADO = 'bc2_sso_desligado';

/**
 * Login automático: se este navegador está logado no BuildClinic, pega uma
 * sessão própria da extensão (POST /api/buildchat/sessao-web, via service worker).
 * `forcar` = clique explícito (ignora o "Sair" anterior).
 */
export async function entrarPeloBuildclinic(forcar = false): Promise<boolean> {
  return (await entrarPeloBuildclinicDetalhe(forcar)).ok;
}

const CHAVE_SSO_ENTREGUE = 'bc2_sso_entregue';

/**
 * Sessão que o script da extensão na página do BuildClinic deixou em
 * `bc2_sso_entregue` (public/site-bridge.js). Usa uma vez e apaga.
 */
export async function consumirSessaoEntregue(): Promise<boolean> {
  const sb = supabase();
  if (!sb) return false;
  const st = await new Promise<Record<string, any>>((r) => chrome.storage.local.get(CHAVE_SSO_ENTREGUE, (res) => r(res)));
  const e = st[CHAVE_SSO_ENTREGUE] as { access_token: string; refresh_token: string; em: number } | undefined;
  if (!e) return false;
  await new Promise<void>((r) => chrome.storage.local.remove(CHAVE_SSO_ENTREGUE, () => r()));
  if (Date.now() - e.em > 10 * 60_000) return false;
  const { error } = await sb.auth.setSession({ access_token: e.access_token, refresh_token: e.refresh_token });
  if (error) return false;
  await new Promise<void>((r) => chrome.storage.local.remove(CHAVE_SSO_DESLIGADO, () => r()));
  return true;
}
/** Clique em "Usar meu login": libera o script do site por 10 min mesmo após "Sair". */
export async function pedirLoginPeloSite(): Promise<void> {
  await new Promise<void>((r) => chrome.storage.local.set({ bc2_sso_pedido: Date.now() }, () => r()));
}

export async function entrarPeloBuildclinicDetalhe(forcar = false): Promise<{ ok: boolean; motivo?: string }> {
  const sb = supabase();
  if (!sb) return { ok: false, motivo: 'sem_servidor' };
  if ((await sb.auth.getSession()).data.session) return { ok: true };
  if (await consumirSessaoEntregue()) return { ok: true };
  if (!forcar) {
    const desligado = await new Promise<boolean>((r) => chrome.storage.local.get(CHAVE_SSO_DESLIGADO, (res) => r(!!res[CHAVE_SSO_DESLIGADO])));
    if (desligado) return { ok: false, motivo: 'saiu' };
  }
  const res = await new Promise<{ ok: boolean; access_token?: string; refresh_token?: string; erro?: string } | null>((r) => {
    try {
      chrome.runtime.sendMessage({ type: 'bc:sso' }, (x) => r(chrome.runtime.lastError ? null : x));
    } catch {
      r(null);
    }
  });
  if (!res) return { ok: false, motivo: 'sem_resposta' };
  if (!res.ok || !res.access_token || !res.refresh_token) return { ok: false, motivo: res.erro ?? 'falha' };
  const { error } = await sb.auth.setSession({ access_token: res.access_token, refresh_token: res.refresh_token });
  if (error) return { ok: false, motivo: 'set_session' };
  await new Promise<void>((r) => chrome.storage.local.remove(CHAVE_SSO_DESLIGADO, () => r()));
  return { ok: true };
}

export async function trocarSenha(atual: string, nova: string): Promise<{ ok: true } | { ok: false; erro: string }> {
  const sb = supabase();
  if (!sb) return { ok: false, erro: 'Servidor não configurado nesta build.' };
  if (nova.length < 6) return { ok: false, erro: 'A nova senha precisa ter pelo menos 6 caracteres.' };
  const { data } = await sb.auth.getUser();
  const email = data.user?.email;
  if (!email) return { ok: false, erro: 'Entre na sua conta antes de trocar a senha.' };
  const conferido = await sb.auth.signInWithPassword({ email, password: atual });
  if (conferido.error) return { ok: false, erro: 'Senha atual incorreta.' };
  const { error } = await sb.auth.updateUser({ password: nova });
  if (error) return { ok: false, erro: traduzir(error.message) };
  return { ok: true };
}

const SEM_CADASTRO = 'O cadastro é feito no BuildClinic. Entre com o seu usuário e senha do sistema.';

/** Mantido por compatibilidade: não há mais cadastro pela extensão (login único). */
export async function cadastrar(): Promise<{ ok: true } | { ok: false; erro: string }> {
  return { ok: false, erro: SEM_CADASTRO };
}

/** Mantido por compatibilidade: convites não existem mais (login único). */
export async function entrarComConvite(): Promise<{ ok: true } | { ok: false; erro: string }> {
  return { ok: false, erro: SEM_CADASTRO };
}

export async function sair(): Promise<void> {
  await supabase()?.auth.signOut({ scope: 'local' });
  await new Promise<void>((r) => chrome.storage.local.remove(CHAVE_PERFIL, () => r()));
  await new Promise<void>((r) => chrome.storage.local.set({ [CHAVE_SSO_DESLIGADO]: true }, () => r()));
  // O acervo sincronizado e a fila eram deste login: saem junto.
  const [db, sync] = await Promise.all([import('./db'), import('./sync')]);
  await db.esvaziarAcervoSincronizado();
  await sync.zerarEstadoSync();
}

// ───────────────────────────── Perfil ─────────────────────────────

/** Busca o perfil no BuildClinic; sem rede, devolve o cache (tolerância offline). */
export async function carregarPerfil(): Promise<Perfil | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data: sessao } = await sb.auth.getSession();
  if (!sessao.session) return null;

  try {
    const { apiJson } = await import('./api');
    const r = await apiJson<{ ok: true; perfil: Perfil }>('/api/buildchat/me');
    const perfil = r.perfil;
    await new Promise<void>((res) => chrome.storage.local.set({ [CHAVE_PERFIL]: { perfil, em: Date.now() } }, () => res()));
    return perfil;
  } catch (e: any) {
    // 401 = sessão inválida de verdade (não é falta de rede): não usa cache.
    if (e?.status === 401) return null;
    console.warn('[BuildChat] perfil offline/indisponível:', e?.message);
    return perfilEmCache();
  }
}

async function perfilEmCache(): Promise<Perfil | null> {
  const cache = await new Promise<{ perfil: Perfil; em: number } | null>((r) =>
    chrome.storage.local.get(CHAVE_PERFIL, (res) => r(res[CHAVE_PERFIL] ?? null)),
  );
  if (!cache) return null;
  const dias = (Date.now() - cache.em) / 86_400_000;
  return dias <= TOLERANCIA_OFFLINE_DIAS ? cache.perfil : null;
}

export type Licenca = { ativa: boolean; rotulo: string; diasRestantes: number | null };

/** No BuildClinic não há plano/assentos: conta logada = ativa. */
export function avaliarLicenca(perfil: Perfil | null): Licenca {
  if (!perfil) return { ativa: false, rotulo: 'Sem conta', diasRestantes: null };
  const { status, trial_ate } = perfil.empresa;
  if (status === 'ativa') return { ativa: true, rotulo: 'BuildClinic', diasRestantes: null };
  if (status === 'trial') {
    const dias = trial_ate ? Math.ceil((new Date(trial_ate).getTime() - Date.now()) / 86_400_000) : null;
    if (dias !== null && dias <= 0) return { ativa: false, rotulo: 'Teste encerrado', diasRestantes: 0 };
    return { ativa: true, rotulo: dias === null ? 'Teste grátis' : `Teste grátis — ${dias} dia(s)`, diasRestantes: dias };
  }
  if (status === 'inadimplente') return { ativa: false, rotulo: 'Assinatura vencida', diasRestantes: null };
  return { ativa: false, rotulo: 'Assinatura cancelada', diasRestantes: null };
}

function traduzir(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes('invalid login')) return 'E-mail ou senha incorretos.';
  if (m.includes('email not confirmed')) return 'Confirme seu e-mail antes de entrar.';
  if (m.includes('password')) return 'Senha muito curta (mínimo 6 caracteres).';
  if (m.includes('failed to fetch')) return 'Sem conexão com o servidor.';
  if (m.includes('rate limit')) return 'Muitas tentativas. Aguarde alguns minutos.';
  return msg;
}

// ───────────────────── Abrir o painel ─────────────────────

/**
 * O painel é o ambiente Panel BuildChat dentro do BuildClinic (sessão por
 * cookie do próprio sistema): abre o endereço e a pessoa entra normalmente
 * se ainda não estiver logada no BuildClinic.
 */
export async function urlDoPainel(_caminho: string): Promise<string> {
  return PAINEL_URL;
}
