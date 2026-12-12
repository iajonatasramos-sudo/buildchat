// Motor de sincronização — agora contra a API do BuildClinic (login único).
//
// Princípio: a extensão NUNCA espera a rede. Toda alteração é aplicada no
// chrome.storage na hora e entra numa fila (outbox); o envio acontece depois,
// com repetição automática. A leitura é incremental (`atualizadoEm`), e a
// exclusão é lógica (`deletedAt`) para propagar entre dispositivos.
//
// Transporte:
//   POST /api/buildchat/sync/push   — fila de saída (upsert por entidade)
//   GET  /api/buildchat/sync/pull   — leitura incremental (?desde=)

import * as db from './db';
import { supabase, avaliarLicenca, carregarPerfil, type Perfil } from './auth';
import { apiJson, apiPost } from './api';
import { API_BASE } from './config';
import { getInfoConta, listarChats } from './wa';
import { estadoSync, perfilAtual } from './store';
import type { AcaoDC, FichaContato, RespostaDC, TagOpt } from './types';

type OpSemMeta =
  | { op: 'pasta.upsert'; id: string; nome: string; cor: string; ordem: number; /** Importação: pasta da empresa (só o admin consegue). */ padrao?: boolean }
  | { op: 'pasta.delete'; id: string }
  | { op: 'vinculo.set'; pastaId: string; remoteJid: string; ativo: boolean }
  | { op: 'categoria.upsert'; id: string }
  | { op: 'categoria.delete'; id: string }
  | { op: 'resposta.upsert'; id: string }
  | { op: 'resposta.delete'; id: string }
  | { op: 'anotacao.upsert'; id: string; remoteJid: string }
  | { op: 'anotacao.delete'; id: string }
  | { op: 'config.upsert' }
  | { op: 'contato.upsert'; remoteJid: string }
  | { op: 'proposta.criar'; id: string }
  | { op: 'proposta.enviada'; id: string }
  | { op: 'proposta.apagar'; id: string; arquivoPath: string | null }
  | { op: 'agenda.upsert'; id: string }
  | { op: 'agenda.delete'; id: string };
/** Toda operação carrega quantas vezes já tentou e o último erro — nada é descartado no escuro. */
export type Op = OpSemMeta & { tentativas?: number; ultimoErro?: string };

type Estado = {
  ultimoSync: string | null;
  adotado: boolean;
  empresaId: string | null;
  usuarioId?: string | null;
};

const K_OUTBOX = 'bc2_outbox';
const K_ESTADO = 'bc2_sync_estado';
const K_EQUIPES = 'bc2_minhas_equipes';
const K_EQUIPES_NOMES = 'bc2_minhas_equipes_nomes';
const ESTADO_INICIAL: Estado = { ultimoSync: null, adotado: false, empresaId: null };

const ler = <T>(k: string, padrao: T) =>
  new Promise<T>((r) => chrome.storage.local.get(k, (res) => r(res[k] ?? padrao)));
const gravar = (k: string, v: unknown) =>
  new Promise<void>((r) => chrome.storage.local.set({ [k]: v }, () => r()));

// ───────────────────────────── Fila de saída ─────────────────────────────

export async function enfileirar(op: Op): Promise<void> {
  const fila = await ler<Op[]>(K_OUTBOX, []);
  fila.push(op);
  await gravar(K_OUTBOX, fila);
  agendar();
}

/** Várias de uma vez (importação de backup): uma gravação só na fila. */
export async function enfileirarVarias(ops: Op[]): Promise<void> {
  if (ops.length === 0) return;
  const fila = await ler<Op[]>(K_OUTBOX, []);
  await gravar(K_OUTBOX, [...fila, ...ops]);
  agendar(300);
}

/** Número do WhatsApp conectado, só dígitos — é a chave dos vínculos. */
async function numeroConectado(): Promise<string | null> {
  const info = await getInfoConta();
  const digitos = (info.numero ?? '').replace(/\D/g, '');
  return digitos.length >= 8 ? digitos : null;
}

