/**
 * Cores do produto (pedido do Gabriel, 01/12/2026).
 *
 * O produto continua com UM SKU (nome + coleção). As cores são opções do mesmo produto:
 * no cadastro, o campo "Coleção / cor" aceita várias cores separadas por vírgula ou ponto e
 * vírgula ("BRANCO;BEGE;PALHA;ROSA"). Sem separador o campo segue como texto livre (como antes).
 *
 * Onde fica guardado: `metadata_tecnica.cores` = [{ nome, alerta }]. O servidor monta essa lista
 * ao salvar o produto (tela ou planilha) com `sincronizarCores`, mantendo o alerta de cada cor
 * que já existia. Como vem dentro do metadata, chega ao motor e ao app offline sem nada a mais.
 *
 * No orçamento a escolha fica na entrada do item: `entrada.cores` = { [sku]: nome da cor }
 * (persiana: o SKU da persiana; cortina: tecido, forro e trilho). Serve também para os modelos
 * prontos (de cortina ou de persiana): basta gravar a cor em `entrada.cores[sku]`.
 *
 * Regras (alertas só para o vendedor, nunca no PDF):
 * - produto com cores e nenhuma escolhida: CRÍTICO, o orçamento não pode ser enviado;
 * - cor que saiu do cadastro: CRÍTICO, escolha outra;
 * - "Em falta": ATENÇÃO, só avisa (confirme o prazo com o fornecedor);
 * - "Fora de linha": CRÍTICO, some da lista e não pode ser enviada ao cliente.
 */
import type { Alerta, Catalogo, Produto } from './tipos.js';

export const ALERTAS_COR = ['DISPONIVEL', 'EM_FALTA', 'FORA_DE_LINHA'] as const;
export type AlertaCor = typeof ALERTAS_COR[number];
export const ROTULO_ALERTA_COR: Record<AlertaCor, string> = {
  DISPONIVEL: 'Disponível',
  EM_FALTA: 'Em falta (temporário)',
  FORA_DE_LINHA: 'Fora de linha',
};

export interface CorProduto {
  nome: string;
  alerta: AlertaCor;
}

/** Limite do campo Coleção / cor (cabe uma coleção grande inteira). */
export const MAX_TEXTO_CORES = 2000;
export const MAX_CORES = 200;

/** Chave de comparação: sem acento, sem diferença de maiúscula e espaços. */
export const chaveCor = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toUpperCase();

/** O texto tem lista de cores? (só quando há , ou ; ou quebra de linha, ao colar uma coluna) */
export const temSeparadorCores = (texto: string | null | undefined) => /[,;\n]/.test(texto ?? '');

/**
 * "BRANCO; bege ,PALHA;;BRANCO" -> ["BRANCO", "bege", "PALHA"]. Sem separador = [] (texto livre).
 * Tira espaços e repetidas (a primeira grafia vale).
 */
export function lerListaCores(texto: string | null | undefined): string[] {
  if (!temSeparadorCores(texto)) return [];
  const vistos = new Set<string>();
  const r: string[] = [];
  for (const parte of String(texto).split(/[,;\n]/)) {
    const nome = parte.trim().replace(/\s+/g, ' ');
    if (!nome || vistos.has(chaveCor(nome))) continue;
    vistos.add(chaveCor(nome));
    r.push(nome.slice(0, 60));
  }
  return r.slice(0, MAX_CORES);
}

/** Lista de cores guardada no metadata (tolerante a dado antigo ou malformado). */
export function coresDoMetadata(metadata: Record<string, unknown> | null | undefined): CorProduto[] {
  const v = metadata?.['cores'];
  if (!Array.isArray(v)) return [];
  return v.flatMap((c): CorProduto[] => {
    if (!c || typeof c !== 'object') return [];
    const nome = String((c as { nome?: unknown }).nome ?? '').trim();
    const a = String((c as { alerta?: unknown }).alerta ?? 'DISPONIVEL');
    return nome ? [{ nome, alerta: (ALERTAS_COR as readonly string[]).includes(a) ? a as AlertaCor : 'DISPONIVEL' }] : [];
  });
}

/** Cores do produto para escolher no orçamento. Menos de 2 cores = nada para escolher. */
export function coresDoProduto(p: Pick<Produto, 'metadata'> | null | undefined): CorProduto[] {
  const cores = coresDoMetadata(p?.metadata);
  return cores.length >= 2 ? cores : [];
}

/**
 * Monta o metadata com a lista de cores a partir do texto "Coleção / cor".
 * `alertas` (opcional) = o que o administrador marcou agora na tela ({ nome: alerta });
 * cor sem marcação mantém o alerta que já tinha. Sem lista no texto, tira `cores` do metadata.
 */
