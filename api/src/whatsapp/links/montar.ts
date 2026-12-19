import { filtrarSaida } from '../robo/filtro.js';
import {
  categoriaDaChave, chaveDaPagina, ehChaveLink, ehChaveModelo, nomeDaChave, urlCanonica, urlComRastreio, type ChaveLink,
} from './chaves.js';

/**
 * Trava e montagem dos links do site (Gabriel, 19/12/2026). Tudo aqui é função PURA (sem banco, sem rede).
 *  - `urlParaConversa` é A TRAVA: conversa REAL nunca recebe endereço de teste (rascunho), em hipótese nenhuma.
 *  - `montarEnvio` aplica as regras da solicitação (momentos, limites, repetição, lacunas, frases fixas) e devolve as mensagens (cartões) prontas.
 * A IA só entrega chaves, frases curtas e uma pergunta. O endereço é sempre do cadastro, colado pelo código.
 */
export type EstadoLinks = 'DESLIGADO' | 'TESTE' | 'ATIVO';
export type AmbienteDaConversa = 'TESTE' | 'REAL';
export type Momento = 'PEDIU_FOTO' | 'DUVIDA' | 'HESITOU' | 'VOU_PENSAR' | 'PEDIU_REDE';
export type Iniciativa = 'CLIENTE' | 'ROBO';
export const MOMENTOS: readonly Momento[] = ['PEDIU_FOTO', 'DUVIDA', 'HESITOU', 'VOU_PENSAR', 'PEDIU_REDE'];

export interface ConferenciaLink {
  conferidoEm: string | null; ok: boolean | null; previaOk: boolean | null; erro: string | null; imagem: string | null; titulo: string | null;
  falhas: number; foraCirculacao: boolean;
}
export interface LinkSite {
  lojaId: string; chave: ChaveLink; urlOficial: string | null; urlTeste: string | null; ativoOficial: boolean; ativoTeste: boolean; fotosReais: boolean;
  of: ConferenciaLink; te: ConferenciaLink;
}
export const conferenciaVazia = (): ConferenciaLink => ({ conferidoEm: null, ok: null, previaOk: null, erro: null, imagem: null, titulo: null, falhas: 0, foraCirculacao: false });

// ───────────────────────── A TRAVA ─────────────────────────

export interface UrlResolvida { url: string; imagem: string | null; ambienteDoLink: 'OFICIAL' | 'TESTE' }

const emCirculacao = (c: ConferenciaLink, exigeImagem: boolean) => !c.foraCirculacao && c.previaOk === true && (!exigeImagem || !!c.imagem);

function oficialPronto(l: LinkSite): { url: string; imagem: string | null } | null {
  const instagram = l.chave === 'INSTAGRAM';
  if (!l.ativoOficial || !l.urlOficial) return null;
  if (!instagram && !l.fotosReais) return null;
  // Instagram: vale o endereço do perfil conferido (sem prévia obrigatória; a Meta pode não gerar). Só sai se a última conferência não falhou.
  if (instagram ? l.of.foraCirculacao || l.of.ok === false : !emCirculacao(l.of, true)) return null;
  return { url: l.urlOficial, imagem: instagram ? null : l.of.imagem };
}

function testePronto(l: LinkSite): { url: string; imagem: string | null } | null {
  if (l.chave === 'INSTAGRAM') return null; // o Instagram usa só o campo oficial, nos dois ambientes
  if (!l.ativoTeste || !l.urlTeste || !emCirculacao(l.te, true)) return null;
  return { url: l.urlTeste, imagem: l.te.imagem };
}

/** O recurso funciona para esta conversa? (DESLIGADO: nada. TESTE: só conversa de teste. ATIVO: as duas.) */
export const recursoAtivoPara = (estado: EstadoLinks, ambiente: AmbienteDaConversa): boolean =>
  estado === 'ATIVO' || (estado === 'TESTE' && ambiente === 'TESTE');