/** "Este usuário atende por este número" — no máximo 1x por hora por número. */
const numeroRegistradoEm = new Map<string, number>();
async function registrarNumeroConectado(): Promise<void> {
  const info = await getInfoConta();
  const wa = (info.numero ?? '').replace(/\D/g, '');
  if (wa.length < 8) return;
  const agora = Date.now();
  if (agora - (numeroRegistradoEm.get(wa) ?? 0) < 3600_000) return;
  numeroRegistradoEm.set(wa, agora);
  try {
    await apiPost('/api/buildchat/sync/push', { numeros: [{ waNumber: wa, nomeWhatsapp: info.nome ?? null }] });
  } catch (e: any) {
    numeroRegistradoEm.delete(wa);
    console.warn('[BuildChat] registrar número:', e?.message);
  }
}

/** Toda conversa de contato do WhatsApp conectado vira contato no servidor (1x por hora). */
let conversasRegistradasEm = 0;
async function registrarTodasConversas(): Promise<void> {
  if (Date.now() - conversasRegistradasEm < 3600_000) return;
  const chats = await listarChats();
  if (chats.length === 0) return;
  conversasRegistradasEm = Date.now();
  for (const c of chats) {
    if (c.ehGrupo || !c.chatId.includes('@')) continue;
    await db.registrarContato(c.chatId, c.nome, c.telefone);
  }
}

/** Completa nome/telefone das fichas com o que o WhatsApp sabe (1x por hora). */
let fichasCompletadasEm = 0;
async function completarFichasComWhatsApp(): Promise<void> {
  if (Date.now() - fichasCompletadasEm < 3600_000) return;
  const fichas = await db.mapaFichas();
  const faltando = Object.entries(fichas).filter(([jid, f]) => jid.includes('@') && (!f.nomeWhatsapp || !f.telefone));
  if (faltando.length === 0) return;
  const chats = await listarChats();
  if (chats.length === 0) return;
  fichasCompletadasEm = Date.now();
  const porId = new Map(chats.map((c) => [c.chatId, c]));
  for (const [jid, f] of faltando) {
    const c = porId.get(jid);
    if (!c) continue;
    const patch: Partial<FichaContato> = {};
    if (!f.nomeWhatsapp && c.nome && c.nome !== jid) patch.nomeWhatsapp = c.nome;
    const digitos = (c.telefone ?? '').replace(/\D/g, '');
    if (!f.telefone && digitos) patch.telefone = digitos;
    if (Object.keys(patch).length) await db.salvarFicha(jid, patch);
  }
}

// ───────────────────────────── Sincronização ─────────────────────────────

let rodando = false;
let agendado: number | null = null;
let pedidoPendente = false;
let ultimoErro: string | null = null;
let ultimoErroFila: string | null = null;

export async function zerarEstadoSync(): Promise<void> {
  await gravar(K_ESTADO, ESTADO_INICIAL);
  await gravar(K_OUTBOX, []);
  await gravar(K_EQUIPES, []);
  await gravar(K_EQUIPES_NOMES, []);
}

export function agendar(atrasoMs = 1500): void {
  if (agendado) window.clearTimeout(agendado);
  agendado = window.setTimeout(() => {
    agendado = null;
    sincronizar().catch((e) => console.warn('[BuildChat] sync falhou:', e));
  }, atrasoMs);
}

export async function sincronizar(): Promise<void> {
  if (!supabase()) return;
  if (rodando) {
    pedidoPendente = true;
    return;
  }

  const perfil = await carregarPerfil();
  if (!perfil || !avaliarLicenca(perfil).ativa) {
    estadoSync.set(perfil ? 'bloqueado' : 'local');
    return;
  }

  rodando = true;
  estadoSync.set('sincronizando');
  try {
    let estado = await ler<Estado>(K_ESTADO, ESTADO_INICIAL);

    // Outro login (empresa ou usuário): o acervo local é do login ANTERIOR.
    const outraEmpresa = !!estado.empresaId && estado.empresaId !== perfil.empresa.id;
    const outroUsuario = !!estado.usuarioId && estado.usuarioId !== perfil.id;
    if (outraEmpresa || outroUsuario) {
      console.info('[BuildChat] outro login: zerando o acervo local para puxar o dele.');
      await db.esvaziarAcervoSincronizado();
      await gravar(K_OUTBOX, []);
      estado = { ...ESTADO_INICIAL, adotado: true };
    }
    estado.empresaId = perfil.empresa.id;
    estado.usuarioId = perfil.id;

    // Primeira vez nesta conta: o que já existe no aparelho sobe para a conta.
    if (!estado.adotado) {
      try {
        await adotarAcervoLocal();
        estado.adotado = true;
      } catch (e) {
        console.warn('[BuildChat] adoção do acervo adiada:', e);
      }
    }

    await registrarNumeroConectado();
    // Uma vez por aparelho nesta versão: reenvia o que estava só no local.
    if (!(await ler<boolean>('bc2_reenvio_v3', false))) {
      await gravar('bc2_reenvio_v3', true);
      await reenviarTudoLocal();
    }
    await enviarFila(perfil);
    estado.ultimoSync = await puxar(perfil, estado.ultimoSync);
    await completarFichasComWhatsApp();
    await registrarTodasConversas();

    await gravar(K_ESTADO, estado);
    estadoSync.set('ok');
  } catch (e) {
    console.warn('[BuildChat] sync:', e);
    ultimoErro = e instanceof Error ? e.message : String(e);
    estadoSync.set('erro');
  } finally {
    rodando = false;
    if (pedidoPendente) {
      pedidoPendente = false;
      agendar(500);
    }
  }
}

