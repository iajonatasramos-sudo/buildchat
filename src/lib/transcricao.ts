// Transcrição de áudio.
//
// A transcrição NÃO acontece aqui: a extensão pega o áudio da mensagem, manda
// para a API do BuildClinic (login único, Bearer) e recebe o texto.

import { temRecurso } from './marca';

export const API_TRANSCRICAO = '/api/transcrever';

/** 25 MB é o teto da API; barramos antes para não gastar upload à toa. */
export const LIMITE_BYTES = 25 * 1024 * 1024;

/** Há transcrição para esta conta? (marca com o recurso + sessão ativa) */
export async function transcricaoDisponivel(): Promise<boolean> {
  if (!temRecurso('transcricao')) return false;
  const { sessaoAtual } = await import('./auth');
  return !!(await sessaoAtual());
}

/** Manda o áudio e devolve o texto. Erros sobem com a mensagem da API. */
export async function transcrever(audio: Blob): Promise<string> {
  if (audio.size === 0) throw new Error('Não consegui ler este áudio. Toque nele uma vez e tente de novo.');
  if (audio.size > LIMITE_BYTES) throw new Error('Áudio maior que 25 MB.');

  const { apiFetch } = await import('./api');
  const corpo = new FormData();
  corpo.append('file', audio, 'audio.ogg');

  const resposta = await apiFetch(API_TRANSCRICAO, { method: 'POST', body: corpo });

  let dados: { ok?: boolean; texto?: string; erro?: string } | null = null;
  try {
    dados = await resposta.json();
  } catch {
    /* sem JSON — cai nas mensagens por status */
  }

  if (dados?.ok && dados.texto?.trim()) return dados.texto.trim();
  if (dados?.erro) throw new Error(traduzir(dados.erro));
  if (resposta.status === 401) throw new Error('Sessão expirada. Entre de novo na sua conta.');
  if (resposta.status === 413) throw new Error('Áudio maior que 25 MB.');
  throw new Error(`Falha ao transcrever (${resposta.status}).`);
}

function traduzir(erro: string): string {
  if (erro.toLowerCase() === 'unauthorized') return 'Sessão expirada. Entre de novo na sua conta.';
  return erro;
}
