import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Manual do robô (Gabrielly, 18/12/2026), versionado no repositório: api/assets/whatsapp/manual-robo-vN.md.
 * Vale sempre o de MAIOR número. Mudar o manual = arquivo novo (v2, v3...); cada conversa registra a versão usada.
 * O prompt vai da seção "## 1." até antes da primeira seção marcada "fora do prompt" (roteiros de teste): na v1 é a 10, na v2 é a 11
 * (a seção 10 da v2, exemplos de tom, entra no prompt, como pede o manual).
 * v3 (19/12/2026) não numera as seções: o prompt começa logo depois do título "## Prompt do robô" (a "Instrução ao dev" acima dele
 * fica fora) e vai até o título "## ... fora do prompt" (roteiros de teste). Os exemplos de tom entram.
 */
const PASTA = fileURLToPath(new URL('../../../assets/whatsapp/', import.meta.url));

export interface Manual { versao: string; texto: string }
let cache: Manual | null = null;

export function carregarManual(): Manual {
  if (cache) return cache;
  const arquivos = readdirSync(PASTA).map((a) => /^manual-robo-v(\d+)\.md$/.exec(a)).filter((m): m is RegExpExecArray => !!m)
    .sort((a, b) => Number(b[1]) - Number(a[1]));
  const melhor = arquivos[0];
  if (!melhor) throw new Error('Manual do robô não encontrado em api/assets/whatsapp.');
  const bruto = readFileSync(PASTA + melhor[0], 'utf-8');
  let ini = bruto.indexOf('\n## 1. ');
  if (ini >= 0) ini += 1;
  else {
    const titulo = /\n## Prompt do rob[oô][^\n]*\n/i.exec(bruto);
    if (titulo) ini = titulo.index + titulo[0].length;
  }
  const corte = ini < 0 ? -1 : bruto.slice(ini).search(/\n## [^\n]*fora do prompt/i);
  if (ini < 0 || corte < 0) throw new Error('Manual do robô com formato inesperado (falta a seção 1 ou "## Prompt do robô", ou a seção marcada "fora do prompt").');
  cache = { versao: `v${melhor[1]}`, texto: bruto.slice(ini, ini + corte).trim().replace(/\n-{3,}$/, '').trim() };
  return cache;
}
export const limparCacheManual = () => { cache = null; };
