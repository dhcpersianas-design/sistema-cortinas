import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Manual do robô no card Equipe: PDF servido só a quem está logado e pode abrir a Equipe. */
let pool: pg.Pool;
let app: FastifyInstance;
beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'adm@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ger@loja.com', perfil: 'GERENTE' });
  app = await appTeste();
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('manual do robô', () => {
  it('sem login: recusa', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/manual-robo' })).statusCode).toBe(401);
  });
  it('Administrador e Gerente Geral baixam o PDF', async () => {
    for (const e of ['adm@loja.com', 'ger@loja.com']) {
      const cookie = await entrar(app, e);
      const r = await app.inject({ method: 'GET', url: '/api/manual-robo', headers: { cookie } });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toBe('application/pdf');
      expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
      const i = await app.inject({ method: 'GET', url: '/api/manual-robo/info', headers: { cookie } });
      expect(i.json().versao).toMatch(/^v\d+\.\d+$/);
    }
  });
});
