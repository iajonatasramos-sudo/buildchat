// Corrige o wa-js copiado para public/vendor (roda no prebuild).
//
// wa-js 4.7.x–4.8.6 substitui o genMinimalLinkPreview do WhatsApp por uma
// versão assíncrona. O WhatsApp Web de dez/2026 espera o resultado síncrono no
// compositor: ao digitar ou colar um link, a área da conversa fica em branco
// (wa-js issues #3830/#3834, corrigido em #3832, ainda sem versão no npm).
// Sem a substituição, o WhatsApp gera a prévia sozinho e os envios pelo WPP
// usam a prévia nativa.
//
// Quando sair uma versão do wa-js com a correção, atualizar e apagar isto.
import { readFileSync, writeFileSync } from 'node:fs';

const arq = new URL('../public/vendor/wppconnect-wa.js', import.meta.url);
let js = readFileSync(arq, 'utf8');
const alvo = /\(0,([a-z]{1,2})\.wrapModuleFunction\)\(([a-z]{1,2})\.genMinimalLinkPreview,/g;
const achados = js.match(alvo) ?? [];
if (achados.length !== 1) {
  console.error(`[patch-wa-js] esperava 1 substituição de genMinimalLinkPreview, achei ${achados.length}. Reveja o patch.`);
  process.exit(1);
}
js = js.replace(alvo, '(()=>{})($2.genMinimalLinkPreview,');
writeFileSync(arq, js);
console.log('[patch-wa-js] prévia de link do WhatsApp preservada (genMinimalLinkPreview sem override).');
