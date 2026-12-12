// Entrar com a conta do BuildClinic (login único) + estado da conta na barra do topo.

import { useEffect, useState } from 'react';
import {
  AlertCircle, ArrowRight, Eye, EyeOff, Loader2, Lock, LogOut,
  Mail, ShieldAlert, ShieldCheck, Zap,
} from 'lucide-react';
import { cn, emPx } from '@/lib/utils';
import { ALTURA_TOPBAR } from './TopBar';
import { avaliarLicenca, carregarPerfil, entrar, entrarPeloBuildclinicDetalhe, pedirLoginPeloSite, sair, type Perfil } from '@/lib/auth';
import { API_BASE } from '@/lib/config';
import { servidorConfigurado } from '@/lib/config';
import { modalConta, perfilAtual } from '@/lib/store';
import { fotosDosContatos, getInfoConta } from '@/lib/wa';
import { MARCA } from '@/lib/marca';
import { toast } from './toast';

/** Botão/estado da conta, mostrado no canto direito da barra do topo. */
/** Foto do perfil do WhatsApp conectado, para o botão da conta (cache por aparelho). */
const K_MINHA_FOTO = 'bc2_minha_foto';
function useMinhaFoto(ativo: boolean): string | null {
  const [foto, setFoto] = useState<string | null>(null);
  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    chrome.storage.local.get(K_MINHA_FOTO, (r) => vivo && r[K_MINHA_FOTO] && setFoto(r[K_MINHA_FOTO]));
    // O WPP demora a ficar pronto: tenta a cada 3 s até conseguir (no máximo 1 min).
    let tentativas = 0;
    const buscar = async () => {
      const conta = await getInfoConta();
      if (!conta.id) return false;
      const url = (await fotosDosContatos([conta.id]))[conta.id] ?? null;
      if (!vivo) return true;
      setFoto(url);
      chrome.storage.local.set({ [K_MINHA_FOTO]: url });
      return true;
    };
    const i = window.setInterval(async () => {
      if (++tentativas > 20 || (await buscar())) window.clearInterval(i);
    }, 3000);
    return () => {
      vivo = false;
      window.clearInterval(i);
    };
  }, [ativo]);
  return foto;
}

