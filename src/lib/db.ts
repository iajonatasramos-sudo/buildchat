// Camada de dados — tudo local em chrome.storage.local (como a extensão de referência).
// Chaves:
//   bc2_categorias    -> CategoriaDC[]
//   bc2_respostas     -> RespostaDC[]
//   bc2_tags          -> TagOpt[]                       (etiquetas)
//   bc2_contact_tags  -> Record<chatId, string[]>       (etiquetas por contato)
//   bc2_notes         -> Record<chatId, NotaContato[]>
//   bc2_settings      -> Settings
//   media:<id>        -> { dataUrl, mime, nome }        (mídia enviada pelo usuário)

import { uid } from './utils';
import type {
  CategoriaDC,
  FichaContato,
  CorCategoria,
  MensagensRapidasData,
  NotaContato,
  RespostaDC,
  Settings,
  TagOpt,
  TipoResposta,
} from './types';
import { CORES_CATEGORIA } from './types';
import type { Agendamento, PropostaSalva } from './types';
import { perfilAtual, propostasMudaram } from './store';

const K = {
  categorias: 'bc2_categorias',
  respostas: 'bc2_respostas',
  tags: 'bc2_tags',
  tagsOrdem: 'bc2_tags_ordem',
  contactTags: 'bc2_contact_tags',
  notes: 'bc2_notes',
  settings: 'bc2_settings',
  seeded: 'bc2_seeded',
  msgCache: 'bc2_msg_cache',
  apagadas: 'bc2_apagadas',
  contatos: 'bc2_contatos',
  integracoes: 'bc2_integracoes',
  propostas: 'bc2_propostas',
  agenda: 'bc2_agenda',
} as const;

const DEFAULT_SETTINGS: Settings = { webhookUrl: '', triggerChar: '/', tema: 'auto' };

function get<T>(key: string, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    chrome.storage.local.get(key, (res) => resolve(res[key] !== undefined ? (res[key] as T) : fallback));
  });
}
function set(key: string, value: unknown): Promise<void> {
  return new Promise((resolve) => chrome.storage.local.set({ [key]: value }, () => resolve()));
}

// ───────────────────────── Mensagens rápidas ─────────────────────────

export async function carregarMensagensRapidas(): Promise<MensagensRapidasData> {
  const [categorias, respostas, tags] = await Promise.all([
    get<CategoriaDC[]>(K.categorias, []),
    get<RespostaDC[]>(K.respostas, []),
    get<TagOpt[]>(K.tags, []),
  ]);
  return { categorias, respostas, tags };
}

export async function criarCategoria(nome: string, cor: CorCategoria): Promise<CategoriaDC> {
  const lista = await get<CategoriaDC[]>(K.categorias, []);
  const nova: CategoriaDC = { id: crypto.randomUUID(), nome, cor, ordem: lista.length, padrao: false };
  await set(K.categorias, [...lista, nova]);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'categoria.upsert', id: nova.id });
  return nova;
}

export async function editarCategoria(id: string, nome: string, cor: CorCategoria): Promise<void> {
  const lista = await get<CategoriaDC[]>(K.categorias, []);
  await set(K.categorias, lista.map((c) => (c.id === id ? { ...c, nome, cor } : c)));
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'categoria.upsert', id });
}

export async function removerCategoria(id: string): Promise<void> {
  const [cats, resps] = await Promise.all([
    get<CategoriaDC[]>(K.categorias, []),
    get<RespostaDC[]>(K.respostas, []),
  ]);
  await Promise.all([
    set(K.categorias, cats.filter((c) => c.id !== id)),
    set(K.respostas, resps.map((r) => (r.categoriaId === id ? { ...r, categoriaId: null } : r))),
  ]);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'categoria.delete', id });
}

export async function reordenarCategorias(idsNaOrdem: string[]): Promise<void> {
  const lista = await get<CategoriaDC[]>(K.categorias, []);
  const ordem = new Map(idsNaOrdem.map((id, i) => [id, i]));
  await set(K.categorias, lista.map((c) => (ordem.has(c.id) ? { ...c, ordem: ordem.get(c.id)! } : c)));
}

export type RespostaPayload = {
  categoriaId: string | null;
  titulo: string;
  atalho: string;
  tagId: string | null;
  acoes: RespostaDC['acoes'];
  /** Admin: mensagem da empresa, visível para quem for marcado. Sem nada marcado = pessoal. */
  padrao?: boolean;
  visivelTodos?: boolean;
  visivelEquipes?: string[];
  visivelUsuarios?: string[];
};

async function resolverTag(tagId: string | null): Promise<{ tagNome: string | null; tagCor: string | null }> {
  if (!tagId) return { tagNome: null, tagCor: null };
  const tags = await get<TagOpt[]>(K.tags, []);
  const t = tags.find((x) => x.id === tagId) ?? null;
  return { tagNome: t?.nome ?? null, tagCor: t?.cor ?? null };
}

export async function criarResposta(payload: RespostaPayload): Promise<RespostaDC> {
  const lista = await get<RespostaDC[]>(K.respostas, []);
  const { tagNome, tagCor } = await resolverTag(payload.tagId);
  const nova: RespostaDC = {
    id: crypto.randomUUID(),
    categoriaId: payload.categoriaId,
    titulo: payload.titulo,
    atalho: payload.atalho,
    usos: 0,
    ordem: lista.length,
    padrao: payload.padrao ?? false,
    visivelTodos: payload.visivelTodos ?? false,
    visivelEquipes: payload.visivelEquipes ?? [],
    visivelUsuarios: payload.visivelUsuarios ?? [],
    tagId: payload.tagId,
    tagNome,
    tagCor,
    acoes: payload.acoes,
  };
  await set(K.respostas, [...lista, nova]);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'resposta.upsert', id: nova.id });
  return nova;
}

export async function editarResposta(id: string, payload: RespostaPayload): Promise<void> {
  const lista = await get<RespostaDC[]>(K.respostas, []);
  const { tagNome, tagCor } = await resolverTag(payload.tagId);
  await set(
    K.respostas,
    lista.map((r) => (r.id === id ? { ...r, ...payload, tagNome, tagCor } : r)),
  );
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'resposta.upsert', id });
}

export async function removerResposta(id: string): Promise<void> {
  const lista = await get<RespostaDC[]>(K.respostas, []);
  await set(K.respostas, lista.filter((r) => r.id !== id));
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'resposta.delete', id });
}

export async function reordenarRespostas(idsNaOrdem: string[]): Promise<void> {
  const lista = await get<RespostaDC[]>(K.respostas, []);
  const ordem = new Map(idsNaOrdem.map((id, i) => [id, i]));
  await set(K.respostas, lista.map((r) => (ordem.has(r.id) ? { ...r, ordem: ordem.get(r.id)! } : r)));
}

export async function registrarUso(id: string): Promise<void> {
  const lista = await get<RespostaDC[]>(K.respostas, []);
  await set(K.respostas, lista.map((r) => (r.id === id ? { ...r, usos: r.usos + 1 } : r)));
}

