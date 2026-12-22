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

describe('atalhos de teclado da empresa', () => {
  it('exige login', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/atalhos' })).statusCode).toBe(401);
  });

  it('começa vazio (padrão), o Presidente grava e todos da empresa leem', async () => {
    const admin = await entrar(app, 'admin@loja.com');
    const vend = await entrar(app, 'vendedor@loja.com');
    expect((await app.inject({ method: 'GET', url: '/api/atalhos', headers: { cookie: vend } })).json()).toEqual({ teclas: {} });
    const r = await app.inject({ method: 'PUT', url: '/api/atalhos', headers: { cookie: admin }, payload: { teclas: { pedidos: 'Alt+Shift+P', chat: '' } } });
    expect(r.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/atalhos', headers: { cookie: vend } })).json().teclas).toEqual({ pedidos: 'Alt+Shift+P', chat: '' });
  });

  it('quem não edita parâmetros não grava', async () => {
    const vend = await entrar(app, 'vendedor@loja.com');
    expect((await app.inject({ method: 'PUT', url: '/api/atalhos', headers: { cookie: vend }, payload: { teclas: { pedidos: 'Alt+P' } } })).statusCode).toBe(403);
  });

  it('recusa tecla fora do formato e tecla repetida', async () => {
    const admin = await entrar(app, 'admin@loja.com');
    const put = (teclas: unknown) => app.inject({ method: 'PUT', url: '/api/atalhos', headers: { cookie: admin }, payload: { teclas } });
    expect((await put({ pedidos: 'Ctrl+P' })).statusCode).toBe(400);
    expect((await put({ pedidos: 'Alt+PP' })).statusCode).toBe(400);
    const r = await put({ pedidos: 'Alt+X', chat: 'Alt+X' });
    expect(r.statusCode).toBe(400);
    expect(r.json().erro).toMatch(/mesma tecla/);
  });
});
