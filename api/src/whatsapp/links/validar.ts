import { type ChaveLink } from './chaves.js';

/**
 * Validação dos endereços e domínios do cadastro de links (Gabriel, 19/12/2026). Funções puras: o servidor chama antes de gravar.
 * Só https, só o domínio cadastrado da empresa, sem encurtador, sem rede social fora do campo do Instagram, sem query string
 * (o código acrescenta o rastreio), sem telefone ou código no caminho.
 */
export type CampoLink = 'OFICIAL' | 'TESTE' | 'INSTAGRAM';
export interface ContextoValidacao { dominioOficial: string | null; dominioTeste: string | null; instagramEmpresa: string | null }
export type ResultadoValidacao = { ok: true; url: string } | { ok: false; erro: string };

const ENCURTADORES = [
  'bit.ly', 'tinyurl.com', 't.co', 'cutt.ly', 'is.gd', 'goo.gl', 'ow.ly', 'linktr.ee', 'rebrand.ly', 'shorturl.at', 'tiny.cc', 'buff.ly',
  'lnkd.in', 'bit.do', 's.id', 'rb.gy', 'v.gd', 't.ly', 'short.io', 'bl.ink', 'l.instagram.com',
];
const REDES_SOCIAIS = [
  'instagram.com', 'instagr.am', 'facebook.com', 'fb.com', 'fb.me', 'fb.watch', 'tiktok.com', 'youtube.com', 'youtu.be', 'x.com', 'twitter.com',
  'wa.me', 'whatsapp.com', 'whatsapp.net', 'linkedin.com', 'pinterest.com', 'pin.it', 't.me', 'telegram.me',
];

const doDominio = (host: string, lista: readonly string[]) => lista.some((d) => host === d || host.endsWith(`.${d}`));
export const ehEncurtador = (host: string) => doDominio(host.toLowerCase(), ENCURTADORES);
export const ehRedeSocial = (host: string) => doDominio(host.toLowerCase(), REDES_SOCIAIS);

