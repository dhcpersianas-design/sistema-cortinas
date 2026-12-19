import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { usarFetch } from '../src/whatsapp/meta.js';
import type { ConfigWhatsapp } from '../src/config.js';
import { ambienteDaConversa, resetarConversaTeste } from '../src/whatsapp/servico.js';
import { slugDaChave, TODAS_CHAVES, urlComRastreio, urlCanonica, chaveDaPagina, MODELOS, type ChaveLink } from '../src/whatsapp/links/chaves.js';
import { validarDominio, validarUrlLink, type ContextoValidacao } from '../src/whatsapp/links/validar.js';
import {
  conferirInstagram, conferirTodosLinks, conferirUrl, dimensoesDaImagem, registrarConferencia, usarFetchConferencia,
} from '../src/whatsapp/links/conferir.js';
import {
  erroAtivacao, erroEstadoAtivo, montarEnvio, urlParaConversa, type AmbienteDaConversa, type ConferenciaLink, type DecisaoLink, type EnvioRegistrado,
  type EstadoLinks, type LinkSite, type Momento, type SaidaMontagem,
} from '../src/whatsapp/links/montar.js';
import { enviarCartaoLink, processarDecisaoLinks } from '../src/whatsapp/links/envio.js';

/**
 * Robô envia o site como portfólio, ETAPA 1 (0096): validação, A TRAVA (rascunho nunca chega a cliente real), conferência (rede simulada),
 * montagem das mensagens, envio em cartão (Meta simulada) e rotas do painel. Nenhuma chamada real à Meta nem ao site.
 */
const SEGREDO = 'segredo-de-teste-do-app';
const NUMERO = '100200300400500';
const TOKEN = 'TOKEN-SECRETO-DE-TESTE-123';
const OF = 'https://dhcpersianas.com.br';
const TE = 'https://rascunho.dhcpersianas.com.br';
const IG = 'https://www.instagram.com/dhcpersianas/';
const cfgWa: ConfigWhatsapp = { token: TOKEN, appSecret: SEGREDO, verifyToken: 'v', phoneNumberId: NUMERO, lojaId: LOJA, versaoApi: 'v23.0', numerosTeste: [NUMERO] };

// ───────────────────────── apoio ─────────────────────────

const conf = (img: string | null): ConferenciaLink => ({ conferidoEm: '2026-12-19T09:00:00Z', ok: true, previaOk: true, erro: null, imagem: img, titulo: 'Título', falhas: 0, foraCirculacao: false });
function link(chave: ChaveLink, o: Partial<LinkSite> = {}): LinkSite {
  const slug = slugDaChave(chave);
  if (chave === 'INSTAGRAM') return { lojaId: LOJA, chave, urlOficial: IG, urlTeste: null, ativoOficial: true, ativoTeste: false, fotosReais: false, of: conf(null), te: conf(null), ...o };
  return { lojaId: LOJA, chave, urlOficial: `${OF}/${slug}`, urlTeste: `${TE}/${slug}`, ativoOficial: true, ativoTeste: true, fotosReais: true, of: conf(`${OF}/img/${slug}.jpg`), te: conf(`${TE}/img/${slug}.jpg`), ...o };
}
const cadastro = (o: Partial<Record<ChaveLink, Partial<LinkSite>>> = {}): LinkSite[] => TODAS_CHAVES.map((c) => link(c, o[c]));
const semPagina: Partial<LinkSite> = { ativoOficial: false, ativoTeste: false };

const PERGUNTA = 'A sua janela tem quanto de largura, mais ou menos?';
const dec = (motivo: Momento, chaves: (ChaveLink | [ChaveLink, string])[], extra: Partial<DecisaoLink> = {}): DecisaoLink => ({
  motivo, itens: chaves.map((c) => (Array.isArray(c) ? { chave: c[0], frase: c[1] } : { chave: c })), pergunta: PERGUNTA, resposta_sem_link: 'Posso te ajudar com a medida, tem a largura da janela?', ...extra,
});
interface Cfg { ambiente?: AmbienteDaConversa; estado?: EstadoLinks; cad?: LinkSite[]; hist?: EnvioRegistrado[]; texto?: string }
const montar = (d: DecisaoLink, c: Cfg = {}): SaidaMontagem => montarEnvio({
  decisao: d, ambiente: c.ambiente ?? 'REAL', estado: c.estado ?? 'ATIVO', cadastro: c.cad ?? cadastro(), historicoDia: c.hist ?? [], textoCliente: c.texto ?? 'Tem foto?',
});
const env = (momento: Momento, iniciativa: 'CLIENTE' | 'ROBO', chave: ChaveLink | null, o: Partial<EnvioRegistrado> = {}): EnvioRegistrado => ({
  momentoId: o.momentoId ?? randomUUID(), momento, iniciativa, resultado: 'ENVIADA', chave, urlCanonica: chave ? `${OF}/${slugDaChave(chave)}` : null, ...o,
});

// imagens falsas (só o cabeçalho importa para a conferência)
const png = (w: number, h: number, tam = 40_000) => {
  const b = Buffer.alloc(tam);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
};
const jpeg = (w: number, h: number, tam = 40_000) => {
  const b = Buffer.alloc(tam);
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]).copy(b, 0); b.writeUInt16BE(h, 7); b.writeUInt16BE(w, 9);
  return b;
};

// site falso para o conferidor
type Resp = { status?: number; html?: string; tipo?: string; location?: string; corpo?: Buffer; erro?: boolean };
const pagina = (o: { titulo?: string | null; desc?: string | null; img?: string | null; antes?: string } = {}) => {
  const m = (p: string, v: string | null | undefined) => (v ? `<meta property="${p}" content="${v}">` : '');
  return `<!doctype html><html><head>${o.antes ?? ''}<title>x</title>${m('og:title', o.titulo === undefined ? 'Caixa Box | DHC' : o.titulo)}${m('og:description', o.desc === undefined ? 'Fotos reais da caixa box instalada.' : o.desc)}${m('og:image', o.img === undefined ? `${OF}/img/caixa-box.jpg` : o.img)}</head><body>oi</body></html>`;
};
let site: Record<string, Resp> = {};
let pedidos: string[] = [];
const fetchSite = (async (url: string | URL | Request) => {
  const u = String(url);
  pedidos.push(u);
  const r = site[u];
  if (!r || r.erro) { if (r?.erro) throw new Error('rede'); return new Response('nao achei', { status: 404, headers: { 'content-type': 'text/html' } }); }
  if (r.location) return new Response(null, { status: r.status ?? 301, headers: { location: r.location } });
  if (r.corpo) return new Response(new Uint8Array(r.corpo), { status: r.status ?? 200, headers: { 'content-type': r.tipo ?? 'image/png' } });
  return new Response(r.html ?? '', { status: r.status ?? 200, headers: { 'content-type': r.tipo ?? 'text/html; charset=utf-8' } });
}) as typeof fetch;
const paginaOk = (url: string, o: Parameters<typeof pagina>[0] = {}, img = `${OF}/img/caixa-box.jpg`) => {
  site[url] = { html: pagina(o) };
  site[`${url}?wa=${new URL(url).pathname.split('/').pop()}`] = { html: pagina(o) };
  site[img] = { corpo: png(1200, 630), tipo: 'image/png' };
};
const HOSTS = ['dhcpersianas.com.br', 'www.dhcpersianas.com.br', 'rascunho.dhcpersianas.com.br'];

// ───────────────────────── validação ─────────────────────────

const ctx: ContextoValidacao = { dominioOficial: 'dhcpersianas.com.br', dominioTeste: 'rascunho.dhcpersianas.com.br', instagramEmpresa: '@dhcpersianas' };
const erroDe = (url: string, campo: 'OFICIAL' | 'TESTE' | 'INSTAGRAM', c = ctx) => { const r = validarUrlLink(url, campo, c); return r.ok ? null : r.erro; };

describe('validação dos endereços', () => {
  it('aceita https do domínio oficial (com e sem www) e da âncora; normaliza o host', () => {
    expect(validarUrlLink(`${OF}/persianas/caixa-box`, 'OFICIAL', ctx)).toEqual({ ok: true, url: `${OF}/persianas/caixa-box` });
    expect(validarUrlLink('  https://WWW.DhcPersianas.com.br/persianas/rolo#tela-solar ', 'OFICIAL', ctx)).toEqual({ ok: true, url: 'https://www.dhcpersianas.com.br/persianas/rolo#tela-solar' });
    expect(validarUrlLink(`${TE}/persianas/caixa-box`, 'TESTE', ctx).ok).toBe(true);
    expect(validarUrlLink(`${OF}/persianas/caixa-box`, 'TESTE', ctx).ok).toBe(true); // em teste vale também o oficial
  });
  it('recusa http, domínio de outra empresa, porta, usuário e espaços', () => {
    expect(erroDe('http://dhcpersianas.com.br/x', 'OFICIAL')).toContain('https');
    expect(erroDe('https://outraempresa.com.br/x', 'OFICIAL')).toContain('Domínio não permitido');
    expect(erroDe('https://outraempresa.com.br/x', 'TESTE')).toContain('Domínio não permitido');
    expect(erroDe('https://dhcpersianas.com.br.golpe.com/x', 'OFICIAL')).toContain('Domínio não permitido');
    expect(erroDe('https://dhcpersianas.com.br:8443/x', 'OFICIAL')).toContain('porta');
    expect(erroDe('https://user:senha@dhcpersianas.com.br/x', 'OFICIAL')).toContain('usuário');
    expect(erroDe('https://dhcpersianas.com.br/a b', 'OFICIAL')).toContain('espaços');
    expect(erroDe('isto-nao-e-um-link', 'OFICIAL')).toContain('inválido');
    expect(erroDe('isto nao e um link', 'OFICIAL')).toContain('espaços');
    expect(erroDe('', 'OFICIAL')).toContain('Cole');
    expect(erroDe(`${OF}/${'a'.repeat(300)}`, 'OFICIAL')).toContain('longo');
  });
  it('recusa encurtador e explica', () => {
    for (const u of ['https://bit.ly/abc', 'https://tinyurl.com/x', 'https://t.co/x', 'https://cutt.ly/x', 'https://is.gd/x', 'https://goo.gl/x', 'https://ow.ly/x', 'https://linktr.ee/dhc']) {
      expect(erroDe(u, 'OFICIAL'), u).toBe('Encurtador não é aceito. Use o endereço completo da página.');
      expect(erroDe(u, 'TESTE'), u).toContain('Encurtador');
    }
  });
  it('rascunho no campo oficial é recusado, mas vale no campo de teste', () => {
    expect(erroDe(`${TE}/x`, 'OFICIAL')).toBe('Endereço de rascunho só no campo de teste.');
    expect(validarUrlLink(`${TE}/x`, 'TESTE', ctx).ok).toBe(true);
  });
  it('rede social fora do campo do Instagram é recusada', () => {
    for (const u of ['https://www.instagram.com/dhcpersianas/', 'https://facebook.com/dhc', 'https://fb.me/dhc', 'https://www.tiktok.com/@dhc', 'https://youtube.com/x', 'https://youtu.be/x', 'https://x.com/dhc', 'https://twitter.com/dhc', 'https://wa.me/5541999999999', 'https://api.whatsapp.com/send?x=1']) {
      expect(erroDe(u, 'OFICIAL'), u).not.toBeNull();
    }
    expect(erroDe('https://www.instagram.com/dhcpersianas/', 'OFICIAL')).toBe('Link de rede social só no campo Instagram.');
    expect(erroDe('https://www.instagram.com/dhcpersianas/', 'TESTE')).toBe('Link de rede social só no campo Instagram.');
    expect(erroDe('https://wa.me/5541999999999', 'OFICIAL')).toBe('Link de rede social só no campo Instagram.');
  });
  it('query string, telefone e código no caminho são recusados; âncora simples passa', () => {
    expect(erroDe(`${OF}/x?utm_source=a`, 'OFICIAL')).toContain('depois do "?"');
    expect(erroDe(`${OF}/x?`, 'OFICIAL')).toContain('depois do "?"');
    expect(erroDe(`${OF}/contato/5541999887766`, 'OFICIAL')).toContain('números');
    expect(erroDe(`${OF}/x#12345678`, 'OFICIAL')).toContain('números');
    expect(erroDe(`${OF}/x#a b`, 'OFICIAL')).not.toBeNull();
    expect(erroDe(`${OF}/x#<script>`, 'OFICIAL')).toContain('Âncora');
    expect(validarUrlLink(`${OF}/persianas/rolo#tela_solar-1`, 'OFICIAL', ctx).ok).toBe(true);
    expect(validarUrlLink(`${OF}/ano-2026`, 'OFICIAL', ctx).ok).toBe(true);
  });
  it('Instagram: só o perfil cadastrado da empresa, normalizado; sem perfil cadastrado, erro claro', () => {
    for (const u of ['https://www.instagram.com/dhcpersianas/', 'https://www.instagram.com/dhcpersianas', 'https://instagram.com/dhcpersianas/', 'https://www.instagram.com/DHCPersianas/']) {
      expect(validarUrlLink(u, 'INSTAGRAM', ctx), u).toEqual({ ok: true, url: IG });
    }
    expect(erroDe('https://www.instagram.com/outroperfil/', 'INSTAGRAM')).toContain('Só o perfil da empresa');
    expect(erroDe('https://www.instagram.com/dhcpersianas/p/ABC/', 'INSTAGRAM')).toContain('Só o perfil da empresa');
    expect(erroDe('https://www.instagram.com/dhcpersianas/?igsh=abc', 'INSTAGRAM')).toContain('depois do "?"');
    expect(erroDe('https://dhcpersianas.com.br/', 'INSTAGRAM')).toContain('instagram.com');
    expect(erroDe('https://www.instagram.com/dhcpersianas/', 'INSTAGRAM', { ...ctx, instagramEmpresa: null })).toBe('Cadastre o Instagram em Empresas primeiro.');
  });
  it('sem domínio oficial cadastrado nada passa nos campos do site', () => {
    expect(erroDe(`${OF}/x`, 'OFICIAL', { ...ctx, dominioOficial: null })).toContain('domínio oficial');
  });
  it('domínios: hostname puro, com ponto, sem encurtador nem rede social', () => {
    expect(validarDominio(' DHCPersianas.com.br ')).toEqual({ ok: true, dominio: 'dhcpersianas.com.br' });
    expect(validarDominio('rascunho.dhcpersianas.com.br').ok).toBe(true);
    for (const d of ['https://dhcpersianas.com.br', 'dhcpersianas.com.br/', 'dhcpersianas', 'dhc persianas.com', '', 'bit.ly', 'instagram.com', 'x@y.com', '-a.com']) expect(validarDominio(d).ok, d).toBe(false);
  });
});