/**
 * A TRAVA (Gabriel, 19/12/2026: "rascunho nunca chega a cliente real"). Devolve o endereço que a conversa PODE receber, ou null.
 *  - DESLIGADO: nada.
 *  - Ambiente diferente de 'TESTE' (REAL, valor estranho, qualquer coisa): só no estado ATIVO e só o link OFICIAL pronto. NUNCA url_teste.
 *  - TESTE (estado TESTE ou ATIVO): url_teste se estiver pronta; senão a oficial pelas mesmas regras; senão nada.
 * Para o INSTAGRAM a imagem do cartão é a do SITE no mesmo ambiente (resolvida em montarEnvio); aqui ele vem com imagem null.
 */
export function urlParaConversa(estado: EstadoLinks, ambiente: AmbienteDaConversa, link: LinkSite): UrlResolvida | null {
  if (estado !== 'TESTE' && estado !== 'ATIVO') return null;
  if (ambiente !== 'TESTE') {
    if (estado !== 'ATIVO') return null;
    const o = oficialPronto(link);
    return o ? { ...o, ambienteDoLink: 'OFICIAL' } : null;
  }
  const t = testePronto(link);
  if (t) return { ...t, ambienteDoLink: 'TESTE' };
  const o = oficialPronto(link);
  return o ? { ...o, ambienteDoLink: 'OFICIAL' } : null;
}

// ───────────────────────── regras de ativação (servidor) ─────────────────────────

/** Mensagem de erro se o link NÃO pode ser ativado no ambiente; null se pode. */
export function erroAtivacao(ambiente: 'OFICIAL' | 'TESTE', l: LinkSite): string | null {
  if (ambiente === 'OFICIAL') {
    if (!l.urlOficial) return 'Cadastre a URL oficial antes de ativar.';
    if (l.chave === 'INSTAGRAM') return null; // só o endereço do perfil conferido (feito pelo servidor ao ativar); sem prévia obrigatória
    if (!l.fotosReais) return 'Marque que a página oficial tem fotos reais deste modelo antes de ativar.';
    if (!(l.of.ok && l.of.previaOk) || l.of.foraCirculacao) return 'Teste a URL oficial antes de ativar: a página precisa responder bem e ter a prévia completa.';
    return null;
  }
  if (l.chave === 'INSTAGRAM') return 'O Instagram usa só o endereço oficial, que vale nos dois ambientes.';
  if (!l.urlTeste) return 'Cadastre a URL de teste antes de ativar.';
  if (!(l.te.ok && l.te.previaOk) || l.te.foraCirculacao) return 'Teste a URL de teste antes de ativar: a página precisa responder bem e ter a prévia completa.';
  return null;
}

/** O estado ATIVO exige domínio oficial cadastrado e o SITE oficial conferido ok. */
export function erroEstadoAtivo(dominioOficial: string | null, site: LinkSite | undefined): string | null {
  if (!dominioOficial) return 'Para ativar, cadastre o domínio oficial da empresa.';
  if (!site || !site.urlOficial || !(site.of.ok && site.of.previaOk) || site.of.foraCirculacao) return 'Para ativar, o link oficial do Site (página inicial) precisa estar cadastrado e conferido, com a prévia completa.';
  return null;
}

// ───────────────────────── montagem ─────────────────────────

