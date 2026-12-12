import { MARCA } from './marca';

// Login único: a extensão autentica no Supabase do BuildClinic (mesmas
// credenciais do sistema). Estas chaves são PÚBLICAS (anon) — só abrem o que
// as regras permitem. A service_role NUNCA entra aqui.
export const SUPABASE_URL = 'https://core.buildclinic.com.br';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpYXQiOjE3ODE4MzIxMzIsImV4cCI6MTg5MzQ1NjAwMCwicm9sZSI6ImFub24iLCJpc3MiOiJzdXBhYmFzZSJ9.nnrI1vmb33bYQbrrRU3yIOS2mYl92MGrtxC9QHLhLpI';

/** Dados, sync, propostas e transcrição: tudo pela API do BuildClinic (Bearer). */
export const API_BASE = 'https://app.buildclinic.com.br';

/** Servidor sempre configurado nesta build (BuildClinic). */
export function servidorConfigurado(): boolean {
  return true;
}

/** Painel web — hoje é o ambiente Panel BuildChat dentro do BuildClinic. */
export const PAINEL_URL = MARCA.painelUrl;