/** Diagnóstico no console: `await __bcSync()`. */
export async function diagnosticoSync() {
  const fila = await ler<Op[]>(K_OUTBOX, []);
  const estado = await ler<Estado>(K_ESTADO, ESTADO_INICIAL);
  return {
    servidor: API_BASE,
    numeroConectado: await numeroConectado(),
    fila: fila.length,
    tiposNaFila: [...new Set(fila.map((o) => o.op))],
    ultimoSync: estado.ultimoSync,
    ultimoErro,
    ultimoErroFila,
    presasComErro: fila.filter((o) => o.ultimoErro).map((o) => ({ op: o.op, tentativas: o.tentativas, erro: o.ultimoErro })).slice(0, 10),
    estadoAtual: estadoSync.get(),
  };
}
if (typeof window !== 'undefined') (window as any).__bcSync = diagnosticoSync;

// ───────────────────────────── Envio (push) ─────────────────────────────

/** Mídia local (`media:`/seed) não sobe ainda — vai só o caminho do servidor, se houver. */
const midiaParaServidor = (a: AcaoDC) => (a.midiaPath && a.midiaPath.startsWith('storage:') ? a.midiaPath : null);

async function enviarFila(perfil: Perfil): Promise<void> {
  const fila = await ler<Op[]>(K_OUTBOX, []);
  if (fila.length === 0) return;

  const wa = await numeroConectado();
  const agora = new Date().toISOString();
  const restantes: Op[] = [];
  const enviadas: Op[] = [];

  const payload: any = { pastas: [], contatos: [], pastaConversas: [], anotacoes: [], categorias: [], respostas: [], agendamentos: [], propostas: [] };
  const [tags, cats, resps, notas, agenda] = await Promise.all([db.listarTags(), db.listarCategorias(), db.listarRespostas(), db.mapaNotas(), db.listarAgenda()]);
  const ehAdmin = perfil.papel === 'admin';

  for (const op of fila) {
    try {
      if (op.op === 'pasta.upsert') {
        const daEmpresa = !!op.padrao && ehAdmin;
        payload.pastas.push({ id: op.id, nome: op.nome, cor: op.cor, ordem: op.ordem, escopo: daEmpresa ? 'empresa' : 'pessoal', ownerId: daEmpresa ? null : perfil.id, deletedAt: null });
      } else if (op.op === 'pasta.delete') {
        const t = tags.find((x) => x.id === op.id);
        payload.pastas.push({ id: op.id, nome: t?.nome ?? 'Pasta', cor: t?.cor ?? '#6366f1', deletedAt: agora });
      } else if (op.op === 'vinculo.set') {
        if (!wa) { restantes.push(op); continue; }
        payload.pastaConversas.push({ pastaId: op.pastaId, waNumber: wa, remoteJid: op.remoteJid, deletedAt: op.ativo ? null : agora });
      } else if (op.op === 'categoria.upsert') {
        const c = cats.find((x) => x.id === op.id);
        // Categoria da empresa (importada pelo admin) sobe como tal; o resto é pessoal.
        const daEmpresa = !!c?.padrao && ehAdmin;
        if (c) payload.categorias.push({ id: c.id, nome: c.nome, cor: c.cor, ordem: c.ordem, escopo: daEmpresa ? 'empresa' : 'pessoal', ownerId: daEmpresa ? null : perfil.id, deletedAt: null });
      } else if (op.op === 'categoria.delete') {
        const c = cats.find((x) => x.id === op.id);
        payload.categorias.push({ id: op.id, nome: c?.nome ?? 'Categoria', cor: c?.cor ?? '#22c55e', deletedAt: agora });
      } else if (op.op === 'resposta.upsert') {
        const r = resps.find((x) => x.id === op.id);
        if (r) {
          payload.respostas.push({
            id: r.id,
            categoriaId: r.categoriaId,
            titulo: r.titulo,
            atalho: r.atalho,
            pastaId: r.tagId,
            usos: r.usos,
            ordem: r.ordem,
            escopo: r.padrao && ehAdmin ? 'empresa' : 'pessoal',
            ownerId: r.padrao && ehAdmin ? null : perfil.id,
            deletedAt: null,
            acoes: r.acoes.map((a, i) => ({ ordem: i, tipo: a.tipo, texto: a.texto, midiaPath: midiaParaServidor(a), midiaMime: a.midiaMime, midiaNome: a.midiaNome, delaySegundos: a.delaySegundos })),
          });
        }
      } else if (op.op === 'resposta.delete') {
        const r = resps.find((x) => x.id === op.id);
        payload.respostas.push({ id: op.id, titulo: r?.titulo ?? 'Mensagem', deletedAt: agora });
      } else if (op.op === 'anotacao.upsert') {
        if (!wa) { restantes.push(op); continue; }
        const nota = (notas[op.remoteJid] ?? []).find((n) => n.id === op.id);
        if (nota && (!nota.autorId || nota.autorId === perfil.id || ehAdmin)) {
          payload.anotacoes.push({ id: nota.id, waNumber: wa, remoteJid: op.remoteJid, texto: nota.conteudo, deletedAt: null });
        }
      } else if (op.op === 'anotacao.delete') {
        payload.anotacoes.push({ id: op.id, waNumber: wa ?? '0', remoteJid: 'apagada', texto: '', deletedAt: agora });
      } else if (op.op === 'agenda.upsert') {
        const item = agenda.find((a) => a.id === op.id);
        if (item) {
          payload.agendamentos.push({
            id: item.id, waNumber: wa, remoteJid: item.remoteJid, contatoNome: item.contatoNome, titulo: item.titulo, descricao: item.descricao,
            etiqueta: item.etiqueta, inicio: item.inicio, fim: item.fim, diaInteiro: item.diaInteiro, status: item.status, responsavelId: item.responsavelId, deletedAt: null,
          });
        }
      } else if (op.op === 'agenda.delete') {
        const item = agenda.find((a) => a.id === op.id);
        payload.agendamentos.push({ id: op.id, titulo: item?.titulo ?? '(apagado)', inicio: item?.inicio ?? agora, deletedAt: agora });
      } else if (op.op === 'contato.upsert') {
        if (!wa) { restantes.push(op); continue; }
        const f = await db.obterFicha(op.remoteJid);
        payload.contatos.push({ waNumber: wa, remoteJid: op.remoteJid, nome: f.nome, nomeWhatsapp: f.nomeWhatsapp, telefone: f.telefone, interesses: f.interesses, ultimoContato: f.ultimoContato, deletedAt: null });
      } else if (op.op === 'proposta.criar') {
        // A proposta já nasce no servidor (gerar salva e liga ao contato).
        // Um PDF só-local de versão antiga não tem como subir por aqui: descarta com aviso.
        const p = await db.obterProposta(op.id);
        if (p && !p.arquivoPath?.startsWith('server:')) console.warn('[BuildChat] proposta local antiga não sincronizada:', op.id);
      } else if (op.op === 'proposta.enviada') {
        const p = await db.obterProposta(op.id);
        if (p) payload.propostas.push({ id: op.id, enviadaEm: p.enviadaEm });
      } else if (op.op === 'proposta.apagar') {
        payload.propostas.push({ id: op.id, deletedAt: agora });
      } else if (op.op === 'config.upsert') {
        const cfg = await db.getSettings();
        payload.config = { tema: cfg.tema, atalho: cfg.triggerChar, webhookUrl: cfg.webhookUrl };
      }
      enviadas.push(op);
    } catch (e: any) {
      const tentativas = (op.tentativas ?? 0) + 1;
      const mensagem = String(e?.message ?? e).slice(0, 200);
      ultimoErroFila = `${op.op}: ${mensagem}`;
      if (tentativas < 50) restantes.push({ ...op, tentativas, ultimoErro: mensagem });
    }
  }

  const temAlgo = Object.values(payload).some((v) => (Array.isArray(v) ? v.length > 0 : !!v));
  if (temAlgo && enviadas.length) {
    try {
      await apiPost('/api/buildchat/sync/push', payload);
    } catch (e: any) {
      // Lote inteiro volta pra fila (o servidor é idempotente: repetir não duplica).
      const mensagem = String(e?.message ?? e).slice(0, 200);
      ultimoErroFila = `push: ${mensagem}`;
      for (const op of enviadas) {
        const tentativas = (op.tentativas ?? 0) + 1;
        if (tentativas < 50) restantes.push({ ...op, tentativas, ultimoErro: mensagem });
        else console.warn('[BuildChat] operação abandonada após 50 tentativas:', op, mensagem);
      }
    }
  }
  await gravar(K_OUTBOX, restantes);
}

