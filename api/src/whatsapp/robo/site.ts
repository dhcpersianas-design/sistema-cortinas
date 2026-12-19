import type { Banco } from '../../db/conexao.js';
import type { ConfigWhatsapp } from '../../config.js';
import { ambienteDaConversaId, type AmbienteConversa } from '../servico.js';
import { nomeDaChave, TODAS_CHAVES, type ChaveLink } from '../links/chaves.js';
import { imagemPadraoLoja, lerConfigLinks, lerHistoricoDia, lerLinks } from '../links/cadastro.js';
import {
  montarEnvio, recursoAtivoPara, TETO_MOMENTOS, urlParaConversa, type DecisaoLink, type EnvioRegistrado, type EstadoLinks, type LinkSite, type SaidaMontagem,
} from '../links/montar.js';

/**
 * Peças do robô para o envio do site (Gabriel, 19/12/2026): nenhuma URL vai ao cliente pelo texto do modelo, nenhuma URL do cliente vai ao modelo,
 * o contexto dinâmico diz ao modelo o que ele pode pedir (só chaves, nunca endereço) e a SOMBRA monta a sugestão sem enviar nada.
 */

// ───────────────────────── URL fora do texto ─────────────────────────

const TLDS = '(?:com|net|org|br|app|me|io|ly|gl|co|info|biz|site|online|shop|store|link|xyz|tv|be|gg|dev|page|click|top|ws|cc)';
const FIM = '[^\\s<>"\')\\]]';
const URL_GLOBAL = new RegExp(`https?:\\/\\/${FIM}+|\\bwww\\.${FIM}+|\\b[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.${TLDS}\\b(?:\\/${FIM}*)?`, 'gi');
const PONTUACAO_FINAL = /[.,;:!?]+$/;

export const MARCA_LINK_CLIENTE = '[link enviado pelo cliente: o robô não abre nem repete]';

function trocarUrls(texto: string, troca: (pontuacaoFinal: string) => string): { texto: string; quantas: number } {
  let quantas = 0;
  const novo = texto.replace(URL_GLOBAL, (m) => { quantas++; return troca(PONTUACAO_FINAL.exec(m)?.[0] ?? ''); });
  return { texto: novo, quantas };
}