export interface ItemDecisao { chave: string; frase?: string | null }
export interface DecisaoLink { motivo: Momento; itens: ItemDecisao[]; pergunta?: string | null; resposta_sem_link?: string | null }
export interface EnvioRegistrado { momentoId: string; momento: Momento; iniciativa: Iniciativa; resultado: 'ENVIADA' | 'FALHOU' | 'SEM_PAGINA'; chave: string | null; urlCanonica: string | null }
export interface EntradaMontagem {
  decisao: DecisaoLink; ambiente: AmbienteDaConversa; estado: EstadoLinks;
  cadastro: readonly LinkSite[]; historicoDia: readonly EnvioRegistrado[]; textoCliente: string;
  /** Foto/logo da empresa (https público) para o cartão do Instagram quando o Site não tem imagem de prévia. */
  imagemPadrao?: string | null;
}
export type BloqueioLink = 'RECURSO_INATIVO' | 'MOMENTO_INVALIDO' | 'PRECO' | 'REDE_NAO_PEDIDA' | 'TETO' | 'LIMITE_ROBO' | 'LIMITE_VOU_PENSAR' | 'REPETIDO' | 'SEM_PAGINA';
export interface MensagemLink { chaves: ChaveLink[]; url: string; urlCanonica: string; imagem: string; corpo: string; rodape: string; botao: string }
export interface SaidaMontagem {
  mensagens: MensagemLink[]; lacunas: ChaveLink[]; textoSemLink?: string; bloqueio?: BloqueioLink; iniciativa: Iniciativa; momento: Momento;
  /** Chaves que já tinham sido enviadas no dia (não repetidas). */
  repetidas: ChaveLink[];
  /** A pergunta da decisão foi reprovada (URL, filtro de saída, tamanho): a mensagem sai sem pergunta. */
  perguntaReprovada?: boolean;
  /** Quantas frases do modelo foram trocadas por frase fixa (URL, ambiente, semelhança, tamanho, filtro). */
  frasesTrocadas: number;
}

export const TETO_MOMENTOS = 3;
export const MAX_MODELOS = 3;
export const MAX_FRASE = 220;
export const MAX_CORPO = 1024;

export const FRASE_GERAL = 'Aqui estão os modelos, com fotos reais:';
export const FRASE_INSTALADA = 'Olha ela instalada:';
export const FRASE_PAGINA_CALMA = 'Deixo a página aqui para você olhar com calma:';
export const FRASE_INSTAGRAM_VOU_PENSAR = 'E segue a gente no Instagram para ver os trabalhos novos:';
export const FRASE_INSTAGRAM = 'Esse é o nosso Instagram, com os trabalhos novos:';
export const TEXTO_SEM_PAGINA = 'Dessa eu ainda não tenho página pronta, já deixo separado para te enviar por aqui.';
export const TEXTO_JA_ENVIADO = 'Te mandei a página aqui em cima.';
export const TEXTO_SEM_PAGINA_INSTAGRAM = 'Do Instagram ainda não tenho a página pronta.';

const PRECO_RE = /\b(?:pre[cç]os?|valor(?:es)?|descontos?|parcel\w*|fechamento|custa|custos?)\b|\b(?:quero|vamos|pode|posso)\s+fechar\b|\bquanto\s+(?:fica|sai|cobra|[eé])\b/i;
export const FOTO_RE = /foto|imagem|exemplo|cat[aá]logo|portf[oó]lio|site|ver |mostr|instala/i;
export const REDE_RE = /instagram|insta\b|redes? sociais?/i;
export const REENVIO_RE = /de novo|novamente|outra vez|reenvi|manda (?:a|o)? ?(?:link|p[aá]gina) de novo/i;
const AMBIENTE_RE = /\b(quarto|sala|cozinha|banheiro|escrit[oó]rio|varanda|sacada|su[ií]te|closet|lavanderia|dormit[oó]rio|living|copa|lavabo|corredor|ambiente do cliente)\b/i;
const SEMELHANCA_RE = /parecid|semelhan|igual a(?:o)? (?:seu|sua)|equivalente|como (?:o|a) (?:seu|sua)/i;
const URL_RE = /https?:\/\/\S+|\bwww\.\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|br|app|me|io|ly|gl|co)\b(?:\/\S*)?/i;

const tamanho = (t: string) => [...t].length;

/** Frase do modelo aprovada (já limpa) ou null: sem URL, até 220 caracteres, sem pergunta, sem ambiente do cliente, sem semelhança, aprovada pelo filtro de saída. */
export function frasePermitida(frase: string | null | undefined): string | null {
  const t = (frase ?? '').trim();
  if (!t || URL_RE.test(t) || tamanho(t) > MAX_FRASE || t.includes('?') || AMBIENTE_RE.test(t) || SEMELHANCA_RE.test(t)) return null;
  const f = filtrarSaida(t);
  return f.ok && f.texto ? f.texto : null;
}