// ───────────────────────── Etiquetas (tags) ─────────────────────────

/**
 * Pastas na ordem em que a pessoa arrumou a barra.
 *
 * A ordem é DESTE APARELHO (`bc2_tags_ordem`, só os ids): arrastar um chip não
 * mexe na pasta no servidor, então funciona para todo mundo — inclusive para
 * quem não pode escrever numa pasta padrão da clínica. Pasta que chega depois
 * (nova, ou que ainda não foi arrastada) entra no fim.
 */
export async function listarTags(): Promise<TagOpt[]> {
  const [lista, ordem] = await Promise.all([
    get<TagOpt[]>(K.tags, []),
    get<string[]>(K.tagsOrdem, []),
  ]);
  if (ordem.length === 0) return lista;
  const posicao = new Map(ordem.map((id, i) => [id, i]));
  return [...lista].sort((a, b) => (posicao.get(a.id) ?? Infinity) - (posicao.get(b.id) ?? Infinity));
}

/** Grava a ordem da barra (arrastar chip). Só ids — some sozinho o que for apagado. */
export async function reordenarTags(idsNaOrdem: string[]): Promise<void> {
  await set(K.tagsOrdem, idsNaOrdem);
}

export async function criarTag(nome: string, cor: string): Promise<TagOpt> {
  const lista = await get<TagOpt[]>(K.tags, []);
  // uuid: o servidor usa uuid como chave; gerar aqui evita remapear depois.
  const nova: TagOpt = { id: crypto.randomUUID(), nome, cor };
  await set(K.tags, [...lista, nova]);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'pasta.upsert', id: nova.id, nome, cor, ordem: lista.length });
  return nova;
}

/** Quem pode apagar a pasta aqui: a pessoal é do dono; a padrão, só o admin. */
export function podeApagarTag(t: TagOpt): boolean {
  return !t.padrao || perfilAtual.get()?.papel === 'admin';
}

/**
 * Apaga uma pasta: some da lista, dos vínculos locais e, pela fila, do servidor.
 * A pessoal é do dono; a padrão da clínica só o admin apaga (a RLS confere).
 */
export async function removerTag(id: string): Promise<void> {
  const lista = await get<TagOpt[]>(K.tags, []);
  const alvo = lista.find((t) => t.id === id);
  if (!alvo || !podeApagarTag(alvo)) return;
  await set(K.tags, lista.filter((t) => t.id !== id));
  const mapa = await get<Record<string, string[]>>(K.contactTags, {});
  for (const chave of Object.keys(mapa)) {
    const resto = mapa[chave].filter((x) => x !== id);
    if (resto.length) mapa[chave] = resto;
    else delete mapa[chave];
  }
  await set(K.contactTags, mapa);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'pasta.delete', id });
}

/** Mapa completo chatId -> etiquetas (para a barra de pastas/filtros). */
export async function mapaTagsContatos(): Promise<Record<string, string[]>> {
  return get<Record<string, string[]>>(K.contactTags, {});
}

export async function tagsDoContato(chatId: string): Promise<string[]> {
  const map = await get<Record<string, string[]>>(K.contactTags, {});
  return map[chatId] ?? [];
}

export async function alternarTagContato(chatId: string, tagId: string): Promise<string[]> {
  const map = await get<Record<string, string[]>>(K.contactTags, {});
  const atuais = new Set(map[chatId] ?? []);
  const ativo = !atuais.has(tagId);
  if (ativo) atuais.add(tagId);
  else atuais.delete(tagId);
  map[chatId] = [...atuais];
  await set(K.contactTags, map);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'vinculo.set', pastaId: tagId, remoteJid: chatId, ativo });
  return map[chatId];
}

export async function removerTagContato(chatId: string, tagId: string): Promise<void> {
  const map = await get<Record<string, string[]>>(K.contactTags, {});
  if (!map[chatId]?.includes(tagId)) return;
  const resto = map[chatId].filter((x) => x !== tagId);
  if (resto.length) map[chatId] = resto;
  else delete map[chatId];
  await set(K.contactTags, map);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'vinculo.set', pastaId: tagId, remoteJid: chatId, ativo: false });
}

export async function aplicarTagContato(chatId: string, tagId: string): Promise<void> {
  const map = await get<Record<string, string[]>>(K.contactTags, {});
  map[chatId] = [...new Set([...(map[chatId] ?? []), tagId])];
  await set(K.contactTags, map);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'vinculo.set', pastaId: tagId, remoteJid: chatId, ativo: true });
}

/**
 * Importa os vínculos pasta↔conversa extraídos do storage do Dental Chat
 * (seed/vinculos-dentalchat.json) — já keyed por número real (jid). Como essa
 * fonte é autoritativa, as chaves legadas "wa:<nome>" são descartadas.
 */
export async function autoSeedVinculos(): Promise<boolean> {
  const VERSAO = 1;
  const feito = await get<number>('bc2_seeded_vinculos', 0);
  if (feito >= VERSAO) return false;
  try {
    const res = await fetch(chrome.runtime.getURL('seed/vinculos-dentalchat.json'));
    if (!res.ok) return false;
    const dados = (await res.json()) as {
      tags: { id: string; nome: string; cor: string | null }[];
      vinculos: Record<string, string[]>;
    };

    const tags = await get<TagOpt[]>(K.tags, []);
    const porId = new Set(tags.map((t) => t.id));
    let i = tags.length;
    for (const t of dados.tags) {
      if (porId.has(t.id)) continue;
      tags.push({ id: t.id, nome: t.nome, cor: t.cor ?? CORES_CATEGORIA[i++ % CORES_CATEGORIA.length] });
      porId.add(t.id);
    }

    const mapa = await get<Record<string, string[]>>(K.contactTags, {});
    // As chaves por nome vieram da mesma origem (Dental Chat) — redundantes
    // e sem número; removê-las evita contagem duplicada.
    for (const k of Object.keys(mapa)) if (k.startsWith('wa:')) delete mapa[k];
    for (const [jid, ids] of Object.entries(dados.vinculos)) {
      mapa[jid] = [...new Set([...(mapa[jid] ?? []), ...ids])];
    }

    await Promise.all([set(K.tags, tags), set(K.contactTags, mapa), set('bc2_seeded_vinculos', VERSAO)]);
    console.info(
      `[BuildChat] vínculos do Dental Chat importados: ${Object.keys(dados.vinculos).length} conversas em ${dados.tags.length} pastas.`,
    );
    return true;
  } catch (e) {
    console.warn('[BuildChat] import de vínculos falhou:', e);
    return false;
  }
}

/**
 * Migra chaves antigas "wa:<nome>" / "wa:<telefone>" (herdadas do seed) para
 * os ids reais do WhatsApp, casando por nome normalizado e por dígitos.
 * Retorna quantas chaves foram convertidas.
 */
