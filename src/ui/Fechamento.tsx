// Seção "Vendas" da guia Contato: enviar o lead ao Closer / registrar a venda
// no Sales do BuildClinic — o mesmo fluxo que existia no Sales chat.

import { useEffect, useState } from 'react';
import { BadgeCheck, Loader2, Target, Trophy } from 'lucide-react';
import { GuiaSecao } from './MensagensRapidas';
import { toast } from './toast';
import { contextoSales, enviarAoCloserSales, registrarVendaSales, type ContextoSales } from '@/lib/sales';
import { parseValor } from '@/lib/propostas';
import * as db from '@/lib/db';
import type { ContatoAtivo } from '@/lib/types';

const ent = 'h-9 w-full rounded-md border border-border-strong bg-surface px-2.5 text-[13px] outline-none focus:border-brand';
const rotulo = 'mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-muted';

/**
 * Botões "Enviar ao Closer" / "Venda realizada". Ficam no cabeçalho da conversa
 * (barra do BuildChat, onde o WhatsApp mostra as etiquetas dele). Só aparecem
 * quando o número conectado alimenta um Sales.
 */
export function FechamentoBotoes({ contato, compacto = false }: { contato: ContatoAtivo; compacto?: boolean }) {
  const [ctx, setCtx] = useState<ContextoSales | null>(null);
  const [modal, setModal] = useState<'closer' | 'venda' | null>(null);

  const carregar = () => contextoSales(contato.chatId).then(setCtx).catch(() => setCtx({ unidade: null }));
  useEffect(() => {
    setCtx(null);
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contato.chatId]);

  // Número não alimenta nenhum Sales → nada a mostrar.
  if (!ctx || !ctx.unidade) return null;

  const base = compacto
    ? 'inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11.5px] font-semibold transition'
    : 'inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-[12.5px] font-semibold transition';

  return (
    <>
      <div className={compacto ? 'flex items-center gap-1' : 'flex gap-1.5'} title={`Sales · ${ctx.unidadeLabel ?? ctx.unidade}`}>
        <button
          type="button"
          onClick={() => setModal('closer')}
          className={`${base} border-border-strong bg-surface hover:border-brand hover:text-brand`}
        >
          <Target size={13} /> {compacto ? 'Closer' : 'Enviar ao Closer'}
        </button>
        <button
          type="button"
          onClick={() => setModal('venda')}
          className={`${base} border-success bg-success/10 text-success hover:bg-success hover:text-white`}
        >
          <BadgeCheck size={13} /> {ctx.vendaRegistrada ? (compacto ? 'Nova venda' : 'Nova venda') : (compacto ? 'Venda' : 'Venda realizada')}
        </button>
      </div>
      {modal && (
        <FechamentoModal
          tipo={modal}
          contato={contato}
          ctx={ctx}
          onFechar={() => setModal(null)}
          onFeito={() => { setModal(null); void carregar(); }}
        />
      )}
    </>
  );
}

/** Versão em seção (guia Contato) — mantida para uso futuro. */
export function FechamentoSecao({ contato }: { contato: ContatoAtivo }) {
  return (
    <GuiaSecao titulo="Vendas" Icon={Trophy} cor="var(--green)">
      <FechamentoBotoes contato={contato} />
    </GuiaSecao>
  );
}

