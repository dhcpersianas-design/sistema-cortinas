import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Manual do Sistema no menu Ajuda: PDF servido a qualquer pessoa logada. */
let pool: pg.Pool;
let app: FastifyInstance;
beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'adm@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ger@loja.com', perfil: 'GERENTE' });
  app = await appTeste();
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('manual do sistema', () => {
  it('sem login: recusa', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/manual-sistema' })).statusCode).toBe(401);
  });
  it('Administrador e Funcionário baixam o PDF', async () => {
    for (const e of ['adm@loja.com', 'ger@loja.com']) {
      const cookie = await entrar(app, e);
      const r = await app.inject({ method: 'GET', url: '/api/manual-sistema', headers: { cookie } });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toBe('application/pdf');
      expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    }
  });
  it('documento complementar v3.1: exige login e qualquer conta logada baixa o PDF', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/manual-sistema/complemento' })).statusCode).toBe(401);
    const cookie = await entrar(app, 'ger@loja.com');
    const r = await app.inject({ method: 'GET', url: '/api/manual-sistema/complemento', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
  });
});