export async function migrarChavesWa(
  chats: { chatId: string; nome: string; telefone: string | null }[],
): Promise<number> {
  const norm = (s: string) =>
    s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const soDigitos = (s: string) => s.replace(/\D/g, '');

  const porNome = new Map<string, string>();
  const porDigitos = new Map<string, string>();
  for (const c of chats) {
    const n = norm(c.nome);
    if (n && !porNome.has(n)) porNome.set(n, c.chatId);
    const dId = soDigitos(c.chatId.split('@')[0] ?? '');
    if (dId.length >= 8) porDigitos.set(dId, c.chatId);
    const dTel = c.telefone ? soDigitos(c.telefone) : '';
    if (dTel.length >= 8 && !porDigitos.has(dTel)) porDigitos.set(dTel, c.chatId);
  }

  const mapa = await get<Record<string, string[]>>(K.contactTags, {});
  let convertidas = 0;
  for (const chave of Object.keys(mapa)) {
    if (!chave.startsWith('wa:')) continue;
    const bruto = chave.slice(3).trim();
    const dig = soDigitos(bruto);
    const alvo = porNome.get(norm(bruto)) ?? (dig.length >= 8 ? porDigitos.get(dig) : undefined);
    if (!alvo) continue;
    mapa[alvo] = [...new Set([...(mapa[alvo] ?? []), ...mapa[chave]])];
    delete mapa[chave];
    convertidas++;
  }
  if (convertidas > 0) await set(K.contactTags, mapa);
  return convertidas;
}

// ───────────────────────── Ficha do contato ─────────────────────────
// Uma entrada por conversa. O `nome` daqui tem prioridade sobre o nome do
// WhatsApp nas variáveis das mensagens rápidas.

const FICHA_VAZIA: FichaContato = { nome: null, nomeWhatsapp: null, telefone: null, interesses: null, ultimoContato: null };

export async function mapaFichas(): Promise<Record<string, FichaContato>> {
  return get<Record<string, FichaContato>>(K.contatos, {});
}

export async function obterFicha(chatId: string): Promise<FichaContato> {
  const mapa = await get<Record<string, FichaContato>>(K.contatos, {});
  return { ...FICHA_VAZIA, ...(mapa[chatId] ?? {}) };
}

export async function salvarFicha(chatId: string, patch: Partial<FichaContato>): Promise<FichaContato> {
  const mapa = await get<Record<string, FichaContato>>(K.contatos, {});
  const nova = { ...FICHA_VAZIA, ...(mapa[chatId] ?? {}), ...patch };
  mapa[chatId] = nova;
  await set(K.contatos, mapa);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'contato.upsert', remoteJid: chatId });
  return nova;
}

/**
 * Garante que o contato exista no CRM (painel) assim que a equipe interage com
 * ele — etiqueta, anota, gera proposta — e não só quando envia algo. Guarda o
 * nome do WhatsApp para a planilha ter como chamá-lo. Se a ficha já está
 * completa, não enfileira nada (a fila não precisa de ruído).
 */
export async function registrarContato(
  chatId: string,
  nomeWhatsapp?: string | null,
  telefone?: string | null,
): Promise<void> {
  if (!chatId || chatId.startsWith('wa:')) return; // fallback de DOM: sem jid confiável
  const mapa = await get<Record<string, FichaContato>>(K.contatos, {});
  const atual = mapa[chatId];
  const digitos = (telefone ?? '').replace(/\D/g, '') || null;
  const faltaNome = !atual?.nomeWhatsapp && !!nomeWhatsapp;
  const faltaTelefone = !atual?.telefone && !!digitos;
  if (atual && !faltaNome && !faltaTelefone) return;
  await salvarFicha(chatId, {
    nomeWhatsapp: nomeWhatsapp?.trim() || atual?.nomeWhatsapp || null,
    telefone: digitos ?? atual?.telefone ?? null,
  });
}

/**
 * A conversa aberta já é conhecida e agora temos o telefone dela: completa a
 * ficha sem criar uma nova (quem só foi visto não vira contato).
 */
export async function completarTelefone(chatId: string, telefone: string | null): Promise<void> {
  const digitos = (telefone ?? '').replace(/\D/g, '');
  if (!digitos) return;
  const mapa = await get<Record<string, FichaContato>>(K.contatos, {});
  const atual = mapa[chatId];
  if (!atual || atual.telefone === digitos) return;
  await salvarFicha(chatId, { telefone: digitos });
}

/**
 * Nome de tratamento de cada conversa que tem um. É a fonte única para TODA
 * tela que mostra o nome de um contato (lista da pasta, anotações, apagadas,
 * proposta, {{nome}}): mudou na ficha, muda em todas — o nome do WhatsApp
 * fica só como reserva. A lista e o cabeçalho do próprio WhatsApp são dele;
 * ali não dá para mexer.
 */
export async function nomesDasFichas(): Promise<Record<string, string>> {
  const mapa = await get<Record<string, FichaContato>>(K.contatos, {});
  const nomes: Record<string, string> = {};
  for (const [chatId, f] of Object.entries(mapa)) {
    const n = f.nome?.trim();
    if (n) nomes[chatId] = n;
  }
  return nomes;
}

/** Grava o mapa completo (usado pela sincronização). */
export async function salvarMapaFichas(mapa: Record<string, FichaContato>): Promise<void> {
  await set(K.contatos, mapa);
}

/** Marca o momento do último envio — alimenta o CRM do painel. */
export async function registrarUltimoContato(
  chatId: string,
  nomeWhatsapp?: string | null,
  telefone?: string | null,
): Promise<void> {
  const patch: Partial<FichaContato> = { ultimoContato: new Date().toISOString() };
  if (nomeWhatsapp) patch.nomeWhatsapp = nomeWhatsapp;
  const digitos = (telefone ?? '').replace(/\D/g, '');
  if (digitos) patch.telefone = digitos;
  await salvarFicha(chatId, patch);
}

// ───────────────────────── Notas por contato ─────────────────────────

export async function listarNotas(chatId: string): Promise<NotaContato[]> {
  const map = await get<Record<string, NotaContato[]>>(K.notes, {});
  return map[chatId] ?? [];
}

export async function criarNota(chatId: string, conteudo: string): Promise<NotaContato> {
  const map = await get<Record<string, NotaContato[]>>(K.notes, {});
  const perfil = perfilAtual.get();
  const nota: NotaContato = {
    id: crypto.randomUUID(),
    conteudo,
    criadoEm: new Date().toISOString(),
    autorId: perfil?.id ?? null,
    autorNome: perfil?.nome ?? null,
  };
  map[chatId] = [nota, ...(map[chatId] ?? [])];
  await set(K.notes, map);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'anotacao.upsert', id: nota.id, remoteJid: chatId });
  return nota;
}

export async function editarNota(chatId: string, notaId: string, conteudo: string): Promise<void> {
  const map = await get<Record<string, NotaContato[]>>(K.notes, {});
  map[chatId] = (map[chatId] ?? []).map((n) => (n.id === notaId ? { ...n, conteudo } : n));
  await set(K.notes, map);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'anotacao.upsert', id: notaId, remoteJid: chatId });
}

export async function removerNota(chatId: string, notaId: string): Promise<void> {
  const map = await get<Record<string, NotaContato[]>>(K.notes, {});
  map[chatId] = (map[chatId] ?? []).filter((n) => n.id !== notaId);
  await set(K.notes, map);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'anotacao.delete', id: notaId });
}