describe('chaves e rastreio', () => {
  it('são 22 chaves fixas; slug em minúsculas com hífen; parâmetro entra ANTES da âncora; Instagram sem parâmetro', () => {
    expect(TODAS_CHAVES).toHaveLength(22);
    expect(MODELOS).toHaveLength(17);
    expect(slugDaChave('CAIXA_BOX')).toBe('caixa-box');
    expect(urlComRastreio(`${OF}/persianas/rolo#tela`, 'ROLO_TELA_SOLAR')).toBe(`${OF}/persianas/rolo?wa=rolo-tela-solar#tela`);
    expect(urlComRastreio(OF, 'SITE')).toBe(`${OF}/?wa=site`);
    expect(urlComRastreio(IG, 'INSTAGRAM')).toBe(IG);
    expect(urlCanonica(`${OF}/persianas/rolo?wa=x#tela`)).toBe(`${OF}/persianas/rolo#tela`);
    expect(chaveDaPagina(`https://www.dhcpersianas.com.br/a/`)).toBe(chaveDaPagina(`${OF}/a`));
    expect(chaveDaPagina(`${OF}/a#x`)).not.toBe(chaveDaPagina(`${OF}/a#y`));
  });
});

// ───────────────────────── A TRAVA ─────────────────────────

describe('A TRAVA: urlParaConversa (estado x ambiente x cadastro)', () => {
  const estados: EstadoLinks[] = ['DESLIGADO', 'TESTE', 'ATIVO'];
  const ambientes: AmbienteDaConversa[] = ['TESTE', 'REAL'];
  const sf = (c: ChaveLink = 'CAIXA_BOX') => slugDaChave(c);
  const casos: Record<string, { link: LinkSite; esperado: Record<EstadoLinks, Record<AmbienteDaConversa, 'oficial' | 'teste' | null>> }> = {
    'só teste cadastrado': {
      link: link('CAIXA_BOX', { urlOficial: null, ativoOficial: false, of: conf(null) }),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: 'teste', REAL: null }, ATIVO: { TESTE: 'teste', REAL: null } },
    },
    'só oficial cadastrado': {
      link: link('CAIXA_BOX', { urlTeste: null, ativoTeste: false, te: conf(null) }),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: 'oficial', REAL: null }, ATIVO: { TESTE: 'oficial', REAL: 'oficial' } },
    },
    'oficial e teste': {
      link: link('CAIXA_BOX'),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: 'teste', REAL: null }, ATIVO: { TESTE: 'teste', REAL: 'oficial' } },
    },
    'inativo nos dois': {
      link: link('CAIXA_BOX', semPagina),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: null, REAL: null }, ATIVO: { TESTE: null, REAL: null } },
    },
    'fora de circulação nos dois': {
      link: link('CAIXA_BOX', { of: { ...conf('x'), foraCirculacao: true }, te: { ...conf('x'), foraCirculacao: true } }),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: null, REAL: null }, ATIVO: { TESTE: null, REAL: null } },
    },
    'oficial sem fotos reais (teste ok)': {
      link: link('CAIXA_BOX', { fotosReais: false }),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: 'teste', REAL: null }, ATIVO: { TESTE: 'teste', REAL: null } },
    },
    'oficial sem fotos reais e sem teste': {
      link: link('CAIXA_BOX', { fotosReais: false, urlTeste: null, ativoTeste: false, te: conf(null) }),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: null, REAL: null }, ATIVO: { TESTE: null, REAL: null } },
    },
    'só oficial fora de circulação (teste ok)': {
      link: link('CAIXA_BOX', { of: { ...conf('x'), foraCirculacao: true } }),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: 'teste', REAL: null }, ATIVO: { TESTE: 'teste', REAL: null } },
    },
    'prévia não conferida nos dois': {
      link: link('CAIXA_BOX', { of: { ...conf('x'), previaOk: false }, te: { ...conf('x'), previaOk: null } }),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: null, REAL: null }, ATIVO: { TESTE: null, REAL: null } },
    },
    'sem imagem de prévia nos dois': {
      link: link('CAIXA_BOX', { of: conf(null), te: conf(null) }),
      esperado: { DESLIGADO: { TESTE: null, REAL: null }, TESTE: { TESTE: null, REAL: null }, ATIVO: { TESTE: null, REAL: null } },
    },
  };

  for (const [nome, { link: l, esperado }] of Object.entries(casos)) {
    it(`${nome}: todas as combinações de estado e ambiente`, () => {
      for (const e of estados) for (const a of ambientes) {
        const r = urlParaConversa(e, a, l);
        const q = esperado[e][a];
        expect(r?.ambienteDoLink ?? null, `${nome} ${e}/${a}`).toBe(q === null ? null : q === 'oficial' ? 'OFICIAL' : 'TESTE');
        if (q === 'oficial') expect(r!.url).toBe(l.urlOficial);
        if (q === 'teste') expect(r!.url).toBe(l.urlTeste);
        if (a === 'REAL' && r) { expect(r.url, `REAL ${e}`).not.toBe(l.urlTeste); expect(r.ambienteDoLink).toBe('OFICIAL'); }
      }
    });
  }

  it('conversa REAL nunca recebe url_teste: nem com ambiente desconhecido, nulo, vazio ou "teste" em minúsculas', () => {
    const l = link('CAIXA_BOX', { urlOficial: null, ativoOficial: false, of: conf(null) }); // só rascunho
    for (const e of estados) for (const a of ['REAL', null, undefined, '', 'teste', 'Teste', 'DESCONHECIDO', 1, true] as unknown[]) {
      expect(urlParaConversa(e, a as AmbienteDaConversa, l), `${e}/${String(a)}`).toBeNull();
    }
    const ambos = link('CAIXA_BOX');
    for (const a of [null, undefined, '', 'teste', 'DESCONHECIDO'] as unknown[]) expect(urlParaConversa('ATIVO', a as AmbienteDaConversa, ambos)!.url).toBe(ambos.urlOficial);
    expect(urlParaConversa('ATIVO', 'TESTE', ambos)!.url).toBe(ambos.urlTeste);
  });

  it('todas as 22 chaves seguem a trava; Instagram usa só o oficial nos dois ambientes e não exige fotos reais', () => {
    for (const l of cadastro()) {
      const real = urlParaConversa('ATIVO', 'REAL', l);
      expect(real?.url, l.chave).toBe(l.urlOficial);
      if (l.chave === 'INSTAGRAM') {
        expect(urlParaConversa('ATIVO', 'TESTE', l)!.url).toBe(IG);
        expect(urlParaConversa('ATIVO', 'REAL', { ...l, fotosReais: false })!.url).toBe(IG);
        expect(urlParaConversa('ATIVO', 'TESTE', { ...l, urlTeste: `${TE}/x`, ativoTeste: true, te: conf('i') })!.url).toBe(IG);
      } else expect(urlParaConversa('ATIVO', 'REAL', { ...l, fotosReais: false })).toBeNull();
    }
  });

  it('ambienteDaConversa: TESTE só se o número gravado está na lista; nulo, vazio, desconhecido e lista vazia são REAL', () => {
    const c = { numerosTeste: ['111', '222'] };
    expect(ambienteDaConversa('111', c)).toBe('TESTE');
    expect(ambienteDaConversa('222', c)).toBe('TESTE');
    expect(ambienteDaConversa('333', c)).toBe('REAL');
    expect(ambienteDaConversa(null, c)).toBe('REAL');
    expect(ambienteDaConversa(undefined, c)).toBe('REAL');
    expect(ambienteDaConversa('', c)).toBe('REAL');
    expect(ambienteDaConversa('111', { numerosTeste: [] })).toBe('REAL');
    expect(ambienteDaConversa('111', {})).toBe('REAL');
    expect(ambienteDaConversa(' 111', c)).toBe('REAL');
    expect(ambienteDaConversa('1', { numerosTeste: ['111'] })).toBe('REAL');
  });
});

describe('regras de ativação (servidor)', () => {
  it('oficial exige URL, fotos reais (menos Instagram) e conferência ok com prévia ok', () => {
    const base = link('CAIXA_BOX');
    expect(erroAtivacao('OFICIAL', base)).toBeNull();
    expect(erroAtivacao('OFICIAL', { ...base, urlOficial: null })).toContain('URL oficial');
    expect(erroAtivacao('OFICIAL', { ...base, fotosReais: false })).toContain('fotos reais');
    expect(erroAtivacao('OFICIAL', { ...base, of: { ...conf('x'), ok: null, previaOk: null } })).toContain('Teste a URL oficial');
    expect(erroAtivacao('OFICIAL', { ...base, of: { ...conf('x'), previaOk: false } })).toContain('Teste a URL oficial');
    expect(erroAtivacao('OFICIAL', { ...base, of: { ...conf('x'), foraCirculacao: true } })).toContain('Teste a URL oficial');
    expect(erroAtivacao('OFICIAL', { ...link('INSTAGRAM'), fotosReais: false })).toBeNull();
  });
  it('teste exige URL de teste conferida; Instagram não tem teste', () => {
    const base = link('CAIXA_BOX', { fotosReais: false });
    expect(erroAtivacao('TESTE', base)).toBeNull(); // o teste relaxa as fotos reais
    expect(erroAtivacao('TESTE', { ...base, urlTeste: null })).toContain('URL de teste');
    expect(erroAtivacao('TESTE', { ...base, te: { ...conf('x'), ok: false } })).toContain('Teste a URL de teste');
    expect(erroAtivacao('TESTE', link('INSTAGRAM'))).toContain('oficial');
  });
  it('estado ATIVO exige domínio oficial e o SITE oficial conferido ok', () => {
    expect(erroEstadoAtivo('dhcpersianas.com.br', link('SITE'))).toBeNull();
    expect(erroEstadoAtivo(null, link('SITE'))).toContain('domínio oficial');
    expect(erroEstadoAtivo('dhcpersianas.com.br', undefined)).toContain('Site');
    expect(erroEstadoAtivo('dhcpersianas.com.br', link('SITE', { urlOficial: null }))).toContain('Site');
    expect(erroEstadoAtivo('dhcpersianas.com.br', link('SITE', { of: { ...conf('x'), previaOk: false } }))).toContain('Site');
  });
});

// ───────────────────────── conferidor ─────────────────────────

