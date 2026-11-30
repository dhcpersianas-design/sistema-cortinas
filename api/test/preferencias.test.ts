import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN', podeVerCustos: true });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('favoritos e ordem dos menus', () => {
  it('exige login', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/preferencias/menu' })).statusCode).toBe(401);
  });

  it('começa vazio, grava e devolve por usuário', async () => {
    const admin = await entrar(app, 'admin@loja.com');
    const vend = await entrar(app, 'vendedor@loja.com');
    expect((await app.inject({ method: 'GET', url: '/api/preferencias/menu', headers: { cookie: admin } })).json()).toEqual({ preferencias: null });

    const p = { favoritos: ['orcamentos', 'agenda', 'orcamentos'], ordem: ['clientes', 'pedidos'], atualizadoEm: '2026-11-30T12:00:00.000Z' };
    const r = await app.inject({ method: 'PUT', url: '/api/preferencias/menu', headers: { cookie: admin }, payload: p });
    expect(r.statusCode).toBe(200);
    expect(r.json().preferencias.favoritos).toEqual(['orcamentos', 'agenda']);
    expect((await app.inject({ method: 'GET', url: '/api/preferencias/menu', headers: { cookie: admin } })).json().preferencias.ordem).toEqual(['clientes', 'pedidos']);
    // O vendedor tem a própria tela.
    expect((await app.inject({ method: 'GET', url: '/api/preferencias/menu', headers: { cookie: vend } })).json().preferencias).toBeNull();
  });

  it('uma gravação mais antiga (aparelho que ficou offline) não desfaz a mais nova', async () => {
    const admin = await entrar(app, 'admin@loja.com');
    const velho = { favoritos: [], ordem: [], atualizadoEm: '2026-11-29T12:00:00.000Z' };
    const r = await app.inject({ method: 'PUT', url: '/api/preferencias/menu', headers: { cookie: admin }, payload: velho });
    expect(r.json().ignorado).toBe(true);
    expect(r.json().preferencias.favoritos).toEqual(['orcamentos', 'agenda']);
  });

  it('recusa dados inválidos', async () => {
    const admin = await entrar(app, 'admin@loja.com');
    const r = await app.inject({ method: 'PUT', url: '/api/preferencias/menu', headers: { cookie: admin }, payload: { favoritos: ['<script>'], ordem: [], atualizadoEm: 'ontem' } });
    expect(r.statusCode).toBe(400);
  });
});