// ───────────────────────── Integrações (APIs) ─────────────────────────
// Configuradas pelo gestor no painel; a extensão só lê o que vale para ela.

export type Integracao = { chave: string; nome: string; url: string | null; token: string | null };

export async function salvarIntegracoes(lista: Integracao[]): Promise<void> {
  await set(K.integracoes, lista);
}

export async function obterIntegracao(chave: string): Promise<Integracao | null> {
  const lista = await get<Integracao[]>(K.integracoes, []);
  return lista.find((i) => i.chave === chave) ?? null;
}

/**
 * A integração está pronta para uso? O sync só traz as ativas que valem para a
 * empresa, então isto responde "esta clínica contratou o recurso" — a interface
 * usa para NÃO mostrar o botão de quem não tem (ex.: "Gerar proposta").
 */
export async function integracaoDisponivel(chave: string): Promise<boolean> {
  const i = await obterIntegracao(chave);
  return !!i?.token?.trim();
}


// ───────────────────────── Propostas geradas ─────────────────────────
// Metadados em bc2_propostas (mapa por id). O PDF recém-gerado fica em
// media:proposta:<id> até o sync subir para o Storage; depois o registro passa
// a apontar para `storage:<caminho>` e o local é solto (`obterMediaDataUrl`
// baixa e guarda em cache como faz com as mídias das respostas).

const chavePdf = (id: string) => `media:proposta:${id}`;

function blobParaDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

const dataUrlParaBlob = (dataUrl: string) => fetch(dataUrl).then((r) => r.blob());

async function mapaPropostas(): Promise<Record<string, PropostaSalva>> {
  return get<Record<string, PropostaSalva>>(K.propostas, {});
}

function avisarPropostas() {
  propostasMudaram.set(propostasMudaram.get() + 1);
}

/** Propostas do contato, da mais recente para a mais antiga. */
export async function listarPropostas(remoteJid: string): Promise<PropostaSalva[]> {
  const mapa = await mapaPropostas();
  return Object.values(mapa)
    .filter((p) => p.remoteJid === remoteJid)
    .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
}

export async function obterProposta(id: string): Promise<PropostaSalva | null> {
  return (await mapaPropostas())[id] ?? null;
}

/**
 * Guarda a proposta recém-gerada. Com `servidor` (o id que a API do BuildClinic
 * devolveu ao gerar), ela já está salva lá ligada ao contato — aqui só fica o
 * registro + um cache do PDF para reenviar sem baixar. Sem `servidor` (caminho
 * antigo), enfileira o envio.
 */
export async function registrarProposta(
  dados: Pick<PropostaSalva, 'remoteJid' | 'contatoNome' | 'tipo' | 'valorCentavos'>,
  pdf: Blob,
  servidor?: { id: string } | null,
): Promise<PropostaSalva> {
  const id = servidor?.id ?? crypto.randomUUID();
  await set(chavePdf(id), { dataUrl: await blobParaDataUrl(pdf), mime: 'application/pdf', nome: `proposta-${id}.pdf` });
  const proposta: PropostaSalva = {
    ...dados,
    id,
    arquivoPath: servidor ? `server:${id}` : null,
    criadoEm: new Date().toISOString(),
    enviadaEm: null,
  };
  const mapa = await mapaPropostas();
  mapa[id] = proposta;
  await set(K.propostas, mapa);
  avisarPropostas();
  if (!servidor) {
    const { enfileirar } = await import('./sync');
    await enfileirar({ op: 'proposta.criar', id });
  }
  return proposta;
}

/** Anexada na conversa: registra localmente e avisa o servidor. */
export async function marcarPropostaEnviada(id: string): Promise<void> {
  const mapa = await mapaPropostas();
  if (!mapa[id]) return;
  mapa[id] = { ...mapa[id], enviadaEm: new Date().toISOString() };
  await set(K.propostas, mapa);
  avisarPropostas();
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'proposta.enviada', id });
}

/** O PDF, venha do cache local, do BuildClinic (`server:<id>`) ou do Storage antigo. */
export async function obterPropostaBlob(p: PropostaSalva): Promise<Blob | null> {
  const local = await get<MediaSalva | null>(chavePdf(p.id), null);
  if (local) return dataUrlParaBlob(local.dataUrl);
  if (p.arquivoPath?.startsWith('server:')) {
    try {
      const { apiFetch } = await import('./api');
      const r = await apiFetch(`/api/buildchat/propostas/${p.arquivoPath.slice('server:'.length)}`);
      if (!r.ok) return null;
      const blob = await r.blob();
      // Cache local para o próximo reenvio não baixar de novo.
      await set(chavePdf(p.id), { dataUrl: await blobParaDataUrl(blob), mime: 'application/pdf', nome: `proposta-${p.id}.pdf` });
      return blob;
    } catch (e) {
      console.warn('[BuildChat] PDF da proposta não baixou:', e);
      return null;
    }
  }
  if (p.arquivoPath) {
    const dataUrl = await obterMediaDataUrl(p.arquivoPath, 'application/pdf');
    if (dataUrl) return dataUrlParaBlob(dataUrl);
  }
  return null;
}

/** Sync: o PDF local que ainda precisa subir. */
export async function obterPdfPropostaLocal(id: string): Promise<Blob | null> {
  const local = await get<MediaSalva | null>(chavePdf(id), null);
  return local ? dataUrlParaBlob(local.dataUrl) : null;
}

/** Sync: subiu — passa a apontar para o Storage e solta o PDF local. */
export async function concluirEnvioProposta(id: string, arquivoPath: string): Promise<void> {
  const mapa = await mapaPropostas();
  if (!mapa[id]) return;
  mapa[id] = { ...mapa[id], arquivoPath };
  await set(K.propostas, mapa);
  await new Promise<void>((r) => chrome.storage.local.remove(chavePdf(id), () => r()));
}

/** Sync: mescla o que veio do servidor. Apagadas saem; as pendentes locais ficam. */
export async function mesclarPropostasDoServidor(
  vindas: (PropostaSalva & { apagada: boolean })[],
): Promise<void> {
  const mapa = await mapaPropostas();
  for (const v of vindas) {
    if (v.apagada) {
      delete mapa[v.id];
      continue;
    }
    const local = mapa[v.id];
    // Um envio marcado aqui e ainda não sincronizado não pode ser desfeito.
    const enviadaEm = local?.enviadaEm && !v.enviadaEm ? local.enviadaEm : v.enviadaEm;
    mapa[v.id] = { ...v, enviadaEm, arquivoPath: v.arquivoPath ?? local?.arquivoPath ?? null };
  }
  await set(K.propostas, mapa);
  avisarPropostas();
}

// ───────────────────────────── Backup em JSON ─────────────────────────────
/**
 * Tudo que a pessoa construiu, num arquivo: pastas, vínculos, categorias,
 * mensagens rápidas (com a mídia local em base64), anotações, fichas,
 * propostas (metadados) e preferências. Conversas e mídia recebida ficam de
 * fora — nunca saem do computador, nem em backup.
 */