/** Pergunta aprovada: uma só, sem URL, até 220 caracteres, aprovada pelo filtro de saída. `reprovada` = veio algo e não passou. */
export function perguntaPermitida(p: string | null | undefined): { texto: string | null; reprovada: boolean } {
  const t = (p ?? '').trim();
  if (!t) return { texto: null, reprovada: false };
  if (URL_RE.test(t) || tamanho(t) > MAX_FRASE || (t.match(/\?/g) ?? []).length > 1) return { texto: null, reprovada: true };
  const f = filtrarSaida(t);
  return f.ok && f.texto ? { texto: f.texto, reprovada: false } : { texto: null, reprovada: true };
}

/** Resposta do robô para quando não sai link: sem URL e aprovada pelo filtro; senão undefined (quem chama usa o texto normal). */
function respostaSemLink(d: DecisaoLink): string | undefined {
  const t = (d.resposta_sem_link ?? '').trim();
  if (!t || URL_RE.test(t)) return undefined;
  const f = filtrarSaida(t);
  return f.ok && f.texto ? f.texto : undefined;
}

export function iniciativaDe(momento: Momento, textoCliente: string): Iniciativa {
  if (momento === 'PEDIU_FOTO') return FOTO_RE.test(textoCliente) ? 'CLIENTE' : 'ROBO';
  if (momento === 'PEDIU_REDE') return 'CLIENTE';
  return 'ROBO';
}

