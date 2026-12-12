// Roda ANTES do wa-js (world MAIN). O wa-js intercepta a prévia de link do
// próprio WhatsApp e tenta primeiro servidores de terceiros
// (uppermesh/titanchat/cloudtrix). Eles caíram, e um servidor que não responde
// deixava o envio de qualquer mensagem com link travado — além de mandar os
// links da conversa para fora. Lista vazia = o WhatsApp gera a prévia sozinho.
window.WPPConfig = Object.assign({}, window.WPPConfig, { linkPreviewApiServers: [] });