export async function exportarBackup(): Promise<Record<string, unknown>> {
  const [tags, contactTags, categorias, respostas, notas, fichas, propostas, settings] = await Promise.all([
    listarTags(),
    get<Record<string, string[]>>(K.contactTags, {}),
    listarCategorias(),
    listarRespostas(),
    get<Record<string, NotaContato[]>>(K.notes, {}),
    get<Record<string, FichaContato>>(K.contatos, {}),
    get<Record<string, PropostaSalva>>(K.propostas, {}),
    getSettings(),
  ]);
  // Mídia das mensagens que ainda está só aqui (a do servidor tem caminho).
  const midias: Record<string, MediaSalva> = {};
  for (const r of respostas) {
    for (const a of r.acoes) {
      if (a.midiaPath?.startsWith('media:') && !midias[a.midiaPath]) {
        const m = await get<MediaSalva | null>(a.midiaPath, null);
        if (m) midias[a.midiaPath] = m;
      }
    }
  }
  return {
    formato: 'buildchat-backup',
    versao: 1,
    exportadoEm: new Date().toISOString(),
    pastas: tags,
    vinculos: contactTags,
    categorias,
    respostas,
    midias,
    anotacoes: notas,
    contatos: fichas,
    propostas: Object.values(propostas),
    configuracoes: settings,
  };
}

export type ResultadoImportacao = {
  pastas: number; pastasCasadas: number; vinculos: number; categorias: number; respostas: number;
  midiasRestauradas: number; midiasSemArquivo: number; anotacoes: number; fichas: number; propostasIgnoradas: number;
};

/**
 * Importa um backup JSON (exportado por esta ou pela versão antiga da extensão)
 * e enfileira o que entrou para o servidor. Regras:
 *  - pastas e categorias casam por NOME com as que já existem (não duplica as que
 *    o servidor já trouxe); as inéditas entram com o id do backup;
 *  - mensagens rápidas e anotações entram pelo id (repetir a importação não duplica);
 *  - mídia das mensagens: a que veio no arquivo é restaurada; a que ficou só no
 *    servidor antigo (`storage:`) não tem como vir — a ação fica sem arquivo e
 *    o nome é mantido pra pessoa reanexar;
 *  - propostas ficam de fora (o PDF não vem no backup; as novas nascem no servidor).
 */
export async function importarBackup(dados: any): Promise<ResultadoImportacao> {
  if (!dados || typeof dados !== 'object' || dados.formato !== 'buildchat-backup') {
    throw new Error('Este arquivo não é um backup do BuildChat.');
  }
  const { enfileirarVarias } = await import('./sync');
  type Op = Parameters<typeof enfileirarVarias>[0][number];
  const ops: Op[] = [];
  const r: ResultadoImportacao = { pastas: 0, pastasCasadas: 0, vinculos: 0, categorias: 0, respostas: 0, midiasRestauradas: 0, midiasSemArquivo: 0, anotacoes: 0, fichas: 0, propostasIgnoradas: 0 };
  const eu = perfilAtual.get()?.id ?? null;
  const norm = (x: unknown) => String(x ?? '').trim().toLocaleLowerCase();
  const jidValido = (jid: string) => !!jid && !jid.startsWith('wa:') && jid !== 'status@broadcast';

  // ── Pastas (casa por nome) ──
  const tags = await get<TagOpt[]>(K.tags, []);
  const tagPorNome = new Map(tags.map((t) => [norm(t.nome), t]));
  const tagPorId = new Map(tags.map((t) => [t.id, t]));
  const mapaPasta = new Map<string, string>(); // id do backup → id vigente
  for (const p of Array.isArray(dados.pastas) ? dados.pastas : []) {
    if (!p?.id || !p?.nome) continue;
    const existente = tagPorId.get(p.id) ?? tagPorNome.get(norm(p.nome));
    if (existente) { mapaPasta.set(p.id, existente.id); r.pastasCasadas++; continue; }
    const nova: TagOpt = { id: String(p.id), nome: String(p.nome), cor: p.cor ?? '#6366f1', ...(p.padrao ? { padrao: true } : {}) };
    tags.push(nova); tagPorNome.set(norm(nova.nome), nova); tagPorId.set(nova.id, nova); mapaPasta.set(p.id, nova.id);
    ops.push({ op: 'pasta.upsert', id: nova.id, nome: nova.nome, cor: nova.cor, ordem: tags.length - 1, padrao: !!p.padrao });
    r.pastas++;
  }
  await set(K.tags, tags);

  // ── Vínculos conversa ↔ pasta ──
  const vinc = await get<Record<string, string[]>>(K.contactTags, {});
  const jidsComDados = new Set<string>();
  for (const [jid, lista] of Object.entries((dados.vinculos ?? {}) as Record<string, unknown>)) {
    if (!jidValido(jid) || !Array.isArray(lista)) continue;
    const atuais = new Set(vinc[jid] ?? []);
    for (const antigo of lista) {
      const id = mapaPasta.get(String(antigo));
      if (!id || atuais.has(id)) continue;
      atuais.add(id);
      ops.push({ op: 'vinculo.set', pastaId: id, remoteJid: jid, ativo: true });
      r.vinculos++;
    }
    if (atuais.size) { vinc[jid] = [...atuais]; jidsComDados.add(jid); }
  }
  await set(K.contactTags, vinc);

  // ── Categorias (casa por nome) ──
  const cats = await get<CategoriaDC[]>(K.categorias, []);
  const catPorNome = new Map(cats.map((c) => [norm(c.nome), c]));
  const catPorId = new Map(cats.map((c) => [c.id, c]));
  const mapaCat = new Map<string, string>();
  for (const c of Array.isArray(dados.categorias) ? dados.categorias : []) {
    if (!c?.id || !c?.nome) continue;
    const existente = catPorId.get(c.id) ?? catPorNome.get(norm(c.nome));
    if (existente) { mapaCat.set(c.id, existente.id); continue; }
    const nova: CategoriaDC = { id: String(c.id), nome: String(c.nome), cor: c.cor ?? CORES_CATEGORIA[cats.length % CORES_CATEGORIA.length]!, ordem: cats.length, padrao: !!c.padrao };
    cats.push(nova); catPorNome.set(norm(nova.nome), nova); catPorId.set(nova.id, nova); mapaCat.set(c.id, nova.id);
    ops.push({ op: 'categoria.upsert', id: nova.id });
    r.categorias++;
  }
  await set(K.categorias, cats);

  // ── Mensagens rápidas (por id) + mídia ──
  const resps = await get<RespostaDC[]>(K.respostas, []);
  const respIds = new Set(resps.map((x) => x.id));
  const midias = (dados.midias && typeof dados.midias === 'object' ? dados.midias : {}) as Record<string, MediaSalva>;
  for (const rb of Array.isArray(dados.respostas) ? dados.respostas : []) {
    if (!rb?.id || !rb?.titulo || respIds.has(rb.id)) continue;
    const acoes: RespostaDC['acoes'] = [];
    for (const a of Array.isArray(rb.acoes) ? rb.acoes : []) {
      let midiaPath: string | null = a?.midiaPath ?? null;
      if (midiaPath?.startsWith('media:')) {
        const m = midias[midiaPath];
        if (m?.dataUrl) { await set(midiaPath, m); r.midiasRestauradas++; }
        else { midiaPath = null; r.midiasSemArquivo++; }
      } else if (midiaPath?.startsWith('storage:')) {
        // Arquivo ficou no servidor antigo: não vem no backup.
        midiaPath = null; r.midiasSemArquivo++;
      }
      acoes.push({ tipo: a?.tipo ?? 'texto', texto: a?.texto ?? '', midiaPath, midiaMime: a?.midiaMime ?? null, midiaNome: a?.midiaNome ?? null, delaySegundos: Number(a?.delaySegundos ?? 0) || 0 });
    }
    const tagId = rb.tagId ? mapaPasta.get(String(rb.tagId)) ?? null : null;
    const tag = tagId ? tagPorId.get(tagId) ?? null : null;
    const nova: RespostaDC = {
      id: String(rb.id), categoriaId: rb.categoriaId ? mapaCat.get(String(rb.categoriaId)) ?? null : null,
      titulo: String(rb.titulo), atalho: String(rb.atalho ?? ''), usos: Number(rb.usos ?? 0) || 0, ordem: resps.length,
      padrao: !!rb.padrao, visivelTodos: true, visivelEquipes: [], visivelUsuarios: [],
      tagId, tagNome: tag?.nome ?? null, tagCor: tag?.cor ?? null, acoes,
    };
    resps.push(nova); respIds.add(nova.id);
    ops.push({ op: 'resposta.upsert', id: nova.id });
    r.respostas++;
  }
  await set(K.respostas, resps);

  // ── Anotações (por id; autor passa a ser quem importa, pra subirem) ──
  const notas = await get<Record<string, NotaContato[]>>(K.notes, {});
  for (const [jid, lista] of Object.entries((dados.anotacoes ?? {}) as Record<string, unknown>)) {
    if (!jidValido(jid) || !Array.isArray(lista)) continue;
    const atuais = notas[jid] ?? [];
    const ids = new Set(atuais.map((n) => n.id));
    for (const n of lista) {
      if (!n?.id || !n?.conteudo || ids.has(n.id)) continue;
      atuais.push({ id: String(n.id), conteudo: String(n.conteudo), criadoEm: n.criadoEm ?? new Date().toISOString(), autorId: eu, autorNome: n.autorNome ?? null });
      ids.add(n.id);
      ops.push({ op: 'anotacao.upsert', id: String(n.id), remoteJid: jid });
      r.anotacoes++;
    }
    if (atuais.length) { atuais.sort((a, b) => b.criadoEm.localeCompare(a.criadoEm)); notas[jid] = atuais; jidsComDados.add(jid); }
  }
  await set(K.notes, notas);

  // ── Fichas: só as com informação própria (nome/interesses) ou ligadas a pasta/anotação ──
  const fichas = await get<Record<string, FichaContato>>(K.contatos, {});
  for (const [jid, f] of Object.entries((dados.contatos ?? {}) as Record<string, Partial<FichaContato> | null>)) {
    if (!jidValido(jid) || !f) continue;
    const temDado = !!f.nome || !!f.interesses;
    if (!temDado && !jidsComDados.has(jid)) continue;
    const atual = fichas[jid];
    const nova: FichaContato = {
      nome: atual?.nome ?? f.nome ?? null,
      nomeWhatsapp: atual?.nomeWhatsapp ?? f.nomeWhatsapp ?? null,
      telefone: atual?.telefone ?? f.telefone ?? null,
      interesses: atual?.interesses ?? f.interesses ?? null,
      ultimoContato: [atual?.ultimoContato, f.ultimoContato].filter(Boolean).sort().pop() ?? null,
    };
    const mudou = JSON.stringify(nova) !== JSON.stringify({ ...FICHA_VAZIA, ...(atual ?? {}) });
    if (!mudou) continue;
    fichas[jid] = nova;
    ops.push({ op: 'contato.upsert', remoteJid: jid });
    r.fichas++;
  }
  await set(K.contatos, fichas);

  r.propostasIgnoradas = Array.isArray(dados.propostas) ? dados.propostas.length : 0;

  await enfileirarVarias(ops);
  return r;
}

