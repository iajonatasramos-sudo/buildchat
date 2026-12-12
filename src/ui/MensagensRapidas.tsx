// Porte do painel de Mensagens Rápidas do Saleschat (BuildClinic
// src/app/(app)/dental-chat/mensagens-rapidas.tsx) para a extensão:
// mesmas classes/visual, dados locais (chrome.storage) no lugar das server actions.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { interesseDoFormulario } from '@/lib/sales';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  FolderInput,
  FolderMinus,
  Film,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  NotebookPen,
  Paperclip,
  Pencil,
  Phone,
  Plus,
  Search,
  Send,
  Shapes,
  Smartphone,
  Sparkles,
  Tag,
  CalendarDays,
  Trash2,
  User,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { ClienteDoGrupo } from './ClienteDoGrupo';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cn, formatarDataHora, formatarTelefone } from '@/lib/utils';
import { toast } from './toast';
import { AutomacoesView } from './Automacoes';
import * as db from '@/lib/db';
import { enviarArquivo, getInfoConta } from '@/lib/wa';
import { abaGaveta, modalProposta, pedirContaWhatsapp, perfilAtual, propostasMudaram } from '@/lib/store';
import { TIPOS, brl, nomeDoArquivoDaProposta } from '@/lib/propostas';
import { temRecurso } from '@/lib/marca';
import { meusRecursos, type ChaveRecurso } from '@/lib/acessos';
import type { Agendamento, PropostaSalva } from '@/lib/types';
import { minhasEquipes } from '@/lib/sync';
import { carregarPerfil, supabase } from '@/lib/auth';
import { EditorAgendamento } from './Agenda';
import {
  CORES_CATEGORIA,
  TIPOS_RESPOSTA,
  TIPOS_MIDIA,
  TODAS_AS_PASTAS,
  ehAcaoDePasta,
  VARIAVEIS_DISPONIVEIS,
  type AcaoDC,
  type CategoriaDC,
  type ContatoAtivo,
  type CorCategoria,
  type FichaContato,
  type MensagensRapidasData,
  type NotaContato,
  type RespostaDC,
  type TagOpt,
  type TipoResposta,
} from '@/lib/types';

const TIPO_ICON: Record<TipoResposta, typeof FileText> = {
  texto: FileText,
  imagem: ImageIcon,
  audio: Mic,
  video: Film,
  documento: FileText,
  pasta_add: FolderInput,
  pasta_del: FolderMinus,
};
const TIPO_LABEL: Record<TipoResposta, string> = {
  texto: 'Texto',
  imagem: 'Imagem',
  audio: 'Áudio',
  video: 'Vídeo',
  documento: 'Documento',
  pasta_add: 'Colocar na pasta',
  pasta_del: 'Tirar da pasta',
};
// Cor da categoria: hex livre. Mapeia os nomes antigos pra hex.
function corHex(cor: string): string {
  const legado: Record<string, string> = { verde: '#22c55e', rosa: '#ec4899', azul: '#6366f1' };
  return legado[cor] ?? cor;
}

type Filtro = 'tudo' | 'por-tipo' | 'sem-categoria' | 'mais-usadas';
// Rótulos curtos: o painel é estreito e o controle não pode cortar texto.
const FILTROS: [Filtro, string][] = [
  ['tudo', 'Tudo'],
  ['por-tipo', 'Tipo'],
  ['sem-categoria', 'Avulsas'],
  ['mais-usadas', 'Usadas'],
];
type Grupo = { chave: string; nome: string; cor: CorCategoria; padrao: boolean; itens: RespostaDC[] };

function tipoPrincipal(r: RespostaDC): TipoResposta {
  return r.acoes[0]?.tipo ?? 'texto';
}


function cmpOrdem(a: { ordem: number }, b: { ordem: number }) {
  return a.ordem - b.ordem;
}

