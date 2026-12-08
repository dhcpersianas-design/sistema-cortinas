import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string;
let vend: string;
const URL = '/api/tabela-instalacao';
type Itens = { itens: { id: string; produto: string; valorUnidade: string }[] };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN', podeVerCustos: true });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  vend = await entrar(app, 'vendedor@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

const req = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie }, payload: payload as object });

describe('tabela de instalação (terceirizados)', () => {
  it('exige login e recusa vendedor', async () => {
    expect((await app.inject({ method: 'GET', url: URL })).statusCode).toBe(401);
    expect((await req(vend, 'GET', URL)).statusCode).toBe(403);
    expect((await req(vend, 'POST', URL, { produto: 'Rolo', valorUnidade: 10 })).statusCode).toBe(403);
  });

  it('valida, cadastra, recusa repetido, edita e exclui', async () => {
    expect((await req(admin, 'POST', URL, { produto: ' ', valorUnidade: 10 })).statusCode).toBe(400);
    expect((await req(admin, 'POST', URL, { produto: 'Rolo', valorUnidade: -1 })).statusCode).toBe(400);
    const c = await req(admin, 'POST', URL, { produto: 'Rolo', valorUnidade: 45.5 });
    expect(c.statusCode).toBe(201);
    expect((await req(admin, 'POST', URL, { produto: 'rolo', valorUnidade: 1 })).statusCode).toBe(409);
    const id = (c.json() as { item: { id: string } }).item.id;
    expect((await req(admin, 'PUT', `${URL}/${id}`, { produto: 'Rolo', valorUnidade: 50 })).statusCode).toBe(200);
    const l = (await req(admin, 'GET', URL)).json() as Itens;
    expect(l.itens).toHaveLength(1);
    expect(l.itens[0]!.valorUnidade).toBe('50.00');
    expect((await req(admin, 'DELETE', `${URL}/${id}`)).statusCode).toBe(200);
    expect((await req(admin, 'DELETE', `${URL}/${id}`)).statusCode).toBe(404);
  });
});
