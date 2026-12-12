
import { CABECALHO_SEGREDO } from '@/lib/marca';
import { API_BASE } from '@/lib/config';// Service worker — roteia eventos da extensão para o webhook configurado.

type MsgWebhook = { type: 'bc:webhook'; event: string; payload: unknown };

function getWebhookUrl(): Promise<string> {
  return new Promise((resolve) => {
    chrome.storage.local.get('bc2_settings', (res) => {
      resolve((res.bc2_settings?.webhookUrl as string) ?? '');
    });
  });
}

chrome.runtime.onMessage.addListener((msg: MsgWebhook, _sender, sendResponse) => {
  if (msg?.type !== 'bc:webhook') return;
  (async () => {
    const url = await getWebhookUrl();
    if (!url) {
      sendResponse({ ok: false, erro: 'Webhook não configurado.' });
      return;
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'buildchat', event: msg.event, payload: msg.payload }),
      });
      sendResponse({ ok: res.ok, status: res.status });
    } catch (e: any) {
      sendResponse({ ok: false, erro: e?.message ?? 'Falha no webhook.' });
    }
  })();
  return true; // resposta assíncrona
});

// Login automático: se o navegador está logado no BuildClinic, o servidor emite
// uma sessão própria para a extensão. Só o service worker leva o cookie do site
// (o content script roda com a origem do WhatsApp). Sem import() dinâmico aqui:
// o Chrome proíbe import() em service worker.
type MsgSso = { type: 'bc:sso' };
chrome.runtime.onMessage.addListener((msg: MsgSso, _sender, sendResponse) => {
  if (msg?.type !== 'bc:sso') return;
  (async () => {
    try {
      // O Chrome não manda cookie SameSite em pedido da extensão: lê o login do
      // site (cookies sb-*) e manda num cabeçalho.
      const url = `${API_BASE}/`;
      const doSite = (await chrome.cookies.getAll({ url })).filter((c) => c.name.startsWith('sb-')).map((c) => ({ name: c.name, value: c.value }));
      const res = await fetch(`${API_BASE}/api/buildchat/sessao-web`, {
        method: 'POST',
        credentials: 'include',
        headers: doSite.length ? { 'X-BC-Web-Cookies': JSON.stringify(doSite) } : {},
      });
      const r = await res.json().catch(() => ({ ok: false, erro: `http_${res.status}` }));
      // Servidor renovou o login do site (token vencido): regrava pra o site seguir logado.
      const site = r?.cookiesSite as { gravar: { name: string; value: string }[]; apagar: string[] } | null | undefined;
      if (site) {
        const expirationDate = Math.floor(Date.now() / 1000) + 400 * 24 * 3600;
        for (const c of site.gravar) await chrome.cookies.set({ url, name: c.name, value: c.value, path: '/', sameSite: 'lax', expirationDate });
        for (const n of site.apagar) await chrome.cookies.remove({ url, name: n });
      }
      sendResponse({ ok: !!r?.ok, access_token: r?.access_token, refresh_token: r?.refresh_token, erro: r?.erro });
    } catch (e: any) {
      sendResponse({ ok: false, erro: e?.message ?? 'rede' });
    }
  })();
  return true;
});

chrome.runtime.onInstalled.addListener((detalhes) => {
  console.log('[BuildChat] instalado:', detalhes.reason);
  // O Chrome não reinjeta o script da página em abas já abertas depois de uma
  // atualização — a ponte com o WhatsApp ficaria "compat." até um F5. Então
  // recarregamos as abas do WhatsApp Web na hora.
  if (detalhes.reason === 'update' || detalhes.reason === 'install') {
    chrome.tabs.query({ url: 'https://web.whatsapp.com/*' }, (abas) => {
      for (const aba of abas) if (aba.id) chrome.tabs.reload(aba.id, {}, () => void chrome.runtime.lastError);
    });
  }
});

// ── Automações ──────────────────────────────────────────────────────────────
// A fila de execuções vive no content script (o WhatsApp é o da aba). O
// service worker só garante que ela seja olhada mesmo quando a aba está
// parada em segundo plano: um alarme por minuto manda "bc:fila".
chrome.alarms.create('bc:fila', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarme) => {
  if (alarme.name !== 'bc:fila') return;
  chrome.tabs.query({ url: 'https://web.whatsapp.com/*' }, (abas) => {
    for (const aba of abas) if (aba.id) chrome.tabs.sendMessage(aba.id, { type: 'bc:fila' }, () => void chrome.runtime.lastError);
  });
});

// Webhook com URL própria: o das Automações (com segredo) e o da barra lateral
// ("WebHooks"). Os dois saem daqui porque a URL é de qualquer domínio.
type MsgWebhookAuto = { type: 'bc:webhook:auto' | 'bc:webhook:saida'; url: string; segredo?: string; event: string; payload: unknown };
chrome.runtime.onMessage.addListener((msg: MsgWebhookAuto, _sender, sendResponse) => {
  if (msg?.type !== 'bc:webhook:auto' && msg?.type !== 'bc:webhook:saida') return;
  (async () => {
    const corpo = JSON.stringify({ source: 'buildchat', event: msg.event, payload: msg.payload });
    try {
      const res = await fetch(msg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(msg.segredo ? { [CABECALHO_SEGREDO]: msg.segredo } : {}) },
        body: corpo,
      });
      sendResponse({ ok: res.ok, status: res.status });
    } catch {
      // Sem permissão para o domínio (ou sem CORS do outro lado), o navegador
      // barra a resposta. O envio "cego" ainda entrega o corpo: vai como
      // text/plain, que não exige verificação prévia (preflight). O preço é
      // não saber o que o destino respondeu.
      try {
        await fetch(msg.url, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: corpo,
        });
        sendResponse({ ok: true, semConfirmacao: true });
      } catch (e: any) {
        sendResponse({ ok: false, erro: e?.message ?? 'Falha no webhook.' });
      }
    }
  })();
  return true;
});

// ── Permissão do domínio do WebHook ─────────────────────────────────────────
// `chrome.permissions` não existe no content script, e `request` exige um
// gesto do usuário (que o service worker não tem). Então: a consulta vem para
// cá e o PEDIDO acontece numa página da extensão, aberta daqui.
type MsgPermissao = { type: 'bc:permissao:tem' | 'bc:permissao:abrir'; origem: string };
chrome.runtime.onMessage.addListener((msg: MsgPermissao, _sender, sendResponse) => {
  if (msg?.type === 'bc:permissao:tem') {
    chrome.permissions.contains({ origins: [msg.origem] }, (tem) =>
      sendResponse({ tem: !!tem && !chrome.runtime.lastError }),
    );
    return true;
  }
  if (msg?.type === 'bc:permissao:abrir') {
    chrome.tabs.create({ url: chrome.runtime.getURL(`permissao.html?origem=${encodeURIComponent(msg.origem)}`) });
    sendResponse({ ok: true });
    return true;
  }
  return undefined;
});