/**
 * Reenvia TUDO que existe localmente (pastas, categorias, mensagens, anotações,
 * fichas, vínculos e agenda). Idempotente no servidor: repetir não duplica.
 */
export async function reenviarTudoLocal(): Promise<number> {
  const [tags, cats, resps, notas, fichas, vinculos, agenda] = await Promise.all([
    db.listarTags(), db.listarCategorias(), db.listarRespostas(), db.mapaNotas(), db.mapaFichas(), db.mapaTagsContatos(), db.listarAgenda(),
  ]);
  const fila = await ler<Op[]>(K_OUTBOX, []);
  const novas: Op[] = [];
  const eu = perfilAtual.get()?.id ?? null;
  tags.forEach((t, i) => novas.push({ op: 'pasta.upsert', id: t.id, nome: t.nome, cor: t.cor, ordem: i }));
  for (const c of cats) novas.push({ op: 'categoria.upsert', id: c.id });
  for (const r of resps) novas.push({ op: 'resposta.upsert', id: r.id });
  for (const [jid, lista] of Object.entries(notas)) {
    if (jid.startsWith('wa:')) continue;
    for (const n of lista) if (!n.autorId || n.autorId === eu) novas.push({ op: 'anotacao.upsert', id: n.id, remoteJid: jid });
  }
  for (const jid of Object.keys(fichas)) if (!jid.startsWith('wa:')) novas.push({ op: 'contato.upsert', remoteJid: jid });
  for (const [jid, pastas] of Object.entries(vinculos)) {
    if (jid.startsWith('wa:')) continue;
    for (const pastaId of pastas) novas.push({ op: 'vinculo.set', pastaId, remoteJid: jid, ativo: true });
  }
  for (const a of agenda) if (!a.autorId || a.autorId === eu) novas.push({ op: 'agenda.upsert', id: a.id });
  await gravar(K_OUTBOX, [...fila, ...novas]);
  agendar(300);
  return novas.length;
}