export function MensagensRapidasPanel({
  onExecutar,
  onFechar,
  contato,
  viewInicial = 'rapidas',
}: {
  onExecutar: (resposta: RespostaDC) => void;
  onFechar?: () => void;
  /** Conversa aberta no WhatsApp — alimenta a guia "Contato". */
  contato: ContatoAtivo | null;
  viewInicial?: 'rapidas' | 'cliente' | 'automacoes';
}) {
  // A guia vive no store: a barra lateral abre a gaveta já na guia certa e a
  // faixa de abas aqui dentro continua funcionando.
  const [view, setViewLocal] = useState<'rapidas' | 'cliente' | 'automacoes'>(abaGaveta.get() ?? viewInicial);
  const setView = (v: 'rapidas' | 'cliente' | 'automacoes') => abaGaveta.set(v);
  useEffect(() => abaGaveta.subscribe(setViewLocal), []);
  useEffect(() => {
    let primeiro = true;
    return pedirContaWhatsapp.subscribe(() => {
      if (primeiro) { primeiro = false; return; } // valor atual na inscrição
      setDlgConta(true);
    });
  }, []);
  const [data, setData] = useState<MensagensRapidasData | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('tudo');
  // Categorias começam FECHADAS; só abrem ao clicar (rastreia as abertas).
  const [abertas, setAbertas] = useState<Set<string>>(new Set());

  const [dlgResposta, setDlgResposta] = useState<RespostaDC | 'nova' | null>(null);
  const [dlgCategoria, setDlgCategoria] = useState<CategoriaDC | 'nova' | null>(null);
  const [dlgConta, setDlgConta] = useState(false);

  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const carregar = useCallback(async () => {
    const [dados, equipes, perfil] = await Promise.all([
      db.carregarMensagensRapidas(),
      minhasEquipes(),
      carregarPerfil(),
    ]);
    // Mensagem da empresa restrita a equipes/pessoas só aparece para quem é
    // destino. O admin vê tudo no painel, mas aqui recebe apenas o que é dele.
    const paraMim = (r: RespostaDC) => {
      // Minhas mensagens (pessoais) aparecem sempre — inclusive as ainda não
      // sincronizadas, que nem têm os campos de visibilidade.
      if (!r.padrao) return true;
      // Quem publicou (o admin) fica liberado automaticamente: foi ele quem criou.
      if (perfil?.papel === 'admin') return true;
      if (r.visivelTodos) return true;
      const eq = r.visivelEquipes ?? [];
      const us = r.visivelUsuarios ?? [];
      if (perfil && us.includes(perfil.id)) return true;
      return eq.some((id) => equipes.includes(id));
    };
    setData({ ...dados, respostas: dados.respostas.filter(paraMim) });
    setCarregando(false);
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  function toggle(chave: string) {
    setAbertas((prev) => {
      const n = new Set(prev);
      if (n.has(chave)) n.delete(chave);
      else n.add(chave);
      return n;
    });
  }

  const grupos = useMemo<Grupo[]>(() => {
    if (!data) return [];
    const q = busca.trim().toLowerCase();
    const filtrar = (r: RespostaDC) =>
      !q ||
      r.titulo.toLowerCase().includes(q) ||
      r.atalho.toLowerCase().includes(q) ||
      r.acoes.some((a) => a.texto.toLowerCase().includes(q));
    const resps = data.respostas.filter(filtrar);

    const ordenarItens = (arr: RespostaDC[]) => [...arr].sort(cmpOrdem);

    if (filtro === 'mais-usadas') {
      const top = [...resps].sort((a, b) => b.usos - a.usos).slice(0, 10);
      return [{ chave: 'mais', nome: 'MAIS USADAS', cor: 'rosa', padrao: false, itens: top }];
    }
    if (filtro === 'sem-categoria') {
      return [{ chave: 'sem', nome: 'SEM CATEGORIA', cor: 'azul', padrao: false, itens: ordenarItens(resps.filter((r) => !r.categoriaId)) }];
    }
    if (filtro === 'por-tipo') {
      return TIPOS_RESPOSTA.map((t) => ({
        chave: `tipo-${t}`,
        nome: TIPO_LABEL[t].toUpperCase(),
        cor: 'verde' as CorCategoria,
        padrao: false,
        itens: ordenarItens(resps.filter((r) => tipoPrincipal(r) === t)),
      })).filter((g) => g.itens.length > 0);
    }
    const out: Grupo[] = [...data.categorias].sort(cmpOrdem).map((c) => ({
      chave: c.id,
      nome: c.nome.toUpperCase(),
      cor: c.cor,
      padrao: c.padrao,
      itens: ordenarItens(resps.filter((r) => r.categoriaId === c.id)),
    }));
    // Sem categoria — inclusive a mensagem cuja categoria não chegou aqui (era
    // pessoal de outro, por exemplo): antes ela não caía em grupo nenhum e sumia.
    const conhecidas = new Set(data.categorias.map((c) => c.id));
    const semCat = resps.filter((r) => !r.categoriaId || !conhecidas.has(r.categoriaId));
    if (semCat.length > 0) out.push({ chave: 'sem', nome: 'SEM CATEGORIA', cor: 'azul', padrao: false, itens: ordenarItens(semCat) });
    return out.filter((g) => g.itens.length > 0);
  }, [data, busca, filtro]);

  const dragAtivo = filtro === 'tudo' && !busca.trim();

  // Reordena categorias (apenas as reais, não a pseudo "sem categoria").
  async function onDragCategorias(e: DragEndEvent) {
    if (!data || !e.over || e.active.id === e.over.id) return;
    const reais = [...data.categorias].sort(cmpOrdem);
    const ids = reais.map((c) => c.id);
    const from = ids.indexOf(String(e.active.id));
    const to = ids.indexOf(String(e.over.id));
    if (from < 0 || to < 0) return;
    const nova = arrayMove(reais, from, to);
    setData((d) => (d ? { ...d, categorias: nova.map((c, i) => ({ ...c, ordem: i })) } : d));
    await db.reordenarCategorias(nova.map((c) => c.id));
  }

  // Reordena respostas dentro de uma categoria.
  async function onDragRespostas(categoriaChave: string, e: DragEndEvent) {
    if (!data || !e.over || e.active.id === e.over.id) return;
    const doGrupo = data.respostas
      .filter((r) => (categoriaChave === 'sem' ? !r.categoriaId : r.categoriaId === categoriaChave))
      .sort(cmpOrdem);
    const ids = doGrupo.map((r) => r.id);
    const from = ids.indexOf(String(e.active.id));
    const to = ids.indexOf(String(e.over.id));
    if (from < 0 || to < 0) return;
    const nova = arrayMove(doGrupo, from, to);
    const novaOrdem = new Map(nova.map((r, i) => [r.id, i]));
    setData((d) =>
      d
        ? { ...d, respostas: d.respostas.map((r) => (novaOrdem.has(r.id) ? { ...r, ordem: novaOrdem.get(r.id)! } : r)) }
        : d,
    );
    await db.reordenarRespostas(nova.map((r) => r.id));
  }

  function usar(item: RespostaDC) {
    onExecutar(item);
    setData((d) =>
      d ? { ...d, respostas: d.respostas.map((r) => (r.id === item.id ? { ...r, usos: r.usos + 1 } : r)) } : d,
    );
  }

  return (
    <div className="flex h-full w-[266px] flex-shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-3 py-2.5">
        <div className="bc-seg flex-shrink-0">
          <button type="button" data-ativo={view === 'cliente' ? 1 : 0} onClick={() => setView('cliente')} title="Dados do contato">
            <User size={14} />
          </button>
          <button type="button" data-ativo={view === 'rapidas' ? 1 : 0} onClick={() => setView('rapidas')} title="Mensagens rápidas">
            <Zap size={14} />
          </button>
          {temRecurso('automacoes') && (
            <button type="button" data-ativo={view === 'automacoes' ? 1 : 0} onClick={() => setView('automacoes')} title="Automações">
              <Bot size={14} />
            </button>
          )}
          <button type="button" data-ativo={0} onClick={() => setDlgConta(true)} title="Conta de WhatsApp em uso">
            <Smartphone size={14} />
          </button>
        </div>
        <div className="ml-auto min-w-0 truncate text-[12px] font-bold tracking-tight">
          {view === 'cliente' ? 'Contato' : view === 'automacoes' ? 'Automações' : 'Mensagens'}
        </div>
        {onFechar && (
          <button
            type="button"
            onClick={onFechar}
            className="grid h-8 w-8 place-items-center rounded-md text-muted transition hover:bg-surface"
            title="Fechar"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {view === 'cliente' && (
        <ContatoGuia contato={contato} tags={data?.tags ?? []} onTagsMudaram={carregar} />
      )}

      {view === 'automacoes' && temRecurso('automacoes') && <AutomacoesView />}

      {view === 'rapidas' && (
        <>
          <div className="flex items-center gap-2 px-3 pb-2 pt-3">
            <div className="relative flex-1">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Pesquisar resposta rápida"
                className="h-9 w-full rounded-md border border-border bg-surface-2 pl-8 pr-2 text-[13px] outline-none transition focus:border-brand focus:bg-surface focus:ring-2 focus:ring-brand/20"
              />
            </div>
            <button
              type="button"
              onClick={() => setDlgResposta('nova')}
              className="bc-elev grid h-9 w-9 flex-shrink-0 place-items-center rounded-md bg-brand text-white transition hover:brightness-110"
              title="Nova resposta rápida"
            >
              <Plus size={16} />
            </button>
          </div>

          <div className="px-3 pb-2.5">
            <div className="bc-seg w-full">
              {FILTROS.map(([valor, rotulo]) => (
                <button
                  key={valor}
                  type="button"
                  data-ativo={filtro === valor ? 1 : 0}
                  onClick={() => setFiltro(valor)}
                  className="flex-1"
                >
                  {rotulo}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 pb-4">
            {carregando ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-muted">
                <Loader2 size={14} className="animate-spin" /> Carregando…
              </div>
            ) : grupos.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-[12px] text-muted">Nenhuma resposta rápida ainda.</p>
                <button
                  type="button"
                  onClick={() => setDlgResposta('nova')}
                  className="mt-2 text-[12px] font-semibold text-brand hover:underline"
                >
                  Criar a primeira
                </button>
              </div>
            ) : (
              <DndContext
                sensors={sensores}
                collisionDetection={closestCenter}
                onDragEnd={dragAtivo ? onDragCategorias : undefined}
              >
                <SortableContext items={grupos.map((g) => g.chave)} strategy={verticalListSortingStrategy}>
                  {grupos.map((g) => {
                    const cat = data?.categorias.find((c) => c.id === g.chave) ?? null;
                    const ehCategoriaReal = !!cat;
                    return (
                      <GrupoCard
                        key={g.chave}
                        g={g}
                        aberta={abertas.has(g.chave)}
                        onToggle={() => toggle(g.chave)}
                        dragCategoria={dragAtivo && ehCategoriaReal}
                        dragRespostas={dragAtivo}
                        sensores={sensores}
                        onEditarCat={cat ? () => setDlgCategoria(cat) : null}
                        onUsar={usar}
                        onEditarResp={(item) => setDlgResposta(item)}
                        onDragRespostas={(e) => onDragRespostas(g.chave, e)}
                      />
                    );
                  })}
                </SortableContext>
              </DndContext>
            )}
          </div>
        </>
      )}

      {dlgResposta && data && (
        <RespostaDialog
          resposta={dlgResposta === 'nova' ? null : dlgResposta}
          categorias={data.categorias}
          tags={data.tags}
          onCriarCategoria={() => setDlgCategoria('nova')}
          onClose={() => setDlgResposta(null)}
          onSalvo={() => {
            setDlgResposta(null);
            carregar();
          }}
          onEnviar={onExecutar}
        />
      )}
      {dlgCategoria && (
        <CategoriaDialog
          categoria={dlgCategoria === 'nova' ? null : dlgCategoria}
          onClose={() => setDlgCategoria(null)}
          onSalvo={() => {
            setDlgCategoria(null);
            carregar();
          }}
        />
      )}
      {dlgConta && <ContaWhatsappModal onClose={() => setDlgConta(false)} />}
    </div>
  );
}

function ContaWhatsappModal({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<{ numero: string | null; nome: string | null; conectado: boolean } | null>(null);

  useEffect(() => {
    getInfoConta().then(setInfo);
  }, []);

  return (
    <Modal titulo="Conta de WhatsApp" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">Número em uso</span>
          {info ? (
            <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-2 p-3">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-brand/10 text-brand">
                <Smartphone size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-bold">{info.numero ?? '—'}</div>
                <div className="truncate text-[11px] text-muted">{info.nome ?? 'WhatsApp Web'}</div>
              </div>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold',
                  info.conectado ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger',
                )}
              >
                {info.conectado ? <Wifi size={11} /> : <WifiOff size={11} />}
                {info.conectado ? 'Conectado' : 'Desconectado'}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 py-4 text-[12px] text-muted">
              <Loader2 size={14} className="animate-spin" /> Carregando…
            </div>
          )}
        </div>
        <p className="text-[11px] text-muted">
          A extensão usa a conta conectada neste WhatsApp Web.
        </p>
      </div>
    </Modal>
  );
}

function GrupoCard({
  g,
  aberta,
  onToggle,
  dragCategoria,
  dragRespostas,
  sensores,
  onEditarCat,
  onUsar,
  onEditarResp,
  onDragRespostas,
}: {
  g: Grupo;
  aberta: boolean;
  onToggle: () => void;
  dragCategoria: boolean;
  dragRespostas: boolean;
  sensores: ReturnType<typeof useSensors>;
  onEditarCat: (() => void) | null;
  onUsar: (r: RespostaDC) => void;
  onEditarResp: (r: RespostaDC) => void;
  onDragRespostas: (e: DragEndEvent) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: g.chave,
    disabled: !dragCategoria,
  });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 };
  return (
    <div
      ref={setNodeRef}
      style={{ ...style, ['--cat' as string]: corHex(g.cor) } as React.CSSProperties}
      className="bc-cat-box bc-elev-hover overflow-hidden rounded-lg border"
    >
      {/* Cabeçalho + itens dentro de uma caixa translúcida na cor da categoria
          (padrão Dental Chat); o texto acompanha o tema (branco no escuro). */}
      <div className="bc-cat-head flex items-center gap-2 px-3 py-2 text-text">
        {dragCategoria && (
          <button
            type="button"
            {...attributes}
            {...listeners}
            className="cursor-grab touch-none opacity-60 hover:opacity-100 active:cursor-grabbing"
            title="Arrastar categoria"
          >
            <GripVertical size={14} />
          </button>
        )}
        <button type="button" onClick={onToggle} className="flex flex-1 items-center gap-2 text-left">
          <Shapes size={14} style={{ color: 'var(--cat)' }} />
          <span className="min-w-0 flex-1 truncate text-[11.5px] font-bold tracking-tight">{g.nome}</span>
          <span
            className="grid h-[18px] min-w-[18px] place-items-center rounded-md px-1 text-[10.5px] font-bold text-white"
            style={{ background: corHex(g.cor) }}
          >
            {g.itens.length}
          </span>
        </button>
        {onEditarCat && (
          <button type="button" onClick={onEditarCat} title="Editar categoria" className="opacity-70 hover:opacity-100">
            <Pencil size={13} />
          </button>
        )}
        <button type="button" onClick={onToggle}>
          <ChevronDown size={15} className={cn('transition', !aberta && '-rotate-90')} />
        </button>
      </div>
      {aberta && (
        <DndContext
          sensors={sensores}
          collisionDetection={closestCenter}
          onDragEnd={dragRespostas ? onDragRespostas : undefined}
        >
          <SortableContext items={g.itens.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            <div>
              {g.itens.map((item) => (
                <ItemResposta
                  key={item.id}
                  item={item}
                  arrastavel={dragRespostas}
                  onUsar={onUsar}
                  onEditar={() => onEditarResp(item)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

function ItemResposta({
  item,
  arrastavel,
  onUsar,
  onEditar,
}: {
  item: RespostaDC;
  arrastavel: boolean;
  onUsar: (r: RespostaDC) => void;
  onEditar: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !arrastavel,
  });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 };
  const multi = item.acoes.length > 1;
  const Icon = multi ? Layers : TIPO_ICON[tipoPrincipal(item)] ?? FileText;
  return (
    <div ref={setNodeRef} style={style} className="bc-cat-item group flex items-center gap-1.5 px-3 py-2.5 transition">
      {arrastavel && (
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab touch-none text-muted opacity-50 hover:opacity-100 active:cursor-grabbing"
          title="Arrastar"
        >
          <GripVertical size={13} />
        </button>
      )}
      <span
        className="bc-cat-chip grid h-7 w-7 flex-shrink-0 place-items-center rounded-md"
        title={multi ? `${item.acoes.length} ações` : TIPO_LABEL[tipoPrincipal(item)]}
      >
        <Icon size={14} />
      </span>
      <button
        type="button"
        onClick={() => onUsar(item)}
        className="min-w-0 flex-1 truncate text-left text-[13px] font-medium text-text"
      >
        {item.titulo}
        {multi && <span className="ml-1 text-[10px] font-normal text-muted">· {item.acoes.length} ações</span>}
        {item.usos > 0 && <span className="ml-1.5 text-[10px] font-normal text-muted">· {item.usos}</span>}
        {item.tagNome && (
          <span className="ml-1.5 inline-flex items-center gap-1 align-middle text-[10px]" style={{ color: item.tagCor ?? undefined }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: item.tagCor ?? undefined }} />
            {item.tagNome}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onEditar}
        className="grid h-7 w-7 place-items-center rounded-md text-muted transition hover:bg-surface-2"
        title="Editar"
      >
        <Pencil size={14} />
      </button>
      <button
        type="button"
        onClick={() => onUsar(item)}
        className="grid h-7 w-7 place-items-center rounded-md text-brand transition hover:bg-brand hover:text-white"
        title="Enviar para a conversa"
      >
        <Send size={15} />
      </button>
    </div>
  );
}

// ───────────────────────── Diálogos ─────────────────────────

function Modal({ titulo, onClose, children }: { titulo: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-text/40 p-4">
      <div
        className="bc-anim-pop flex max-h-[72vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-3">
          <h3 className="text-[14px] font-bold">{titulo}</h3>
          <button type="button" onClick={onClose} className="flex-shrink-0 rounded-md border border-border-strong px-2.5 py-1 text-[12px] font-semibold text-text-2 transition hover:bg-surface-2">Fechar</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

type AcaoForm = AcaoDC & { enviando?: boolean };

function RespostaDialog({
  resposta,
  categorias,
  tags,
  onCriarCategoria,
  onClose,
  onSalvo,
  onEnviar,
}: {
  resposta: RespostaDC | null;
  categorias: CategoriaDC[];
  tags: TagOpt[];
  onCriarCategoria: () => void;
  onClose: () => void;
  onSalvo: () => void;
  onEnviar: (resposta: RespostaDC) => void;
}) {
  const [titulo, setTitulo] = useState(resposta?.titulo ?? '');
  const [atalho, setAtalho] = useState(resposta?.atalho ?? '');
  const [categoriaId, setCategoriaId] = useState<string>(resposta?.categoriaId ?? '');
  const [tagId, setTagId] = useState<string>(resposta?.tagId ?? '');
  const [acoes, setAcoes] = useState<AcaoForm[]>(
    resposta?.acoes.length
      ? resposta.acoes.map((a) => ({ ...a }))
      : [{ tipo: 'texto', texto: '', midiaPath: null, midiaMime: null, midiaNome: null, delaySegundos: 0 }],
  );
  const [salvando, setSalvando] = useState(false);

  // "Quem vê": só o admin publica para a empresa. Nada marcado = mensagem pessoal.
  const [ehAdmin, setEhAdmin] = useState(false);
  const [equipesOpts, setEquipesOpts] = useState<{ id: string; nome: string }[]>([]);
  const [usuariosOpts, setUsuariosOpts] = useState<{ id: string; nome: string }[]>([]);
  const [visTodos, setVisTodos] = useState(resposta?.visivelTodos ?? false);
  const [visEquipes, setVisEquipes] = useState<string[]>(resposta?.visivelEquipes ?? []);
  const [visUsuarios, setVisUsuarios] = useState<string[]>(resposta?.visivelUsuarios ?? []);
  useEffect(() => {
    let vivo = true;
    carregarPerfil().then(async (perfil) => {
      if (!vivo || perfil?.papel !== 'admin') return;
      setEhAdmin(true);
      const sb = supabase();
      if (!sb) return;
      const [eq, us] = await Promise.all([
        sb.from('equipes').select('id, nome').is('deleted_at', null).order('nome'),
        sb.from('usuarios').select('id, nome').eq('ativo', true).order('nome'),
      ]);
      if (!vivo) return;
      setEquipesOpts((eq.data as { id: string; nome: string }[]) ?? []);
      setUsuariosOpts((us.data as { id: string; nome: string }[]) ?? []);
    });
    return () => {
      vivo = false;
    };
  }, []);
  const publicada = ehAdmin && (visTodos || visEquipes.length > 0 || visUsuarios.length > 0);
  const alternarId = (lista: string[], id: string) => (lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id]);

  function patch(i: number, p: Partial<AcaoForm>) {
    setAcoes((arr) => arr.map((a, idx) => (idx === i ? { ...a, ...p } : a)));
  }
  function addAcao() {
    setAcoes((arr) => [...arr, { tipo: 'texto', texto: '', midiaPath: null, midiaMime: null, midiaNome: null, delaySegundos: 0 }]);
  }
  function removerAcao(i: number) {
    setAcoes((arr) => arr.filter((_, idx) => idx !== i));
  }
  function mover(i: number, dir: -1 | 1) {
    setAcoes((arr) => {
      const j = i + dir;
      if (j < 0 || j >= arr.length) return arr;
      const n = [...arr];
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });
  }

  function montarPayload() {
    return {
      categoriaId: categoriaId || null,
      titulo,
      atalho: atalho.trim() || titulo.toLowerCase().replace(/\s+/g, '-').slice(0, 30),
      tagId: tagId || null,
      padrao: publicada,
      visivelTodos: publicada && visTodos,
      visivelEquipes: publicada && !visTodos ? visEquipes : [],
      visivelUsuarios: publicada && !visTodos ? visUsuarios : [],
      acoes: acoes.map((a) => ({
        tipo: a.tipo,
        texto: a.texto,
        midiaPath: a.midiaPath,
        midiaMime: a.midiaMime,
        midiaNome: a.midiaNome,
        delaySegundos: a.delaySegundos,
      })),
    };
  }

  async function salvar() {
    setSalvando(true);
    const payload = montarPayload();
    if (resposta) await db.editarResposta(resposta.id, payload);
    else await db.criarResposta(payload);
    setSalvando(false);
    toast.success(resposta ? 'Resposta atualizada.' : 'Resposta criada.');
    onSalvo();
  }

  function enviarEdicao() {
    const tag = tags.find((t) => t.id === tagId) ?? null;
    const payload = montarPayload();
    onEnviar({
      id: resposta?.id ?? '',
      categoriaId: payload.categoriaId,
      titulo: titulo || 'Mensagem',
      atalho: payload.atalho,
      usos: resposta?.usos ?? 0,
      ordem: resposta?.ordem ?? 0,
      padrao: resposta?.padrao ?? false,
      tagId: tagId || null,
      tagNome: tag?.nome ?? null,
      tagCor: tag?.cor ?? null,
      acoes: payload.acoes,
    });
    onClose();
  }

  async function excluir() {
    if (!resposta) return;
    setSalvando(true);
    await db.removerResposta(resposta.id);
    setSalvando(false);
    toast.success('Resposta removida.');
    onSalvo();
  }

  return (
    <Modal titulo={resposta ? 'Editar resposta' : 'Nova resposta rápida'} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Campo label="Título">
            <input value={titulo} onChange={(e) => setTitulo(e.target.value)} className={inputCls} placeholder="Ex.: Saudação MCA" />
          </Campo>
          <Campo label='Atalho (após "/")'>
            <input value={atalho} onChange={(e) => setAtalho(e.target.value)} className={inputCls} placeholder="Ex.: saudacao" />
          </Campo>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Campo label="Categoria">
            <select
              value={categoriaId}
              onChange={(e) => {
                if (e.target.value === '__nova__') onCriarCategoria();
                else setCategoriaId(e.target.value);
              }}
              className={inputCls}
            >
              <option value="">Sem categoria</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>{c.nome}</option>
              ))}
              <option value="__nova__">+ Nova categoria…</option>
            </select>
          </Campo>
          <Campo label="Etiqueta (ao usar)">
            <select value={tagId} onChange={(e) => setTagId(e.target.value)} className={inputCls} title="Etiqueta aplicada ao contato ao enviar">
              <option value="">Nenhuma</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>{t.nome}</option>
              ))}
            </select>
          </Campo>
        </div>

        {ehAdmin && (
          <div className="rounded-lg border border-border bg-surface-2 p-3">
            <div className="text-[10.5px] font-bold uppercase tracking-wide text-muted">Quem vê esta mensagem</div>
            <p className="mb-2 text-[11px] text-muted">
              {publicada ? 'Mensagem da clínica: aparece para quem estiver marcado.' : 'Nada marcado: fica só com você (pessoal).'}
            </p>
            <button
              type="button"
              onClick={() => setVisTodos((v) => !v)}
              className={cn(
                'mb-2 w-full rounded-md border px-3 py-1.5 text-[12px] font-semibold transition',
                visTodos ? 'border-brand bg-brand text-white' : 'border-border-strong bg-surface hover:border-brand',
              )}
            >
              Todos da clínica
            </button>
            {!visTodos && (
              <>
                <div className="mb-1 text-[11px] font-semibold">Departamentos</div>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {equipesOpts.length === 0 && <span className="text-[11px] text-muted">Nenhum departamento.</span>}
                  {equipesOpts.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => setVisEquipes((l) => alternarId(l, e.id))}
                      className={cn('rounded-md border px-2 py-0.5 text-[11.5px] font-semibold', visEquipes.includes(e.id) ? 'border-success bg-success text-white' : 'border-border-strong bg-surface')}
                    >
                      {e.nome}
                    </button>
                  ))}
                </div>
                <div className="mb-1 text-[11px] font-semibold">Pessoas</div>
                <div className="flex flex-wrap gap-1.5">
                  {usuariosOpts.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setVisUsuarios((l) => alternarId(l, u.id))}
                      className={cn('rounded-md border px-2 py-0.5 text-[11.5px] font-semibold', visUsuarios.includes(u.id) ? 'border-brand bg-brand text-white' : 'border-border-strong bg-surface')}
                    >
                      {u.nome}
                    </button>
                  ))}
                </div>
              </>
            )}
            {publicada && (
              <button type="button" onClick={() => { setVisTodos(false); setVisEquipes([]); setVisUsuarios([]); }} className="mt-2 text-[11px] text-muted hover:text-text">
                Limpar seleção
              </button>
            )}
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Ações (sequência)</span>
            <button type="button" onClick={addAcao} className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand hover:underline">
              <Plus size={13} /> Adicionar ação
            </button>
          </div>
          {acoes.map((a, i) => (
            <AcaoEditor
              key={i}
              acao={a}
              indice={i}
              total={acoes.length}
              tags={tags}
              onChange={(p) => patch(i, p)}
              onRemover={() => removerAcao(i)}
              onMover={(dir) => mover(i, dir)}
            />
          ))}
        </div>

        <div className="flex items-center justify-between pt-1">
          {resposta ? (
            <button type="button" onClick={excluir} disabled={salvando} className="inline-flex items-center gap-1.5 text-[12px] font-medium text-danger hover:underline disabled:opacity-50">
              <Trash2 size={14} /> Excluir
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-md border border-border-strong px-3 py-1.5 text-[13px] font-medium text-text-2 hover:bg-surface-2">
              Cancelar
            </button>
            <button
              type="button"
              onClick={enviarEdicao}
              disabled={salvando || acoes.every((a) => !a.texto.trim() && !a.midiaPath)}
              title="Enviar esta versão sem salvar"
              className="inline-flex items-center gap-1.5 rounded-md border border-brand px-3 py-1.5 text-[13px] font-semibold text-brand hover:bg-brand/5 disabled:opacity-50"
            >
              <Send size={14} /> Enviar
            </button>
            <button type="button" onClick={salvar} disabled={salvando} className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-50">
              {salvando && <Loader2 size={14} className="animate-spin" />} Salvar
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function AcaoEditor({
  acao,
  indice,
  total,
  tags,
  onChange,
  onRemover,
  onMover,
}: {
  acao: AcaoForm;
  indice: number;
  total: number;
  tags: TagOpt[];
  onChange: (p: Partial<AcaoForm>) => void;
  onRemover: () => void;
  onMover: (dir: -1 | 1) => void;
}) {
  const ehMidia = TIPOS_MIDIA.includes(acao.tipo);
  const ehPasta = ehAcaoDePasta(acao.tipo);
  const aceita =
    acao.tipo === 'imagem' ? 'image/*' : acao.tipo === 'audio' ? 'audio/*' : acao.tipo === 'video' ? 'video/*' : undefined;

  async function escolherArquivo(file: File) {
    onChange({ enviando: true });
    try {
      const m = await db.salvarMedia(file);
      onChange({ midiaPath: m.midiaPath, midiaMime: m.midiaMime, midiaNome: m.midiaNome });
    } catch {
      toast.error('Falha ao guardar o arquivo.');
    } finally {
      onChange({ enviando: false });
    }
  }

  return (
    <div className="rounded-lg border border-border-strong bg-surface-2 p-2.5">
      <div className="mb-2 flex items-center gap-2">
        <span className="grid h-5 w-5 flex-shrink-0 place-items-center rounded bg-brand/10 text-[10px] font-bold text-brand">{indice + 1}</span>
        <select
          value={acao.tipo}
          onChange={(e) => {
            const tipo = e.target.value as TipoResposta;
            // Trocar de tipo limpa o que não vale mais: o `texto` guarda o id
            // da pasta nas ações de pasta, e a mensagem nas demais.
            onChange({
              tipo,
              midiaPath: null,
              midiaMime: null,
              midiaNome: null,
              texto: ehAcaoDePasta(tipo) !== ehAcaoDePasta(acao.tipo) ? '' : acao.texto,
            });
          }}
          className="h-7 flex-1 rounded-md border border-border-strong bg-surface px-1.5 text-[12px] outline-none focus:border-brand"
        >
          {TIPOS_RESPOSTA.map((t) => (
            <option key={t} value={t}>{TIPO_LABEL[t]}</option>
          ))}
        </select>
        <button type="button" onClick={() => onMover(-1)} disabled={indice === 0} className="grid h-7 w-6 place-items-center rounded text-muted hover:bg-surface disabled:opacity-30" title="Subir">
          <ChevronUp size={14} />
        </button>
        <button type="button" onClick={() => onMover(1)} disabled={indice === total - 1} className="grid h-7 w-6 place-items-center rounded text-muted hover:bg-surface disabled:opacity-30" title="Descer">
          <ChevronDown size={14} />
        </button>
        <button type="button" onClick={onRemover} disabled={total === 1} className="grid h-7 w-6 place-items-center rounded text-muted hover:bg-surface disabled:opacity-30" title="Remover">
          <X size={14} />
        </button>
      </div>

      {ehMidia && (
        <div className="mb-2 flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-[12px] font-medium text-text-2 hover:bg-surface-2">
            {acao.enviando ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />}
            {acao.midiaPath ? 'Trocar' : 'Escolher arquivo'}
            <input
              type="file"
              accept={aceita}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) escolherArquivo(f);
                e.target.value = '';
              }}
            />
          </label>
          {acao.midiaNome && <span className="min-w-0 flex-1 truncate text-[11px] text-text-2">{acao.midiaNome}</span>}
        </div>
      )}

      {ehPasta ? (
        <select
          value={acao.texto}
          onChange={(e) => onChange({ texto: e.target.value })}
          className="w-full rounded-md border border-border-strong bg-surface px-2 py-1.5 text-[12px] outline-none focus:border-brand"
        >
          <option value="">Escolha a pasta…</option>
          {/* Só faz sentido tirar de TODAS — colocar em todas, não. */}
          {acao.tipo === 'pasta_del' && <option value={TODAS_AS_PASTAS}>Todas as pastas</option>}
          {tags.map((t) => (
            <option key={t.id} value={t.id}>{t.nome}</option>
          ))}
        </select>
      ) : (
      <textarea
        value={acao.texto}
        onChange={(e) => onChange({ texto: e.target.value })}
        rows={ehMidia ? 2 : 3}
        placeholder={ehMidia ? 'Legenda (opcional)…' : 'Texto da mensagem…'}
        className="w-full resize-none rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
      />
      )}
      {!ehMidia && !ehPasta && (
        <div className="mt-1 flex flex-wrap gap-1">
          {VARIAVEIS_DISPONIVEIS.map((v) => (
            <button
              key={v.chave}
              type="button"
              onClick={() => onChange({ texto: `${acao.texto}${v.chave}` })}
              title={v.descricao}
              className="rounded border border-border-strong bg-surface px-1.5 py-0.5 font-mono text-[10px] text-text-2 hover:border-brand hover:text-brand"
            >
              {v.chave}
            </button>
          ))}
        </div>
      )}

      {indice > 0 && (
        <label className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
          Aguardar antes
          <input
            type="number"
            min={0}
            value={acao.delaySegundos}
            onChange={(e) => onChange({ delaySegundos: Math.max(0, Number(e.target.value) || 0) })}
            className="h-7 w-16 rounded-md border border-border-strong bg-surface px-1.5 text-[12px] outline-none focus:border-brand"
          />
          segundos
        </label>
      )}
    </div>
  );
}

function CategoriaDialog({
  categoria,
  onClose,
  onSalvo,
}: {
  categoria: CategoriaDC | null;
  onClose: () => void;
  onSalvo: () => void;
}) {
  const [nome, setNome] = useState(categoria?.nome ?? '');
  const [cor, setCor] = useState<CorCategoria>(categoria?.cor ?? '#22c55e');
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    if (!nome.trim()) {
      toast.error('Dê um nome à categoria.');
      return;
    }
    setSalvando(true);
    if (categoria) await db.editarCategoria(categoria.id, nome, cor);
    else await db.criarCategoria(nome, cor);
    setSalvando(false);
    toast.success(categoria ? 'Categoria atualizada.' : 'Categoria criada.');
    onSalvo();
  }

  async function excluir() {
    if (!categoria) return;
    setSalvando(true);
    await db.removerCategoria(categoria.id);
    setSalvando(false);
    toast.success('Categoria removida (respostas ficaram sem categoria).');
    onSalvo();
  }

  return (
    <Modal titulo={categoria ? 'Editar categoria' : 'Nova categoria'} onClose={onClose}>
      <div className="space-y-3">
        <Campo label="Nome">
          <input value={nome} onChange={(e) => setNome(e.target.value)} className={inputCls} placeholder="Ex.: Saudação MCA" />
        </Campo>
        <Campo label="Cor">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="color"
              value={corHex(cor)}
              onChange={(e) => setCor(e.target.value)}
              className="h-8 w-10 cursor-pointer rounded-md border border-border-strong bg-surface p-0.5"
              title="Escolher cor"
            />
            {CORES_CATEGORIA.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCor(c)}
                className={cn(
                  'h-6 w-6 rounded-full ring-2 transition',
                  corHex(cor).toLowerCase() === c.toLowerCase() ? 'ring-text' : 'ring-transparent',
                )}
                style={{ background: c }}
                aria-label={`Cor ${c}`}
              />
            ))}
          </div>
        </Campo>
        <div className="flex items-center justify-between pt-1">
          {categoria ? (
            <button type="button" onClick={excluir} disabled={salvando} className="inline-flex items-center gap-1.5 text-[12px] font-medium text-danger hover:underline disabled:opacity-50">
              <Trash2 size={14} /> Excluir
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-md border border-border-strong px-3 py-1.5 text-[13px] font-medium text-text-2 hover:bg-surface-2">
              Cancelar
            </button>
            <button type="button" onClick={salvar} disabled={salvando} className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-50">
              {salvando && <Loader2 size={14} className="animate-spin" />} Salvar
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

const inputCls =
  'h-9 w-full rounded-md border border-border-strong bg-surface px-2.5 text-[13px] outline-none focus:border-brand';

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</span>
      {children}
    </label>
  );
}