export function sincronizarCores(
  texto: string | null | undefined,
  metadata: Record<string, unknown> | null | undefined,
  alertas?: Record<string, string> | null,
): Record<string, unknown> {
  const base = { ...(metadata ?? {}) };
  const nomes = lerListaCores(texto);
  if (nomes.length < 2) { delete base['cores']; return base; }
  const anteriores = new Map(coresDoMetadata(metadata).map((c) => [chaveCor(c.nome), c.alerta]));
  const marcados = new Map(Object.entries(alertas ?? {}).map(([k, v]) => [chaveCor(k), v]));
  base['cores'] = nomes.map((nome): CorProduto => {
    const m = marcados.get(chaveCor(nome));
    const alerta = m && (ALERTAS_COR as readonly string[]).includes(m) ? m as AlertaCor : anteriores.get(chaveCor(nome)) ?? 'DISPONIVEL';
    return { nome, alerta };
  });
  return base;
}

/** Acha a cor do cadastro pelo nome escolhido (sem diferença de acento/maiúscula). */
export function acharCor(p: Pick<Produto, 'metadata'> | null | undefined, nome: string | null | undefined): CorProduto | undefined {
  if (!nome) return undefined;
  const k = chaveCor(nome);
  return coresDoProduto(p).find((c) => chaveCor(c.nome) === k);
}

/** Entrada mínima do item que interessa às cores (persiana ou cortina). */
type EntradaComCores = {
  sku?: string;
  tecido?: { sku: string };
  forro?: { sku: string };
  skus?: Record<string, string | undefined>;
  cores?: Record<string, string>;
};

/** SKUs do item em que o vendedor escolhe a cor: persiana; tecido, forro e trilho da cortina. */
export function skusComEscolhaDeCor(tipo: string, e: EntradaComCores): string[] {
  const l = tipo === 'PERSIANA' ? [e.sku] : tipo === 'CORTINA' ? [e.tecido?.sku, e.forro?.sku, e.skus?.['trilho']] : [];
  return [...new Set(l.filter((s): s is string => Boolean(s)))];
}

/** Cor escolhida para o SKU no item (ou undefined). */
export const corEscolhida = (e: { cores?: Record<string, string> } | null | undefined, sku: string) => {
  const v = e?.cores?.[sku];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

/** Alertas de cor do item (entram em calcularItem; só o vendedor vê). */
export function alertasCores(tipo: string, e: EntradaComCores, catalogo: Catalogo): Alerta[] {
  const r: Alerta[] = [];
  for (const sku of skusComEscolhaDeCor(tipo, e)) {
    let p: Produto;
    try { p = catalogo.obter(sku); } catch { continue; }
    const cores = coresDoProduto(p);
    if (cores.length === 0) continue;
    const nome = `${p.nome} (${p.sku})`;
    const escolhida = corEscolhida(e, sku);
    if (!escolhida) {
      r.push({ codigo: 'COR_NAO_ESCOLHIDA', severidade: 'CRITICO', mensagem: `Escolha a cor de ${nome}: o orçamento não pode ser enviado sem ela.` });
      continue;
    }
    const c = acharCor(p, escolhida);
    if (!c) {
      r.push({ codigo: 'COR_FORA_DO_CADASTRO', severidade: 'CRITICO', mensagem: `A cor ${escolhida} não está mais no cadastro de ${nome}. Escolha outra.` });
    } else if (c.alerta === 'EM_FALTA') {
      r.push({ codigo: 'COR_EM_FALTA', severidade: 'ATENCAO', mensagem: `A cor ${c.nome} de ${nome} está em falta. Confirme o prazo com o fornecedor antes de fechar.` });
    } else if (c.alerta === 'FORA_DE_LINHA') {
      r.push({ codigo: 'COR_FORA_DE_LINHA', severidade: 'CRITICO', mensagem: `A cor ${c.nome} de ${nome} saiu de linha: troque a cor. O orçamento não pode ser enviado com ela.` });
    }
  }
  return r;
}

/** Códigos de alerta de cor que impedem o envio ao cliente. */
export const ALERTAS_COR_BLOQUEIAM = new Set(['COR_NAO_ESCOLHIDA', 'COR_FORA_DO_CADASTRO', 'COR_FORA_DE_LINHA']);

/** Nome da cor como vai para o cliente e para a compra (a grafia do cadastro). */
export function nomeCorDoItem(e: EntradaComCores, sku: string, catalogo: Catalogo): string | undefined {
  const escolhida = corEscolhida(e, sku);
  if (!escolhida) return undefined;
  let p: Produto | undefined;
  try { p = catalogo.obter(sku); } catch { p = undefined; }
  return acharCor(p, escolhida)?.nome ?? escolhida;
}