/** Apaga uma proposta (aqui e, pela fila, o arquivo e a linha no servidor). */
export async function apagarProposta(id: string): Promise<void> {
  const mapa = await mapaPropostas();
  const p = mapa[id];
  if (!p) return;
  delete mapa[id];
  await set(K.propostas, mapa);
  await new Promise<void>((r) => chrome.storage.local.remove(chavePdf(id), () => r()));
  avisarPropostas();
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'proposta.apagar', id, arquivoPath: p.arquivoPath });
}

// ───────────────────── Troca de empresa: zera o sincronizado ──────────────
/**
 * Tudo que veio (ou iria) para o servidor da empresa ANTERIOR sai daqui:
 * pastas, vínculos, categorias, respostas, anotações, fichas, integrações e
 * propostas. Sem isso, a "adoção" subia o acervo de uma clínica para a outra
 * — foi assim que a BuildClinic amanheceu com as 23 pastas da MCA. O que é
 * só do aparelho (conversas capturadas, mídia recebida, preferências) fica.
 */
export async function esvaziarAcervoSincronizado(): Promise<void> {
  const propostas = await get<Record<string, PropostaSalva>>(K.propostas, {});
  const chaves = [
    K.tags, K.contactTags, K.categorias, K.respostas, K.notes, K.contatos, K.integracoes, K.propostas,
    ...Object.keys(propostas).map(chavePdf),
  ];
  await new Promise<void>((r) => chrome.storage.local.remove(chaves, () => r()));
}

// ───────────────────────── Apoio à sincronização ─────────────────────────

export async function salvarCategorias(cats: CategoriaDC[]): Promise<void> {
  await set(K.categorias, cats);
}
export async function salvarRespostas(resps: RespostaDC[]): Promise<void> {
  await set(K.respostas, resps);
}
export async function listarCategorias(): Promise<CategoriaDC[]> {
  return get<CategoriaDC[]>(K.categorias, []);
}
export async function listarRespostas(): Promise<RespostaDC[]> {
  return get<RespostaDC[]>(K.respostas, []);
}
export async function mapaNotas(): Promise<Record<string, NotaContato[]>> {
  return get<Record<string, NotaContato[]>>(K.notes, {});
}
export async function salvarMapaNotas(mapa: Record<string, NotaContato[]>): Promise<void> {
  await set(K.notes, mapa);
}