describe('conferidor de links (rede simulada)', () => {
  const U = `${OF}/persianas/caixa-box`;
  const conferir = (url = U, hosts = HOSTS) => conferirUrl(url, hosts, { chave: 'CAIXA_BOX', fetch: fetchSite });
  const IMG = `${OF}/img/caixa-box.jpg`;
  afterEach(() => { site = {}; pedidos = []; });

  it('prévia completa: ok, com título e imagem; busca a página COM e SEM o parâmetro de rastreio', async () => {
    paginaOk(U, {}, IMG);
    const r = await conferir();
    expect(r).toEqual({ ok: true, previaOk: true, imagem: IMG, titulo: 'Caixa Box | DHC' });
    expect(pedidos).toContain(U);
    expect(pedidos).toContain(`${U}?wa=caixa-box`);
    expect(pedidos).toContain(IMG);
  });
  it('imagem JPEG e og relativo também passam; aceita atributos em outra ordem e entidades HTML', async () => {
    site[U] = { html: `<html><head><meta content="Caixa &amp; Box" property="og:title"><meta name='og:description' content='Fotos'><meta property=og:image content=/img/a.jpg></head></html>` };
    site[`${U}?wa=caixa-box`] = site[U]!;
    site[`${OF}/img/a.jpg`] = { corpo: jpeg(800, 600), tipo: 'image/jpeg' };
    expect(await conferir()).toMatchObject({ ok: true, previaOk: true, titulo: 'Caixa & Box', imagem: `${OF}/img/a.jpg` });
  });
  it('sem og:image: página ok, prévia incompleta com erro claro', async () => {
    paginaOk(U, { img: null });
    const r = await conferir();
    expect(r).toMatchObject({ ok: true, previaOk: false });
    expect(r.erro).toContain('og:image');
    paginaOk(U, { titulo: null, desc: null });
    expect((await conferir()).erro).toMatch(/título.*descrição|descrição/);
  });
  it('imagem com mais de 600 KB é recusada e diz o tamanho', async () => {
    paginaOk(U);
    site[IMG] = { corpo: png(1200, 630, 763 * 1024), tipo: 'image/png' };
    const r = await conferir();
    expect(r).toMatchObject({ ok: true, previaOk: false });
    expect(r.erro).toBe('Imagem da prévia com 763 KB (máximo 600 KB)');
  });
  it('imagem menor que 300 px de largura, muito larga e ilegível são recusadas', async () => {
    paginaOk(U);
    site[IMG] = { corpo: png(250, 250), tipo: 'image/png' };
    expect((await conferir()).erro).toContain('250 px de largura');
    site[IMG] = { corpo: png(2000, 400), tipo: 'image/png' };
    expect((await conferir()).erro).toContain('muito larga');
    site[IMG] = { corpo: Buffer.alloc(5000, 1), tipo: 'image/png' };
    expect((await conferir()).erro).toContain('tamanho da imagem');
    site[IMG] = { corpo: png(1200, 630), tipo: 'image/gif' };
    expect((await conferir()).erro).toContain('JPEG, PNG ou WebP');
    delete site[IMG];
    expect((await conferir()).erro).toBe('Imagem da prévia não abre');
  });
  it('lê as dimensões de PNG, JPEG e WebP', () => {
    expect(dimensoesDaImagem(png(1200, 630))).toEqual({ largura: 1200, altura: 630 });
    expect(dimensoesDaImagem(jpeg(800, 400))).toEqual({ largura: 800, altura: 400 });
    const w = Buffer.alloc(40); w.write('RIFF', 0, 'ascii'); w.write('WEBP', 8, 'ascii'); w.write('VP8X', 12, 'ascii'); w.writeUIntLE(1199, 24, 3); w.writeUIntLE(629, 27, 3);
    expect(dimensoesDaImagem(w)).toEqual({ largura: 1200, altura: 630 });
    expect(dimensoesDaImagem(Buffer.from('lixo'))).toBeNull();
  });
  it('redireciona para a página inicial: recusado (mas a própria inicial pode ser inicial)', async () => {
    site[U] = { location: '/' };
    site[`${U}?wa=caixa-box`] = { location: '/' };
    site[`${OF}/`] = { html: pagina() };
    const r = await conferir();
    expect(r).toMatchObject({ ok: false, previaOk: false, erro: 'Redireciona para a página inicial.' });
    paginaOk(`${OF}/`, {}, IMG);
    site[`${OF}/?wa=caixa-box`] = { html: pagina() };
    expect(await conferir(OF)).toMatchObject({ ok: true, previaOk: true });
  });
  it('redirecionamento para outra página do mesmo site é seguido (até 3); mais que isso, erro', async () => {
    paginaOk(`${OF}/persianas/nova`, {}, IMG);
    site[`${OF}/persianas/nova?wa=caixa-box`] = { html: pagina() };
    site[U] = { location: '/persianas/nova' };
    site[`${U}?wa=caixa-box`] = { location: '/persianas/nova' };
    expect(await conferir()).toMatchObject({ ok: true, previaOk: true });
    site[U] = { location: `${OF}/r1` }; site[`${OF}/r1`] = { location: `${OF}/r2` }; site[`${OF}/r2`] = { location: `${OF}/r3` }; site[`${OF}/r3`] = { location: `${OF}/r4` };
    expect((await conferir()).erro).toContain('vezes demais');
  });
  it('o parâmetro de rastreio muda a prévia: recusado', async () => {
    paginaOk(U);
    site[`${U}?wa=caixa-box`] = { html: pagina({ img: `${OF}/img/outra.jpg` }) };
    const r = await conferir();
    expect(r).toMatchObject({ ok: true, previaOk: false, erro: 'O parâmetro de rastreio muda a prévia.' });
  });
  it('host não permitido: URL, redirecionamento para fora e imagem em outro domínio', async () => {
    expect((await conferir('https://golpe.com/x')).erro).toContain('fora dos domínios permitidos');
    expect(pedidos).toHaveLength(0); // nem chegou a buscar
    expect((await conferir('http://dhcpersianas.com.br/x')).erro).toContain('https');
    site[U] = { location: 'https://golpe.com/x' };
    expect((await conferir()).erro).toContain('fora dos domínios permitidos');
    paginaOk(U, { img: 'https://cdn.outro.com/a.jpg' });
    const r = await conferir();
    expect(r.previaOk).toBe(false);
    expect(r.erro).toContain('fora dos domínios permitidos');
    paginaOk(U, { img: 'http://dhcpersianas.com.br/img/a.jpg' });
    expect((await conferir()).erro).toContain('https');
  });
  it('erro HTTP, tipo que não é HTML, rede fora, </head> tarde demais: nunca lança', async () => {
    expect(await conferir()).toMatchObject({ ok: false, previaOk: false, erro: expect.stringContaining('HTTP 404') });
    site[U] = { html: 'x', status: 500 };
    expect((await conferir()).erro).toContain('HTTP 500');
    site[U] = { html: '{}', tipo: 'application/json' };
    expect((await conferir()).erro).toContain('não é uma página HTML');
    site[U] = { erro: true };
    expect(await conferir()).toMatchObject({ ok: false, erro: expect.stringContaining('não respondeu') });
    const longo = `<html><head>${'<!-- x -->'.repeat(40_000)}<meta property="og:title" content="t"></head></html>`;
    site[U] = { html: longo };
    expect((await conferir()).erro).toContain('300 KB');
    expect(await conferirUrl('lixo', HOSTS, { chave: 'SITE', fetch: fetchSite })).toMatchObject({ ok: false });
  });
  it('usa o simulador de rede do módulo quando não recebe fetch próprio', async () => {
    paginaOk(U);
    usarFetchConferencia(fetchSite);
    try { expect(await conferirUrl(U, HOSTS, { chave: 'CAIXA_BOX' })).toMatchObject({ ok: true, previaOk: true }); } finally { usarFetchConferencia(null); }
  });
  it('Instagram não busca HTML: só confere que o endereço continua sendo o perfil da empresa', () => {
    expect(conferirInstagram(IG, '@dhcpersianas')).toEqual({ ok: true, previaOk: true });
    expect(conferirInstagram(IG, '@outraempresa')).toMatchObject({ ok: false });
    expect(conferirInstagram(null, '@dhcpersianas')).toMatchObject({ ok: false });
    expect(conferirInstagram(IG, null).erro).toContain('Cadastre o Instagram');
    expect(pedidos).toHaveLength(0);
  });
});

// ───────────────────────── montagem ─────────────────────────

describe('montarEnvio: modelos, ordem e cartões', () => {
  it('1 modelo: um cartão com frase, pergunta, rodapé com o domínio, botão Ver fotos e rastreio; a IA nunca escreve a URL', () => {
    const r = montar(dec('PEDIU_FOTO', [['CAIXA_BOX', 'Tem sim, fotos reais dela instalada:']]), { texto: 'Tem foto dessa caixa box?' });
    expect(r.bloqueio).toBeUndefined();
    expect(r.iniciativa).toBe('CLIENTE');
    expect(r.mensagens).toHaveLength(1);
    expect(r.mensagens[0]).toEqual({
      chaves: ['CAIXA_BOX'], url: `${OF}/caixa-box?wa=caixa-box`, urlCanonica: `${OF}/caixa-box`, imagem: `${OF}/img/caixa-box.jpg`,
      corpo: `Tem sim, fotos reais dela instalada:\n\n${PERGUNTA}`, rodape: 'dhcpersianas.com.br', botao: 'Ver fotos',
    });
    expect(r.lacunas).toEqual([]);
  });
  it('2 modelos: um cartão de cada, na ordem; a pergunta só no último', () => {
    const r = montar(dec('DUVIDA', [['ROLO_BLACKOUT', 'Rolô blackout, escurece e deixa fresta nas laterais:'], ['CAIXA_BOX', 'Caixa box, veda as laterais:']]), { texto: 'Qual a diferença do rolô blackout pra caixa box?' });
    expect(r.mensagens.map((m) => m.chaves[0])).toEqual(['ROLO_BLACKOUT', 'CAIXA_BOX']);
    expect(r.mensagens[0]!.corpo).toBe('Rolô blackout, escurece e deixa fresta nas laterais:');
    expect(r.mensagens[1]!.corpo).toBe(`Caixa box, veda as laterais:\n\n${PERGUNTA}`);
    expect(r.mensagens.filter((m) => m.corpo.includes('?'))).toHaveLength(1);
    expect(r.iniciativa).toBe('ROBO');
  });
  it('3 modelos: três cartões; frase com URL, ambiente, semelhança, longa ou reprovada vira frase fixa', () => {
    const r = montar(dec('DUVIDA', [
      ['WAVE', 'Veja em https://golpe.com/wave:'], ['ROMANA', 'Olha como fica na sua sala:'], ['VERTICAL', 'Ela é parecida com a que você já tem:'],
    ]));
    expect(r.mensagens).toHaveLength(3);
    expect(r.mensagens.map((m) => m.corpo.split('\n\n')[0])).toEqual(['Wave:', 'Romana:', 'Vertical:']);
    expect(r.frasesTrocadas).toBe(3);
    for (const m of r.mensagens) expect(m.url.startsWith(OF)).toBe(true);
  });
  it('frases: única vira "Olha ela instalada:"; longa, com preço, com pergunta, em ambiente "ambiente do cliente" ou semelhança caem na frase fixa', () => {
    const casos: [string, boolean][] = [
      ['a'.repeat(221), false], ['a'.repeat(220), true], ['Sai por R$ 100,00 a caixa box:', false], ['Quer ver na janela?', false], ['Aqui na cozinha fica ótima:', false],
      ['Fica na sacada igualzinha:', false], ['Veja um equivalente ao seu:', false], ['É semelhante ao seu:', false], ['É igual ao seu:', false], ['Olha ela instalada, vale conferir:', true], ['www.dhcpersianas.com.br/caixa', false],
    ];
    for (const [frase, passa] of casos) {
      const r = montar(dec('PEDIU_FOTO', [['CAIXA_BOX', frase]], { pergunta: null }));
      expect(r.mensagens[0]!.corpo === frase, frase.slice(0, 40)).toBe(passa);
      if (!passa) expect(r.mensagens[0]!.corpo).toBe('Olha ela instalada:');
    }
  });
  it('4 modelos ou mais: um link geral com frase fixa (todos cortina, todos persiana, misto, sem portfólio ativo)', () => {
    const frase = 'Aqui estão os modelos, com fotos reais:';
    const persianas = montar(dec('DUVIDA', ['ROLO_BLACKOUT', 'CAIXA_BOX', 'ROMANA', 'CELULAR', 'VERTICAL']));
    expect(persianas.mensagens).toHaveLength(1);
    expect(persianas.mensagens[0]).toMatchObject({ chaves: ['PERSIANAS'], url: `${OF}/persianas?wa=persianas`, corpo: `${frase}\n\n${PERGUNTA}` });
    const misto = montar(dec('DUVIDA', ['WAVE', 'FRANZIDA', 'ROMANA', 'CELULAR']));
    expect(misto.mensagens[0]!.chaves).toEqual(['PORTFOLIO']);
    const semPortfolio = montar(dec('DUVIDA', ['WAVE', 'FRANZIDA', 'ROMANA', 'CELULAR']), { cad: cadastro({ PORTFOLIO: semPagina }) });
    expect(semPortfolio.mensagens[0]!.chaves).toEqual(['SITE']);
    const quatroCortinas = montar(dec('DUVIDA', ['WAVE', 'FRANZIDA', 'PREGA_MACHO', 'MOTORIZACAO']));
    expect(quatroCortinas.mensagens[0]!.chaves).toEqual(['PORTFOLIO']); // motorização é especial: não é só cortina
    const tres = montar(dec('DUVIDA', ['WAVE', 'FRANZIDA', 'PREGA_MACHO']));
    expect(tres.mensagens).toHaveLength(3);
    expect(persianas.mensagens[0]!.corpo.startsWith(frase)).toBe(true);
    // a frase fixa vale mesmo se a IA mandou frase "boa"
    const comFrase = montar(dec('DUVIDA', [['WAVE', 'Bonita:'], 'FRANZIDA', 'PREGA_MACHO', 'ROMANA']));
    expect(comFrase.mensagens[0]!.corpo.startsWith(frase)).toBe(true);
  });
  it('mesma página e mesma âncora: um cartão só com frase fixa; âncoras diferentes são cartões diferentes', () => {
    const cad = cadastro({
      ROLO_TELA_SOLAR: { urlOficial: `${OF}/persianas/rolo#tela` }, ROLO_BLACKOUT: { urlOficial: `${OF}/persianas/rolo#tela` }, CAIXA_BOX: { urlOficial: `${OF}/persianas/rolo#tela` },
      PH_25: { urlOficial: `${OF}/persianas/horizontal#25` }, PH_50: { urlOficial: `${OF}/persianas/horizontal#50` },
    });
    const duas = montar(dec('DUVIDA', [['ROLO_TELA_SOLAR', 'x:'], 'ROLO_BLACKOUT']), { cad });
    expect(duas.mensagens).toHaveLength(1);
    expect(duas.mensagens[0]!.chaves).toEqual(['ROLO_TELA_SOLAR', 'ROLO_BLACKOUT']);
    expect(duas.mensagens[0]!.corpo).toBe(`As duas estão aqui, Rolô Tela Solar e Rolô Blackout:\n\n${PERGUNTA}`);
    expect(duas.mensagens[0]!.url).toBe(`${OF}/persianas/rolo?wa=rolo-tela-solar#tela`);
    const tres = montar(dec('DUVIDA', ['ROLO_TELA_SOLAR', 'ROLO_BLACKOUT', 'CAIXA_BOX']), { cad });
    expect(tres.mensagens).toHaveLength(1);
    expect(tres.mensagens[0]!.corpo.startsWith('Estão todas aqui, Rolô Tela Solar, Rolô Blackout e Caixa Box:')).toBe(true);
    const phMesmaAncora = montar(dec('DUVIDA', ['PH_25', 'PH_50']), { cad: cadastro({ PH_25: { urlOficial: `${OF}/persianas/horizontal#ph` }, PH_50: { urlOficial: `${OF}/persianas/horizontal#ph` } }) });
    expect(phMesmaAncora.mensagens).toHaveLength(1);
    expect(phMesmaAncora.mensagens[0]!.corpo.startsWith('As duas estão aqui, PH 25 mm e PH 50 mm:')).toBe(true);
    const ancorasDiferentes = montar(dec('DUVIDA', ['PH_25', 'PH_50']), { cad });
    expect(ancorasDiferentes.mensagens).toHaveLength(2);
    expect(ancorasDiferentes.mensagens.map((m) => m.url)).toEqual([`${OF}/persianas/horizontal?wa=ph-25#25`, `${OF}/persianas/horizontal?wa=ph-50#50`]);
  });
  it('chaves repetidas saem; chave desconhecida ou URL escrita pela IA no lugar da chave é ignorada', () => {
    const r = montar({ motivo: 'DUVIDA', itens: [{ chave: 'WAVE' }, { chave: 'WAVE' }, { chave: 'https://golpe.com' }, { chave: 'MODELO_INVENTADO' }, { chave: 'franzida' }], pergunta: null });
    expect(r.mensagens.map((m) => m.chaves[0])).toEqual(['WAVE']);
    expect(r.lacunas).toEqual([]);
  });
  it('lista vazia: portfólio; Instagram fora do "vou pensar" e do pedido de rede é descartado', () => {
    expect(montar(dec('PEDIU_FOTO', [])).mensagens[0]!.chaves).toEqual(['PORTFOLIO']);
    expect(montar(dec('PEDIU_FOTO', ['INSTAGRAM', 'WAVE'])).mensagens.map((m) => m.chaves[0])).toEqual(['WAVE']);
  });
});

