// Cliente da API do BuildClinic. Toda chamada leva o access token da sessão
// (login único) no header Authorization: Bearer <token>.

import { API_BASE } from './config';
import { supabase } from './auth';

export class ApiErro extends Error {
  status: number;
  constructor(mensagem: string, status: number) {
    super(mensagem);
    this.status = status;
  }
}

/** Token da sessão atual; renova antes se estiver perto de vencer. */
export async function tokenAtual(): Promise<string | null> {
  const sb = supabase();
  if (!sb) return null;
  let { data } = await sb.auth.getSession();
  const vence = (data.session?.expires_at ?? 0) * 1000;
  if (data.session && vence - Date.now() < 5 * 60_000) {
    const r = await sb.auth.refreshSession();
    if (r.data.session) data = r.data;
  }
  return data.session?.access_token ?? null;
}

export async function apiFetch(caminho: string, init: RequestInit = {}): Promise<Response> {
  const token = await tokenAtual();
  if (!token) throw new ApiErro('Entre na sua conta do BuildClinic.', 401);
  const headers = new Headers(init.headers ?? {});
  headers.set('Authorization', `Bearer ${token}`);
  try {
    return await fetch(`${API_BASE}${caminho}`, { ...init, headers });
  } catch {
    throw new ApiErro('Sem conexão com o servidor.', 0);
  }
}

export async function apiJson<T = any>(caminho: string, init: RequestInit = {}): Promise<T> {
  const r = await apiFetch(caminho, init);
  let corpo: any = null;
  try {
    corpo = await r.json();
  } catch {
    /* sem JSON */
  }
  if (!r.ok || corpo?.ok === false) {
    const msg = corpo?.erro ?? (r.status === 401 ? 'Sessão expirada. Entre de novo.' : `Falha (${r.status}).`);
    throw new ApiErro(msg, r.status);
  }
  return corpo as T;
}

export const apiPost = <T = any>(caminho: string, corpo: unknown) =>
  apiJson<T>(caminho, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