/** Troca ids locais de categorias/respostas pelos uuid do servidor. */
export async function remapearIds(
  catsDePara: Record<string, string>,
  respsDePara: Record<string, string>,
): Promise<void> {
  const [cats, resps] = await Promise.all([listarCategorias(), listarRespostas()]);
  await Promise.all([
    set(K.categorias, cats.map((c) => ({ ...c, id: catsDePara[c.id] ?? c.id }))),
    set(
      K.respostas,
      resps.map((r) => ({
        ...r,
        id: respsDePara[r.id] ?? r.id,
        categoriaId: r.categoriaId ? catsDePara[r.categoriaId] ?? r.categoriaId : null,
      })),
    ),
  ]);
}

/** Grava as pastas vindas do servidor (fonte da verdade quando há conta). */
export async function salvarTags(tags: TagOpt[]): Promise<void> {
  await set(K.tags, tags);
}

/** Substitui o mapa completo de vínculos conversa → pastas. */
export async function salvarMapaTagsContatos(mapa: Record<string, string[]>): Promise<void> {
  await set(K.contactTags, mapa);
}

/**
 * Troca os ids locais das pastas pelos ids do servidor (uuid), atualizando
 * também os vínculos e a etiqueta das respostas rápidas. Roda uma única vez,
 * na adoção do acervo local pela conta.
 */
export async function remapearTagIds(de_para: Record<string, string>): Promise<void> {
  const [tags, vinculos, respostas] = await Promise.all([
    get<TagOpt[]>(K.tags, []),
    get<Record<string, string[]>>(K.contactTags, {}),
    get<RespostaDC[]>(K.respostas, []),
  ]);
  const novo = (id: string) => de_para[id] ?? id;

  await Promise.all([
    set(K.tags, tags.map((t) => ({ ...t, id: novo(t.id) }))),
    set(
      K.contactTags,
      Object.fromEntries(
        Object.entries(vinculos).map(([chat, ids]) => [chat, [...new Set(ids.map(novo))]]),
      ),
    ),
    set(K.respostas, respostas.map((r) => (r.tagId ? { ...r, tagId: novo(r.tagId) } : r))),
  ]);
}

// ───────────────────────── Mensagens apagadas (anti-revoke) ─────────────────────────

export type MsgCapturada = {
  id: string;
  texto: string | null;
  tipo: string | null;
  autor: string | null;
  ts: number | null;
  deMim: boolean;
};
// O `id` da mensagem original vem junto: é ele que casa com o `data-id` da
// bolha no DOM (pelo hash), para mostrar o texto no lugar onde ela estava.
export type MsgApagada = Omit<MsgCapturada, 'id'> & { apagadaEm: number; id: string | null };

const MAX_CACHE_POR_CHAT = 200;
const MAX_APAGADAS_POR_CHAT = 100;

/** Guarda cada mensagem nova (texto/tipo) para poder recuperá-la se for apagada. */
export async function registrarMensagemCache(m: MsgCapturada & { chatId: string | null }): Promise<void> {
  if (!m.chatId || !m.id) return;
  const mapa = await get<Record<string, MsgCapturada[]>>(K.msgCache, {});
  const arr = mapa[m.chatId] ?? [];
  if (arr.some((x) => x.id === m.id)) return;
  arr.push({ id: m.id, texto: m.texto, tipo: m.tipo, autor: m.autor, ts: m.ts, deMim: m.deMim });
  mapa[m.chatId] = arr.slice(-MAX_CACHE_POR_CHAT);
  await set(K.msgCache, mapa);
}

/** Mensagem revogada: move do cache para a lista de apagadas da conversa. */
export async function registrarRevogada(m: {
  id: string | null;
  refId: string | null;
  chatId: string | null;
  autor: string | null;
}): Promise<void> {
  if (!m.chatId) return;
  const [cache, apag] = await Promise.all([
    get<Record<string, MsgCapturada[]>>(K.msgCache, {}),
    get<Record<string, MsgApagada[]>>(K.apagadas, {}),
  ]);
  const arr = cache[m.chatId] ?? [];
  const alvo = arr.find((x) => (m.refId && x.id === m.refId) || (m.id && x.id === m.id)) ?? null;
  const lista = apag[m.chatId] ?? [];
  lista.unshift({
    id: alvo?.id ?? m.refId ?? m.id ?? null,
    texto: alvo?.texto ?? null,
    tipo: alvo?.tipo ?? null,
    autor: m.autor ?? alvo?.autor ?? null,
    ts: alvo?.ts ?? null,
    deMim: alvo?.deMim ?? false,
    apagadaEm: Date.now(),
  });
  apag[m.chatId] = lista.slice(0, MAX_APAGADAS_POR_CHAT);
  await set(K.apagadas, apag);
}

export async function listarApagadas(chatId: string): Promise<MsgApagada[]> {
  const apag = await get<Record<string, MsgApagada[]>>(K.apagadas, {});
  return apag[chatId] ?? [];
}

// ───────────────────────── Mídia ─────────────────────────

type MediaSalva = { dataUrl: string; mime: string; nome: string };

export function arquivoParaDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

export async function salvarMedia(file: File): Promise<{ midiaPath: string; midiaMime: string; midiaNome: string }> {
  const dataUrl = await arquivoParaDataUrl(file);
  const id = uid('m');
  const media: MediaSalva = { dataUrl, mime: file.type || 'application/octet-stream', nome: file.name };
  await set(`media:${id}`, media);
  return { midiaPath: `media:${id}`, midiaMime: media.mime, midiaNome: media.nome };
}

/** Garante que o cabeçalho do data URL usa o mime informado (o Chrome serve
 *  .ogg como video/ogg, .bin como octet-stream etc., e isso confunde o WPP). */
function forcarMime(dataUrl: string, mime: string | null): string {
  if (!mime) return dataUrl;
  return dataUrl.replace(/^data:[^;,]*/, `data:${mime}`);
}

/** Resolve o midiaPath em uma dataURL pronta para envio. */
export async function obterMediaDataUrl(midiaPath: string, mime: string | null): Promise<string | null> {
  // Mídia no servidor: baixa uma vez por máquina e guarda em cache permanente.
  if (midiaPath.startsWith('storage:')) {
    const caminho = midiaPath.slice('storage:'.length);
    const chave = `midia_cache:${caminho}`;
    const cache = await get<MediaSalva | null>(chave, null);
    if (cache) return forcarMime(cache.dataUrl, mime ?? cache.mime);
    try {
      const { supabase } = await import('./auth');
      const sb = supabase();
      if (!sb) return null;
      const { data, error } = await sb.storage.from('midias').download(caminho);
      if (error || !data) {
        console.warn('[BuildChat] mídia não baixou:', caminho, error?.message);
        return null;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(data);
      });
      await set(chave, { dataUrl, mime: mime ?? data.type, nome: caminho.split('/').pop() ?? '' });
      return forcarMime(dataUrl, mime ?? data.type);
    } catch (e) {
      console.warn('[BuildChat] falha ao baixar mídia:', caminho, e);
      return null;
    }
  }
  if (midiaPath.startsWith('media:')) {
    const m = await get<MediaSalva | null>(midiaPath, null);
    return m ? forcarMime(m.dataUrl, mime ?? m.mime) : null;
  }
  // arquivo empacotado na extensão (seed)
  try {
    const res = await fetch(chrome.runtime.getURL(midiaPath));
    if (!res.ok) {
      console.warn('[BuildChat] mídia do seed não encontrada:', midiaPath, res.status);
      return null;
    }
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
    return forcarMime(dataUrl, mime);
  } catch (e) {
    console.warn('[BuildChat] falha ao ler mídia do seed:', midiaPath, e);
    return null;
  }
}