describe('montarEnvio: modelo sem página (lacuna) e repetição', () => {
  it('sem substituir: manda os que têm página, a falta vira uma frase antes da pergunta e a lacuna é devolvida', () => {
    const r = montar(dec('DUVIDA', [['CAIXA_BOX', 'Caixa box:'], 'SHANGRILA']), { cad: cadastro({ SHANGRILA: semPagina }) });
    expect(r.mensagens).toHaveLength(1);
    expect(r.mensagens[0]!.chaves).toEqual(['CAIXA_BOX']);
    expect(r.mensagens[0]!.corpo).toBe(`Caixa box:\n\nDa Shangrilá ainda não tenho página pronta.\n\n${PERGUNTA}`);
    expect(r.lacunas).toEqual(['SHANGRILA']);
    const duas = montar(dec('DUVIDA', [['CAIXA_BOX', 'Caixa box:'], 'SHANGRILA', 'CELULAR']), { cad: cadastro({ SHANGRILA: semPagina, CELULAR: semPagina }) });
    expect(duas.mensagens[0]!.corpo).toContain('Destas ainda não tenho página pronta: Shangrilá e Celular.');
  });
  it('só o modelo sem página: nenhum cartão, texto fixo + pergunta, nenhum outro modelo no lugar', () => {
    const r = montar(dec('PEDIU_FOTO', ['SHANGRILA']), { cad: cadastro({ SHANGRILA: semPagina }) });
    expect(r.mensagens).toEqual([]);
    expect(r.textoSemLink).toBe(`Dessa eu ainda não tenho página pronta, já deixo separado para te enviar por aqui.\n\n${PERGUNTA}`);
    expect(r.lacunas).toEqual(['SHANGRILA']);
    expect(r.bloqueio).toBe('SEM_PAGINA');
  });
  it('modelo fora de circulação e imagem faltando também são lacuna', () => {
    const cad = cadastro({ ROMANA: { of: { ...conf('x'), foraCirculacao: true } }, CELULAR: { of: conf(null) } });
    expect(montar(dec('DUVIDA', ['ROMANA', 'CELULAR']), { cad }).lacunas).toEqual(['ROMANA', 'CELULAR']);
  });
  it('página já enviada hoje não sai de novo ("Te mandei a página aqui em cima."), salvo pedido para mandar de novo', () => {
    const hist = [env('PEDIU_FOTO', 'CLIENTE', 'CAIXA_BOX')];
    const r = montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist });
    expect(r.mensagens).toEqual([]);
    expect(r.bloqueio).toBe('REPETIDO');
    expect(r.repetidas).toEqual(['CAIXA_BOX']);
    expect(r.textoSemLink).toBe(`Te mandei a página aqui em cima.\n\n${PERGUNTA}`);
    for (const texto of ['manda de novo', 'pode mandar novamente?', 'outra vez por favor', 'reenvia a foto', 'manda o link de novo']) {
      expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist, texto }).mensagens, texto).toHaveLength(1);
    }
    // falha de envio não conta como enviada
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist: [env('PEDIU_FOTO', 'CLIENTE', 'CAIXA_BOX', { resultado: 'FALHOU' })] }).mensagens).toHaveLength(1);
    // uma entre duas: só a que falta sai
    const parcial = montar(dec('DUVIDA', ['CAIXA_BOX', 'ROMANA']), { hist });
    expect(parcial.mensagens.map((m) => m.chaves[0])).toEqual(['ROMANA']);
    expect(parcial.repetidas).toEqual(['CAIXA_BOX']);
    // a mesma página com outra âncora não é repetição
    const cad = cadastro({ PH_25: { urlOficial: `${OF}/h#25` }, PH_50: { urlOficial: `${OF}/h#50` } });
    expect(montar(dec('PEDIU_FOTO', ['PH_50']), { cad, hist: [env('PEDIU_FOTO', 'CLIENTE', 'PH_25', { urlCanonica: `${OF}/h#25` })] }).mensagens).toHaveLength(1);
  });
  it('a pergunta fica de fora quando o texto é só de repetição e a pergunta é reprovada', () => {
    const r = montar(dec('PEDIU_FOTO', ['CAIXA_BOX'], { pergunta: 'Sai por R$ 100?' }), { hist: [env('PEDIU_FOTO', 'CLIENTE', 'CAIXA_BOX')] });
    expect(r.textoSemLink).toBe('Te mandei a página aqui em cima.');
    expect(r.perguntaReprovada).toBe(true);
  });
});

describe('montarEnvio: limites, momentos e bloqueios', () => {
  const tres = [env('PEDIU_FOTO', 'CLIENTE', 'WAVE'), env('PEDIU_FOTO', 'CLIENTE', 'ROMANA'), env('PEDIU_FOTO', 'CLIENTE', 'VERTICAL')];
  it('teto de 3 momentos por dia (a comparação de 3 modelos conta como UM momento); "vou pensar" sempre permitido como último', () => {
    const doisCartoesUmMomento = [env('DUVIDA', 'ROBO', 'WAVE', { momentoId: 'm1' }), env('DUVIDA', 'ROBO', 'ROMANA', { momentoId: 'm1' })];
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist: doisCartoesUmMomento }).mensagens).toHaveLength(1);
    const r = montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist: tres });
    expect(r.bloqueio).toBe('TETO');
    expect(r.mensagens).toEqual([]);
    expect(r.textoSemLink).toBe('Posso te ajudar com a medida, tem a largura da janela?');
    const vp = montar(dec('VOU_PENSAR', ['CAIXA_BOX'], { pergunta: null }), { hist: tres, texto: 'vou pensar' });
    expect(vp.bloqueio).toBeUndefined();
    expect(vp.mensagens).toHaveLength(2);
    // mas só uma vez por dia
    const outra = montar(dec('VOU_PENSAR', ['ROMANA'], { pergunta: null }), { hist: [...tres, env('VOU_PENSAR', 'ROBO', 'CAIXA_BOX')], texto: 'vou pensar' });
    expect(outra.bloqueio).toBe('LIMITE_VOU_PENSAR');
    expect(outra.mensagens).toEqual([]);
    // lacuna não gasta momento
    const lacunas = [env('PEDIU_FOTO', 'CLIENTE', 'WAVE', { resultado: 'SEM_PAGINA', urlCanonica: null }), env('PEDIU_FOTO', 'CLIENTE', 'ROMANA', { resultado: 'SEM_PAGINA', urlCanonica: null }), ...tres.slice(0, 2)];
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist: lacunas }).mensagens).toHaveLength(1);
    // falha de envio gasta o momento
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist: [...tres.slice(0, 2), env('PEDIU_FOTO', 'CLIENTE', 'CELULAR', { resultado: 'FALHOU' })] }).bloqueio).toBe('TETO');
  });
  it('no máximo UM momento por iniciativa do robô; pedido do cliente abre outro', () => {
    const hist = [env('DUVIDA', 'ROBO', 'WAVE')];
    expect(montar(dec('HESITOU', ['CAIXA_BOX']), { hist, texto: 'hmm, não sei' }).bloqueio).toBe('LIMITE_ROBO');
    expect(montar(dec('DUVIDA', ['CAIXA_BOX']), { hist, texto: 'qual a diferença?' }).bloqueio).toBe('LIMITE_ROBO');
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist, texto: 'me manda uma foto?' }).mensagens).toHaveLength(1); // pedido do cliente
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { hist, texto: 'quero medir amanhã' }).bloqueio).toBe('LIMITE_ROBO'); // PEDIU_FOTO sem o cliente ter pedido = iniciativa do robô
    expect(montar(dec('HESITOU', ['CAIXA_BOX']), { hist: [env('VOU_PENSAR', 'ROBO', 'WAVE')], texto: 'hmm' }).mensagens).toHaveLength(1); // "vou pensar" não conta como iniciativa do robô
    expect(montar(dec('HESITOU', ['CAIXA_BOX']), { hist: [env('PEDIU_FOTO', 'CLIENTE', 'WAVE')], texto: 'hmm' }).mensagens).toHaveLength(1);
  });
  it('iniciativa do PEDIU_FOTO: só é do cliente se o texto dele pediu foto, imagem, exemplo, catálogo, site, ver, mostrar...', () => {
    for (const t of ['tem foto?', 'quero ver as opções', 'me mostra', 'manda o site', 'tem catálogo?', 'já instalaram alguma?', 'algum exemplo', 'tem imagem', 'portfólio?']) expect(montar(dec('PEDIU_FOTO', ['WAVE']), { texto: t }).iniciativa, t).toBe('CLIENTE');
    expect(montar(dec('PEDIU_FOTO', ['WAVE']), { texto: 'quero orçar uma cortina' }).iniciativa).toBe('ROBO');
    expect(montar(dec('DUVIDA', ['WAVE']), { texto: 'tem foto?' }).iniciativa).toBe('ROBO');
  });
  it('preço, valor, desconto, parcela e fechamento bloqueiam o link; sai a resposta sem link', () => {
    for (const t of ['quanto custa?', 'qual o preço?', 'me manda foto e o valor', 'tem desconto?', 'dá pra parcelar?', 'quero fechar', 'quanto fica a caixa box', 'qual o custo']) {
      const r = montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { texto: t });
      expect(r.bloqueio, t).toBe('PRECO');
      expect(r.mensagens, t).toEqual([]);
      expect(r.textoSemLink).toBe('Posso te ajudar com a medida, tem a largura da janela?');
    }
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { texto: 'tem foto?', }).bloqueio).toBeUndefined();
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX'], { resposta_sem_link: 'Veja https://golpe.com' }), { texto: 'preço?' }).textoSemLink).toBeUndefined();
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX'], { resposta_sem_link: 'É R$ 500 o metro.' }), { texto: 'preço?' }).textoSemLink).toBeUndefined();
  });
  it('pergunta: só na última mensagem; com URL, preço ou duas perguntas sai sem pergunta e avisa', () => {
    for (const p of ['Veja https://golpe.com/x?', 'Custa R$ 50, quer?', 'Qual a largura? E a altura?', 'a'.repeat(221)]) {
      const r = montar(dec('PEDIU_FOTO', ['CAIXA_BOX'], { pergunta: p }));
      expect(r.mensagens[0]!.corpo, p).toBe('Olha ela instalada:');
      expect(r.perguntaReprovada, p).toBe(true);
    }
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX'], { pergunta: '   ' })).perguntaReprovada).toBeUndefined();
  });
  it('o recurso desligado (ou cliente real fora do estado ATIVO) não monta nada e não pede lacuna', () => {
    for (const [estado, ambiente] of [['DESLIGADO', 'TESTE'], ['DESLIGADO', 'REAL'], ['TESTE', 'REAL']] as const) {
      const r = montar(dec('PEDIU_FOTO', ['CAIXA_BOX', 'SHANGRILA']), { estado, ambiente });
      expect(r).toMatchObject({ mensagens: [], lacunas: [], bloqueio: 'RECURSO_INATIVO' });
      expect(r.textoSemLink).toBeUndefined();
    }
    expect(montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { estado: 'TESTE', ambiente: 'TESTE' }).mensagens).toHaveLength(1);
    expect(montar({ ...dec('PEDIU_FOTO', ['CAIXA_BOX']), motivo: 'OUTRO' as Momento }).bloqueio).toBe('MOMENTO_INVALIDO');
  });
  it('em teste o cartão usa o endereço de teste (rodapé do rascunho); em cliente real, o oficial', () => {
    const t = montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { ambiente: 'TESTE', estado: 'TESTE' });
    expect(t.mensagens[0]).toMatchObject({ url: `${TE}/caixa-box?wa=caixa-box`, imagem: `${TE}/img/caixa-box.jpg`, rodape: 'rascunho.dhcpersianas.com.br' });
    const r = montar(dec('PEDIU_FOTO', ['CAIXA_BOX']), { ambiente: 'REAL', estado: 'ATIVO', cad: cadastro({ CAIXA_BOX: { urlOficial: null, ativoOficial: false } }) });
    expect(r.mensagens).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('rascunho');
  });
});

