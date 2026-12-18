import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Manual do robô (Gabrielly, 18/12/2026), versionado no repositório: api/assets/whatsapp/manual-robo-vN.md.
 * Vale sempre o de MAIOR número. Mudar o manual = arquivo novo (v2, v3...); cada conversa registra a versão usada.
 * O prompt vai da seção "## 1." até antes da "## 10." (roteiros de teste ficam fora do prompt).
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
  const ini = bruto.indexOf('\n## 1. ');
  const fim = bruto.indexOf('\n## 10. ');
  if (ini < 0 || fim < 0 || fim < ini) throw new Error('Manual do robô com formato inesperado (faltam as seções 1 e 10).');
  cache = { versao: `v${melhor[1]}`, texto: bruto.slice(ini + 1, fim).trim() };
  return cache;
}
export const limparCacheManual = () => { cache = null; };
