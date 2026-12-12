// Fechamento no Sales do BuildClinic direto da conversa: enviar o lead ao
// Closer ou registrar a venda. Tudo pela API (login único).

import { apiJson, apiPost } from './api';
import { enviarArquivoPara, enviarTexto, getInfoConta } from './wa';

export type ContextoSales = {
  unidade: string | null;
  unidadeLabel?: string;
  leadId?: string | null;
  vendaRegistrada?: boolean;
  closers?: { jid: string; nome: string }[];
  propostas?: { id: string; tipo: string; valorCentavos: number; criadoEm: string }[];
  opcoes?: {
    formas: { valor: string; rotulo: string; parcelas: string[] | null }[];
    tipos: { valor: string; rotulo: string }[];
    especialidades: { valor: string; rotulo: string }[];
  };
};

async function meuNumero(): Promise<string> {
  const info = await getInfoConta().catch(() => ({ numero: null as string | null }));
  return (info.numero ?? '').replace(/\D/g, '');
}

export async function contextoSales(chatId: string): Promise<ContextoSales> {
  const wa = await meuNumero();
  if (!wa) return { unidade: null };
  const q = new URLSearchParams({ waNumber: wa, remoteJid: chatId });
  return apiJson<ContextoSales>(`/api/buildchat/sales?${q}`);
}

export type DadosFechamento = {
  leadNome: string;
  escopo?: string | null;
  tipoProjeto?: string | null;
  levantamentoTecnico?: boolean | null;
  especialidade?: string | null;
  especialidadeDesc?: string | null;
};

type Envio = { jid: string; nome: string; texto: string };
type Arquivo = { url: string; nome: string; jid: string } | null;
export type ResultadoEnvio = { enviados: number; falhas: string[] };

/**
 * As notificações do Sales (venda realizada / closer) saem pelo WhatsApp de
 * quem está logado na extensão — o servidor só monta as mensagens.
 */
async function disparar(envios: Envio[] | undefined, arquivo: Arquivo | undefined): Promise<ResultadoEnvio> {
  const r: ResultadoEnvio = { enviados: 0, falhas: [] };
  for (const e of envios ?? []) {
    try {
      await enviarTexto(e.texto, e.jid);
      r.enviados += 1;
    } catch (err: any) {
      r.falhas.push(`${e.nome}: ${err?.message ?? 'falha ao enviar'}`);
    }
  }
  if (arquivo) {
    try {
      const resp = await fetch(arquivo.url);
      if (!resp.ok) throw new Error(`PDF (${resp.status})`);
      await enviarArquivoPara(arquivo.jid, await resp.blob(), arquivo.nome);
    } catch (err: any) {
      r.falhas.push(`Proposta: ${err?.message ?? 'falha ao anexar'}`);
    }
  }
  return r;
}

export async function registrarVendaSales(
  chatId: string,
  dados: DadosFechamento & { valor: string; formaPagamento: string; parcelasCartao?: number | null; parcelas?: { rotulo: string; valor: string }[] },
): Promise<ResultadoEnvio & { id: string }> {
  const r = await apiPost<{ ok: true; id: string; envios?: Envio[] }>('/api/buildchat/sales', { acao: 'venda', waNumber: await meuNumero(), remoteJid: chatId, ...dados });
  return { id: r.id, ...(await disparar(r.envios, null)) };
}

export async function enviarAoCloserSales(
  chatId: string,
  dados: DadosFechamento & { closerJid: string; closerNome: string; propostaId?: string | null; valor?: string },
): Promise<ResultadoEnvio> {
  const r = await apiPost<{ ok: true; envios?: Envio[]; arquivo?: Arquivo }>('/api/buildchat/sales', { acao: 'closer', waNumber: await meuNumero(), remoteJid: chatId, ...dados });
  return disparar(r.envios, r.arquivo);
}

// ── Interesse do formulário ────────────────────────────────────────────────
// O lead que preencheu o formulário (páginas/campanhas → n8n → Sales) e depois
// chama direto no WhatsApp: busca o que ele preencheu para "Interesses".
// Uma consulta por conversa por sessão (inclusive quando não há nada).
const interessesConsultados = new Map<string, Promise<string | null>>();

export function interesseDoFormulario(chatId: string, telefone?: string | null): Promise<string | null> {
  if (!chatId || chatId.endsWith('@g.us') || chatId.startsWith('wa:')) return Promise.resolve(null);
  const ja = interessesConsultados.get(chatId);
  if (ja) return ja;
  const p = (async () => {
    const q = new URLSearchParams({ waNumber: await meuNumero(), remoteJid: chatId, telefone: (telefone ?? '').replace(/\D/g, '') });
    const r = await apiJson<{ interesse: string | null }>(`/api/buildchat/lead-interesse?${q}`);
    return r.interesse?.trim() || null;
  })().catch(() => {
    interessesConsultados.delete(chatId); // erro de rede: tenta de novo na próxima abertura
    return null;
  });
  interessesConsultados.set(chatId, p);
  return p;
}