// ───────────────────────── Configurações ─────────────────────────

export async function getSettings(): Promise<Settings> {
  const s = await get<Partial<Settings>>(K.settings, {});
  return { ...DEFAULT_SETTINGS, ...s };
}
export async function saveSettings(s: Settings, sincronizar = true): Promise<void> {
  await set(K.settings, s);
  if (sincronizar) {
    const { enfileirar } = await import('./sync');
    await enfileirar({ op: 'config.upsert' });
  }
}

// ───────────────────────── Seed (importa dados do BuildChat v1) ─────────────────────────

type SeedStep = {
  type: 'text' | 'image' | 'audio' | 'video' | 'document' | 'tag';
  text?: string;
  file?: string; // "media/xxx.ogg"
  mime?: string;
  name?: string;
  delay?: number;
  labelId?: string; // "lb_092e258f"
};
type SeedQuickReply = {
  id: string;
  shortcut: string;
  title: string;
  category?: string;
  message?: string;
  steps?: SeedStep[];
  uses?: number;
};
type SeedLabel = { id: string; name: string; color: string };
type Seed = {
  bc_quick_replies?: SeedQuickReply[];
  bc_labels?: SeedLabel[];
  bc_contact_labels?: Record<string, string[]>;
};

const SEED_VERSION = 1;

export async function autoSeed(): Promise<boolean> {
  const feito = await get<number>(K.seeded, 0);
  if (feito >= SEED_VERSION) return false;
  try {
    const res = await fetch(chrome.runtime.getURL('seed/dentalchat.json'));
    const seed = (await res.json()) as Seed;
    await importarSeed(seed);
    await set(K.seeded, SEED_VERSION);
    return true;
  } catch (e) {
    console.warn('[BuildChat] autoSeed falhou:', e);
    return false;
  }
}

export async function importarSeed(seed: Seed): Promise<void> {
  // Etiquetas
  const tags: TagOpt[] = (seed.bc_labels ?? []).map((l) => ({ id: l.id, nome: l.name, cor: l.color }));
  const tagPorId = new Map(tags.map((t) => [t.id, t]));

  // Categorias a partir dos nomes usados nas respostas
  const nomesCat = [...new Set((seed.bc_quick_replies ?? []).map((q) => (q.category ?? '').trim()).filter(Boolean))];
  const categorias: CategoriaDC[] = nomesCat.map((nome, i) => ({
    id: `cat_seed_${i}`,
    nome,
    cor: CORES_CATEGORIA[i % CORES_CATEGORIA.length],
    ordem: i,
    padrao: false,
  }));
  const catPorNome = new Map(categorias.map((c) => [c.nome, c.id]));

  const tipoDoStep = (t: SeedStep['type']): TipoResposta =>
    t === 'image' ? 'imagem' : t === 'document' ? 'documento' : t === 'text' ? 'texto' : (t as TipoResposta);

  const respostas: RespostaDC[] = (seed.bc_quick_replies ?? []).map((q, i) => {
    const steps = q.steps?.length ? q.steps : [{ type: 'text' as const, text: q.message ?? '', delay: 0 }];
    const primeiraTag = steps.find((s) => s.type === 'tag' && s.labelId);
    const tag = primeiraTag?.labelId ? tagPorId.get(primeiraTag.labelId) ?? null : null;
    const acoes = steps
      .filter((s) => s.type !== 'tag')
      .map((s) => ({
        tipo: tipoDoStep(s.type),
        texto: s.text ?? '',
        midiaPath: s.file ? `seed/${s.file}` : null,
        midiaMime: s.mime ?? null,
        midiaNome: s.name || (s.file ? s.file.split('/').pop()! : null),
        delaySegundos: s.delay ?? 0,
      }));
    return {
      id: q.id,
      categoriaId: q.category ? catPorNome.get(q.category.trim()) ?? null : null,
      titulo: q.title || q.shortcut,
      atalho: q.shortcut ?? '',
      usos: q.uses ?? 0,
      ordem: i,
      padrao: false,
      tagId: tag?.id ?? null,
      tagNome: tag?.nome ?? null,
      tagCor: tag?.cor ?? null,
      acoes,
    };
  });

  await Promise.all([
    set(K.categorias, categorias),
    set(K.respostas, respostas),
    set(K.tags, tags),
    set(K.contactTags, seed.bc_contact_labels ?? {}),
  ]);
}

// ───────────────────────── Agenda ─────────────────────────
// Compromissos da clínica inteira (a agenda é compartilhada). Offline-first
// como o resto: grava aqui, enfileira, e o sync leva/traz.

export async function listarAgenda(): Promise<Agendamento[]> {
  const lista = await get<Agendamento[]>(K.agenda, []);
  return [...lista].sort((a, b) => a.inicio.localeCompare(b.inicio));
}

/** Compromissos de um contato (os que ainda valem primeiro). */
export async function agendaDoContato(remoteJid: string): Promise<Agendamento[]> {
  return (await listarAgenda()).filter((a) => a.remoteJid === remoteJid);
}

export async function salvarAgendamento(
  dados: Omit<Agendamento, 'id' | 'autorId' | 'autorNome'> & { id?: string },
): Promise<Agendamento> {
  const lista = await get<Agendamento[]>(K.agenda, []);
  const perfil = perfilAtual.get();
  const existente = dados.id ? lista.find((a) => a.id === dados.id) : undefined;
  const item: Agendamento = {
    ...dados,
    id: dados.id ?? crypto.randomUUID(),
    autorId: existente?.autorId ?? perfil?.id ?? null,
    autorNome: existente?.autorNome ?? perfil?.nome ?? null,
    responsavelId: dados.responsavelId ?? existente?.responsavelId ?? perfil?.id ?? null,
  };
  await set(K.agenda, [...lista.filter((a) => a.id !== item.id), item]);
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'agenda.upsert', id: item.id });
  return item;
}

/** Quem pode mexer: quem criou, quem responde pelo compromisso e o admin. */
export function podeMexerNoAgendamento(a: Agendamento): boolean {
  const p = perfilAtual.get();
  if (!p) return true; // modo local
  return !a.autorId || a.autorId === p.id || a.responsavelId === p.id || p.papel === 'admin';
}

export async function removerAgendamento(id: string): Promise<void> {
  const lista = await get<Agendamento[]>(K.agenda, []);
  await set(K.agenda, lista.filter((a) => a.id !== id));
  const { enfileirar } = await import('./sync');
  await enfileirar({ op: 'agenda.delete', id });
}

/** Usado pelo sync ao descer a agenda da empresa. */
export async function salvarAgendaLocal(lista: Agendamento[]): Promise<void> {
  await set(K.agenda, lista);
}