export function ContaBotao() {
  const [perfil, setPerfil] = useState<Perfil | null>(perfilAtual.get());
  const [menu, setMenu] = useState(false);
  const [fotoQuebrada, setFotoQuebrada] = useState(false);
  const foto = useMinhaFoto(!!perfil);

  useEffect(() => perfilAtual.subscribe(setPerfil), []);

  if (!servidorConfigurado()) return null;

  if (!perfil) {
    return (
      <button
        type="button"
        onClick={() => modalConta.set(true)}
        className="flex-shrink-0 rounded-md border border-brand px-2.5 py-0.5 text-[11.5px] font-bold text-brand transition hover:bg-brand hover:text-white"
      >
        Entrar
      </button>
    );
  }

  const lic = avaliarLicenca(perfil);
  return (
    <div className="relative flex-shrink-0">
      <button
        type="button"
        onClick={() => setMenu((m) => !m)}
        title={`${perfil.nome} — ${perfil.empresa.nome}`}
        className="flex items-center gap-1.5 rounded-md px-2 py-0.5 transition hover:bg-surface-2"
      >
        {/* Foto do WhatsApp conectado; sem foto (ou expirada), a inicial do nome. */}
        {foto && !fotoQuebrada ? (
          <img src={foto} alt="" onError={() => setFotoQuebrada(true)} className="h-[22px] w-[22px] flex-shrink-0 rounded-full object-cover" />
        ) : (
          <span className="grid h-5 w-5 place-items-center rounded-full bg-brand text-[10px] font-bold text-white">
            {perfil.nome.slice(0, 1).toUpperCase()}
          </span>
        )}
        {/* Quem está usando (o nome da clínica fica no menu, abaixo). */}
        <span className="max-w-[140px] truncate text-[11.5px] font-semibold">{perfil.nome}</span>
        <span
          className={cn(
            'rounded-md px-1.5 text-[9.5px] font-bold',
            lic.ativa ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger',
          )}
        >
          {lic.rotulo}
        </span>
      </button>

      {menu && (
        <div
          className="bc-anim-pop absolute right-0 top-full z-[70] mt-1 w-56 overflow-hidden rounded-md border border-border bg-surface shadow-lg"
          onMouseLeave={() => setMenu(false)}
        >
          <div className="border-b border-border px-3 py-2">
            <div className="truncate text-[12.5px] font-bold">{perfil.nome}</div>
            <div className="truncate text-[11px] text-muted">{perfil.email}</div>
            <div className="mt-1 text-[10.5px] text-muted">
              {perfil.papel === 'admin' ? 'Administrador' : 'Usuário'} · {perfil.empresa.nome}
            </div>
          </div>
          {!lic.ativa && (
            <div className="flex items-start gap-1.5 border-b border-border bg-danger/10 px-3 py-2 text-[11px] text-danger">
              <ShieldAlert size={13} className="mt-0.5 flex-shrink-0" />
              {lic.rotulo}. A sincronização fica pausada até a regularização.
            </div>
          )}
          <button
            type="button"
            onClick={async () => {
              await sair();
              perfilAtual.set(null);
              setMenu(false);
              toast.success('Você saiu da conta.');
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] transition hover:bg-surface-2"
          >
            <LogOut size={13} /> Sair
          </button>
        </div>
      )}
    </div>
  );
}

/** Modal de entrar (login único: a conta é a do BuildClinic). */
export function ContaModal() {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [verSenha, setVerSenha] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const fechar = () => modalConta.set(false);
  const podeEnviar = !carregando && /\S+@\S+\.\S+/.test(email) && senha.length >= 6;

  async function usarSessaoDoSite() {
    setErro(null);
    setCarregando(true);
    await pedirLoginPeloSite();
    const r = await entrarPeloBuildclinicDetalhe(true);
    const perfil = r.ok ? await carregarPerfil() : null;
    perfilAtual.set(perfil);
    setCarregando(false);
    if (!perfil) {
      // Abre o BuildClinic: o script da extensão na página pede a sessão ao
      // próprio site e esta aba entra sozinha (chrome.storage.onChanged no App).
      window.open(`${API_BASE}/panel-buildchat`, '_blank');
      setErro(`Abri o BuildClinic numa aba. Se você já está logado lá, esta tela fecha sozinha em alguns segundos; senão, entre no sistema. (${r.ok ? 'perfil' : r.motivo})`);
      return;
    }
    fechar();
    toast.success(`Bem-vindo, ${perfil.nome.split(' ')[0]}.`);
  }

  async function enviar() {
    if (!podeEnviar) return;
    setErro(null);
    setCarregando(true);
    const res = await entrar(email, senha);
    if (!res.ok) {
      setErro(res.erro);
      setCarregando(false);
      return;
    }
    const perfil = await carregarPerfil();
    perfilAtual.set(perfil);
    setCarregando(false);
    if (!perfil) {
      setErro('Sua conta não tem acesso ao Panel BuildChat. Fale com o administrador do BuildClinic.');
      return;
    }
    fechar();
    toast.success(`Bem-vindo, ${perfil.nome.split(' ')[0]}.`);
  }

  return (
    <div
      className="pointer-events-auto fixed inset-x-0 bottom-0 z-[70] flex items-center justify-center bg-text/50 p-4 backdrop-blur-[2px]"
      style={{ top: emPx(ALTURA_TOPBAR) }}
      
    >
      <div
        className="bc-anim-pop flex max-h-full w-full max-w-[380px] flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-lg"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Enter' && enviar()}
      >
        {/* Cabeçalho com a marca */}
        <div className="relative flex-shrink-0 overflow-hidden px-5 pb-3.5 pt-4" style={{ background: 'linear-gradient(135deg, var(--brand) 0%, var(--brand-400) 100%)' }}>
          <button type="button" onClick={fechar} className="absolute right-3 top-3 rounded-md border border-white/40 px-2.5 py-1 text-[12px] font-semibold text-white transition hover:bg-white/15">Fechar</button>
          <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-md bg-white/15 px-2 py-1 text-[11px] font-bold text-white">
            <Zap size={12} /> {MARCA.nome}
          </div>
          <h3 className="text-[19px] font-extrabold leading-tight tracking-tight text-white">
            Entrar com sua conta do BuildClinic
          </h3>
          <p className="mt-1 text-[12px] leading-snug text-white/80">
            Use o mesmo e-mail e senha do sistema BuildClinic.
          </p>
        </div>

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
          <button
            type="button"
            onClick={usarSessaoDoSite}
            disabled={carregando}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-brand px-3 py-2.5 text-[13px] font-bold text-brand transition hover:bg-brand hover:text-white disabled:opacity-40"
          >
            <Zap size={14} /> Usar meu login do BuildClinic
          </button>
          <div className="flex items-center gap-2 text-[10.5px] text-muted">
            <span className="h-px flex-1 bg-border" /> ou e-mail e senha <span className="h-px flex-1 bg-border" />
          </div>
          <Campo label="E-mail" Icone={Mail} valor={email} onChange={setEmail} tipo="email" placeholder="voce@buildclinic.com.br" autoFoco />
          <Campo
            label="Senha"
            Icone={Lock}
            valor={senha}
            onChange={setSenha}
            tipo={verSenha ? 'text' : 'password'}
            placeholder="mínimo 6 caracteres"
            acao={{ Icone: verSenha ? EyeOff : Eye, onClick: () => setVerSenha((v) => !v), titulo: verSenha ? 'Ocultar senha' : 'Mostrar senha' }}
          />

          {erro && (
            <p className="flex items-start gap-1.5 rounded-md border border-danger/40 bg-danger/10 px-2.5 py-2 text-[12px] text-danger">
              <AlertCircle size={14} className="mt-px flex-shrink-0" /> {erro}
            </p>
          )}

          <button
            type="button"
            onClick={enviar}
            disabled={!podeEnviar}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-brand px-3 py-2.5 text-[13.5px] font-bold text-white shadow-md transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {carregando ? <Loader2 size={15} className="animate-spin" /> : null}
            Entrar
            {!carregando && <ArrowRight size={15} />}
          </button>
        </div>

        <div className="flex flex-shrink-0 items-center gap-1.5 border-t border-border bg-surface-2 px-4 py-2 text-[10.5px] text-muted">
          <ShieldCheck size={13} className="flex-shrink-0 text-success" />
          Conversas e arquivos recebidos ficam apenas neste computador.
        </div>
      </div>
    </div>
  );
}

function Campo({
  label, valor, onChange, tipo = 'text', placeholder, Icone, acao, autoFoco,
}: {
  label: string;
  valor: string;
  onChange: (v: string) => void;
  tipo?: string;
  placeholder?: string;
  Icone: typeof Mail;
  acao?: { Icone: typeof Eye; onClick: () => void; titulo: string };
  autoFoco?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-muted">{label}</span>
      <span className="relative block">
        <Icone size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
        <input
          autoFocus={autoFoco}
          type={tipo}
          value={valor}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={cn(
            'h-9 w-full rounded-md border border-border-strong bg-surface pl-8 text-[13px] outline-none transition',
            'focus:border-brand focus:ring-2 focus:ring-brand/25',
            acao ? 'pr-9' : 'pr-2.5',
          )}
        />
        {acao && (
          <button
            type="button"
            title={acao.titulo}
            onClick={acao.onClick}
            className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-muted transition hover:bg-surface-2 hover:text-text-2"
          >
            <acao.Icone size={14} />
          </button>
        )}
      </span>
    </label>
  );
}