/**
 * Bloco da guia Contato. Cada seção tem faixa de cabeçalho com o ícone num chip
 * colorido e contador — só o texto em cinza não dava para distinguir os blocos.
 */
/**
 * "Dados" do contato: o texto da ficha (uma informação por linha, "Campo:
 * valor") mostrado como lista — rótulo pequeno em cima, valor embaixo, cada
 * item separado. Links viram link curto; "Formulário em …" vira "Cadastro".
 */
function CamposDados({ texto }: { texto: string }) {
  const itens = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((linha) => {
      const form = linha.match(/^formul[aá]rio em\s+(.+)$/i);
      if (form) return { rotulo: 'Cadastro', valor: form[1]!.replace(/\s*\(.*\)\s*$/, '') };
      const m = linha.match(/^([^:]{1,40}?)\s*:\s*(.+)$/);
      if (m && !/^https?$/i.test(m[1]!)) return { rotulo: acentuar(m[1]!), valor: m[2]! };
      return { rotulo: null as string | null, valor: linha };
    })
    // Fonte, Estado, Fase primeiro; Cadastro por último (fichas antigas vinham em outra ordem).
    .map((it, i) => ({ ...it, i, p: ordemDado(it.rotulo) }))
    .sort((x, y) => x.p - y.p || x.i - y.i);
  return (
    <dl className="divide-y divide-border overflow-hidden rounded-md border border-border">
      {itens.map((it, i) => (
        <div key={i} className="px-2.5 py-1.5">
          {it.rotulo && <dt className="text-[10.5px] font-medium text-muted">{it.rotulo}</dt>}
          <dd className="break-words text-[12.5px] leading-snug text-text">
            {/^https?:\/\//i.test(it.valor) ? (
              <a href={it.valor} target="_blank" rel="noreferrer" title={it.valor} className="inline-flex max-w-full items-center gap-1 text-brand hover:underline">
                <span className="truncate">{linkCurto(it.valor)}</span>
                <ExternalLink size={11} className="flex-shrink-0" />
              </a>
            ) : (
              it.valor
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ordemDado(rotulo: string | null): number {
  if (!rotulo) return 5;
  if (/^nome$/i.test(rotulo)) return -1;
  if (/^cadastro$/i.test(rotulo)) return 9;
  if (/^(fonte|url origem|origem)/i.test(rotulo)) return 0;
  if (/^(estado|uf)$/i.test(rotulo)) return 1;
  if (/^fase|o que est/i.test(rotulo)) return 2;
  return 5;
}

/** "https://site.com.br/ebook/guia/" → "site.com.br/ebook/guia". */
function linkCurto(url: string): string {
  try {
    const u = new URL(url);
    return (u.hostname.replace(/^www\./, '') + u.pathname).replace(/\/+$/, '');
  } catch {
    return url;
  }
}

/** Rótulos que chegam sem acento do formulário. */
function acentuar(r: string): string {
  return r.replace(/\besta\b$/i, 'está').replace(/^Fase em que esta/i, 'Fase em que está');
}

export function GuiaSecao({
  titulo,
  Icon,
  cor,
  contador,
  aberta,
  onAlternar,
  acao,
  children,
}: {
  titulo: string;
  Icon: typeof Tag;
  /** Cor de destaque da seção (token CSS). */
  cor: string;
  contador?: number;
  /** Com `onAlternar`, o cabeçalho abre e fecha a seção. */
  aberta?: boolean;
  onAlternar?: () => void;
  /** Botão extra no cabeçalho (ex.: editar). */
  acao?: React.ReactNode;
  children: React.ReactNode;
}) {
  const recolhivel = !!onAlternar;
  const fechada = recolhivel && !aberta;
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-surface">
      <header
        className={cn('flex items-center gap-2 px-2.5 py-2', !fechada && 'border-b border-border', recolhivel && 'cursor-pointer select-none')}
        style={{ background: `color-mix(in oklab, ${cor} 10%, var(--surface-2))` }}
        onClick={onAlternar}
        role={recolhivel ? 'button' : undefined}
        aria-expanded={recolhivel ? !fechada : undefined}
      >
        <span
          className="grid h-6 w-6 flex-shrink-0 place-items-center rounded-md"
          style={{ background: `color-mix(in oklab, ${cor} 22%, transparent)`, color: cor }}
        >
          <Icon size={13} />
        </span>
        <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: cor }}>
          {titulo}
        </span>
        {contador !== undefined && contador > 0 && (
          <span
            className="ml-auto grid h-[18px] min-w-[18px] place-items-center rounded-md px-1 text-[10.5px] font-bold text-white"
            style={{ background: cor }}
          >
            {contador}
          </span>
        )}
        {(acao || recolhivel) && (
          <span className={cn('flex items-center gap-1', !(contador !== undefined && contador > 0) && 'ml-auto')}>
            {acao && <span onClick={(e) => e.stopPropagation()}>{acao}</span>}
            {recolhivel && <ChevronDown size={15} className={cn('text-muted transition', fechada && '-rotate-90')} />}
          </span>
        )}
      </header>
      {!fechada && <div className="p-2.5">{children}</div>}
    </section>
  );
}

/** Guia "Contato": dados da conversa aberta, etiquetas e notas locais. */
function ContatoGuia({
  contato,
  tags,
  onTagsMudaram,
}: {
  contato: ContatoAtivo | null;
  tags: TagOpt[];
  onTagsMudaram: () => void;
}) {
  const [tagsContato, setTagsContato] = useState<string[]>([]);
  const [notas, setNotas] = useState<NotaContato[]>([]);
  const [novaNota, setNovaNota] = useState('');
  // Agenda deste contato (retornos combinados na conversa).
  const [compromissos, setCompromissos] = useState<Agendamento[]>([]);
  const [editandoAgenda, setEditandoAgenda] = useState<Partial<Agendamento> | null>(null);
  // Quem sou: decide se posso apagar cada anotação (autor ou admin) e pasta padrão.
  const [perfil, setPerfil] = useState(perfilAtual.get());
  useEffect(() => perfilAtual.subscribe(setPerfil), []);
  // O admin pode esconder seções inteiras desta guia (painel → Acessos).
  const [pode, setPode] = useState<Record<ChaveRecurso, boolean> | null>(null);
  useEffect(() => {
    const carregar = () => meusRecursos().then(setPode);
    carregar();
    const onChange = (m: Record<string, unknown>) => {
      if ('bc2_acessos' in m || 'bc2_minhas_equipes' in m) carregar();
    };
    chrome.storage.onChanged.addListener(onChange as any);
    return () => chrome.storage.onChanged.removeListener(onChange as any);
  }, []);
  const liberado = (c: ChaveRecurso) => !pode || pode[c];
  const possoMexerNaNota = (n: NotaContato) => !n.autorId || n.autorId === perfil?.id || perfil?.papel === 'admin';
  const [ficha, setFicha] = useState<FichaContato | null>(null);
  const [editandoNome, setEditandoNome] = useState(false);
  const [nomeRascunho, setNomeRascunho] = useState('');
  const [interesses, setInteresses] = useState('');
  const [editandoDados, setEditandoDados] = useState(false);
  const [dadosAbertos, setDadosAbertos] = useState(() => localStorage.getItem('bc2_dados_aberto') !== '0');
  const alternarDados = () =>
    setDadosAbertos((v) => {
      localStorage.setItem('bc2_dados_aberto', v ? '0' : '1');
      return !v;
    });
  const [addEtiqueta, setAddEtiqueta] = useState(false);
  const [buscaEtiqueta, setBuscaEtiqueta] = useState('');
  const [criandoEtiqueta, setCriandoEtiqueta] = useState(false);
  // Só quem tem a API de propostas liberada pelo gestor vê o botão.
  const [temPropostas, setTemPropostas] = useState(false);
  const [propostas, setPropostas] = useState<PropostaSalva[]>([]);
  const [ocupada, setOcupada] = useState<string | null>(null); // id em envio/abertura

  // Lista de propostas do contato — recarrega quando uma é gerada/enviada.
  useEffect(() => {
    if (!contato) {
      setPropostas([]);
      return;
    }
    let vivo = true;
    const carregarLista = () => db.listarPropostas(contato.chatId).then((l) => vivo && setPropostas(l));
    carregarLista();
    const parar = propostasMudaram.subscribe(carregarLista);
    return () => {
      vivo = false;
      parar();
    };
  }, [contato?.chatId]);

  async function abrirProposta(p: PropostaSalva) {
    // A aba é aberta ANTES do await, enquanto o clique ainda vale como gesto.
    const aba = window.open('', '_blank');
    setOcupada(p.id);
    const blob = await db.obterPropostaBlob(p);
    setOcupada(null);
    if (!blob) {
      aba?.close();
      toast.error('PDF indisponível agora — verifique a conexão.');
      return;
    }
    const url = URL.createObjectURL(blob);
    if (aba) aba.location.href = url;
    else window.open(url, '_blank');
  }

  async function enviarProposta(p: PropostaSalva) {
    setOcupada(p.id);
    try {
      const blob = await db.obterPropostaBlob(p);
      if (!blob) {
        toast.error('PDF indisponível agora — verifique a conexão.');
        return;
      }
      // O nome da ficha manda; se a proposta foi salva sem nome, vale o do contato aberto.
      const res = await enviarArquivo(blob, nomeDoArquivoDaProposta(p.contatoNome || ficha?.nome || contato?.nome));
      if (!res.ok) {
        toast.error(res.erro);
        return;
      }
      await db.marcarPropostaEnviada(p.id);
      toast.success('Proposta enviada na conversa.');
    } finally {
      setOcupada(null);
    }
  }

  useEffect(() => {
    let vivo = true;
    // Duas travas: a marca precisa ter o recurso E o gestor precisa ter
    // cadastrado a integração para a clínica.
    if (!temRecurso('propostas')) return;
    db.integracaoDisponivel('propostas').then((tem) => vivo && setTemPropostas(tem));
    return () => {
      vivo = false;
    };
  }, [contato?.chatId]);

  useEffect(() => {
    if (!contato) {
      setTagsContato([]);
      setNotas([]);
      setFicha(null);
      setCompromissos([]);
      return;
    }
    let vivo = true;
    Promise.all([
      db.tagsDoContato(contato.chatId),
      db.listarNotas(contato.chatId),
      db.obterFicha(contato.chatId),
      db.agendaDoContato(contato.chatId),
    ]).then(([t, n, f, ag]) => {
      if (!vivo) return;
      setTagsContato(t);
      setNotas(n);
      setFicha(f);
      setCompromissos(ag);
      // Conversa @lid: o telefone chega resolvido pelo WPP — guarda na ficha
      // existente para o painel mostrar o número real, não o LID.
      if (contato.telefone && f.telefone !== contato.telefone.replace(/\D/g, '')) {
        db.completarTelefone(contato.chatId, contato.telefone).then(() => db.obterFicha(contato.chatId)).then((nf) => vivo && setFicha(nf));
      }
      setInteresses(f.interesses ?? '');
      setEditandoDados(false);
      // Lead do formulário que chamou direto: traz o que ele preencheu (n8n →
      // Sales) para "Interesses" e grava na ficha — a equipe toda passa a ver.
      // Dados vindos do formulário antes do Nome existir: completa com o Nome.
      const doFormSemNome =
        !!f.interesses && /^(cadastro:|formul[aá]rio em)/im.test(f.interesses) && !/^nome\s*:/im.test(f.interesses);
      if (!f.interesses?.trim() || doFormSemNome) {
        interesseDoFormulario(contato.chatId, contato.telefone).then(async (texto) => {
          if (!texto || !vivo) return;
          const atual = await db.obterFicha(contato.chatId);
          const atualTxt = atual.interesses?.trim() ?? '';
          let novoTxt = texto;
          if (atualTxt) {
            // Só acrescenta o Nome; o resto pode ter sido editado pela equipe.
            const linhaNome = texto.split('\n').find((l) => /^nome\s*:/i.test(l));
            if (!linhaNome || /^nome\s*:/im.test(atualTxt)) return;
            novoTxt = `${linhaNome}\n${atualTxt}`;
          }
          const nova = await db.salvarFicha(contato.chatId, { interesses: novoTxt });
          if (!vivo) return;
          setFicha(nova);
          setInteresses(novoTxt);
        });
      }
      setEditandoNome(false);
      setAddEtiqueta(false);
      setBuscaEtiqueta('');
    });
    return () => {
      vivo = false;
    };
  }, [contato?.chatId]);

  if (!contato) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-[12px] text-muted">
        Abra uma conversa para ver os dados do contato.
      </div>
    );
  }

  async function alternarTag(tagId: string) {
    const novo = await db.alternarTagContato(contato!.chatId, tagId);
    setTagsContato(novo);
    db.registrarContato(contato!.chatId, contato!.nome, contato!.telefone).catch(() => {}); // aparece no CRM do painel
  }

  async function addNota() {
    if (!novaNota.trim()) return;
    db.registrarContato(contato!.chatId, contato!.nome, contato!.telefone).catch(() => {});
    const nota = await db.criarNota(contato!.chatId, novaNota.trim());
    setNotas((arr) => [nota, ...arr]);
    setNovaNota('');
  }

  async function salvarNome() {
    const nome = nomeRascunho.trim();
    setFicha(await db.salvarFicha(contato!.chatId, { nome: nome || null }));
    setEditandoNome(false);
    toast.success('Nome atualizado.');
  }

  async function salvarInteresses() {
    const texto = interesses.trim();
    if ((ficha?.interesses ?? '') === texto) return;
    setFicha(await db.salvarFicha(contato!.chatId, { interesses: texto || null }));
  }

  /**
   * Cria a pasta e já aplica ao contato. A cor é a próxima da paleta, para as
   * pastas novas não nascerem todas iguais.
   */
  async function criarEAplicar(nome: string) {
    const limpo = nome.trim();
    if (!limpo || criandoEtiqueta) return;
    setCriandoEtiqueta(true);
    const cor = CORES_CATEGORIA[tags.length % CORES_CATEGORIA.length];
    const nova = await db.criarTag(limpo, cor);
    const novoConjunto = await db.alternarTagContato(contato!.chatId, nova.id);
    setTagsContato(novoConjunto);
    setBuscaEtiqueta('');
    setAddEtiqueta(false);
    setCriandoEtiqueta(false);
    onTagsMudaram();
    toast.success(`Pasta "${limpo}" criada.`);
  }

  /** Nome usado nas mensagens: o cadastrado tem prioridade sobre o do WhatsApp. */
  const nomeExibido = ficha?.nome?.trim() || contato.nome;

  // Busca sem acento e sem caixa, entre as pastas que o contato ainda não tem.
  const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const termo = semAcento(buscaEtiqueta.trim());
  const disponiveis = tags.filter((t) => !tagsContato.includes(t.id));
  const sugestoes = termo ? disponiveis.filter((t) => semAcento(t.nome).includes(termo)) : disponiveis;
  const jaExiste = tags.some((t) => semAcento(t.nome) === termo);

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
      <div className="bc-elev flex items-center gap-3 rounded-lg border border-border bg-surface p-3">
        <div className="min-w-0 flex-1">
          {editandoNome ? (
            <div className="flex items-center gap-1.5">
              <input
                autoFocus
                value={nomeRascunho}
                onChange={(e) => setNomeRascunho(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') salvarNome();
                  if (e.key === 'Escape') setEditandoNome(false);
                }}
                placeholder={contato.nome}
                className="h-7 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2 text-[13px] outline-none focus:border-brand"
              />
              <button
                type="button"
                onClick={salvarNome}
                className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md bg-brand text-white"
                title="Salvar nome"
              >
                <Check size={13} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNomeRascunho(ficha?.nome ?? '');
                setEditandoNome(true);
              }}
              className="group flex w-full items-center gap-1.5 text-left"
              title="Editar o nome usado nas mensagens"
            >
              <span className="truncate text-[14px] font-bold">{nomeExibido}</span>
              <Pencil size={11} className="flex-shrink-0 text-muted opacity-0 transition group-hover:opacity-100" />
            </button>
          )}
          <div className="flex items-center gap-1 text-[11px] text-muted">
            <Phone size={11} />
            {formatarTelefone(contato.telefone ?? ficha?.telefone) ?? (contato.ehGrupo ? 'Grupo' : '—')}
          </div>
        </div>
      </div>

      {/* O nome acima é o que entra em {{nome}} nas mensagens rápidas. */}

      {/* Grupo do projeto: cliente do BuildClinic vinculado (etapa, arquiteto, endereço). */}
      {contato.ehGrupo && <ClienteDoGrupo jid={contato.chatId} nomeGrupo={contato.nome} />}

      {liberado('contato_etiquetas') && (
      <GuiaSecao titulo="Etiquetas" Icon={Tag} cor="var(--brand)" contador={tagsContato.length}>
        {/* Mostra apenas as pastas em que o contato está; o + abre a lista. */}
        <div className="flex flex-wrap items-center gap-1.5">
          {tags
            .filter((t) => tagsContato.includes(t.id))
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => alternarTag(t.id)}
                title="Remover desta pasta"
                className="group inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11.5px] font-semibold text-white transition"
                style={{ background: t.cor, borderColor: t.cor }}
              >
                {t.nome}
                <X size={11} className="opacity-0 transition group-hover:opacity-100" />
              </button>
            ))}

          {tagsContato.length === 0 && !addEtiqueta && (
            <span className="text-[12px] text-muted">Nenhuma etiqueta neste contato.</span>
          )}

          <button
            type="button"
            onClick={() => setAddEtiqueta((v) => !v)}
            title="Adicionar a uma pasta"
            className={cn(
              'grid h-6 w-6 place-items-center rounded-md border border-dashed border-border-strong text-muted transition hover:border-brand hover:text-brand',
              addEtiqueta && 'border-brand text-brand',
            )}
          >
            <Plus size={13} />
          </button>
        </div>

        {addEtiqueta && (
          <div className="mt-2 border-t border-border pt-2">
            <div className="relative mb-2">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                autoFocus
                value={buscaEtiqueta}
                onChange={(e) => setBuscaEtiqueta(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setAddEtiqueta(false);
                    setBuscaEtiqueta('');
                  }
                  if (e.key === 'Enter') {
                    // Enter aplica a única sugestão; sem nenhuma, cria a pasta.
                    if (sugestoes.length === 1) alternarTag(sugestoes[0].id);
                    else if (sugestoes.length === 0 && termo && !jaExiste) criarEAplicar(buscaEtiqueta);
                  }
                }}
                placeholder="Buscar ou criar pasta…"
                className="h-8 w-full rounded-md border border-border-strong bg-surface pl-8 pr-2 text-[12px] outline-none focus:border-brand"
              />
            </div>

            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
              {sugestoes.map((t) => (
                <span key={t.id} className="inline-flex items-stretch">
                  <button
                    type="button"
                    onClick={() => alternarTag(t.id)}
                    className={cn(
                      'border bg-surface px-2.5 py-0.5 text-[11.5px] font-semibold transition hover:text-white',
                      db.podeApagarTag(t) ? 'rounded-l-md' : 'rounded-md',
                    )}
                    style={{ borderColor: t.cor, color: t.cor }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = t.cor)}
                    onMouseLeave={(e) => (e.currentTarget.style.background = '')}
                    title={t.padrao ? 'Pasta padrão da clínica' : 'Sua pasta'}
                  >
                    {t.nome}
                  </button>
                  {/* Pessoal: o dono apaga. Padrão: só o admin (o usuário comum nem vê o ✕). */}
                  {db.podeApagarTag(t) && (
                    <button
                      type="button"
                      title={t.padrao ? 'Apagar pasta padrão (você é admin)' : 'Apagar esta pasta (só você a vê)'}
                      onClick={() => {
                        if (!window.confirm(`Apagar a pasta "${t.nome}"${t.padrao ? ' para toda a clínica' : ''}? As conversas continuam, só perdem a etiqueta.`)) return;
                        db.removerTag(t.id).then(() => {
                          onTagsMudaram();
                          toast.success('Pasta apagada.');
                        });
                      }}
                      className="rounded-r-md border border-l-0 px-1.5 text-[11px] text-muted transition hover:bg-red-bg hover:text-danger"
                      style={{ borderColor: t.cor }}
                    >
                      ✕
                    </button>
                  )}
                </span>
              ))}

              {sugestoes.length === 0 && !termo && (
                <span className="text-[12px] text-muted">O contato já está em todas as pastas.</span>
              )}

              {termo && sugestoes.length === 0 && jaExiste && (
                <span className="text-[12px] text-muted">O contato já está nesta pasta.</span>
              )}
            </div>

            {termo && !jaExiste && (
              <button
                type="button"
                onClick={() => criarEAplicar(buscaEtiqueta)}
                disabled={criandoEtiqueta}
                className="mt-2 inline-flex w-full items-center gap-1.5 rounded-md border border-dashed border-brand/60 px-2.5 py-1.5 text-[12px] font-semibold text-brand transition hover:bg-brand/10 disabled:opacity-50"
              >
                {criandoEtiqueta ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                Criar pasta “{buscaEtiqueta.trim()}”
              </button>
            )}
          </div>
        )}
      </GuiaSecao>
      )}

      {liberado('contato_interesses') && (
      <GuiaSecao
        titulo="Dados"
        Icon={Sparkles}
        cor="var(--amber)"
        aberta={dadosAbertos}
        onAlternar={alternarDados}
        acao={
          interesses.trim() && !editandoDados ? (
            <button
              type="button"
              title="Editar dados"
              onClick={() => {
                if (!dadosAbertos) alternarDados();
                setEditandoDados(true);
              }}
              className="grid h-6 w-6 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-text"
            >
              <Pencil size={12} />
            </button>
          ) : null
        }
      >
        {interesses.trim() && !editandoDados ? (
          <CamposDados texto={interesses} />
        ) : (
          <textarea
            value={interesses}
            onChange={(e) => setInteresses(e.target.value)}
            onBlur={() => {
              salvarInteresses();
              setEditandoDados(false);
            }}
            autoFocus={editandoDados}
            rows={editandoDados ? 5 : 3}
            placeholder={'Um dado por linha, ex.:\nInteresse: lentes de contato\nOrçamento enviado em 12/08'}
            className="w-full resize-none rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
          />
        )}
        {ficha?.ultimoContato && (
          <p className="mt-1 text-[10.5px] text-muted">
            Último envio: {new Date(ficha.ultimoContato).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
          </p>
        )}
      </GuiaSecao>
      )}

      {/* Agendamentos deste contato — o retorno combinado na conversa. */}
      {liberado('contato_agendamentos') && (
      <GuiaSecao titulo="Agendamentos" Icon={CalendarDays} cor="var(--brand)" contador={compromissos.filter((a) => a.status === 'pendente').length}>
        <button
          type="button"
          onClick={() => {
            const q = new Date();
            q.setDate(q.getDate() + 1);
            q.setHours(9, 0, 0, 0);
            setEditandoAgenda({
              inicio: q.toISOString(),
              fim: null,
              titulo: '',
              descricao: null,
              remoteJid: contato!.chatId,
              contatoNome: nomeExibido,
              diaInteiro: false,
              status: 'pendente',
              etiqueta: null,
            });
          }}
          className="mb-2 w-full rounded-md border border-dashed border-border-strong py-1.5 text-[12px] font-semibold text-text-2 transition hover:border-brand hover:text-brand"
        >
          + Marcar retorno
        </button>
        {compromissos.length === 0 ? (
          <span className="text-[12px] text-muted">Nada marcado com este contato.</span>
        ) : (
          <ul className="space-y-1.5">
            {[...compromissos]
              .sort((a, b) => a.inicio.localeCompare(b.inicio))
              .map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => setEditandoAgenda(a)}
                    className="flex w-full items-start gap-2 rounded-md border border-border bg-surface-2 p-2 text-left transition hover:border-brand"
                  >
                    <span
                      className="mt-0.5 h-2 w-2 flex-shrink-0 rounded-full"
                      style={{ background: a.status === 'concluido' ? 'var(--green)' : a.status === 'cancelado' ? 'var(--muted)' : 'var(--brand)' }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-[12px] font-semibold text-text', a.status === 'cancelado' && 'line-through')}>
                        {a.titulo}
                      </span>
                      <span className="block text-[10.5px] text-muted">
                        {new Date(a.inicio).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        {a.autorNome && ` · ${a.autorNome}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
          </ul>
        )}
      </GuiaSecao>
      )}

      {editandoAgenda && (
        <EditorAgendamento
          valor={editandoAgenda}
          onFechar={() => setEditandoAgenda(null)}
          onSalvo={() => {
            setEditandoAgenda(null);
            db.agendaDoContato(contato!.chatId).then(setCompromissos);
          }}
        />
      )}

      {liberado('contato_propostas') && (temPropostas || propostas.length > 0) && (
      <GuiaSecao titulo="Propostas" Icon={FileText} cor="var(--red)" contador={propostas.length}>
          {temPropostas && (
            <button
              type="button"
              onClick={() => modalProposta.set(true)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 py-2 text-[12.5px] font-semibold transition hover:border-brand hover:text-brand"
            >
              <FileText size={13} /> Gerar proposta
            </button>
          )}
          {propostas.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {propostas.map((p) => {
                const rotulo = TIPOS.find((x) => x.valor === p.tipo)?.rotulo ?? p.tipo;
                const quando = new Date(p.criadoEm).toLocaleString('pt-BR', {
                  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
                });
                const emAndamento = ocupada === p.id;
                return (
                  <li
                    key={p.id}
                    className="flex items-center gap-2 rounded-md border border-border-strong bg-surface px-2.5 py-2"
                  >
                    <FileText size={14} className="flex-shrink-0 text-muted" />
                    <div className="min-w-0 flex-1">
                      <div className="break-words text-[12.5px] font-semibold leading-snug">
                        {rotulo}{p.contatoNome ? ` · ${p.contatoNome}` : ''}
                      </div>
                      <div className="text-[10.5px] text-muted">
                        {brl(p.valorCentavos / 100)} · {quando} · {p.enviadaEm ? 'Enviada' : 'Gerada'}
                        {!p.arquivoPath && ' · aguardando sincronizar'}
                      </div>
                    </div>
                    <button
                      type="button"
                      title="Abrir o PDF"
                      disabled={emAndamento}
                      onClick={() => abrirProposta(p)}
                      className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md text-muted transition hover:bg-surface-2 hover:text-brand disabled:opacity-50"
                    >
                      <ExternalLink size={14} />
                    </button>
                    <button
                      type="button"
                      title="Enviar na conversa"
                      disabled={emAndamento}
                      onClick={() => enviarProposta(p)}
                      className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md text-brand transition hover:bg-brand-50 disabled:opacity-50"
                    >
                      {emAndamento ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                    </button>
                    <button
                      type="button"
                      title="Apagar esta proposta"
                      disabled={emAndamento}
                      onClick={() => {
                        if (!window.confirm('Apagar esta proposta? O PDF sai do servidor também.')) return;
                        db.apagarProposta(p.id).then(() => toast.success('Proposta apagada.'));
                      }}
                      className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-md text-muted transition hover:bg-red-bg hover:text-danger disabled:opacity-50"
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </GuiaSecao>
      )}

      {liberado('contato_anotacoes') && (
      <GuiaSecao titulo="Anotações" Icon={NotebookPen} cor="var(--green)" contador={notas.length}>
        <div className="mb-2 flex gap-1.5">
          <input
            value={novaNota}
            onChange={(e) => setNovaNota(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addNota()}
            placeholder="Nova anotação sobre o contato…"
            className="h-8 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2.5 text-[12px] outline-none focus:border-brand"
          />
          <button
            type="button"
            onClick={addNota}
            className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-md bg-brand text-white hover:opacity-90"
            title="Adicionar anotação"
          >
            <Plus size={14} />
          </button>
        </div>
        {notas.length === 0 ? (
          <span className="text-[12px] text-muted">Nenhuma anotação ainda.</span>
        ) : (
          <div className="space-y-2">
            {notas.map((n) => (
              <div key={n.id} className="group rounded-md border border-border bg-surface-2 p-2">
                <div className="whitespace-pre-wrap break-words text-[12px] text-text-2">{n.conteudo}</div>
                {/* Data e hora (Brasília) e quem escreveu; só o autor e o admin apagam. */}
                <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted">
                  <span className="min-w-0 truncate">
                    {formatarDataHora(n.criadoEm)}
                    {n.autorNome && <span> · {n.autorNome}</span>}
                  </span>
                  {possoMexerNaNota(n) && (
                    <button
                      type="button"
                      onClick={() => {
                        db.removerNota(contato!.chatId, n.id);
                        setNotas((arr) => arr.filter((x) => x.id !== n.id));
                      }}
                      className="flex-shrink-0 opacity-0 transition group-hover:opacity-100 hover:text-danger"
                      title="Remover anotação"
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </GuiaSecao>
      )}
    </div>
  );
}

function Pill({ children, ativo, onClick }: { children: React.ReactNode; ativo?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-3 py-1 text-[11px] font-semibold transition',
        ativo ? 'border-brand bg-brand text-white' : 'border-border-strong bg-surface text-text-2 hover:bg-surface-2',
      )}
    >
      {children}
    </button>
  );
}