const listar = (nomes: string[]) => (nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`);
const rodapeDe = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, '').slice(0, 60);
const botaoDe = (chave: ChaveLink) => (chave === 'INSTAGRAM' ? 'Ver Instagram' : 'Ver fotos');

export function fraseLacuna(chaves: ChaveLink[]): string {
  if (chaves.length === 1) return chaves[0] === 'INSTAGRAM' ? TEXTO_SEM_PAGINA_INSTAGRAM : `Da ${nomeDaChave(chaves[0]!)} ainda não tenho página pronta.`;
  return `Destas ainda não tenho página pronta: ${listar(chaves.map(nomeDaChave))}.`;
}

interface ItemFinal { chave: ChaveLink; frase?: string | null; fixa?: string }
interface Grupo { chaves: ChaveLink[]; frase?: string | null; fixa?: string; r: UrlResolvida & { imagem: string }; pagina: string }

export function montarEnvio(e: EntradaMontagem): SaidaMontagem {
  const { decisao, ambiente, estado } = e;
  const momento = decisao.motivo;
  const texto = e.textoCliente ?? '';
  const iniciativa = MOMENTOS.includes(momento) ? iniciativaDe(momento, texto) : 'ROBO';
  const vazio: SaidaMontagem = { mensagens: [], lacunas: [], iniciativa, momento, repetidas: [], frasesTrocadas: 0 };
  const semLink = (bloqueio: BloqueioLink): SaidaMontagem => ({ ...vazio, bloqueio, ...(respostaSemLink(decisao) ? { textoSemLink: respostaSemLink(decisao) } : {}) });

  if (!MOMENTOS.includes(momento)) return { ...vazio, bloqueio: 'MOMENTO_INVALIDO' };
  if (!recursoAtivoPara(estado, ambiente)) return { ...vazio, bloqueio: 'RECURSO_INATIVO' }; // desligado (ou cliente real fora do estado ATIVO): o robô segue como hoje
  if (PRECO_RE.test(texto)) return semLink('PRECO');
  if (momento === 'PEDIU_REDE' && !REDE_RE.test(texto)) return semLink('REDE_NAO_PEDIDA');

  // Limites do dia: contam MOMENTOS (não links soltos) que chegaram a ser tentados.
  const momentos = new Map<string, { momento: Momento; iniciativa: Iniciativa }>();
  for (const h of e.historicoDia) if (h.resultado !== 'SEM_PAGINA') momentos.set(h.momentoId, { momento: h.momento, iniciativa: h.iniciativa });
  const lista = [...momentos.values()];
  if (momento === 'VOU_PENSAR') {
    if (lista.some((m) => m.momento === 'VOU_PENSAR')) return semLink('LIMITE_VOU_PENSAR');
  } else {
    if (lista.length >= TETO_MOMENTOS) return semLink('TETO');
    if (iniciativa === 'ROBO' && lista.some((m) => m.iniciativa === 'ROBO' && m.momento !== 'VOU_PENSAR')) return semLink('LIMITE_ROBO');
  }
  const jaEnviadas = new Set(e.historicoDia.filter((h) => h.resultado === 'ENVIADA' && h.urlCanonica).map((h) => chaveDaPagina(h.urlCanonica!)));
  const reenvio = REENVIO_RE.test(texto);

  const mapa = new Map(e.cadastro.map((l) => [l.chave, l] as const));
  const resolver = (chave: ChaveLink): (UrlResolvida & { imagem: string }) | null => {
    const l = mapa.get(chave);
    if (!l) return null;
    const r = urlParaConversa(estado, ambiente, l);
    if (!r) return null;
    if (chave === 'INSTAGRAM') {
      const site = mapa.get('SITE');
      const rs = site ? urlParaConversa(estado, ambiente, site) : null;
      // Conversa de teste: a foto vem do Site de TESTE (nunca do oficial); sem ela, a foto padrão da empresa.
      const doSite = rs && (ambiente !== 'TESTE' || rs.ambienteDoLink === 'TESTE') ? rs.imagem : null;
      const img = doSite ?? e.imagemPadrao ?? null;
      return img ? { ...r, imagem: img } : null; // nunca link pelado: sem foto nenhuma, vira "sem página" e não envia
    }
    return r.imagem ? { ...r, imagem: r.imagem } : null;
  };
  const primeiroResolvivel = (cadeia: ChaveLink[]) => cadeia.find((c) => resolver(c));

  // Itens finais, na ordem do robô (que segue a ordem do cliente). Chave desconhecida é ignorada.
  const dados: ItemDecisao[] = Array.isArray(decisao.itens) ? decisao.itens : [];
  const vistos = new Set<ChaveLink>();
  const itens: ItemFinal[] = [];
  for (const it of dados) {
    if (!it || !ehChaveLink(it.chave) || vistos.has(it.chave)) continue;
    vistos.add(it.chave);
    itens.push({ chave: it.chave, frase: it.frase });
  }
  let finais: ItemFinal[];
  const silencioso = momento === 'VOU_PENSAR'; // lacuna em "vou pensar" não vira aviso: o cliente não pediu a foto
  if (momento === 'PEDIU_REDE') {
    finais = [{ chave: 'INSTAGRAM', frase: (itens.find((i) => i.chave === 'INSTAGRAM') ?? itens[0])?.frase }];
  } else if (momento === 'VOU_PENSAR') {
    const modelo = itens.find((i) => i.chave !== 'INSTAGRAM');
    finais = [modelo ?? { chave: 'PORTFOLIO' }, { chave: 'INSTAGRAM', fixa: FRASE_INSTAGRAM_VOU_PENSAR }];
  } else {
    finais = itens.filter((i) => i.chave !== 'INSTAGRAM'); // Instagram só no "vou pensar" ou quando o cliente pede a rede
    if (!finais.length) finais = [{ chave: 'PORTFOLIO' }];
    const modelos = finais.filter((i) => ehChaveModelo(i.chave));
    if (modelos.length > MAX_MODELOS) {
      const cats = new Set(modelos.map((i) => categoriaDaChave(i.chave)));
      const alvo: ChaveLink = cats.size === 1 && cats.has('CORTINA') ? 'CORTINAS' : cats.size === 1 && cats.has('PERSIANA') ? 'PERSIANAS' : 'PORTFOLIO';
      const cadeia: ChaveLink[] = alvo === 'PORTFOLIO' ? ['PORTFOLIO', 'SITE'] : [alvo, 'PORTFOLIO', 'SITE'];
      finais = [{ chave: primeiroResolvivel(cadeia) ?? alvo, fixa: FRASE_GERAL }];
    }
  }

  // Resolve cada chave. Sem endereço = lacuna (nunca troca por outro modelo).
  const lacunas: ChaveLink[] = [];
  const grupos: Grupo[] = [];
  for (const it of finais) {
    const r = resolver(it.chave);
    if (!r) { lacunas.push(it.chave); continue; }
    const pagina = chaveDaPagina(urlCanonica(r.url));
    const g = grupos.find((x) => x.pagina === pagina);
    if (g) g.chaves.push(it.chave); // mesma página e mesma âncora: um cartão só
    else grupos.push({ chaves: [it.chave], frase: it.frase, fixa: it.fixa, r, pagina });
  }
  const lacunasRegistradas = silencioso ? [] : lacunas;

  // Página já enviada hoje não sai de novo (só se o cliente pediu para mandar de novo).
  const repetidas: ChaveLink[] = [];
  const aEnviar = grupos.filter((g) => {
    if (reenvio || !jaEnviadas.has(g.pagina)) return true;
    repetidas.push(...g.chaves);
    return false;
  });

  const pergunta = momento === 'VOU_PENSAR' ? { texto: null, reprovada: false } : perguntaPermitida(decisao.pergunta);
  const comPergunta = (partes: (string | undefined | null)[]) => partes.filter((p): p is string => !!p).join('\n\n').slice(0, MAX_CORPO);

  if (!aEnviar.length) {
    // Nada para mandar como cartão: texto simples fixo (+ a pergunta).
    if (silencioso) return { ...vazio, lacunas: lacunasRegistradas, repetidas, bloqueio: repetidas.length ? 'REPETIDO' : 'SEM_PAGINA', ...(respostaSemLink(decisao) ? { textoSemLink: respostaSemLink(decisao) } : {}) };
    const frases: string[] = [];
    if (repetidas.length) frases.push(TEXTO_JA_ENVIADO);
    if (lacunas.length) frases.push(repetidas.length ? fraseLacuna(lacunas) : lacunas.length === 1 && lacunas[0] === 'INSTAGRAM' ? TEXTO_SEM_PAGINA_INSTAGRAM : TEXTO_SEM_PAGINA);
    return {
      ...vazio, lacunas: lacunasRegistradas, repetidas, bloqueio: repetidas.length ? 'REPETIDO' : 'SEM_PAGINA',
      textoSemLink: comPergunta([frases.join(' '), pergunta.texto]), perguntaReprovada: pergunta.reprovada || undefined,
    };
  }

  let trocadas = 0;
  const unico = aEnviar.length === 1;
  const mensagens: MensagemLink[] = aEnviar.map((g, i) => {
    const principal = g.chaves[0]!;
    let frase: string;
    if (g.chaves.length > 1) {
      const nomes = g.chaves.map(nomeDaChave);
      frase = g.chaves.length === 2 ? `As duas estão aqui, ${listar(nomes)}:` : `Estão todas aqui, ${listar(nomes)}:`;
    } else if (g.fixa) {
      frase = g.fixa;
    } else {
      const aprovada = frasePermitida(g.frase);
      if (g.frase && !aprovada) trocadas++;
      frase = aprovada ?? (momento === 'VOU_PENSAR' ? FRASE_PAGINA_CALMA
        : principal === 'INSTAGRAM' ? FRASE_INSTAGRAM
        : !ehChaveModelo(principal) ? FRASE_GERAL
        : unico ? FRASE_INSTALADA : `${nomeDaChave(principal)}:`);
    }
    const ultima = i === aEnviar.length - 1;
    return {
      chaves: g.chaves, url: urlComRastreio(g.r.url, principal), urlCanonica: urlCanonica(g.r.url), imagem: g.r.imagem,
      corpo: ultima ? comPergunta([frase, lacunasRegistradas.length ? fraseLacuna(lacunasRegistradas) : null, pergunta.texto]) : frase.slice(0, MAX_CORPO),
      rodape: rodapeDe(g.r.url), botao: botaoDe(principal),
    };
  });
  return { ...vazio, mensagens, lacunas: lacunasRegistradas, repetidas, frasesTrocadas: trocadas, ...(pergunta.reprovada ? { perguntaReprovada: true } : {}) };
}
