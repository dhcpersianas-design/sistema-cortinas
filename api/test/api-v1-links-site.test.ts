import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { TODAS_CHAVES } from '../src/whatsapp/links/chaves.js';

/** API da Gabrielly: links do site no robô do WhatsApp (0.0.151). Só cadastra URL (sempre inativa), lista e mostra lacunas. Sem DELETE. */
let pool: pg.Pool;
let app: FastifyInstance;
let adminCookie: string;
let token: string, tokenSemPermissao: string, tokenB: string, lojaB: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
const OF = 'https://dhcpersianas.com.br';
const TE = 'https://rascunho.dhcpersianas.com.br';
type M = 'GET' | 'PUT' | 'POST' | 'DELETE' | 'PATCH';
const api = (tk: string, method: M, url: string, payload?: object, https = true) =>
  app.inject({ method, url, headers: { ...(https ? HTTPS : {}), authorization: `Bearer ${tk}` }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object) => api(token, m, url, p);
const row = async (chave: string, loja = LOJA) => (await pool.query('SELECT * FROM wa_links_site WHERE loja_id = $1 AND chave = $2', [loja, chave])).rows[0];

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'atendente@loja.com', perfil: 'ATENDENTE' });
  app = await appTeste(1000);
  const admin = await entrar(app, 'presidente@loja.com');
  adminCookie = admin;
  lojaB = (await app.inject({ method: 'POST', url: '/api/empresas', headers: { cookie: admin }, payload: { nome: 'Empresa B' } })).json().id;
  await criarUsuario(pool, { email: 'gabrielly-b@loja.com', perfil: 'MASTER_VENDAS', lojaId: lojaB });
  const gerar = async (email: string, cookie = admin) => (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie }, payload: {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste' } })).json().token as string;
  token = await gerar('gabrielly@loja.com');
  tokenSemPermissao = await gerar('atendente@loja.com');
  const adminB = await entrar(app, 'presidente@loja.com');
  await app.inject({ method: 'POST', url: '/api/auth/empresa', headers: { cookie: adminB }, payload: { lojaId: lojaB } });
  tokenB = await gerar('gabrielly-b@loja.com', adminB);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: links do site pela API', () => {
  it('exige token, https e permissão', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/links-site', headers: HTTPS })).statusCode).toBe(401);
    expect((await api(token, 'GET', '/api/v1/links-site', undefined, false)).statusCode).toBe(403);
    expect((await api(tokenSemPermissao, 'GET', '/api/v1/links-site')).statusCode).toBe(403);
    expect((await api(tokenSemPermissao, 'PUT', '/api/v1/links-site/CAIXA_BOX', { urlOficial: `${OF}/x` })).statusCode).toBe(403);
  });

  it('GET lista as 22 chaves com URLs, ativo por ambiente, fotos reais e a última conferência', async () => {
    const r = await g('GET', '/api/v1/links-site');
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j).toMatchObject({ sucesso: true, estado: 'DESLIGADO', dominioOficial: 'dhcpersianas.com.br', dominioTeste: 'rascunho.dhcpersianas.com.br', total: 22 });
    expect(j.links.map((l: { chave: string }) => l.chave)).toEqual([...TODAS_CHAVES]);
    expect(j.links.find((l: { chave: string }) => l.chave === 'CAIXA_BOX')).toMatchObject({
      chave: 'CAIXA_BOX', nome: 'Caixa Box', tipo: 'MODELO', categoria: 'PERSIANA', urlOficial: null, urlTeste: null, ativoOficial: false, ativoTeste: false, fotosReais: false,
      conferenciaOficial: { conferidoEm: null, respondeu: null, previaCompleta: null, erro: null, foraDeCirculacao: false },
      conferenciaTeste: { conferidoEm: null, respondeu: null, previaCompleta: null },
    });
    expect(j.links.find((l: { chave: string }) => l.chave === 'SITE')).toMatchObject({ tipo: 'GERAL', categoria: null });
  });

  it('PUT grava só as URLs, valida como o painel, deixa inativo e audita como "(API)" com antes e depois', async () => {
    const r = await g('PUT', '/api/v1/links-site/CAIXA_BOX', { urlOficial: `${OF}/persianas/caixa-box#fotos`, urlTeste: `${TE}/persianas/caixa-box` });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().link).toMatchObject({ chave: 'CAIXA_BOX', urlOficial: `${OF}/persianas/caixa-box#fotos`, urlTeste: `${TE}/persianas/caixa-box`, ativoOficial: false, ativoTeste: false, fotosReais: false });
    const l = (await pool.query("SELECT usuario_nome AS u, alvo, detalhes FROM auditoria_log WHERE acao LIKE 'Link do site no robô editado%' ORDER BY em DESC")).rows[0];
    expect(l.u).toMatch(/\(API\)$/);
    expect(l.alvo).toBe('Caixa Box');
    expect(l.detalhes.antes).toMatchObject({ chave: 'CAIXA_BOX', urlOficial: null });
    expect(l.detalhes.depois).toMatchObject({ chave: 'CAIXA_BOX', urlOficial: `${OF}/persianas/caixa-box#fotos`, ativoOficial: false });
    // mesmas validações do painel
    for (const [corpo, trecho] of [
      [{ urlOficial: 'http://dhcpersianas.com.br/x' }, 'https'], [{ urlOficial: 'https://outro.com.br/x' }, 'Domínio não permitido'], [{ urlOficial: 'https://bit.ly/x' }, 'Encurtador'],
      [{ urlOficial: `${TE}/x` }, 'rascunho'], [{ urlOficial: 'https://facebook.com/x' }, 'rede social'], [{ urlOficial: `${OF}/x?a=1` }, '?'], [{ urlTeste: 'https://outro.com.br/x' }, 'Domínio'],
    ] as const) {
      const e = await g('PUT', '/api/v1/links-site/CAIXA_BOX', corpo);
      expect(e.statusCode, JSON.stringify(corpo)).toBe(400);
      expect(e.json()).toMatchObject({ sucesso: false, codigo: 'VALIDACAO' });
      expect(e.json().erro).toContain(trecho);
    }
    expect((await row('CAIXA_BOX')).url_oficial).toBe(`${OF}/persianas/caixa-box#fotos`); // recusa não grava
  });

  it('trocar a URL deixa aquele ambiente inativo e sem conferência; o outro ambiente não muda', async () => {
    await pool.query(`UPDATE wa_links_site SET ativo_oficial = TRUE, ativo_teste = TRUE, fotos_reais = TRUE, of_conferido_em = NOW(), of_ok = TRUE, of_previa_ok = TRUE, of_imagem = 'https://dhcpersianas.com.br/i.jpg',
      te_conferido_em = NOW(), te_ok = TRUE, te_previa_ok = TRUE WHERE loja_id = $1 AND chave = 'CAIXA_BOX'`, [LOJA]);
    const r = await g('PUT', '/api/v1/links-site/CAIXA_BOX', { urlOficial: `${OF}/persianas/caixa-box-nova` });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().link).toMatchObject({ ativoOficial: false, ativoTeste: true, fotosReais: true });
    expect(r.json().link.conferenciaOficial).toMatchObject({ conferidoEm: null, respondeu: null, previaCompleta: null });
    expect(r.json().link.conferenciaTeste.respondeu).toBe(true);
    const c = await row('CAIXA_BOX');
    expect(c).toMatchObject({ ativo_oficial: false, of_imagem: null, ativo_teste: true });
    // trocar a de teste desativa só a de teste
    const t = await g('PUT', '/api/v1/links-site/CAIXA_BOX', { urlTeste: `${TE}/persianas/caixa-box-2` });
    expect(t.json().link).toMatchObject({ ativoTeste: false });
  });

  it('a API não ativa nem marca fotos reais: campos de ativação são recusados e nada muda', async () => {
    for (const corpo of [{ ativoOficial: true }, { ativoTeste: true }, { fotosReais: true }, { urlOficial: `${OF}/x`, ativoOficial: true }, { estado: 'ATIVO' }]) {
      expect((await g('PUT', '/api/v1/links-site/ROMANA', corpo)).statusCode, JSON.stringify(corpo)).toBe(400);
    }
    expect(await row('ROMANA')).toMatchObject({ url_oficial: null, ativo_oficial: false, ativo_teste: false, fotos_reais: false });
    expect((await g('PUT', '/api/v1/links-site/ROMANA', {})).statusCode).toBe(400);
    // limpar a URL (null) é permitido e deixa inativo
    expect((await g('PUT', '/api/v1/links-site/CAIXA_BOX', { urlTeste: null })).json().link).toMatchObject({ urlTeste: null, ativoTeste: false });
  });

  it('Instagram: só o perfil da empresa, só no campo oficial', async () => {
    expect((await g('PUT', '/api/v1/links-site/INSTAGRAM', { urlOficial: 'https://www.instagram.com/outro/' })).json().erro).toContain('Só o perfil da empresa');
    expect((await g('PUT', '/api/v1/links-site/INSTAGRAM', { urlTeste: 'https://www.instagram.com/dhcpersianas/' })).json().erro).toContain('só o endereço oficial');
    expect((await g('PUT', '/api/v1/links-site/INSTAGRAM', { urlOficial: 'https://instagram.com/DHCPersianas' })).json().link).toMatchObject({ urlOficial: 'https://www.instagram.com/dhcpersianas/', ativoOficial: false });
    expect((await g('PUT', '/api/v1/links-site/ROMANA', { urlOficial: 'https://www.instagram.com/dhcpersianas/' })).json().erro).toContain('Instagram');
  });

  it('chave que não existe dá 404 e não há DELETE', async () => {
    expect((await g('PUT', '/api/v1/links-site/NAO_EXISTE', { urlOficial: `${OF}/x` })).statusCode).toBe(404);
    expect((await g('PUT', '/api/v1/links-site/caixa_box', { urlOficial: `${OF}/x` })).statusCode).toBe(404);
    for (const url of ['/api/v1/links-site/CAIXA_BOX', '/api/v1/links-site']) {
      const d = await g('DELETE', url);
      expect([404, 405]).toContain(d.statusCode);
    }
    expect((await g('PATCH', '/api/v1/links-site/CAIXA_BOX', { urlOficial: `${OF}/x` })).statusCode).toBeGreaterThanOrEqual(404);
    expect((await row('CAIXA_BOX')).url_oficial).toBe(`${OF}/persianas/caixa-box-nova`);
  });

  it('lacunas: modelos pedidos e sem página, mais pedidos primeiro, só ambiente REAL por padrão', async () => {
    const conv = (await pool.query(`INSERT INTO wa_conversas (loja_id, telefone, nome_perfil) VALUES ($1, '5541999000001', 'Cliente Teste') RETURNING id`, [LOJA])).rows[0].id;
    const lacuna = (chave: string, ambiente: 'REAL' | 'TESTE', diasAtras = 0) => pool.query(
      `INSERT INTO wa_links_envios (loja_id, conversa_id, ambiente, momento_id, momento, iniciativa, chave, resultado, dia)
       VALUES ($1, $2, $3, gen_random_uuid(), 'PEDIU_FOTO', 'CLIENTE', $4, 'SEM_PAGINA', (NOW() AT TIME ZONE 'America/Sao_Paulo')::date - $5::int)`, [LOJA, conv, ambiente, chave, diasAtras]);
    await lacuna('SHANGRILA', 'REAL'); await lacuna('SHANGRILA', 'REAL'); await lacuna('SHANGRILA', 'REAL');
    await lacuna('PAINEL', 'REAL'); await lacuna('PAINEL', 'REAL');
    await lacuna('VERTICAL', 'REAL', 60); // fora do período padrão (30 dias)
    await lacuna('DOUBLE_VISION', 'TESTE'); // outro ambiente
    const r = await g('GET', '/api/v1/links-site/lacunas');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ ambiente: 'REAL', total: 2, lacunas: [{ chave: 'SHANGRILA', nome: 'Shangrilá', quantidade: 3 }, { chave: 'PAINEL', nome: 'Painel', quantidade: 2 }] });
    const t = await g('GET', '/api/v1/links-site/lacunas?ambiente=TESTE');
    expect(t.json().lacunas).toEqual([{ chave: 'DOUBLE_VISION', nome: 'Double Vision', quantidade: 1 }]);
    const desde = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    expect((await g('GET', `/api/v1/links-site/lacunas?desde=${desde}`)).json().lacunas.map((l: { chave: string }) => l.chave)).toEqual(['SHANGRILA', 'PAINEL', 'VERTICAL']);
    expect((await g('GET', '/api/v1/links-site/lacunas?desde=ontem')).statusCode).toBe(400);
    expect((await g('GET', '/api/v1/links-site/lacunas?ambiente=OUTRO')).statusCode).toBe(400);
  });

  it('empresa do token: a outra empresa tem os próprios links (vazios, sem domínio) e não vê nem altera os da DHC', async () => {
    const b = await api(tokenB, 'GET', '/api/v1/links-site');
    expect(b.statusCode, b.body).toBe(200);
    expect(b.json()).toMatchObject({ estado: 'DESLIGADO', dominioOficial: null, total: 22 });
    expect(b.json().links.every((l: { urlOficial: string | null }) => l.urlOficial === null)).toBe(true);
    // sem domínio cadastrado, a empresa B não consegue gravar URL oficial
    expect((await api(tokenB, 'PUT', '/api/v1/links-site/CAIXA_BOX', { urlOficial: `${OF}/persianas/caixa-box` })).statusCode).toBe(400);
    expect((await row('CAIXA_BOX', lojaB)).url_oficial).toBeNull();
    expect((await row('CAIXA_BOX')).url_oficial).toBe(`${OF}/persianas/caixa-box-nova`);
    expect((await api(tokenB, 'GET', '/api/v1/links-site/lacunas')).json().lacunas).toEqual([]);
  });

  it('a leitura da conversa do painel devolve linkUrl e linkChave das mensagens-cartão', async () => {
    const conv = (await pool.query(`INSERT INTO wa_conversas (loja_id, telefone, nome_perfil) VALUES ($1, '5541999000002', 'Cliente Teste') RETURNING id`, [LOJA])).rows[0].id;
    await pool.query(`INSERT INTO wa_mensagens (loja_id, conversa_id, direcao, origem, tipo, texto, link_url, link_chave) VALUES ($1, $2, 'SAIDA', 'ROBO', 'interactive', 'Olha ela instalada:', $3, 'CAIXA_BOX')`, [LOJA, conv, `${OF}/persianas/caixa-box`]);
    const r = await app.inject({ method: 'GET', url: `/api/whatsapp/conversas/${conv}`, headers: { cookie: adminCookie } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().mensagens[0]).toMatchObject({ texto: 'Olha ela instalada:', linkUrl: `${OF}/persianas/caixa-box`, linkChave: 'CAIXA_BOX' });
  });
});