/** Perfil do Instagram da empresa em minúsculas, sem "@" (aceita também o endereço do perfil). null se vazio. */
export function perfilInstagram(instagram: string | null | undefined): string | null {
  let v = (instagram ?? '').trim();
  if (!v) return null;
  const m = /instagram\.com\/([^/?#\s]+)/i.exec(v);
  if (m) v = m[1]!;
  v = v.replace(/^@+/, '').toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(v) ? v : null;
}

/** Hosts que um ambiente pode usar: oficial = domínio e www; teste = domínio de teste, domínio oficial e www. */
export function hostsPermitidos(ambiente: 'OFICIAL' | 'TESTE', c: Pick<ContextoValidacao, 'dominioOficial' | 'dominioTeste'>): string[] {
  const of = c.dominioOficial ? [c.dominioOficial, `www.${c.dominioOficial}`] : [];
  if (ambiente === 'OFICIAL') return of;
  return [...(c.dominioTeste ? [c.dominioTeste] : []), ...of];
}

const falha = (erro: string): ResultadoValidacao => ({ ok: false, erro });

/** Validação comum (formato). Devolve a URL já analisada ou o erro. */
function analisar(entrada: string): { ok: true; u: URL } | { ok: false; erro: string } {
  const bruto = (entrada ?? '').trim();
  if (!bruto) return { ok: false, erro: 'Cole o endereço da página.' };
  if (bruto.length > 300) return { ok: false, erro: 'Endereço longo demais (máximo 300 caracteres).' };
  if (/\s/.test(bruto)) return { ok: false, erro: 'O endereço não pode ter espaços.' };
  let u: URL;
  try { u = new URL(bruto); } catch { return { ok: false, erro: 'Endereço inválido. Cole o link completo, começando com https://' }; }
  if (u.protocol !== 'https:') return { ok: false, erro: 'Só endereços https são aceitos.' };
  if (u.username || u.password) return { ok: false, erro: 'O endereço não pode ter usuário nem senha.' };
  if (u.port) return { ok: false, erro: 'O endereço não pode ter porta.' };
  if (u.search || bruto.includes('?')) return { ok: false, erro: 'Tire tudo o que vem depois do "?" no endereço: o sistema acrescenta o rastreio sozinho.' };
  return { ok: true, u };
}

/** Valida e normaliza o endereço de um campo do cadastro. */
export function validarUrlLink(entrada: string, campo: CampoLink, ctx: ContextoValidacao): ResultadoValidacao {
  const a = analisar(entrada);
  if (!a.ok) return falha(a.erro);
  const u = a.u;
  const host = u.hostname.toLowerCase();

  if (campo === 'INSTAGRAM') {
    const perfil = perfilInstagram(ctx.instagramEmpresa);
    if (!perfil) return falha('Cadastre o Instagram em Empresas primeiro.');
    if (host !== 'instagram.com' && host !== 'www.instagram.com') return falha('No campo do Instagram só vale o perfil da empresa, em instagram.com.');
    if (u.hash) return falha('O endereço do Instagram não pode ter âncora (#).');
    const partes = u.pathname.split('/').filter(Boolean);
    if (partes.length !== 1 || partes[0]!.toLowerCase() !== perfil) return falha(`Só o perfil da empresa é aceito: https://www.instagram.com/${perfil}/`);
    return { ok: true, url: `https://www.instagram.com/${perfil}/` };
  }

  // Campos do site (oficial e teste).
  if (ehEncurtador(host)) return falha('Encurtador não é aceito. Use o endereço completo da página.');
  if (ehRedeSocial(host)) return falha('Link de rede social só no campo Instagram.');
  if (u.hash && !/^#[A-Za-z0-9_-]+$/.test(u.hash)) return falha('Âncora inválida: use só letras, números, "-" e "_" depois do #.');
  if (/\d{8,}/.test(`${decodeURIComponentSeguro(u.pathname)}${u.hash}`)) return falha('O endereço tem uma sequência longa de números (parece telefone ou código). Use o endereço público da página.');

  const hostsOficial = hostsPermitidos('OFICIAL', ctx);
  if (!ctx.dominioOficial) return falha('Cadastre o domínio oficial da empresa primeiro.');
  if (campo === 'OFICIAL') {
    if (hostsOficial.includes(host)) return { ok: true, url: normalizar(u) };
    if (ctx.dominioTeste && host === ctx.dominioTeste) return falha('Endereço de rascunho só no campo de teste.');
    return falha(`Domínio não permitido: o link oficial precisa ser de ${ctx.dominioOficial}.`);
  }
  if (hostsPermitidos('TESTE', ctx).includes(host)) return { ok: true, url: normalizar(u) };
  return falha(`Domínio não permitido: o link de teste precisa ser de ${ctx.dominioTeste ?? ctx.dominioOficial}${ctx.dominioTeste ? ` ou de ${ctx.dominioOficial}` : ''}.`);
}

function decodeURIComponentSeguro(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** Endereço guardado: host em minúsculas (a classe URL já faz), sem query, com a âncora. */
function normalizar(u: URL): string {
  const n = new URL(u.toString());
  n.search = '';
  return n.toString();
}

export type ResultadoDominio = { ok: true; dominio: string } | { ok: false; erro: string };

/** Domínio da empresa (hostname puro, sem https nem barra, com pelo menos um ponto, sem encurtador nem rede social). */
export function validarDominio(entrada: string): ResultadoDominio {
  const d = (entrada ?? '').trim().toLowerCase();
  if (!d) return { ok: false, erro: 'Informe o domínio.' };
  if (/[:/?#@\s]/.test(d)) return { ok: false, erro: 'Informe só o domínio, sem https://, sem barra e sem caminho (ex.: dhcpersianas.com.br).' };
  if (d.length > 120 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(d)) return { ok: false, erro: 'Domínio inválido (ex.: dhcpersianas.com.br).' };
  if (ehEncurtador(d)) return { ok: false, erro: 'Encurtador não é aceito como domínio.' };
  if (ehRedeSocial(d)) return { ok: false, erro: 'Rede social não é aceita como domínio do site.' };
  return { ok: true, dominio: d };
}

/** Campo do cadastro para cada chave: o Instagram só tem o campo dele. */
export const campoOficialDe = (chave: ChaveLink): CampoLink => (chave === 'INSTAGRAM' ? 'INSTAGRAM' : 'OFICIAL');
