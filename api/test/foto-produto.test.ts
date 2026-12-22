import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Foto do produto do catálogo (0.0.162): só JPEG pequeno, por empresa, sem vazar para outra empresa. */
let pool: pg.Pool;
let app: FastifyInstance;
let adminA: string, adminB: string, produtoA: string;
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]).toString('base64');
const chamar = (cookie: string, method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  app = await appTeste();
  adminA = await entrar(app, 'admin@loja.com');
  adminB = await entrar(app, 'admin@loja.com');
  const r = await chamar(adminA, 'GET', '/api/catalogo/produtos');
  produtoA = r.json().produtos[0].id;
  const nova = await app.inject({ method: 'POST', url: '/api/empresas', headers: { cookie: adminA }, payload: { nome: 'Empresa B' } });
  await app.inject({ method: 'POST', url: '/api/auth/empresa', headers: { cookie: adminB }, payload: { lojaId: nova.json().id } });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('foto do produto', () => {
  it('grava, lista a versão, serve e remove', async () => {
    const put = await chamar(adminA, 'PUT', `/api/catalogo/produtos/${produtoA}/foto`, { dados: jpeg });
    expect(put.statusCode).toBe(200);
    const get = await chamar(adminA, 'GET', `/api/catalogo/produtos/${produtoA}/foto`);
    expect(get.statusCode).toBe(200);
    expect(get.headers['content-type']).toBe('image/jpeg');
    const lista = (await chamar(adminA, 'GET', '/api/catalogo/produtos')).json().produtos;
    expect(lista.find((p: { id: string }) => p.id === produtoA).fotoV).toBeGreaterThan(0);
    expect((await chamar(adminA, 'DELETE', `/api/catalogo/produtos/${produtoA}/foto`)).statusCode).toBe(200);
    expect((await chamar(adminA, 'GET', `/api/catalogo/produtos/${produtoA}/foto`)).statusCode).toBe(404);
  });
  it('recusa arquivo que não é JPEG', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]).toString('base64');
    expect((await chamar(adminA, 'PUT', `/api/catalogo/produtos/${produtoA}/foto`, { dados: png })).statusCode).toBe(400);
  });
  it('outra empresa não vê, não grava e não apaga a foto', async () => {
    await chamar(adminA, 'PUT', `/api/catalogo/produtos/${produtoA}/foto`, { dados: jpeg });
    expect((await chamar(adminB, 'GET', `/api/catalogo/produtos/${produtoA}/foto`)).statusCode).toBe(404);
    expect((await chamar(adminB, 'PUT', `/api/catalogo/produtos/${produtoA}/foto`, { dados: jpeg })).statusCode).toBe(404);
    await chamar(adminB, 'DELETE', `/api/catalogo/produtos/${produtoA}/foto`);
    expect((await chamar(adminA, 'GET', `/api/catalogo/produtos/${produtoA}/foto`)).statusCode).toBe(200);
  });
});