/** Tira URLs e endereços de domínio do texto que o modelo escreveu. Devolve também quantas saíram (vira FILTRO_URL no log). */
export function removerUrls(texto: string): { texto: string; quantas: number } {
  const r = trocarUrls(texto, (p) => p);
  if (!r.quantas) return r;
  const limpo = r.texto.split('\n').map((l) => l.replace(/[ \t]{2,}/g, ' ').replace(/ +([,.;:!?])/g, '$1').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { texto: limpo, quantas: r.quantas };
}

/** Texto do cliente como o modelo o vê: o endereço some e entra o aviso de que o robô não abre nem repete. */
export function ocultarUrlsDoCliente(texto: string): string {
  return trocarUrls(texto, (p) => `${MARCA_LINK_CLIENTE}${p}`).texto;
}

/** Como a mensagem de saída com cartão aparece no histórico do modelo: o texto e a marca, nunca o endereço. */
export function descreverCartao(texto: string | null, chave: string | null): string {
  const base = removerUrls(texto ?? '').texto;
  const nome = chave && (TODAS_CHAVES as readonly string[]).includes(chave) ? nomeDaChave(chave as ChaveLink) : 'site';
  return `${base}${base ? '\n' : ''}[cartão do site enviado: ${nome}]`;
}

// ───────────────────────── contexto dinâmico ─────────────────────────

export const TEXTO_LINKS_INDISPONIVEL = '- Envio de links do site indisponível nesta conversa: se pedirem fotos nossas, siga a regra antiga (chamar_gabriel com motivo FOTOS_NOSSAS).';

export interface ContextoLinks { ativo: boolean; ambiente: AmbienteConversa; estado: EstadoLinks; linha: string }

/** A chave tem página que esta conversa pode receber (mesma regra do montarEnvio, incluindo a imagem do Instagram, que vem do site)? */
function resolvivel(estado: EstadoLinks, ambiente: AmbienteConversa, mapa: Map<ChaveLink, LinkSite>, chave: ChaveLink, imagemPadrao: string | null = null): boolean {
  const l = mapa.get(chave);
  if (!l) return false;
  const r = urlParaConversa(estado, ambiente, l);
  if (!r) return false;
  if (chave === 'INSTAGRAM') {
    const site = mapa.get('SITE');
    const rs = site ? urlParaConversa(estado, ambiente, site) : null;
    return !!(imagemPadrao || (rs?.imagem && (ambiente !== 'TESTE' || rs.ambienteDoLink === 'TESTE')));
  }
  return !!r.imagem;
}

/** Quanto do dia já foi usado: momentos tentados (sem contar lacunas), iniciativa do robô, "vou pensar" e chaves já enviadas. */
export function usoDoDia(hist: readonly EnvioRegistrado[]) {
  const momentos = new Map<string, EnvioRegistrado>();
  for (const h of hist) if (h.resultado !== 'SEM_PAGINA') momentos.set(h.momentoId, h);
  const lista = [...momentos.values()];
  return {
    momentos: lista.length,
    iniciativaRoboUsada: lista.some((m) => m.iniciativa === 'ROBO' && m.momento !== 'VOU_PENSAR'),
    vouPensarUsado: lista.some((m) => m.momento === 'VOU_PENSAR'),
    chavesEnviadas: [...new Set(hist.filter((h) => h.resultado === 'ENVIADA' && h.chave).map((h) => h.chave as string))],
  };
}

/** Linha de contexto sobre o envio de links. NUNCA contém endereço: só chaves, contagens e o que já foi usado hoje. */
export async function contextoLinks(db: Banco, cfg: ConfigWhatsapp, lojaId: string, conversaId: string): Promise<ContextoLinks> {
  const ambiente = await ambienteDaConversaId(db, cfg, lojaId, conversaId);
  const conf = await lerConfigLinks(db, lojaId);
  if (!recursoAtivoPara(conf.estado, ambiente)) return { ativo: false, ambiente, estado: conf.estado, linha: TEXTO_LINKS_INDISPONIVEL };
  const cadastro = await lerLinks(db, lojaId);
  const mapa = new Map(cadastro.map((l) => [l.chave, l] as const));
  const ativas = TODAS_CHAVES.filter((c) => c !== 'INSTAGRAM' && resolvivel(conf.estado, ambiente, mapa, c));
  const uso = usoDoDia(await lerHistoricoDia(db, lojaId, conversaId));
  const linha = [
    '- Envio de links do site disponível nesta conversa, pela ferramenta mostrar_site (você nunca escreve endereço).',
    `Páginas ativas aqui: ${ativas.length ? ativas.join(', ') : 'nenhuma'}.`,
    `Instagram: ${resolvivel(conf.estado, ambiente, mapa, 'INSTAGRAM', await imagemPadraoLoja(db, cfg, lojaId)) ? 'disponível' : 'indisponível'}.`,
    `Hoje nesta conversa: momentos de link usados ${uso.momentos} de ${TETO_MOMENTOS};`,
    `iniciativa sua ${uso.iniciativaRoboUsada ? 'já usada' : 'ainda livre'};`,
    `"vou pensar" ${uso.vouPensarUsado ? 'já enviado' : 'ainda livre'};`,
    `chaves já enviadas hoje: ${uso.chavesEnviadas.length ? uso.chavesEnviadas.join(', ') : 'nenhuma'}.`,
  ].join(' ');
  return { ativo: true, ambiente, estado: conf.estado, linha };
}

// ───────────────────────── SOMBRA ─────────────────────────

/** Mesma montagem do envio, sem enviar nada e sem gravar em wa_links_envios (a SOMBRA não manda nada ao cliente). */
export async function montarSemEnviar(
  db: Banco, cfg: ConfigWhatsapp, a: { lojaId: string; conversaId: string; decisao: DecisaoLink; textoCliente: string },
): Promise<{ ambiente: AmbienteConversa; montagem: SaidaMontagem }> {
  const ambiente = await ambienteDaConversaId(db, cfg, a.lojaId, a.conversaId);
  const conf = await lerConfigLinks(db, a.lojaId);
  const montagem = montarEnvio({
    decisao: a.decisao, ambiente, estado: conf.estado, cadastro: await lerLinks(db, a.lojaId), historicoDia: await lerHistoricoDia(db, a.lojaId, a.conversaId), textoCliente: a.textoCliente,
    imagemPadrao: await imagemPadraoLoja(db, cfg, a.lojaId),
  });
  return { ambiente, montagem };
}

/** Sugestão da SOMBRA: cada frase seguida de "[cartão: <Nome> <url>]", e a pergunta no fim. Só a equipe lê isto (wa_sugestoes). */
export function sugestaoComCartoes(m: SaidaMontagem): string {
  return m.mensagens.map((c) => {
    const [frase, ...resto] = c.corpo.split('\n\n');
    const nomes = c.chaves.map(nomeDaChave).join(' e ');
    return `${frase}\n[cartão: ${nomes} ${c.url}]${resto.length ? `\n\n${resto.join('\n\n')}` : ''}`;
  }).join('\n\n');
}
