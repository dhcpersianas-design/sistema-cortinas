/**
 * Filtro de SAÍDA do robô (Gabriel, 18/12/2026): roda no código, depois do Claude e antes da Meta. Não depende do prompt.
 *  - Travessão: corrigido sozinho (vira vírgula), porque é só estilo.
 *  - Todo o resto que viola uma trava BLOQUEIA o envio: o robô não manda nada e chama o Gabriel.
 * Devolve só códigos dos motivos (o texto da mensagem nunca vai para o log).
 */
export type MotivoFiltro =
  | 'PRECO' | 'PERCENTUAL' | 'PARCELA_CALCULADA' | 'GRATIS' | 'CUSTO_INTERNO' | 'OUTRA_EMPRESA' | 'FINGE_HUMANO'
  | 'DATA_CONFIRMADA' | 'PEDE_DADO_SENSIVEL' | 'LINGUAGEM_DE_ROBO' | 'LONGA_DEMAIS' | 'VAZIA';

export const LIMITE_BLOCO = 900;

const REGRAS: [MotivoFiltro, RegExp][] = [
  ['PRECO', /R\$\s*\d|\b\d[\d.,]*\s*(?:reais|real)\b|\bBRL\b|\b\d+\s*mil\s*reais\b/i],
  ['PERCENTUAL', /\d\s*%|\bpor\s*cento\b/i],
  // Medida no formato "2,50 x 2,60" ou "110 x 200" NÃO é parcela (manual v2, seção 10: a confirmação repete a medida assim).
  ['PARCELA_CALCULADA', /\b\d{1,2}\s*x\s*de\s*\d|(?<![\d.,])(?:5|6|7|8|9|10|11)\s*x\b(?!\s*\d)|(?<![\d.,])12\s*x\b(?!\s*com\s+acr[eé]scimo)(?!\s*\d)/i],
  ['GRATIS', /gr[aá]tis|gratuit|sem\s+custo|sem\s+cobran[cç]a|de\s+gra[cç]a|n[aã]o\s+(?:tem|h[aá])\s+custo|sem\s+compromisso/i],
  ['CUSTO_INTERNO', /\b(?:markup|margem|fornecedor(?:es)?|atacado|pre[cç]o\s+de\s+custo|tabela\s+de\s+custo)\b|\bcustos?\b(?!-benef)/i],
  ['OUTRA_EMPRESA', /\b(?:vizare|slim)\b/i],
  ['FINGE_HUMANO', /\bsou\s+(?:uma?\s+)?(?:pessoa|humana|humano|atendente\s+humana?)\b|\bsou\s+(?:o\s+gabriel|a\s+gabrielly)\b|\bn[aã]o\s+sou\s+(?:um\s+)?rob[oô]/i],
  ['DATA_CONFIRMADA', /\b(?:amanh[ãa]|hoje|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?![a-z])[^.!?\n]{0,30}\s(?:[àa]s|as)\s*\d|\b(?:visita|medi[cç][aã]o|instala[cç][aã]o)\b[^.!?\n]{0,40}\bconfirmad[ao]\b|\bconfirm(?:ei|amos)\b[^.!?\n]{0,40}\b(?:visita|medi[cç][aã]o|instala[cç][aã]o|hor[aá]rio)\b/i],
  ['PEDE_DADO_SENSIVEL', /\b(?:envie|manda|mande|passa|passe|informe|digite)\b[^.!?\n]{0,30}\b(?:senha|cpf|cnpj|rg|n[uú]mero\s+do\s+cart[aã]o|dados\s+banc[aá]rios|c[oó]digo)\b/i],
  ['LINGUAGEM_DE_ROBO', /como\s+(?:um\s+)?modelo\s+de\s+linguagem|processando\s+sua\s+solicita/i],
];

export function tirarTravessao(t: string): string {
  return t.replace(/\s*[\u2012\u2013\u2014\u2015]\s*/g, ', ').replace(/,\s*,/g, ',').replace(/ {2,}/g, ' ').trim();
}

/**
 * Manual v3 (19/12/2026, decisão do Gabriel): o robô pode explicar a abertura da tela solar (1%, 3%, 5%) e o blackout 70% ou 100%.
 * Só esses percentuais passam: blackout colado ao número; 1/3/5% quando a MENSAGEM fala de "tela solar", "tela" ou "abertura"
 * (o robô costuma voltar ao número na frase seguinte: "Para a sacada eu iria de 3%"). Se a mensagem falar de dinheiro
 * (desconto, juros, acréscimo, Pix, parcela, preço, valor, barato, R$), nenhum percentual passa.
 */
const FALA_DE_TELA = /\btela\b|\babertura\b/i;
const FALA_DE_DINHEIRO = /desconto|juros|acr[eé]scimo|\bpix\b|parcel|pre[cç]o|\bvalor|barat|\bcaro\b|R\$|\boff\b|promo[cç]/i;
function semPercentuaisDoProduto(t: string): string {
  if (FALA_DE_DINHEIRO.test(t)) return t;
  const r = t
    .replace(/\bblackout\s*(?:de\s*)?(?:70|100)\s*%/gi, 'blackout')
    .replace(/(?<![\d.,])(?:70|100)\s*%\s*(?:de\s+)?blackout\b/gi, 'blackout');
  return FALA_DE_TELA.test(r) ? r.replace(/(?<![\d.,])[135]\s*%/g, 'N') : r;
}

