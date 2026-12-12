// Roda na página do BuildClinic (app.buildclinic.com.br). Se a extensão está
// sem conta, pede ao próprio site uma sessão para ela — pedido de mesma origem,
// o cookie de login vai normalmente. A aba do WhatsApp pega em
// chrome.storage (`bc2_sso_entregue`) e entra sozinha.
(() => {
  const DEZ_MIN = 10 * 60_000;
  let tentativas = 0;
  async function tentar() {
    if (++tentativas > 20) return clearInterval(timer);
    const st = await chrome.storage.local.get(['bc2_sessao', 'bc2_sso_desligado', 'bc2_sso_pedido']);
    if (st.bc2_sessao) return clearInterval(timer);
    const pedido = st.bc2_sso_pedido && Date.now() - st.bc2_sso_pedido < DEZ_MIN;
    if (st.bc2_sso_desligado && !pedido) return clearInterval(timer);
    try {
      const r = await fetch('/api/buildchat/sessao-web', { method: 'POST', credentials: 'same-origin' });
      const j = await r.json().catch(() => null);
      if (!j?.ok || !j.access_token) return; // ainda não logado no site: tenta de novo
      await chrome.storage.local.set({ bc2_sso_entregue: { access_token: j.access_token, refresh_token: j.refresh_token, em: Date.now() } });
      await chrome.storage.local.remove('bc2_sso_pedido');
      clearInterval(timer);
    } catch {
      /* rede: tenta de novo */
    }
  }
  const timer = setInterval(tentar, 15_000);
  tentar();
})();
