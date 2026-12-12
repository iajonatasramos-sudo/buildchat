// Guia "Contato" de um GRUPO: cliente do BuildClinic vinculado a ele, com a
// etapa do projeto, o arquiteto responsável e o endereço do briefing.
// O vínculo é do escritório (o mesmo do chat antigo do BuildClinic): todo
// usuário da empresa que está no grupo vê a mesma informação.

import { useEffect, useState } from 'react';
import { Building2, ExternalLink, Link2, Loader2, MapPin, Search, Unlink, User, Workflow } from 'lucide-react';
import { apiJson, apiPost } from '@/lib/api';
import { API_BASE } from '@/lib/config';
import { GuiaSecao } from './MensagensRapidas';
import { toast } from './toast';

type Cliente = { id: string; codigo: string; nome: string; etapa: string | null; arquiteto: string | null; endereco: string | null };
type Opcao = { id: string; codigo: string; nome: string };
const COR = 'var(--teal, #14b8a6)';

export function ClienteDoGrupo({ jid, nomeGrupo }: { jid: string; nomeGrupo: string }) {
  const [carregando, setCarregando] = useState(true);
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [sugestao, setSugestao] = useState<Opcao | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [termo, setTermo] = useState('');
  const [opcoes, setOpcoes] = useState<Opcao[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    setErro(null);
    setBuscando(false);
    apiJson<{ cliente: Cliente | null; sugestao: Opcao | null }>(`/api/buildchat/cliente-grupo?jid=${encodeURIComponent(jid)}&nome=${encodeURIComponent(nomeGrupo)}`)
      .then((r) => {
        if (!vivo) return;
        setCliente(r.cliente);
        setSugestao(r.sugestao);
      })
      .catch((e) => vivo && setErro(e?.message ?? 'Sem conexão com o BuildClinic.'))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [jid, nomeGrupo]);

  // Busca de cliente (código MC ou nome), com pequena espera entre teclas.
  useEffect(() => {
    if (!buscando || termo.trim().length < 2) {
      setOpcoes([]);
      return;
    }
    const t = window.setTimeout(() => {
      apiJson<{ clientes: Opcao[] }>(`/api/buildchat/cliente-grupo?q=${encodeURIComponent(termo.trim())}`)
        .then((r) => setOpcoes(r.clientes))
        .catch(() => setOpcoes([]));
    }, 250);
    return () => window.clearTimeout(t);
  }, [termo, buscando]);

  async function vincular(clienteId: string | null) {
    setSalvando(true);
    try {
      const r = await apiPost<{ cliente: Cliente | null }>('/api/buildchat/cliente-grupo', { jid, nome: nomeGrupo, clienteId });
      setCliente(r.cliente);
      setBuscando(false);
      setTermo('');
      toast.success(clienteId ? 'Grupo vinculado ao cliente.' : 'Vínculo removido.');
    } catch (e: any) {
      toast.error(e?.message ?? 'Não consegui salvar o vínculo.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <GuiaSecao titulo="Cliente BuildClinic" Icon={Building2} cor={COR}>
      {carregando ? (
        <div className="flex items-center gap-1.5 text-[12px] text-muted">
          <Loader2 size={13} className="animate-spin" /> Carregando…
        </div>
      ) : erro ? (
        <p className="text-[12px] text-muted">{erro}</p>
      ) : cliente ? (
        <div className="space-y-1.5 text-[12.5px]">
          <a
            href={`${API_BASE}/prontuarios/${encodeURIComponent(cliente.codigo)}`}
            target="_blank"
            rel="noreferrer"
            className="group flex items-center gap-1.5 font-bold text-text hover:text-brand"
            title="Abrir o prontuário no BuildClinic"
          >
            <span className="rounded bg-surface-2 px-1.5 py-px font-mono text-[11px]">{cliente.codigo}</span>
            <span className="min-w-0 flex-1 truncate">{cliente.nome}</span>
            <ExternalLink size={12} className="flex-shrink-0 opacity-50 group-hover:opacity-100" />
          </a>
          <Linha Icon={Workflow} rotulo="Etapa" valor={cliente.etapa ?? 'Sem etapa'} destaque />
          <Linha Icon={User} rotulo="Arquiteto" valor={cliente.arquiteto ?? 'Não definido'} />
          <Linha Icon={MapPin} rotulo="Endereço" valor={cliente.endereco ?? 'Não informado no briefing'} />
          <button
            type="button"
            onClick={() => vincular(null)}
            disabled={salvando}
            className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted hover:text-danger disabled:opacity-50"
          >
            <Unlink size={11} /> Desvincular
          </button>
        </div>
      ) : buscando ? (
        <div className="space-y-1.5">
          <div className="relative">
            <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
            <input
              autoFocus
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              placeholder="Código MC ou nome do cliente"
              className="h-8 w-full rounded-md border border-border-strong bg-surface pl-7 pr-2 text-[12.5px] outline-none focus:border-brand"
            />
          </div>
          {opcoes.map((o) => (
            <button
              key={o.id}
              type="button"
              disabled={salvando}
              onClick={() => vincular(o.id)}
              className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12px] hover:bg-surface-2 disabled:opacity-50"
            >
              <span className="font-mono text-[11px] text-muted">{o.codigo}</span>
              <span className="truncate">{o.nome}</span>
            </button>
          ))}
          <button type="button" onClick={() => setBuscando(false)} className="text-[11px] text-muted hover:text-text">
            Cancelar
          </button>
        </div>
      ) : (
        <div className="space-y-1.5">
          <p className="text-[12px] text-muted">Grupo sem cliente vinculado.</p>
          {sugestao && (
            <button
              type="button"
              disabled={salvando}
              onClick={() => vincular(sugestao.id)}
              className="flex w-full items-center gap-1.5 rounded-md border border-brand/50 px-2 py-1.5 text-left text-[12px] text-brand transition hover:bg-brand hover:text-white disabled:opacity-50"
            >
              {salvando ? <Loader2 size={12} className="animate-spin" /> : <Link2 size={12} />}
              Vincular a <b className="font-mono">{sugestao.codigo}</b> <span className="truncate">{sugestao.nome}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setBuscando(true)}
            className="inline-flex items-center gap-1 rounded-md border border-dashed border-border-strong px-2 py-1 text-[11.5px] text-text-2 hover:border-brand hover:text-brand"
          >
            <Search size={11} /> {sugestao ? 'Escolher outro cliente' : 'Vincular a um cliente'}
          </button>
        </div>
      )}
    </GuiaSecao>
  );
}

function Linha({ Icon, rotulo, valor, destaque }: { Icon: typeof User; rotulo: string; valor: string; destaque?: boolean }) {
  return (
    <div className="flex items-start gap-1.5">
      <Icon size={12} className="mt-0.5 flex-shrink-0 text-muted" />
      <span className="w-[62px] flex-shrink-0 text-[11px] text-muted">{rotulo}</span>
      <span className={destaque ? 'font-semibold text-text' : 'text-text-2'}>{valor}</span>
    </div>
  );
}