function FechamentoModal({ tipo, contato, ctx, onFechar, onFeito }: { tipo: 'closer' | 'venda'; contato: ContatoAtivo; ctx: ContextoSales; onFechar: () => void; onFeito: () => void }) {
  const op = ctx.opcoes!;
  const [leadNome, setLeadNome] = useState(contato.nome);
  const [valor, setValor] = useState('');
  const [forma, setForma] = useState(op.formas[0]?.valor ?? 'CARTAO');
  const [parcelasCartao, setParcelasCartao] = useState('4');
  const [parcelas, setParcelas] = useState<Record<string, string>>({});
  const [tipoProjeto, setTipoProjeto] = useState('');
  const [lev, setLev] = useState<'' | 'sim' | 'nao'>('');
  const [esp, setEsp] = useState('');
  const [espDesc, setEspDesc] = useState('');
  const [escopo, setEscopo] = useState('');
  const [closerJid, setCloserJid] = useState(ctx.closers?.[0]?.jid ?? '');
  const [propostaId, setPropostaId] = useState(ctx.propostas?.[0]?.id ?? '');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    db.obterFicha(contato.chatId).then((f) => { if (f.nome?.trim()) setLeadNome(f.nome.trim()); }).catch(() => {});
  }, [contato.chatId]);

  const formaSel = op.formas.find((f) => f.valor === forma);
  const pedeDesc = esp === 'MEDICA' || esp === 'MISTA';

  async function confirmar() {
    const base = {
      leadNome: leadNome.trim(),
      escopo: escopo.trim() || null,
      tipoProjeto: tipoProjeto || null,
      levantamentoTecnico: lev === '' ? null : lev === 'sim',
      especialidade: esp || null,
      especialidadeDesc: pedeDesc ? espDesc.trim() || null : null,
    };
    setOcupado(true);
    try {
      if (tipo === 'venda') {
        const v = parseValor(valor);
        if (v === null || v <= 0) throw new Error('Informe o valor da venda.');
        const r = await registrarVendaSales(contato.chatId, {
          ...base,
          valor: String(v),
          formaPagamento: forma,
          parcelasCartao: forma === 'CARTAO' ? Number(parcelasCartao) || null : null,
          parcelas: (formaSel?.parcelas ?? []).map((x) => ({ rotulo: x, valor: String(parseValor(parcelas[x] ?? '') ?? 0) })),
        });
        toast.success(r.enviados ? `Venda registrada. Aviso enviado a ${r.enviados} destinatário(s).` : 'Venda registrada no Sales.');
        r.falhas.forEach((f) => toast.error(f));
      } else {
        if (!closerJid) throw new Error('Escolha o closer.');
        const closer = ctx.closers?.find((c) => c.jid === closerJid);
        const v = valor.trim() ? parseValor(valor) : null;
        const r = await enviarAoCloserSales(contato.chatId, {
          ...base,
          closerJid,
          closerNome: closer?.nome ?? '',
          propostaId: propostaId || null,
          valor: v != null ? String(v) : undefined,
        });
        toast.success(r.enviados ? `Enviado ao Closer pelo seu WhatsApp.` : 'Lead marcado para o Closer.');
        r.falhas.forEach((f) => toast.error(f));
      }
      onFeito();
    } catch (e: any) {
      toast.error(e?.message ?? 'Falha ao registrar.');
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="pointer-events-auto fixed inset-0 z-[70] flex items-center justify-center bg-text/50 p-4">
      <div className="bc-anim-pop flex max-h-[88vh] w-full max-w-[440px] flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-lg" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-shrink-0 items-center justify-between border-b border-border bg-surface-2 px-4 py-3">
          <h3 className="inline-flex items-center gap-1.5 text-[14px] font-bold">
            {tipo === 'venda' ? <BadgeCheck size={15} className="text-success" /> : <Target size={15} className="text-brand" />}
            {tipo === 'venda' ? 'Venda realizada' : 'Enviar ao Closer'} · {ctx.unidadeLabel}
          </h3>
          <button type="button" onClick={onFechar} className="flex-shrink-0 rounded-md border border-border-strong px-2.5 py-1 text-[12px] font-semibold text-text-2 transition hover:bg-surface-2">Fechar</button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <div><label className={rotulo}>Lead</label><input value={leadNome} onChange={(e) => setLeadNome(e.target.value)} className={ent} /></div>

          {tipo === 'closer' && (
            <>
              <div>
                <label className={rotulo}>Closer</label>
                <select value={closerJid} onChange={(e) => setCloserJid(e.target.value)} className={ent}>
                  {(ctx.closers ?? []).length === 0 && <option value="">Nenhum closer configurado (Sales › Notificações)</option>}
                  {(ctx.closers ?? []).map((c) => <option key={c.jid} value={c.jid}>{c.nome}</option>)}
                </select>
              </div>
              <div>
                <label className={rotulo}>Proposta da conversa</label>
                <select value={propostaId} onChange={(e) => setPropostaId(e.target.value)} className={ent}>
                  <option value="">— sem proposta —</option>
                  {(ctx.propostas ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.tipo} · {(p.valorCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} · {new Date(p.criadoEm).toLocaleDateString('pt-BR')}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div><label className={rotulo}>{tipo === 'venda' ? 'Valor da venda' : 'Valor (opcional)'}</label><input value={valor} onChange={(e) => setValor(e.target.value)} placeholder="12.000,00" className={ent} /></div>

          {tipo === 'venda' && (
            <>
              <div>
                <label className={rotulo}>Forma de pagamento</label>
                <select value={forma} onChange={(e) => setForma(e.target.value)} className={ent}>
                  {op.formas.map((f) => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}
                </select>
              </div>
              {forma === 'CARTAO' && (
                <div><label className={rotulo}>Parcelas no cartão</label><input value={parcelasCartao} onChange={(e) => setParcelasCartao(e.target.value.replace(/\D/g, ''))} className={ent} /></div>
              )}
              {formaSel?.parcelas && (
                <div className="grid grid-cols-2 gap-2">
                  {formaSel.parcelas.map((r) => (
                    <div key={r}><label className={rotulo}>{r}</label><input value={parcelas[r] ?? ''} onChange={(e) => setParcelas({ ...parcelas, [r]: e.target.value })} placeholder="0,00" className={ent} /></div>
                  ))}
                </div>
              )}
            </>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={rotulo}>Tipo de projeto</label>
              <select value={tipoProjeto} onChange={(e) => setTipoProjeto(e.target.value)} className={ent}>
                <option value="">—</option>
                {op.tipos.map((t) => <option key={t.valor} value={t.valor}>{t.rotulo}</option>)}
              </select>
            </div>
            <div>
              <label className={rotulo}>Levantamento técnico</label>
              <select value={lev} onChange={(e) => setLev(e.target.value as '' | 'sim' | 'nao')} className={ent}>
                <option value="">—</option><option value="sim">Sim</option><option value="nao">Não</option>
              </select>
            </div>
          </div>
          <div>
            <label className={rotulo}>Especialidade</label>
            <select value={esp} onChange={(e) => setEsp(e.target.value)} className={ent}>
              <option value="">—</option>
              {op.especialidades.map((x) => <option key={x.valor} value={x.valor}>{x.rotulo}</option>)}
            </select>
            {pedeDesc && <input value={espDesc} onChange={(e) => setEspDesc(e.target.value)} placeholder="Qual especialidade?" className={`${ent} mt-1.5`} />}
          </div>
          <div><label className={rotulo}>Escopo</label><textarea value={escopo} onChange={(e) => setEscopo(e.target.value)} rows={3} className="w-full rounded-md border border-border-strong bg-surface px-2.5 py-2 text-[13px] outline-none focus:border-brand" /></div>
        </div>

        <div className="flex-shrink-0 border-t border-border bg-surface-2 p-3">
          <button
            type="button"
            onClick={confirmar}
            disabled={ocupado}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-brand px-3 py-2.5 text-[13.5px] font-bold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {ocupado ? <Loader2 size={15} className="animate-spin" /> : tipo === 'venda' ? <BadgeCheck size={15} /> : <Target size={15} />}
            {tipo === 'venda' ? 'Registrar venda' : 'Enviar ao Closer'}
          </button>
        </div>
      </div>
    </div>
  );
}