// ───────────────────────────── Leitura (pull) ─────────────────────────────

type Pull = {
  agora: string;
  pastas: any[]; contatos: any[]; pastaConversas: any[]; anotacoes: any[];
  categorias: any[]; respostas: any[]; respostaAcoes: any[]; agendamentos: any[];
  propostas: any[]; config: any | null; numeros: any[];
  acessos?: { recurso: string; visivelTodos: boolean; visivelEquipes: string[]; visivelUsuarios: string[] }[];
};

async function puxar(_perfil: Perfil, desde: string | null): Promise<string> {
  const q = desde ? `?desde=${encodeURIComponent(desde)}` : '';
  const dados = await apiJson<Pull>(`/api/buildchat/sync/pull${q}`);

  // Pastas
  if (dados.pastas?.length) {
    const porId = new Map((await db.listarTags()).map((t) => [t.id, t]));
    for (const p of dados.pastas) {
      if (p.deletedAt) porId.delete(p.id);
      else porId.set(p.id, { id: p.id, nome: p.nome, cor: p.cor, padrao: p.escopo === 'empresa' } as TagOpt);
    }
    await db.salvarTags([...porId.values()]);
  }

  // Vínculos conversa↔pasta (de qualquer número da equipe)
  if (dados.pastaConversas?.length) {
    const mapa = await db.mapaTagsContatos();
    for (const v of dados.pastaConversas) {
      const atuais = new Set(mapa[v.remoteJid] ?? []);
      if (v.deletedAt) atuais.delete(v.pastaId);
      else atuais.add(v.pastaId);
      if (atuais.size) mapa[v.remoteJid] = [...atuais];
      else delete mapa[v.remoteJid];
    }
    await db.salvarMapaTagsContatos(mapa);
  }

  // Categorias
  if (dados.categorias?.length) {
    const locais = new Map((await db.listarCategorias()).map((c) => [c.id, c]));
    for (const c of dados.categorias) {
      if (c.deletedAt) locais.delete(c.id);
      else locais.set(c.id, { id: c.id, nome: c.nome, cor: c.cor, ordem: c.ordem ?? 0, padrao: c.escopo === 'empresa' });
    }
    await db.salvarCategorias([...locais.values()]);
  }

  // Respostas + ações (as ações vêm completas para o escritório)
  if (dados.respostas?.length) {
    const acoesPor = new Map<string, any[]>();
    for (const a of dados.respostaAcoes ?? []) {
      const arr = acoesPor.get(a.respostaId) ?? [];
      arr.push(a);
      acoesPor.set(a.respostaId, arr);
    }
    const tags = await db.listarTags();
    const porTag = new Map(tags.map((t) => [t.id, t]));
    const locais = new Map((await db.listarRespostas()).map((r) => [r.id, r]));
    for (const r of dados.respostas) {
      if (r.deletedAt) { locais.delete(r.id); continue; }
      const local = locais.get(r.id);
      const tag = r.pastaId ? porTag.get(r.pastaId) ?? null : null;
      const acoes = (acoesPor.get(r.id) ?? []).sort((a, b) => a.ordem - b.ordem).map((a, i) => ({
        tipo: a.tipo,
        texto: a.texto ?? '',
        // Mídia: o servidor ainda não guarda o arquivo — mantém o local desta máquina.
        midiaPath: a.midiaPath ?? local?.acoes[i]?.midiaPath ?? null,
        midiaMime: a.midiaMime ?? local?.acoes[i]?.midiaMime ?? null,
        midiaNome: a.midiaNome ?? local?.acoes[i]?.midiaNome ?? null,
        delaySegundos: a.delaySegundos ?? 0,
      }));
      locais.set(r.id, {
        id: r.id, categoriaId: r.categoriaId, titulo: r.titulo, atalho: r.atalho ?? '', usos: r.usos ?? 0, ordem: r.ordem ?? 0,
        padrao: r.escopo === 'empresa', visivelTodos: true, visivelEquipes: [], visivelUsuarios: [],
        tagId: r.pastaId, tagNome: tag?.nome ?? null, tagCor: tag?.cor ?? null, acoes,
      } as RespostaDC);
    }
    await db.salvarRespostas([...locais.values()]);
  }

  // Anotações
  if (dados.anotacoes?.length) {
    const mapa = await db.mapaNotas();
    for (const n of dados.anotacoes) {
      const lista = (mapa[n.remoteJid] ?? []).filter((x) => x.id !== n.id);
      if (!n.deletedAt) {
        lista.unshift({ id: n.id, conteudo: n.texto, criadoEm: n.criadoEm, autorId: n.autorId ?? null, autorNome: null });
        lista.sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
      }
      if (lista.length) mapa[n.remoteJid] = lista;
      else delete mapa[n.remoteJid];
    }
    await db.salvarMapaNotas(mapa);
  }

  // Agenda
  if (dados.agendamentos?.length) {
    const porId = new Map((await db.listarAgenda()).map((a) => [a.id, a]));
    for (const g of dados.agendamentos) {
      if (g.deletedAt) porId.delete(g.id);
      else porId.set(g.id, {
        id: g.id, remoteJid: g.remoteJid, contatoNome: g.contatoNome, titulo: g.titulo, descricao: g.descricao, inicio: g.inicio, fim: g.fim,
        diaInteiro: !!g.diaInteiro, status: g.status, etiqueta: g.etiqueta ?? null, autorId: g.criadoPor ?? null, autorNome: null, responsavelId: g.responsavelId ?? null,
      });
    }
    await db.salvarAgendaLocal([...porId.values()]);
  }

  // Funções liberadas: o BuildClinic já resolve por escritório → empresa →
  // departamento → pessoa e manda a lista pronta (visivelTodos = liberada pra mim).
  {
    const { salvarAcessos } = await import('./acessos');
    await salvarAcessos(Array.isArray(dados.acessos) ? dados.acessos : []);
    await gravar(K_EQUIPES, []);
    await gravar(K_EQUIPES_NOMES, []);
  }

  // Preferências: só na primeira carga desta máquina (depois o local manda).
  if (!desde && dados.config) {
    const atuais = await db.getSettings();
    await db.saveSettings({ ...atuais, tema: dados.config.tema, triggerChar: dados.config.atalho, webhookUrl: dados.config.webhookUrl }, false);
  }

  // Fichas dos contatos (mescla por conversa; a mais recente completa a anterior)
  if (dados.contatos?.length) {
    const mapa = await db.mapaFichas();
    for (const f of dados.contatos) {
      if (f.deletedAt) continue;
      const atual = mapa[f.remoteJid];
      mapa[f.remoteJid] = {
        nome: f.nome ?? atual?.nome ?? null,
        nomeWhatsapp: f.nomeWhatsapp ?? atual?.nomeWhatsapp ?? null,
        telefone: f.telefone ?? atual?.telefone ?? null,
        interesses: f.interesses ?? atual?.interesses ?? null,
        ultimoContato: [f.ultimoContato, atual?.ultimoContato].filter(Boolean).sort().pop() ?? null,
      };
    }
    await db.salvarMapaFichas(mapa);
  }

  // Propostas (o PDF se baixa pela API quando for reenviar)
  if (dados.propostas?.length) {
    await db.mesclarPropostasDoServidor(
      dados.propostas.map((p: any) => ({
        id: p.id, remoteJid: p.remoteJid, contatoNome: p.contatoNome, tipo: p.tipo, valorCentavos: p.valorCentavos ?? 0,
        arquivoPath: `server:${p.id}`, criadoEm: p.criadoEm, enviadaEm: p.enviadaEm, apagada: !!p.deletedAt,
      })),
    );
  }

  // Integrações: propostas e transcrição são do BuildClinic, autenticadas pelo login.
  await db.salvarIntegracoes([
    { chave: 'propostas', nome: 'BuildClinic', url: `${API_BASE}/api/buildchat/propostas/gerar`, token: 'bearer' },
    { chave: 'transcricao', nome: 'BuildClinic', url: `${API_BASE}/api/transcrever`, token: 'bearer' },
  ]);

  return dados.agora ?? new Date().toISOString();
}

// ─────────────────────── Adoção do acervo local ───────────────────────────
// Primeira sincronização nesta conta: o que já existe no aparelho sobe como
// pessoal de quem entrou. O servidor aceita os ids locais, então não há remapeio.
async function adotarAcervoLocal(): Promise<void> {
  const n = await reenviarTudoLocal();
  console.info(`[BuildChat] acervo local enfileirado para a conta: ${n} operação(ões).`);
}

/** Liga o ciclo periódico enquanto o WhatsApp Web estiver aberto. */
export function iniciarSyncPeriodico(): () => void {
  agendar(4000);
  const i = window.setInterval(() => agendar(0), 5 * 60 * 1000);
  const aoFocar = () => agendar(500);
  window.addEventListener('focus', aoFocar);
  return () => {
    window.clearInterval(i);
    window.removeEventListener('focus', aoFocar);
  };
}

export type { TagOpt };

/** Equipes: não há departamentos nesta versão (BuildClinic decide por papel). */
export async function minhasEquipes(): Promise<string[]> {
  return ler<string[]>(K_EQUIPES, []);
}
export async function nomesDasMinhasEquipes(): Promise<string[]> {
  return ler<string[]>(K_EQUIPES_NOMES, []);
}
