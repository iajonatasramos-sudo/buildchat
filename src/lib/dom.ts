// UM observador de DOM para a extensão inteira, com throttle por assinante.
//
// O WhatsApp Web muta o DOM sem parar (lista de conversas, mensagens,
// "digitando…"). Cada MutationObserver com `subtree: true` no <body> recebe
// TODAS essas mutações — com 7 observadores independentes fazendo
// querySelector a cada mutação, a aba passava de 100% de CPU. Aqui o body é
// observado uma vez só e cada interessado é avisado no máximo a cada N ms.

type Assinante = { cb: () => void; intervalo: number; sujo: boolean; timer: number };

const assinantes = new Set<Assinante>();
let obs: MutationObserver | null = null;

function garantirObservador() {
  if (obs) return;
  obs = new MutationObserver(() => {
    for (const a of assinantes) {
      if (a.timer) {
        a.sujo = true; // já tem disparo agendado: só marca
        continue;
      }
      a.timer = window.setTimeout(() => {
        a.timer = 0;
        a.sujo = false;
        try {
          a.cb();
        } catch (e) {
          console.warn('[BuildChat] observador:', e);
        }
      }, a.intervalo);
    }
  });
  const iniciar = () => obs!.observe(document.body, { childList: true, subtree: true, characterData: true });
  if (document.body) iniciar();
  else document.addEventListener('DOMContentLoaded', iniciar, { once: true });
}

/**
 * Chama `cb` quando o DOM mudar, no máximo uma vez a cada `intervaloMs`
 * (trailing: a última mudança da janela sempre gera uma chamada).
 * Devolve a função que cancela a assinatura.
 */
export function aoMudarDom(cb: () => void, intervaloMs = 300): () => void {
  const a: Assinante = { cb, intervalo: intervaloMs, sujo: false, timer: 0 };
  assinantes.add(a);
  garantirObservador();
  return () => {
    assinantes.delete(a);
    if (a.timer) window.clearTimeout(a.timer);
  };
}
