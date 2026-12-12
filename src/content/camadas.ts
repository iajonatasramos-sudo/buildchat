// Camadas de tela cheia do WhatsApp (visualizador de foto/vídeo/PDF, janelas)
// não podem ficar atrás da nossa barra do topo.
//
// A extensão empurra o `#app` para baixo da barra, mas essas camadas são
// `position: fixed` presas ao topo da JANELA — o cabeçalho delas (baixar,
// encaminhar, fechar) ficava escondido atrás da barra.
//
// Sem procurar classe do WhatsApp (mudam a cada versão): olha o que está
// ATRÁS da barra (document.elementsFromPoint). Normalmente ali não há nada do
// WhatsApp; se houver, é uma camada vazando — sobe até o ancestral `fixed`
// mais externo e encaixa abaixo da barra, na mesma largura do `#app`.

import { ALTURA_TOPBAR } from '@/ui/TopBar';
import { LARGURA_TRILHO } from '@/lib/store';
import { aoMudarDom } from '@/lib/dom';

const CLASSE = 'bc-camada';
const CLASSE_LARGA = 'bc-camada-larga';

function nossa(el: Element): boolean {
  return !!el.closest('[id^="buildchat2"]');
}

/** Ancestral `position: fixed` mais externo (fora o #app e o body). */
function raizFixa(el: Element): HTMLElement | null {
  let achado: HTMLElement | null = null;
  for (let n: Element | null = el; n && n !== document.body && n.id !== 'app'; n = n.parentElement) {
    if (n instanceof HTMLElement && getComputedStyle(n).position === 'fixed') achado = n;
  }
  return achado;
}

function encaixar(el: HTMLElement) {
  if (el.classList.contains(CLASSE)) return;
  const r = el.getBoundingClientRect();
  el.classList.add(CLASSE);
  if (r.width >= window.innerWidth * 0.9) el.classList.add(CLASSE_LARGA);
  if (r.height >= window.innerHeight * 0.8) el.style.setProperty('height', `calc(100vh - ${ALTURA_TOPBAR}px)`, 'important');
}

function conferir() {
  const y = Math.round(ALTURA_TOPBAR / 2);
  for (const x of [0.25, 0.5, 0.75].map((f) => Math.round(window.innerWidth * f))) {
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === document.documentElement || el === document.body || nossa(el)) continue;
      // Fixa em qualquer lugar; ou, fora do #app, o filho direto do body que a contém.
      const raiz = raizFixa(el) ?? (el.closest('#app') ? null : (([...document.body.children].find((c) => c.contains(el)) as HTMLElement | undefined) ?? null));
      if (raiz && !nossa(raiz)) encaixar(raiz);
    }
  }
}

export function montarCamadas() {
  const estilo = document.createElement('style');
  estilo.id = 'buildchat2-camadas';
  estilo.textContent = `
    .${CLASSE} { top: ${ALTURA_TOPBAR}px !important; max-height: calc(100vh - ${ALTURA_TOPBAR}px) !important; }
    .${CLASSE_LARGA} { left: 0 !important; right: auto !important; width: calc(100vw - ${LARGURA_TRILHO}px) !important; }
    html.bc-gaveta .${CLASSE_LARGA} { width: calc(100vw - 353px) !important; }
  `;
  document.head.appendChild(estilo);
  aoMudarDom(conferir, 250);
}