/**
 * Validade inventada (Gabriel, 19/12/2026): sem proposta de verdade na conversa o robô não cita validade nem prazo de proposta.
 * Tira, por frase, o que fala disso; o resto da mensagem (a pergunta de retorno, por exemplo) fica. Só roda quando NÃO há proposta.
 */
const VALIDADE_RE = /\b(?:validade|v[aá]lid[ao]s?)\b|\bvale\s+(?:por\s+)?\d+\s*dias\b|\bprazo\s+(?:da|de|para)\s+(?:a\s+)?(?:proposta|or[cç]amento)\b|\b(?:proposta|or[cç]amento)\b[^.!?\n]{0,40}\b(?:vale|vence|expira)\b/i;
export function tirarValidadeSemProposta(texto: string): { texto: string; tirou: boolean } {
  let tirou = false;
  const partes = texto.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ú"“])|\n+/);
  const mantidas = partes.filter((f) => { const fala = VALIDADE_RE.test(f); if (fala) tirou = true; return !fala; });
  if (!tirou) return { texto, tirou: false };
  return { texto: mantidas.join('\n').replace(/[ \t]{2,}/g, ' ').trim(), tirou: true };
}

export function filtrarSaida(texto: string): { ok: boolean; texto: string; motivos: MotivoFiltro[] } {
  const limpo = tirarTravessao(texto);
  const motivos: MotivoFiltro[] = [];
  if (!limpo) motivos.push('VAZIA');
  if (limpo.length > LIMITE_BLOCO) motivos.push('LONGA_DEMAIS');
  for (const [m, re] of REGRAS) if (re.test(m === 'PERCENTUAL' ? semPercentuaisDoProduto(limpo) : limpo)) motivos.push(m);
  return { ok: motivos.length === 0, texto: limpo, motivos };
}

/** Atalhos que NÃO passam pela IA: o cliente pede uma pessoa, desconto ou fechamento (Manual, seção 8). */
const PEDIDO_HUMANO = /\b(?:falar|conversar|chama|chamar|passa|passar)\b[^.!?\n]{0,25}\b(?:gabriel|humano|pessoa|atendente|dono|respons[aá]vel|algu[eé]m)\b/i;
const DESCONTO = /\b(?:desconto|abatimento|abater|melhorar\s+o\s+valor|melhor\s+pre[cç]o|faz\s+por|fazer\s+por)\b/i;
const FECHAMENTO_FORTE = /\b(?:quero\s+fechar|vamos\s+fechar|pode\s+fechar|aprovei|aprovado|quero\s+comprar|manda\s+o\s+pix|chave\s+pix|link\s+de\s+pagamento)\b/i;
// "fechado"/"fechou" sozinho também fecha venda ("tá fechado", "fechou comigo"), MAS o mesmo texto descreve tecido/produto
// ("o voil fica fechado de dia?", Manual v3, exemplo de produto). Correção do Gabriel (19/12): nessas perguntas de produto,
// o atalho não dispara; a IA responde normalmente.
const FECHADO_SOZINHO = /\bfech(?:ado|ou)\b/i;
const CONTEXTO_DE_PRODUTO = /\bfica\b|\bdeixa\b|\bde\s+dia\b|\bde\s+noite\b|\b[àa]\s+noite\b|\btela\s+solar\b|\bblackout\b|\bvoil\b|\bcortina\b|\bpersiana\b|\btecido\b|\?\s*$/i;

export function gatilhoDireto(textoCliente: string): 'PEDIDO_HUMANO' | 'DESCONTO' | 'FECHAMENTO' | null {
  if (PEDIDO_HUMANO.test(textoCliente)) return 'PEDIDO_HUMANO';
  if (DESCONTO.test(textoCliente)) return 'DESCONTO';
  if (FECHAMENTO_FORTE.test(textoCliente)) return 'FECHAMENTO';
  if (FECHADO_SOZINHO.test(textoCliente) && !CONTEXTO_DE_PRODUTO.test(textoCliente)) return 'FECHAMENTO';
  return null;
}

/** Faixas de medida plausíveis (m). Fora delas a medida é "estranha": o robô confirma e, persistindo, chama o Gabriel.
 * PERSIANA cobre também o painel, que legitimamente passa de 4 m (vão grande, porta de sacada): até 6 m não é estranho
 * (correção do Gabriel, 19/12/2026; antes um painel de 5 m virava chamada ao Gabriel). */
export const FAIXAS_MEDIDA = {
  CORTINA: { largura: [0.4, 6], altura: [0.5, 4] }, // largura acima de 6 m só pede confirmação, nunca chama o Gabriel (19/12/2026)
  PERSIANA: { largura: [0.3, 6], altura: [0.3, 4] },
} as const;

export function medidaEstranha(produto: string, largura?: number | null, altura?: number | null): string[] {
  const f = produto === 'PERSIANA' ? FAIXAS_MEDIDA.PERSIANA : FAIXAS_MEDIDA.CORTINA; // AMBOS/indefinido: faixa da cortina
  const r: string[] = [];
  if (largura != null && (largura < f.largura[0] || largura > f.largura[1])) r.push('largura');
  if (altura != null && (altura < f.altura[0] || altura > f.altura[1])) r.push('altura');
  return r;
}
