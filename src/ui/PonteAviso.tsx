// Aviso quando a ponte com o WhatsApp não conecta (indicador "compat." laranja
// por muito tempo). Acontece principalmente depois de atualizar a extensão com
// a aba já aberta: o Chrome não reinjeta o script da página. A saída é
// recarregar a aba — o botão faz isso.

import { useEffect, useState } from 'react';
import { RefreshCw, Unplug } from 'lucide-react';
import { bridgeDisponivel } from '@/lib/wa';
import { ALTURA_TOPBAR } from './TopBar';
import { emPx } from '@/lib/utils';
import { MARCA } from '@/lib/marca';

/** Quanto tempo sem ponte antes de avisar (o WhatsApp demora a carregar). */
const ESPERA_MS = 25_000;

export function PonteAviso() {
  const [mostrar, setMostrar] = useState(false);
  const [dispensado, setDispensado] = useState(false);

  useEffect(() => {
    const inicio = Date.now();
    const i = window.setInterval(() => {
      const ok = bridgeDisponivel();
      setMostrar(!ok && Date.now() - inicio > ESPERA_MS);
      if (ok) window.clearInterval(i);
    }, 2000);
    return () => window.clearInterval(i);
  }, []);

  if (!mostrar || dispensado) return null;

  return (
    <div
      className="pointer-events-auto fixed left-1/2 z-[80] w-[min(560px,calc(100vw-24px))] -translate-x-1/2 rounded-lg border border-warning/50 bg-surface p-3 shadow-lg"
      style={{ top: emPx(ALTURA_TOPBAR + 10) }}
      role="alert"
    >
      <div className="flex items-start gap-2.5">
        <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-md bg-warning/15 text-warning">
          <Unplug size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold">{MARCA.nome} não conseguiu se conectar ao WhatsApp</div>
          <p className="mt-0.5 text-[12px] leading-snug text-text-2">
            Isso acontece quando a extensão é atualizada com esta aba já aberta. Atualize a página para ativar
            o envio de propostas, avisos e a sincronização.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-[12.5px] font-bold text-white transition hover:opacity-90"
            >
              <RefreshCw size={13} /> OK, atualizar a página
            </button>
            <button
              type="button"
              onClick={() => setDispensado(true)}
              className="rounded-md border border-border-strong px-3 py-1.5 text-[12.5px] font-semibold text-text-2 transition hover:bg-surface-2"
            >
              Agora não
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