describe('montarEnvio: "vou pensar" e rede social', () => {
  it('vou pensar: cartão do modelo e depois o Instagram (frase fixa, sem rastreio, imagem do site), sem pergunta', () => {
    const r = montar(dec('VOU_PENSAR', [['CAIXA_BOX', 'Sem pressa. Deixo a página dela aqui para você olhar com calma:']]), { texto: 'vou pensar e te chamo' });
    expect(r.mensagens).toHaveLength(2);
    expect(r.mensagens[0]).toMatchObject({ chaves: ['CAIXA_BOX'], corpo: 'Sem pressa. Deixo a página dela aqui para você olhar com calma:', botao: 'Ver fotos' });
    expect(r.mensagens[1]).toEqual({
      chaves: ['INSTAGRAM'], url: IG, urlCanonica: IG, imagem: `${OF}/img/site.jpg`, corpo: 'E segue a gente no Instagram para ver os trabalhos novos:',
      rodape: 'instagram.com', botao: 'Ver Instagram',
    });
    expect(JSON.stringify(r.mensagens)).not.toContain(PERGUNTA);
    expect(r.iniciativa).toBe('ROBO');
  });
  it('vou pensar: sem modelo vai o portfólio; página já enviada não repete (sai só o Instagram); Instagram já enviado também não', () => {
    expect(montar(dec('VOU_PENSAR', []), { texto: 'vou pensar' }).mensagens.map((m) => m.chaves[0])).toEqual(['PORTFOLIO', 'INSTAGRAM']);
    const jaFoi = montar(dec('VOU_PENSAR', ['CAIXA_BOX']), { texto: 'vou pensar', hist: [env('PEDIU_FOTO', 'CLIENTE', 'CAIXA_BOX')] });
    expect(jaFoi.mensagens.map((m) => m.chaves[0])).toEqual(['INSTAGRAM']);
    const ig = montar(dec('VOU_PENSAR', ['ROMANA']), { texto: 'vou pensar', hist: [env('PEDIU_REDE', 'CLIENTE', 'INSTAGRAM', { urlCanonica: IG })] });
    expect(ig.mensagens.map((m) => m.chaves[0])).toEqual(['ROMANA']);
    const nada = montar(dec('VOU_PENSAR', ['CAIXA_BOX']), { texto: 'vou pensar', hist: [env('PEDIU_FOTO', 'CLIENTE', 'CAIXA_BOX'), env('PEDIU_REDE', 'CLIENTE', 'INSTAGRAM', { urlCanonica: IG })] });
    expect(nada.mensagens).toEqual([]);
    expect(nada.bloqueio).toBe('REPETIDO');
  });
  it('vou pensar: modelo sem página não vira outro modelo nem aviso; o Instagram sem imagem do site não sai', () => {
    const r = montar(dec('VOU_PENSAR', ['SHANGRILA']), { texto: 'vou pensar', cad: cadastro({ SHANGRILA: semPagina }) });
    expect(r.mensagens.map((m) => m.chaves[0])).toEqual(['INSTAGRAM']);
    expect(r.lacunas).toEqual([]);
    const semSite = montar(dec('VOU_PENSAR', ['CAIXA_BOX']), { texto: 'vou pensar', cad: cadastro({ SITE: semPagina }) });
    expect(semSite.mensagens.map((m) => m.chaves[0])).toEqual(['CAIXA_BOX']);
  });
  it('Instagram ativa sem prévia: endereço conferido basta; sem prévia do Site usa a foto da empresa, nunca link pelado', () => {
    const ig = { of: { ...conf(null), previaOk: null } };
    expect(erroAtivacao('OFICIAL', { ...link('INSTAGRAM'), ...ig })).toBeNull();
    const semSite = cadastro({ SITE: semPagina, INSTAGRAM: ig });
    const sem = montar(dec('PEDIU_REDE', ['INSTAGRAM']), { texto: 'vocês têm instagram?', cad: semSite });
    expect(sem.mensagens).toEqual([]); // sem foto nenhuma: não sai link solto
    const com = montarEnvio({ decisao: dec('PEDIU_REDE', ['INSTAGRAM']), ambiente: 'REAL', estado: 'ATIVO', cadastro: semSite, historicoDia: [], textoCliente: 'vocês têm instagram?', imagemPadrao: 'https://sistema.exemplo.com.br/api/whatsapp/logo-cartao/x' });
    expect(com.mensagens[0]).toMatchObject({ chaves: ['INSTAGRAM'], imagem: 'https://sistema.exemplo.com.br/api/whatsapp/logo-cartao/x', botao: 'Ver Instagram' });
    const falhou = montarEnvio({ decisao: dec('PEDIU_REDE', ['INSTAGRAM']), ambiente: 'REAL', estado: 'ATIVO', cadastro: cadastro({ INSTAGRAM: { of: { ...conf(null), ok: false } } }), historicoDia: [], textoCliente: 'instagram?', imagemPadrao: 'https://x.com/a.png' });
    expect(falhou.mensagens).toEqual([]);
  });
  it('Instagram em conversa de teste: foto do Site de TESTE; sem ela, a foto padrão, nunca a do oficial', () => {
    const r = (cad: LinkSite[], pad?: string) => montarEnvio({ decisao: dec('PEDIU_REDE', ['INSTAGRAM']), ambiente: 'TESTE', estado: 'ATIVO', cadastro: cad, historicoDia: [], textoCliente: 'instagram?', imagemPadrao: pad });
    expect(r(cadastro()).mensagens[0]!.imagem).toBe(`${TE}/img/site.jpg`);
    const semTeste = cadastro({ SITE: { ativoTeste: false } });
    expect(r(semTeste).mensagens).toEqual([]);
    expect(r(semTeste, 'https://x.com/logo.png').mensagens[0]!.imagem).toBe('https://x.com/logo.png');
  });
  it('pediu a rede social: só o Instagram, com pergunta; sem o cliente pedir, não sai', () => {
    const r = montar(dec('PEDIU_REDE', ['INSTAGRAM']), { texto: 'vocês têm instagram?' });
    expect(r.mensagens).toHaveLength(1);
    expect(r.mensagens[0]).toMatchObject({ chaves: ['INSTAGRAM'], url: IG, botao: 'Ver Instagram', corpo: `Esse é o nosso Instagram, com os trabalhos novos:\n\n${PERGUNTA}` });
    expect(r.iniciativa).toBe('CLIENTE');
    for (const t of ['segue a gente nas redes sociais?', 'qual o insta?']) expect(montar(dec('PEDIU_REDE', ['INSTAGRAM']), { texto: t }).mensagens, t).toHaveLength(1);
    const sem = montar(dec('PEDIU_REDE', ['INSTAGRAM']), { texto: 'tem foto?' });
    expect(sem).toMatchObject({ mensagens: [], bloqueio: 'REDE_NAO_PEDIDA' });
    const semImg = montar(dec('PEDIU_REDE', ['INSTAGRAM']), { texto: 'tem instagram?', cad: cadastro({ SITE: semPagina }) });
    expect(semImg.mensagens).toEqual([]);
    expect(semImg.lacunas).toEqual(['INSTAGRAM']);
    expect(semImg.textoSemLink).toContain('Instagram');
  });
});

// ───────────────────────── banco, Meta simulada, rotas ─────────────────────────

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, func: string, adminB: string, lojaB: string;
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const n = async (q: string, p: unknown[] = []) => Number((await pool.query(q, p)).rows[0].n);
const assinar = (corpo: string) => `sha256=${createHmac('sha256', SEGREDO).update(corpo).digest('hex')}`;

type Chamada = { url: string; init?: RequestInit };
let chamadas: Chamada[] = [];
let falharNaChamada: number[] = []; // números (1, 2...) dos cartões que a Meta recusa
let cartoesTentados = 0;
const cartoes = () => chamadas.filter((c) => String(c.init?.body).includes('"interactive"')).map((c) => JSON.parse(String(c.init!.body)));
const simular = () => usarFetch((async (url: string | URL | Request, init?: RequestInit) => {
  chamadas.push({ url: String(url), init });
  if (String(init?.body).includes('"interactive"')) {
    cartoesTentados++;
    if (falharNaChamada.includes(cartoesTentados)) return new Response(JSON.stringify({ error: { message: 'Parâmetro inválido', code: 100 } }), { status: 400 });
  }
  return new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${randomUUID()}` }] }), { status: 200 });
}) as typeof fetch);

let seq = 0;
/** Conversa nova, com janela de 24 h aberta, no número informado (null = sem número gravado). */
async function novaConversa(numero: string | null = NUMERO, loja = LOJA): Promise<string> {
  seq++;
  const r = await pool.query(`INSERT INTO wa_conversas (loja_id, telefone, nome_perfil, ultima_msg_cliente_em, numero_meta_id) VALUES ($1, $2, 'Cliente Teste', NOW(), $3) RETURNING id`, [loja, `55419990${String(seq).padStart(5, '0')}`, numero]);
  return r.rows[0].id;
}
const semEsperar = async () => {};
/** Cadastro real no banco (DHC): todos os 22 links com oficial e teste conferidos, ativos e com imagem. */
async function prepararCadastro(estado: EstadoLinks) {
  await pool.query(`INSERT INTO wa_config (loja_id) VALUES ($1) ON CONFLICT DO NOTHING`, [LOJA]);
  await pool.query(`UPDATE wa_config SET links_estado = $2, pausa_geral = FALSE, links_dominio_oficial = 'dhcpersianas.com.br', links_dominio_teste = 'rascunho.dhcpersianas.com.br' WHERE loja_id = $1`, [LOJA, estado]);
  for (const c of TODAS_CHAVES) {
    const slug = slugDaChave(c);
    const ig = c === 'INSTAGRAM';
    await pool.query(`INSERT INTO wa_links_site (loja_id, chave) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [LOJA, c]);
    await pool.query(`UPDATE wa_links_site SET url_oficial = $3, url_teste = $4, ativo_oficial = TRUE, ativo_teste = $5, fotos_reais = TRUE,
        of_conferido_em = NOW(), of_ok = TRUE, of_previa_ok = TRUE, of_erro = NULL, of_imagem = $6, of_titulo = 't', of_falhas = 0, of_fora_circulacao = FALSE,
        te_conferido_em = NOW(), te_ok = TRUE, te_previa_ok = TRUE, te_erro = NULL, te_imagem = $7, te_titulo = 't', te_falhas = 0, te_fora_circulacao = FALSE
      WHERE loja_id = $1 AND chave = $2`, [LOJA, c, ig ? IG : `${OF}/${slug}`, ig ? null : `${TE}/${slug}`, !ig, ig ? null : `${OF}/img/${slug}.jpg`, ig ? null : `${TE}/img/${slug}.jpg`]);
  }
}
const decisaoCaixa = dec('PEDIU_FOTO', [['CAIXA_BOX', 'Tem sim, fotos reais dela instalada:']]);

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'func@loja.com', perfil: 'MASTER_VENDAS' });
  app = await appTeste(1000, { whatsapp: cfgWa });
  admin = await entrar(app, 'admin@loja.com');
  func = await entrar(app, 'func@loja.com');
  lojaB = (await chamar(admin, 'POST', '/api/empresas', { nome: 'Empresa B' })).json().id;
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
  simular();
});
afterEach(() => { chamadas = []; falharNaChamada = []; cartoesTentados = 0; });
afterAll(async () => { usarFetch(null); usarFetchConferencia(null); await app.close(); await pool.end(); });

describe('migração 0096 e ambiente gravado pelo webhook', () => {
  it('cria as colunas e tabelas; a DHC nasce com os domínios, estado DESLIGADO e as 22 chaves inativas', async () => {
    for (const t of ['wa_links_site', 'wa_links_envios']) expect(await n('SELECT COUNT(*) n FROM information_schema.tables WHERE table_name = $1', [t])).toBe(1);
    for (const [t, c] of [['wa_conversas', 'numero_meta_id'], ['wa_mensagens', 'link_url'], ['wa_mensagens', 'link_chave'], ['wa_config', 'links_estado']]) expect(await n('SELECT COUNT(*) n FROM information_schema.columns WHERE table_name = $1 AND column_name = $2', [t, c]), `${t}.${c}`).toBe(1);
    const p = (await chamar(admin, 'GET', '/api/whatsapp/links')).json();
    expect(p).toMatchObject({ estado: 'DESLIGADO', dominioOficial: 'dhcpersianas.com.br', dominioTeste: 'rascunho.dhcpersianas.com.br', instagramEmpresa: '@dhcpersianas', numeroAtualETeste: true });
    expect(p.links).toHaveLength(22);
    expect(p.links.map((l: { chave: string }) => l.chave)).toEqual([...TODAS_CHAVES]);
    for (const l of p.links) expect(l).toMatchObject({ urlOficial: null, urlTeste: null, ativoOficial: false, ativoTeste: false, fotosReais: false });
  });
  it('o webhook grava o número que recebeu a mensagem na conversa (a cada mensagem)', async () => {
    const corpo = (numero: string, id: string) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: numero }, contacts: [{ wa_id: '5541988001122', profile: { name: 'Zé' } }],
      messages: [{ id, from: '5541988001122', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'oi' } }] } }] }] });
    const c = corpo(NUMERO, 'wamid.LK1');
    const r = await app.inject({ method: 'POST', url: '/api/whatsapp/webhook', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar(c) }, payload: c });
    expect(r.json()).toMatchObject({ recebidas: 1 });
    expect((await pool.query("SELECT numero_meta_id FROM wa_conversas WHERE telefone = '5541988001122'")).rows[0].numero_meta_id).toBe(NUMERO);
    // outro número (não configurado) é ignorado: nada muda
    const o = corpo('999', 'wamid.LK2');
    expect((await app.inject({ method: 'POST', url: '/api/whatsapp/webhook', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar(o) }, payload: o })).json()).toMatchObject({ recebidas: 0, ignoradas: 1 });
    expect((await pool.query("SELECT numero_meta_id FROM wa_conversas WHERE telefone = '5541988001122'")).rows[0].numero_meta_id).toBe(NUMERO);
  });
});

