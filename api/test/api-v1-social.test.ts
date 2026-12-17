import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/** API da Gabrielly, item 2: Social Mídia (calendário, criativo, status até Publicado, link do post). */
let pool: pg.Pool;
let app: FastifyInstance;
let token: string, tokenSemSocial: string, id: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
type M = 'GET' | 'POST' | 'PATCH';
const api = (tk: string, method: M, url: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { ...HTTPS, authorization: `Bearer ${tk}`, ...headers }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object, h?: Record<string, string>) => api(token, m, url, p, h);
const log = async (acao: string) => (await pool.query("SELECT usuario_nome AS u, detalhes FROM auditoria_log WHERE acao LIKE $1 ORDER BY em DESC", [acao + '%'])).rows;

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  const admin = await entrar(app, 'presidente@loja.com');
  const gerar = async (email: string) => (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: admin }, payload: {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste' } })).json().token as string;
  token = await gerar('gabrielly@loja.com');
  tokenSemSocial = await gerar('vendedor@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: Social Mídia pela API', () => {
  it('cria o criativo (com Idempotency-Key) com modelo e tipo de layout, e audita como Gabrielly (API)', async () => {
    const corpo = { titulo: 'Antes e depois da sala', rede: 'INSTAGRAM', formato: 'CARROSSEL', dataPostagem: '2026-12-20', horario: '18:30', legenda: 'Sala com wave', modelo: 'Antes e depois' };
    const c = await g('POST', '/api/v1/social/postagens', corpo, { 'idempotency-key': 'social-0001-a' });
    expect(c.statusCode, c.body).toBe(201);
    id = c.json().postagem.id;
    expect(c.json().postagem).toMatchObject({ titulo: 'Antes e depois da sala', formato: 'CARROSSEL', modelo: 'Antes e depois', status: 'IDEIA', dataPostagem: '2026-12-20', horario: '18:30', linkPublicado: null });
    const rep = await g('POST', '/api/v1/social/postagens', corpo, { 'idempotency-key': 'social-0001-a' });
    expect(rep.statusCode).toBe(200);
    expect((await pool.query('SELECT count(*)::int AS n FROM social_postagens')).rows[0].n).toBe(1);
    const l = (await log('Criativo de Social Mídia criado'))[0];
    expect(l.u).toMatch(/\(API\)$/);
    expect(l.detalhes.antes).toBeNull();
    expect(l.detalhes.depois).toMatchObject({ titulo: 'Antes e depois da sala', modelo: 'Antes e depois', formato: 'CARROSSEL' });
    // validações da tela
    expect((await g('POST', '/api/v1/social/postagens', { titulo: '', rede: 'INSTAGRAM' })).statusCode).toBe(400);
    expect((await g('POST', '/api/v1/social/postagens', { titulo: 'x', rede: 'TIKTOK' })).statusCode).toBe(400);
    expect((await g('POST', '/api/v1/social/postagens', { titulo: 'x', rede: 'INSTAGRAM', formato: 'GIF' })).statusCode).toBe(400);
    expect((await g('POST', '/api/v1/social/postagens', { titulo: 'x', rede: 'INSTAGRAM', horario: '25:00' })).statusCode).toBe(400);
  });

  it('lista o calendário por período e edita só o que mandou', async () => {
    await g('POST', '/api/v1/social/postagens', { titulo: 'Outro mês', rede: 'FACEBOOK', dataPostagem: '2027-02-10' });
    const dez = await g('GET', '/api/v1/social/postagens?de=2026-12-01&ate=2026-12-31');
    expect(dez.statusCode, dez.body).toBe(200);
    expect(dez.json().postagens.map((p: { titulo: string }) => p.titulo)).toEqual(['Antes e depois da sala']);
    expect((await g('GET', '/api/v1/social/postagens?status=APROVADO')).json().total).toBe(0);
    const e = await g('PATCH', `/api/v1/social/postagens/${id}`, { legenda: 'Nova legenda', horario: '19:00' });
    expect(e.statusCode, e.body).toBe(200);
    expect(e.json().postagem).toMatchObject({ legenda: 'Nova legenda', horario: '19:00', titulo: 'Antes e depois da sala', modelo: 'Antes e depois', formato: 'CARROSSEL' });
    const l = (await log('Criativo de Social Mídia editado'))[0];
    expect(l.detalhes.antes.legenda).toBe('Sala com wave');
    expect(l.detalhes.depois.legenda).toBe('Nova legenda');
    expect((await g('PATCH', `/api/v1/social/postagens/${id}`, {})).statusCode).toBe(400);
    expect((await g('GET', '/api/v1/social/postagens/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });

  it('avança e volta o status; Enviado exige pacote completo; Publicado vale com a permissão dela; link do post', async () => {
    expect((await g('POST', `/api/v1/social/postagens/${id}/status`, { acao: 'AVANCAR' })).json().postagem.status).toBe('EM_PRODUCAO');
    expect((await g('POST', `/api/v1/social/postagens/${id}/status`, { status: 'APROVADO' })).json().postagem.status).toBe('APROVADO');
    const env = await g('POST', `/api/v1/social/postagens/${id}/status`, { acao: 'AVANCAR' });
    expect(env.statusCode).toBe(409); // sem arquivo ligado: pacote incompleto (arquivos entram pela tela)
    expect(env.json().mensagem).toMatch(/Pacote incompleto/);
    expect((await g('POST', `/api/v1/social/postagens/${id}/status`, { acao: 'VOLTAR' })).json().postagem.status).toBe('EM_PRODUCAO');
    expect((await g('POST', `/api/v1/social/postagens/${id}/status`, { status: 'LIXO' })).statusCode).toBe(400);
    const pub = await g('POST', `/api/v1/social/postagens/${id}/status`, { status: 'PUBLICADO' });
    expect(pub.statusCode, pub.body).toBe(200);
    expect(pub.json().postagem).toMatchObject({ status: 'PUBLICADO' });
    expect(pub.json().postagem.publicadoPor).toBeTruthy();
    expect((await g('POST', `/api/v1/social/postagens/${id}/status`, { acao: 'AVANCAR' })).statusCode).toBe(409);
    expect((await log('Status do criativo de Social Mídia alterado'))[0].detalhes.depois.status).toBe('PUBLICADO');

    expect((await g('POST', `/api/v1/social/postagens/${id}/link`, { link: 'instagram.com/p/abc' })).statusCode).toBe(400);
    const ln = await g('POST', `/api/v1/social/postagens/${id}/link`, { link: 'https://www.instagram.com/p/AbC123/' });
    expect(ln.statusCode, ln.body).toBe(200);
    expect(ln.json().postagem).toMatchObject({ linkPublicado: 'https://www.instagram.com/p/AbC123/', status: 'PUBLICADO' });
    expect((await log('Link do post publicado guardado'))[0].detalhes.depois.linkPublicado).toBe('https://www.instagram.com/p/AbC123/');
    expect((await g('PATCH', `/api/v1/social/postagens/${id}`, { linkPublicado: 'https://x.com/a' })).statusCode).toBe(200);
  });

  it('sem permissão do Social: 403; sem DELETE; nada enviado a ninguém', async () => {
    expect((await api(tokenSemSocial, 'GET', '/api/v1/social/postagens')).statusCode).toBe(403);
    expect((await api(tokenSemSocial, 'POST', '/api/v1/social/postagens', { titulo: 'x', rede: 'INSTAGRAM' })).statusCode).toBe(403);
    const del = await app.inject({ method: 'DELETE', url: `/api/v1/social/postagens/${id}`, headers: { ...HTTPS, authorization: `Bearer ${token}` } });
    expect(del.statusCode).toBe(404);
    expect((await pool.query('SELECT count(*)::int AS n FROM social_postagens')).rows[0].n).toBe(2);
  });
});