describe('A TRAVA ponta a ponta (banco, conversa e Meta simulada): cliente real nunca recebe rascunho', () => {
  /** Só rascunho cadastrado: oficial vazio. */
  async function soRascunho() {
    await prepararCadastro('ATIVO');
    await pool.query(`UPDATE wa_links_site SET url_oficial = NULL, ativo_oficial = FALSE, of_conferido_em = NULL, of_ok = NULL, of_previa_ok = NULL, of_imagem = NULL WHERE loja_id = $1 AND chave <> 'INSTAGRAM'`, [LOJA]);
  }
  const rodar = async (conversaId: string, cfg: ConfigWhatsapp = cfgWa) => processarDecisaoLinks(app.db, cfg, { lojaId: LOJA, conversaId, decisao: decisaoCaixa, textoCliente: 'Tem foto dessa caixa box?', dormir: semEsperar });

  it('estado ATIVO, cadastro só de teste: número de teste recebe o rascunho; número ausente, nulo, desconhecido ou fora da lista NÃO recebe nada', async () => {
    await soRascunho();
    const teste = await rodar(await novaConversa(NUMERO));
    expect(teste.ambiente).toBe('TESTE');
    expect(teste.envio?.enviadas).toBe(1);
    expect(cartoes()[0].interactive.action.parameters.url).toBe(`${TE}/caixa-box?wa=caixa-box`);
    chamadas = [];
    for (const [numero, cfg] of [[null, cfgWa], ['999888777', cfgWa], ['', cfgWa], [NUMERO, { ...cfgWa, numerosTeste: [] }], [NUMERO, { ...cfgWa, numerosTeste: undefined }], [NUMERO, { ...cfgWa, numerosTeste: ['outro'] }]] as [string | null, ConfigWhatsapp][]) {
      const r = await rodar(await novaConversa(numero), cfg);
      expect(r.ambiente, String(numero)).toBe('REAL');
      expect(r.montagem.mensagens, String(numero)).toEqual([]);
      expect(r.envio?.enviadas ?? 0).toBe(0);
    }
    expect(cartoes()).toHaveLength(0);
    expect(JSON.stringify(chamadas.map((c) => c.init?.body))).not.toContain('rascunho');
  });
  it('conversa antiga (numero_meta_id nulo) é REAL mesmo com o recurso ATIVO e cadastro completo: recebe só o oficial', async () => {
    await prepararCadastro('ATIVO');
    const r = await rodar(await novaConversa(null));
    expect(r.ambiente).toBe('REAL');
    expect(r.envio?.enviadas).toBe(1);
    const c = cartoes()[0];
    expect(c.interactive.action.parameters.url).toBe(`${OF}/caixa-box?wa=caixa-box`);
    expect(c.interactive.header.image.link).toBe(`${OF}/img/caixa-box.jpg`);
    expect(JSON.stringify(c)).not.toContain('rascunho');
  });
  it('estado TESTE: o número de teste recebe, o cliente real não recebe nada (nem lacuna, nem aviso); DESLIGADO: ninguém', async () => {
    await prepararCadastro('TESTE');
    const avisosAntes = await n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA'");
    const real = await rodar(await novaConversa(null));
    expect(real.montagem.bloqueio).toBe('RECURSO_INATIVO');
    expect(real.envio).toBeNull();
    expect(cartoes()).toHaveLength(0);
    expect((await rodar(await novaConversa(NUMERO))).envio?.enviadas).toBe(1);
    chamadas = [];
    await prepararCadastro('DESLIGADO');
    expect((await rodar(await novaConversa(NUMERO))).envio).toBeNull();
    expect((await rodar(await novaConversa(null))).envio).toBeNull();
    expect(cartoes()).toHaveLength(0);
    expect(await n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA'")).toBe(avisosAntes);
  });
  it('nenhuma conversa de empresa A usa o cadastro de B (isolamento por loja)', async () => {
    await prepararCadastro('ATIVO');
    const conv = await novaConversa(null, lojaB);
    const r = await processarDecisaoLinks(app.db, { ...cfgWa, lojaId: lojaB }, { lojaId: lojaB, conversaId: conv, decisao: decisaoCaixa, textoCliente: 'tem foto?', dormir: semEsperar });
    expect(r.montagem.mensagens).toEqual([]); // B está DESLIGADA e sem nenhum link
    expect(cartoes()).toHaveLength(0);
  });
});

describe('envio em cartão e registro (Meta simulada)', () => {
  it('payload cta_url correto, wa_mensagens com link_url/link_chave, wa_links_envios e token só no cabeçalho', async () => {
    await prepararCadastro('ATIVO');
    const conv = await novaConversa(null);
    const r = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: decisaoCaixa, textoCliente: 'Tem foto dessa caixa box?', dormir: semEsperar });
    expect(r.envio).toMatchObject({ enviadas: 1, falhou: false });
    expect(chamadas).toHaveLength(1);
    const c = chamadas[0]!;
    expect(c.url).toBe(`https://graph.facebook.com/v23.0/${NUMERO}/messages`);
    expect((c.init!.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    const tel = (await pool.query('SELECT telefone FROM wa_conversas WHERE id = $1', [conv])).rows[0].telefone;
    expect(JSON.parse(String(c.init!.body))).toEqual({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: tel, type: 'interactive',
      interactive: {
        type: 'cta_url', header: { type: 'image', image: { link: `${OF}/img/caixa-box.jpg` } },
        body: { text: `Tem sim, fotos reais dela instalada:\n\n${PERGUNTA}` }, footer: { text: 'dhcpersianas.com.br' },
        action: { name: 'cta_url', parameters: { display_text: 'Ver fotos', url: `${OF}/caixa-box?wa=caixa-box` } },
      },
    });
    const m = (await pool.query("SELECT * FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'SAIDA'", [conv])).rows;
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ tipo: 'interactive', origem: 'ROBO', status_entrega: 'ENVIADA', link_url: `${OF}/caixa-box?wa=caixa-box`, link_chave: 'CAIXA_BOX', texto: `Tem sim, fotos reais dela instalada:\n\n${PERGUNTA}` });
    expect(m[0].wamid).toMatch(/^wamid\.OUT/);
    const e = (await pool.query('SELECT * FROM wa_links_envios WHERE conversa_id = $1', [conv])).rows;
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ loja_id: LOJA, ambiente: 'REAL', momento: 'PEDIU_FOTO', iniciativa: 'CLIENTE', chave: 'CAIXA_BOX', url_canonica: `${OF}/caixa-box`, mensagem_id: m[0].id, resultado: 'ENVIADA', erro: null });
    expect(e[0].url_canonica).not.toContain('wa=');
    expect(String(e[0].dia).length).toBeGreaterThan(5);
    // mesma página de novo, no mesmo dia: não sai (a conversa lembra)
    const de2 = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: decisaoCaixa, textoCliente: 'Tem foto dessa caixa box?', dormir: semEsperar });
    expect(de2.montagem.bloqueio).toBe('REPETIDO');
    expect(de2.envio).toBeNull();
    expect(chamadas).toHaveLength(1);
    // ...salvo pedido de reenvio
    const de3 = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: decisaoCaixa, textoCliente: 'manda de novo?', dormir: semEsperar });
    expect(de3.envio?.enviadas).toBe(1);
    // "conversa nova, em outro dia, começa limpa"
    await pool.query("UPDATE wa_links_envios SET dia = dia - 1 WHERE conversa_id = $1", [conv]);
    const outroDia = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: decisaoCaixa, textoCliente: 'tem foto?', dormir: semEsperar });
    expect(outroDia.envio?.enviadas).toBe(1);
  });
  it('sequência de 3 modelos e Instagram: mesma ordem, um momento_id, espera de digitando entre as mensagens', async () => {
    await prepararCadastro('ATIVO');
    const conv = await novaConversa(null);
    const esperas: number[] = [];
    const r = await processarDecisaoLinks(app.db, cfgWa, {
      lojaId: LOJA, conversaId: conv, decisao: dec('DUVIDA', ['ROLO_BLACKOUT', 'CAIXA_BOX', 'ROMANA']), textoCliente: 'qual a diferença?', dormir: async (ms) => { esperas.push(ms); },
    });
    expect(r.envio?.enviadas).toBe(3);
    expect(esperas).toHaveLength(3);
    for (const e of esperas) { expect(e).toBeGreaterThanOrEqual(1200); expect(e).toBeLessThanOrEqual(9000); }
    expect(cartoes().map((c) => c.interactive.action.parameters.url)).toEqual([`${OF}/rolo-blackout?wa=rolo-blackout`, `${OF}/caixa-box?wa=caixa-box`, `${OF}/romana?wa=romana`]);
    const linhas = (await pool.query('SELECT momento_id, chave, iniciativa FROM wa_links_envios WHERE conversa_id = $1 ORDER BY criado_em, id', [conv])).rows;
    expect(linhas.map((l) => l.chave)).toEqual(['ROLO_BLACKOUT', 'CAIXA_BOX', 'ROMANA']);
    expect(new Set(linhas.map((l) => l.momento_id)).size).toBe(1);
    expect(linhas.every((l) => l.iniciativa === 'ROBO')).toBe(true);
    const bodies = cartoes().map((c) => c.interactive.body.text as string);
    expect(bodies.filter((b) => b.includes('?'))).toHaveLength(1);
    expect(bodies[2]).toContain(PERGUNTA);
    // vou pensar: modelo (já enviado hoje não repete) e Instagram
    const vp = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: dec('VOU_PENSAR', ['CAIXA_BOX']), textoCliente: 'vou pensar', dormir: semEsperar });
    expect(vp.envio?.enviadas).toBe(1);
    expect(cartoes().at(-1).interactive.action.parameters).toEqual({ display_text: 'Ver Instagram', url: IG });
    const outraVez = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: dec('VOU_PENSAR', ['CAIXA_BOX']), textoCliente: 'vou pensar sim', dormir: semEsperar });
    expect(outraVez.montagem.bloqueio).toBe('LIMITE_VOU_PENSAR');
    expect(cartoes()).toHaveLength(4);
  });
  it('falha no meio da sequência: para, registra, NÃO reenvia nem repete na próxima; a 2ª falha do dia avisa por dentro (sem pausar)', async () => {
    await prepararCadastro('ATIVO');
    const conv = await novaConversa(null);
    const avisos = () => n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA' AND texto LIKE '%falhou ao enviar pela 2ª vez%'");
    const antes = await avisos();
    falharNaChamada = [2];
    const r = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: dec('DUVIDA', ['ROLO_BLACKOUT', 'CAIXA_BOX', 'ROMANA']), textoCliente: 'qual a diferença?', dormir: semEsperar });
    expect(r.envio).toMatchObject({ enviadas: 1, falhou: true, naoEnviadas: 1 });
    expect(cartoesTentados).toBe(2); // o 3º nem foi tentado
    const e = (await pool.query('SELECT chave, resultado, erro, mensagem_id FROM wa_links_envios WHERE conversa_id = $1 ORDER BY criado_em, id', [conv])).rows;
    expect(e.map((x) => `${x.chave}:${x.resultado}`)).toEqual(['ROLO_BLACKOUT:ENVIADA', 'CAIXA_BOX:FALHOU']);
    expect(e[1].erro).toContain('Parâmetro inválido');
    expect(e[1].erro).not.toContain(TOKEN);
    expect((await pool.query("SELECT status_entrega, erro FROM wa_mensagens WHERE conversa_id = $1 AND status_entrega = 'FALHOU'", [conv])).rows).toHaveLength(1);
    expect(await avisos()).toBe(antes); // 1ª falha: só registra
    expect((await pool.query('SELECT status FROM wa_conversas WHERE id = $1', [conv])).rows[0].status).toBe('ROBO'); // não pausou
    // a próxima decisão não reenvia o que já saiu (Rolô Blackout) e, se falhar de novo, é a 2ª falha do dia
    falharNaChamada = [3];
    const r2 = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: dec('PEDIU_FOTO', ['ROLO_BLACKOUT', 'WAVE']), textoCliente: 'tem foto da wave?', dormir: semEsperar });
    expect(r2.montagem.mensagens.map((m) => m.chaves[0])).toEqual(['WAVE']);
    expect(r2.envio?.falhou).toBe(true);
    expect(await avisos()).toBe(antes + 1);
    // 3ª falha não avisa de novo
    falharNaChamada = [4];
    await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: conv, decisao: dec('PEDIU_FOTO', ['ROMANA']), textoCliente: 'foto da romana', dormir: semEsperar });
    expect(await avisos()).toBe(antes + 1);
  });
  it('lacunas: linha SEM_PAGINA e aviso interno no máximo 1 por modelo, ambiente e dia; a conversa não pausa e o resto sai', async () => {
    await prepararCadastro('ATIVO');
    await pool.query("UPDATE wa_links_site SET ativo_oficial = FALSE WHERE loja_id = $1 AND chave = 'SHANGRILA'", [LOJA]);
    const avisos = () => n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA' AND texto LIKE '%Shangrilá e não há página ativa%'");
    const antes = await avisos();
    const c1 = await novaConversa(null);
    const r = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: c1, decisao: dec('DUVIDA', ['CAIXA_BOX', 'SHANGRILA']), textoCliente: 'caixa box ou shangrilá?', dormir: semEsperar });
    expect(r.envio).toMatchObject({ enviadas: 1, lacunasRegistradas: 1 });
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0].interactive.body.text).toContain('Da Shangrilá ainda não tenho página pronta.');
    const e = (await pool.query("SELECT resultado, url_canonica, mensagem_id, ambiente FROM wa_links_envios WHERE conversa_id = $1 AND chave = 'SHANGRILA'", [c1])).rows;
    expect(e).toEqual([{ resultado: 'SEM_PAGINA', url_canonica: null, mensagem_id: null, ambiente: 'REAL' }]);
    expect(await avisos()).toBe(antes + 1);
    expect((await pool.query('SELECT status FROM wa_conversas WHERE id = $1', [c1])).rows[0].status).toBe('ROBO');
    // outro cliente pede a mesma coisa no mesmo dia: registra a lacuna, mas não avisa de novo
    const c2 = await novaConversa(null);
    const r2 = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: c2, decisao: dec('PEDIU_FOTO', ['SHANGRILA']), textoCliente: 'me manda foto da shangrilá', dormir: semEsperar });
    expect(r2.montagem.textoSemLink).toContain('Dessa eu ainda não tenho página pronta');
    expect(r2.envio).toMatchObject({ enviadas: 0, lacunasRegistradas: 1 });
    expect(await avisos()).toBe(antes + 1);
    // o mesmo modelo no número de TESTE é outro ambiente: avisa de novo
    const c3 = await novaConversa(NUMERO);
    await pool.query("UPDATE wa_links_site SET ativo_teste = FALSE WHERE loja_id = $1 AND chave = 'SHANGRILA'", [LOJA]);
    await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: c3, decisao: dec('PEDIU_FOTO', ['SHANGRILA']), textoCliente: 'foto da shangrilá', dormir: semEsperar });
    expect(await avisos()).toBe(antes + 2);
    // a lacuna não gasta o teto de momentos
    expect(await n("SELECT COUNT(DISTINCT momento_id) n FROM wa_links_envios WHERE conversa_id = $1 AND resultado <> 'SEM_PAGINA'", [c2])).toBe(0);
  });
  it('enviarCartaoLink respeita as mesmas travas de enviarTexto (pausa, janela, limites do cartão) e nunca chama a Meta se barrado', async () => {
    await prepararCadastro('ATIVO');
    const conv = await novaConversa(null);
    const base = { lojaId: LOJA, conversaId: conv, chave: 'CAIXA_BOX' as const, url: `${OF}/caixa-box?wa=caixa-box`, imagem: `${OF}/img/x.jpg`, corpo: 'Olha:', rodape: 'dhcpersianas.com.br', botao: 'Ver fotos', origem: 'ROBO' as const };
    await expect(enviarCartaoLink(app.db, cfgWa, { ...base, corpo: 'x'.repeat(1025) })).rejects.toMatchObject({ status: 400 });
    await expect(enviarCartaoLink(app.db, cfgWa, { ...base, rodape: 'x'.repeat(61) })).rejects.toMatchObject({ status: 400 });
    await expect(enviarCartaoLink(app.db, cfgWa, { ...base, botao: 'x'.repeat(21) })).rejects.toMatchObject({ status: 400 });
    await expect(enviarCartaoLink(app.db, cfgWa, { ...base, url: 'http://dhcpersianas.com.br/x' })).rejects.toMatchObject({ status: 400 });
    await expect(enviarCartaoLink(app.db, cfgWa, { ...base, imagem: 'javascript:alert(1)' })).rejects.toMatchObject({ status: 400 });
    await expect(enviarCartaoLink(app.db, { ...cfgWa, token: undefined }, base)).rejects.toMatchObject({ status: 503 });
    await pool.query("UPDATE wa_conversas SET ultima_msg_cliente_em = NOW() - interval '25 hours' WHERE id = $1", [conv]);
    await expect(enviarCartaoLink(app.db, cfgWa, base)).rejects.toMatchObject({ status: 409 });
    await pool.query('UPDATE wa_conversas SET ultima_msg_cliente_em = NOW() WHERE id = $1', [conv]);
    await pool.query("UPDATE wa_conversas SET status = 'PAUSADA', pausada_ate = NOW() + interval '2 hours' WHERE id = $1", [conv]);
    await expect(enviarCartaoLink(app.db, cfgWa, base)).rejects.toMatchObject({ status: 409 });
    await pool.query("UPDATE wa_conversas SET status = 'ROBO', pausada_ate = NULL WHERE id = $1", [conv]);
    await pool.query('UPDATE wa_config SET pausa_geral = TRUE WHERE loja_id = $1', [LOJA]);
    await expect(enviarCartaoLink(app.db, cfgWa, base)).rejects.toMatchObject({ status: 409 });
    await pool.query('UPDATE wa_config SET pausa_geral = FALSE WHERE loja_id = $1', [LOJA]);
    await expect(enviarCartaoLink(app.db, cfgWa, { ...base, conversaId: randomUUID() })).rejects.toMatchObject({ status: 404 });
    expect(chamadas).toHaveLength(0);
    expect(await n('SELECT COUNT(*) n FROM wa_mensagens WHERE conversa_id = $1', [conv])).toBe(0);
    expect((await enviarCartaoLink(app.db, cfgWa, base)).wamid).toMatch(/^wamid\./);
  });
  it('resetar a conversa de teste apaga também os envios de link dela (e só dela)', async () => {
    await prepararCadastro('ATIVO');
    const a = await novaConversa(NUMERO), b = await novaConversa(NUMERO);
    for (const c of [a, b]) await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: c, decisao: decisaoCaixa, textoCliente: 'tem foto?', dormir: semEsperar });
    expect(await n('SELECT COUNT(*) n FROM wa_links_envios WHERE conversa_id = $1', [a])).toBe(1);
    await pool.query("UPDATE wa_config SET modo = 'TESTE' WHERE loja_id = $1", [LOJA]);
    const uid = (await pool.query("SELECT id FROM usuarios WHERE email = 'admin@loja.com'")).rows[0].id;
    await resetarConversaTeste(app.db, LOJA, a, { id: uid, lojaId: LOJA } as never);
    expect(await n('SELECT COUNT(*) n FROM wa_links_envios WHERE conversa_id = $1', [a])).toBe(0);
    expect(await n('SELECT COUNT(*) n FROM wa_links_envios WHERE conversa_id = $1', [b])).toBe(1);
    // e a conversa recomeça limpa: a mesma página sai de novo
    await pool.query('UPDATE wa_conversas SET ultima_msg_cliente_em = NOW() WHERE id = $1', [a]);
    expect((await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: a, decisao: decisaoCaixa, textoCliente: 'tem foto?', dormir: semEsperar })).envio?.enviadas).toBe(1);
  });
});

describe('conferência no banco: duas falhas seguidas tiram de circulação e avisam uma vez', () => {
  const avisos = () => n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA' AND texto LIKE 'Link do site fora de circulação: Wave%'");
  const estado = async () => (await pool.query("SELECT of_falhas, of_fora_circulacao, of_previa_ok, of_ok, of_erro, of_imagem FROM wa_links_site WHERE loja_id = $1 AND chave = 'WAVE'", [LOJA])).rows[0];
  const ruim = { ok: false, previaOk: false, erro: 'A página respondeu com erro (HTTP 404).' };

  it('1ª falha só registra (o link segue em circulação); 2ª tira e avisa UMA vez; 3ª não avisa de novo; sucesso volta e zera', async () => {
    await prepararCadastro('ATIVO');
    const antes = await avisos();
    const link = { lojaId: LOJA, chave: 'WAVE' as const };
    expect(await registrarConferencia(app.db, link, 'OFICIAL', ruim)).toEqual({ foraDeCirculacao: false, avisou: false });
    expect(await estado()).toMatchObject({ of_falhas: 1, of_fora_circulacao: false, of_ok: false, of_previa_ok: true });
    expect(urlParaConversa('ATIVO', 'REAL', link2(await lerWave()))).not.toBeNull(); // ainda circula
    expect(await avisos()).toBe(antes);
    expect(await registrarConferencia(app.db, link, 'OFICIAL', ruim)).toEqual({ foraDeCirculacao: true, avisou: true });
    expect(await estado()).toMatchObject({ of_falhas: 2, of_fora_circulacao: true, of_previa_ok: false });
    expect(urlParaConversa('ATIVO', 'REAL', link2(await lerWave()))).toBeNull();
    expect(await avisos()).toBe(antes + 1);
    const txt = (await pool.query("SELECT texto FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA' AND texto LIKE 'Link do site fora de circulação: Wave%' ORDER BY id DESC LIMIT 1")).rows[0].texto;
    expect(txt).toBe('Link do site fora de circulação: Wave (oficial). Motivo: A página respondeu com erro (HTTP 404).');
    await registrarConferencia(app.db, link, 'OFICIAL', ruim);
    expect(await avisos()).toBe(antes + 1);
    expect((await estado()).of_falhas).toBe(3);
    // robô: a conversa pede Wave e já não recebe
    const r = await processarDecisaoLinks(app.db, cfgWa, { lojaId: LOJA, conversaId: await novaConversa(null), decisao: dec('PEDIU_FOTO', ['WAVE']), textoCliente: 'tem foto?', dormir: semEsperar });
    expect(r.montagem.mensagens).toEqual([]);
    expect(r.montagem.lacunas).toEqual(['WAVE']);
    // sucesso: volta à circulação
    await registrarConferencia(app.db, link, 'OFICIAL', { ok: true, previaOk: true, imagem: `${OF}/img/wave.jpg`, titulo: 'Wave' });
    expect(await estado()).toMatchObject({ of_falhas: 0, of_fora_circulacao: false, of_previa_ok: true, of_ok: true, of_erro: null, of_imagem: `${OF}/img/wave.jpg` });
    expect(urlParaConversa('ATIVO', 'REAL', link2(await lerWave()))).not.toBeNull();
  });
  it('prévia quebrada (sem og:image) também conta falha; o teste e o oficial têm contadores separados; link inativo não gera aviso', async () => {
    await prepararCadastro('ATIVO');
    const link = { lojaId: LOJA, chave: 'WAVE' as const };
    const semImagem = { ok: true, previaOk: false, erro: 'Prévia incompleta: falta imagem (og:image) no HTML da página.' };
    await registrarConferencia(app.db, link, 'TESTE', semImagem);
    await registrarConferencia(app.db, link, 'TESTE', semImagem);
    const e = (await pool.query("SELECT te_falhas, te_fora_circulacao, of_falhas, of_fora_circulacao FROM wa_links_site WHERE loja_id = $1 AND chave = 'WAVE'", [LOJA])).rows[0];
    expect(e).toEqual({ te_falhas: 2, te_fora_circulacao: true, of_falhas: 0, of_fora_circulacao: false });
    expect(urlParaConversa('ATIVO', 'TESTE', link2(await lerWave()))!.ambienteDoLink).toBe('OFICIAL'); // teste fora: cai na oficial, nunca o contrário
    await pool.query("UPDATE wa_links_site SET ativo_oficial = FALSE WHERE loja_id = $1 AND chave = 'FRANZIDA'", [LOJA]);
    const a0 = await n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA'");
    await registrarConferencia(app.db, { lojaId: LOJA, chave: 'FRANZIDA' }, 'OFICIAL', ruim);
    await registrarConferencia(app.db, { lojaId: LOJA, chave: 'FRANZIDA' }, 'OFICIAL', ruim);
    expect(await n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA'")).toBe(a0);
  });
  it('rotina diária: confere só o que está ativo, das empresas ligadas; pula o recém-conferido e usa a rede simulada', async () => {
    await prepararCadastro('ATIVO');
    await pool.query('UPDATE wa_links_site SET ativo_oficial = FALSE, ativo_teste = FALSE WHERE loja_id = $1', [LOJA]);
    await pool.query("UPDATE wa_links_site SET ativo_oficial = TRUE, ativo_teste = TRUE, url_oficial = $2, url_teste = $3, of_conferido_em = NOW() - interval '30 hours', te_conferido_em = NOW() - interval '30 hours' WHERE loja_id = $1 AND chave = 'CAIXA_BOX'", [LOJA, `${OF}/persianas/caixa-box`, `${TE}/persianas/caixa-box`]);
    await pool.query("UPDATE wa_links_site SET ativo_oficial = TRUE, of_conferido_em = NOW() WHERE loja_id = $1 AND chave = 'INSTAGRAM'", [LOJA]);
    const U = `${OF}/persianas/caixa-box`, UT = `${TE}/persianas/caixa-box`;
    paginaOk(U, {}, `${OF}/img/caixa-box.jpg`);
    paginaOk(UT, {}, `${TE}/img/caixa-box.jpg`);
    site[`${UT}?wa=caixa-box`] = { html: pagina({ img: `${TE}/img/caixa-box.jpg` }) };
    site[UT] = { html: pagina({ img: `${TE}/img/caixa-box.jpg` }) };
    pedidos = [];
    const r = await conferirTodosLinks(app.db, { minHoras: 18, fetch: fetchSite });
    expect(r).toEqual({ conferidos: 2, falhas: 0 }); // Instagram foi conferido agora há pouco: pulado
    expect(await n("SELECT COUNT(*) n FROM wa_links_site WHERE loja_id = $1 AND chave = 'CAIXA_BOX' AND of_ok AND te_ok AND of_conferido_em > NOW() - interval '1 minute'", [LOJA])).toBe(1);
    // com a empresa DESLIGADA nada é conferido
    await pool.query("UPDATE wa_config SET links_estado = 'DESLIGADO' WHERE loja_id = $1", [LOJA]);
    pedidos = [];
    expect(await conferirTodosLinks(app.db, { fetch: fetchSite })).toEqual({ conferidos: 0, falhas: 0 });
    expect(pedidos).toHaveLength(0);
    // com o Instagram do cadastro trocado de perfil, a conferência derruba só depois de 2 vezes
    await pool.query("UPDATE wa_config SET links_estado = 'ATIVO' WHERE loja_id = $1", [LOJA]);
    await pool.query("UPDATE wa_links_site SET url_oficial = 'https://www.instagram.com/outro/' WHERE loja_id = $1 AND chave = 'INSTAGRAM'", [LOJA]);
    expect((await conferirTodosLinks(app.db, { fetch: fetchSite })).falhas).toBeGreaterThanOrEqual(1);
    site = {}; pedidos = [];
  });
});
async function lerWave(): Promise<LinkSite> {
  const { lerLinks } = await import('../src/whatsapp/links/cadastro.js');
  return (await lerLinks(app.db, LOJA)).find((l) => l.chave === 'WAVE')!;
}
const link2 = (l: LinkSite) => l;

describe('rotas do painel (só Presidente, isoladas por loja)', () => {
  const U = `${OF}/persianas/caixa-box`;
  it('só o Presidente: Funcionário recebe 403 em todas, sem login 401', async () => {
    for (const [m, url] of [['GET', '/api/whatsapp/links'], ['PUT', '/api/whatsapp/links/config'], ['PUT', '/api/whatsapp/links/CAIXA_BOX'], ['POST', '/api/whatsapp/links/CAIXA_BOX/testar'], ['GET', '/api/whatsapp/links/relatorio?ambiente=TESTE']] as const) {
      expect((await chamar(func, m, url, m === 'GET' ? undefined : {})).statusCode, `${m} ${url}`).toBe(403);
      expect((await app.inject({ method: m, url })).statusCode, `${m} ${url}`).toBe(401);
    }
  });
  it('Presidente: edita a URL, rejeita as erradas com erro claro, testa, ativa só depois de conferir e marcar fotos reais', async () => {
    await pool.query('UPDATE wa_links_site SET url_oficial = NULL, url_teste = NULL, ativo_oficial = FALSE, ativo_teste = FALSE, fotos_reais = FALSE, of_conferido_em = NULL, of_ok = NULL, of_previa_ok = NULL, of_imagem = NULL, te_conferido_em = NULL, te_ok = NULL, te_previa_ok = NULL, te_imagem = NULL, of_falhas = 0, te_falhas = 0, of_fora_circulacao = FALSE, te_fora_circulacao = FALSE WHERE loja_id = $1', [LOJA]);
    await pool.query("UPDATE wa_config SET links_estado = 'DESLIGADO' WHERE loja_id = $1", [LOJA]);
    const put = (chave: string, corpo: object) => chamar(admin, 'PUT', `/api/whatsapp/links/${chave}`, corpo);
    for (const [url, trecho] of [['http://dhcpersianas.com.br/x', 'https'], ['https://outro.com.br/x', 'Domínio não permitido'], ['https://bit.ly/x', 'Encurtador'], [`${TE}/x`, 'rascunho'], ['https://facebook.com/x', 'rede social'], [`${OF}/x?a=1`, '?']]) {
      const r = await put('CAIXA_BOX', { urlOficial: url });
      expect(r.statusCode, url).toBe(400);
      expect(r.json().erro, url).toContain(trecho);
    }
    expect((await put('CAIXA_BOX', { urlTeste: 'https://outro.com.br/x' })).statusCode).toBe(400);
    expect((await put('NAO_EXISTE', { urlOficial: U })).statusCode).toBe(404);
    expect((await put('CAIXA_BOX', { chaveExtra: 1 })).statusCode).toBe(400);
    // ativar sem conferir / sem fotos reais é recusado
    const salvo = await put('CAIXA_BOX', { urlOficial: U, urlTeste: `${TE}/persianas/caixa-box` });
    expect(salvo.statusCode, salvo.body).toBe(200);
    expect(salvo.json().link).toMatchObject({ chave: 'CAIXA_BOX', urlOficial: U, ativoOficial: false, ativoTeste: false, atualizadoPor: 'admin' });
    expect((await put('CAIXA_BOX', { ativoOficial: true })).json().erro).toContain('fotos reais');
    expect((await put('CAIXA_BOX', { fotosReais: true, ativoOficial: true })).json().erro).toContain('Teste a URL oficial'); // nada é gravado pela metade
    expect((await put('CAIXA_BOX', { fotosReais: true })).json().link.fotosReais).toBe(true);
    expect((await put('CAIXA_BOX', { ativoTeste: true })).json().erro).toContain('Teste a URL de teste');
    // testar agora (rede simulada pelo módulo)
    paginaOk(U, {}, `${OF}/img/caixa-box.jpg`);
    paginaOk(`${TE}/persianas/caixa-box`, {}, `${TE}/img/caixa-box.jpg`);
    site[`${TE}/persianas/caixa-box`] = { html: pagina({ img: `${TE}/img/caixa-box.jpg` }) };
    site[`${TE}/persianas/caixa-box?wa=caixa-box`] = site[`${TE}/persianas/caixa-box`]!;
    usarFetchConferencia(fetchSite);
    const t = await chamar(admin, 'POST', '/api/whatsapp/links/CAIXA_BOX/testar');
    expect(t.statusCode, t.body).toBe(200);
    expect(t.json().oficial).toMatchObject({ ok: true, previaOk: true });
    expect(t.json().teste).toMatchObject({ ok: true, previaOk: true });
    expect(t.json().link.oficial).toMatchObject({ ok: true, previaOk: true, imagem: `${OF}/img/caixa-box.jpg`, falhas: 0, foraCirculacao: false });
    expect(t.json().link.oficial.conferidoEm).toBeTruthy();
    const ativo = await put('CAIXA_BOX', { ativoOficial: true, ativoTeste: true });
    expect(ativo.statusCode, ativo.body).toBe(200);
    expect(ativo.json().link).toMatchObject({ ativoOficial: true, ativoTeste: true, fotosReais: true });
    // trocar a URL desativa o ambiente e limpa a conferência dele
    const troca = await put('CAIXA_BOX', { urlOficial: `${OF}/persianas/caixa-box-nova` });
    expect(troca.json().link).toMatchObject({ ativoOficial: false, ativoTeste: true });
    expect(troca.json().link.oficial).toMatchObject({ ok: null, previaOk: null, imagem: null, conferidoEm: null });
    expect(troca.json().link.teste.ok).toBe(true);
    // voltar a mesma URL (já sem conferência) não ativa; desmarcar fotos reais desativa o oficial
    await put('CAIXA_BOX', { urlOficial: U });
    await chamar(admin, 'POST', '/api/whatsapp/links/CAIXA_BOX/testar');
    expect((await put('CAIXA_BOX', { ativoOficial: true })).statusCode).toBe(200);
    expect((await put('CAIXA_BOX', { fotosReais: false })).json().link).toMatchObject({ ativoOficial: false, fotosReais: false });
    // log sem URL nem dado pessoal
    const log = (await pool.query("SELECT detalhe FROM wa_acoes_robo WHERE tipo = 'LINK_EDITADO' AND loja_id = $1", [LOJA])).rows;
    expect(log.length).toBeGreaterThan(3);
    expect(JSON.stringify(log)).not.toContain('http');
    expect(log.every((l) => l.detalhe.chave === 'CAIXA_BOX')).toBe(true);
  });
  it('Instagram: só o perfil da empresa, só o campo oficial; ativa sem fotos reais depois de conferido', async () => {
    const put = (corpo: object) => chamar(admin, 'PUT', '/api/whatsapp/links/INSTAGRAM', corpo);
    expect((await put({ urlOficial: 'https://www.instagram.com/outro/' })).json().erro).toContain('Só o perfil da empresa');
    expect((await put({ urlTeste: IG })).json().erro).toContain('só o endereço oficial');
    expect((await put({ urlOficial: 'https://instagram.com/DHCPersianas' })).json().link.urlOficial).toBe(IG);
    // ativa direto, só com o endereço do perfil conferido (sem Testar e sem prévia); o servidor registra a conferência
    expect((await put({ ativoOficial: true })).json().link).toMatchObject({ ativoOficial: true, oficial: { ok: true } });
    const t = await chamar(admin, 'POST', '/api/whatsapp/links/INSTAGRAM/testar');
    expect(t.json()).toMatchObject({ oficial: { ok: true, previaOk: true }, teste: null });
    // a empresa B não tem Instagram cadastrado
    expect((await chamar(adminB, 'PUT', '/api/whatsapp/links/INSTAGRAM', { urlOficial: IG })).statusCode).toBe(400);
  });
  it('configuração: domínios validados; ATIVO exige o Site oficial conferido; DESLIGADO/TESTE livres', async () => {
    const cfg = (corpo: object) => chamar(admin, 'PUT', '/api/whatsapp/links/config', corpo);
    expect((await cfg({ estado: 'LIGADO' })).statusCode).toBe(400);
    expect((await cfg({ dominioOficial: 'https://dhcpersianas.com.br' })).json().erro).toContain('sem https');
    expect((await cfg({ dominioOficial: 'bit.ly' })).json().erro).toContain('Encurtador');
    expect((await cfg({ dominioTeste: 'dhcpersianas.com.br' })).json().erro).toContain('diferente');
    const ativar = await cfg({ estado: 'ATIVO' });
    expect(ativar.statusCode).toBe(409);
    expect(ativar.json().erro).toContain('Site');
    expect((await cfg({ estado: 'TESTE' })).json().estado).toBe('TESTE');
    // Site oficial conferido ok -> ATIVO
    await chamar(admin, 'PUT', '/api/whatsapp/links/SITE', { urlOficial: OF });
    paginaOk(OF, {}, `${OF}/img/caixa-box.jpg`);
    site[`${OF}/?wa=site`] = { html: pagina() };
    site[`${OF}/`] = { html: pagina() };
    expect((await chamar(admin, 'POST', '/api/whatsapp/links/SITE/testar')).json().oficial).toMatchObject({ ok: true, previaOk: true });
    const ok = await cfg({ estado: 'ATIVO' });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().estado).toBe('ATIVO');
    expect(await n("SELECT COUNT(*) n FROM wa_acoes_robo WHERE tipo = 'LINKS_CONFIG' AND loja_id = $1", [LOJA])).toBeGreaterThanOrEqual(2);
    await cfg({ estado: 'DESLIGADO' });
    usarFetchConferencia(null);
    site = {};
  });
  it('outra empresa não enxerga nem altera os links da DHC e tem os próprios, vazios e sem domínios', async () => {
    const b = (await chamar(adminB, 'GET', '/api/whatsapp/links')).json();
    expect(b).toMatchObject({ estado: 'DESLIGADO', dominioOficial: null, dominioTeste: null, instagramEmpresa: null });
    expect(b.links).toHaveLength(22);
    for (const l of b.links) expect(l).toMatchObject({ urlOficial: null, urlTeste: null, ativoOficial: false, ativoTeste: false });
    const a = (await chamar(admin, 'GET', '/api/whatsapp/links')).json();
    expect(a.links.find((l: { chave: string }) => l.chave === 'CAIXA_BOX').urlOficial).toBe(U);
    expect((await chamar(adminB, 'PUT', '/api/whatsapp/links/CAIXA_BOX', { urlOficial: U })).json().erro).toContain('domínio oficial');
    expect((await chamar(adminB, 'PUT', '/api/whatsapp/links/config', { estado: 'ATIVO' })).statusCode).toBe(409);
    // cadastra os domínios da B: a URL da DHC continua sendo recusada (outro domínio)
    await chamar(adminB, 'PUT', '/api/whatsapp/links/config', { dominioOficial: 'empresab.com.br' });
    expect((await chamar(adminB, 'PUT', '/api/whatsapp/links/CAIXA_BOX', { urlOficial: U })).json().erro).toContain('empresab.com.br');
    expect((await chamar(adminB, 'PUT', '/api/whatsapp/links/CAIXA_BOX', { urlOficial: 'https://empresab.com.br/caixa' })).statusCode).toBe(200);
    expect((await chamar(admin, 'GET', '/api/whatsapp/links')).json().dominioOficial).toBe('dhcpersianas.com.br');
    expect((await chamar(admin, 'GET', '/api/whatsapp/links')).json().links.find((l: { chave: string }) => l.chave === 'CAIXA_BOX').urlOficial).toBe(U);
  });
  it('relatório: um ambiente por vez (teste nunca se mistura com real), envios por modelo e momento, lacunas ordenadas e falhas', async () => {
    await pool.query('DELETE FROM wa_links_envios WHERE loja_id = $1', [LOJA]);
    const conv = await novaConversa(null);
    const ins = (ambiente: string, momento: string, chave: string, resultado: string, mom: string, msg: string | null = null) => pool.query(
      `INSERT INTO wa_links_envios (loja_id, conversa_id, ambiente, momento_id, momento, iniciativa, chave, url_canonica, mensagem_id, resultado, dia) VALUES ($1, $2, $3, $4, $5, 'CLIENTE', $6, 'x', $7, $8, CURRENT_DATE)`,
      [LOJA, conv, ambiente, mom, momento, chave, msg, resultado]);
    const mid = async () => (await pool.query("INSERT INTO wa_mensagens (loja_id, conversa_id, direcao, origem, tipo) VALUES ($1, $2, 'SAIDA', 'ROBO', 'interactive') RETURNING id", [LOJA, conv])).rows[0].id as string;
    const m1 = randomUUID(), m2 = randomUUID(), m3 = randomUUID(), m4 = randomUUID();
    const a = await mid(), b = await mid(), c = await mid();
    await ins('REAL', 'DUVIDA', 'CAIXA_BOX', 'ENVIADA', m1, a); await ins('REAL', 'DUVIDA', 'ROMANA', 'ENVIADA', m1, b);
    await ins('REAL', 'PEDIU_FOTO', 'CAIXA_BOX', 'ENVIADA', m2, c);
    await ins('REAL', 'PEDIU_FOTO', 'SHANGRILA', 'SEM_PAGINA', m3); await ins('REAL', 'PEDIU_FOTO', 'SHANGRILA', 'SEM_PAGINA', m4); await ins('REAL', 'PEDIU_FOTO', 'CELULAR', 'SEM_PAGINA', m4);
    await ins('REAL', 'HESITOU', 'WAVE', 'FALHOU', randomUUID());
    await ins('TESTE', 'PEDIU_FOTO', 'WAVE', 'ENVIADA', randomUUID(), await mid()); await ins('TESTE', 'PEDIU_FOTO', 'WAVE', 'SEM_PAGINA', randomUUID());
    const real = (await chamar(admin, 'GET', '/api/whatsapp/links/relatorio?ambiente=REAL')).json();
    expect(real.ambiente).toBe('REAL');
    expect(real.porChave).toEqual([{ chave: 'CAIXA_BOX', nome: 'Caixa Box', enviadas: 2, falhas: 0 }, { chave: 'ROMANA', nome: 'Romana', enviadas: 1, falhas: 0 }, { chave: 'WAVE', nome: 'Wave', enviadas: 0, falhas: 1 }]);
    expect(real.lacunas).toEqual([{ chave: 'SHANGRILA', nome: 'Shangrilá', quantidade: 2 }, { chave: 'CELULAR', nome: 'Celular', quantidade: 1 }]);
    expect(real.porMomento).toEqual([{ momento: 'PEDIU_FOTO', momentos: 1, cartoes: 1 }, { momento: 'DUVIDA', momentos: 1, cartoes: 2 }, { momento: 'HESITOU', momentos: 1, cartoes: 0 }]);
    expect(real.totais).toEqual({ momentos: 3, cartoes: 3, falhas: 1, lacunas: 3 });
    expect(real.observacao).toContain('Não liga clique a pessoa');
    const teste = (await chamar(admin, 'GET', '/api/whatsapp/links/relatorio?ambiente=TESTE')).json();
    expect(teste.porChave).toEqual([{ chave: 'WAVE', nome: 'Wave', enviadas: 1, falhas: 0 }]);
    expect(teste.lacunas).toEqual([{ chave: 'WAVE', nome: 'Wave', quantidade: 1 }]);
    // período fora dos dados e filtros inválidos
    expect((await chamar(admin, 'GET', '/api/whatsapp/links/relatorio?ambiente=REAL&desde=2020-01-01&ate=2020-01-31')).json().totais).toEqual({ momentos: 0, cartoes: 0, falhas: 0, lacunas: 0 });
    expect((await chamar(admin, 'GET', '/api/whatsapp/links/relatorio')).statusCode).toBe(400);
    expect((await chamar(admin, 'GET', '/api/whatsapp/links/relatorio?ambiente=OUTRO')).statusCode).toBe(400);
    expect((await chamar(admin, 'GET', '/api/whatsapp/links/relatorio?ambiente=REAL&desde=ontem')).statusCode).toBe(400);
    // outra empresa não vê nada disso
    expect((await chamar(adminB, 'GET', '/api/whatsapp/links/relatorio?ambiente=REAL')).json().totais).toEqual({ momentos: 0, cartoes: 0, falhas: 0, lacunas: 0 });
  });
});
