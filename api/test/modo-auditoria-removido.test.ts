import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** 0.0.150 (Gabriel, 19/12/2026): Modo Auditoria e senha provisória removidos por completo. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, func: string;
beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'func@loja.com', perfil: 'MASTER_VENDAS' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  func = await entrar(app, 'func@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Modo Auditoria removido', () => {
  it('as rotas antigas respondem como inexistentes, até para o Presidente', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    for (const [m, u] of [['GET', '/api/auditoria/codigo'], ['GET', '/api/auditoria/situacao'], ['POST', '/api/auditoria/ativar'], ['POST', '/api/auditoria/encerrar'],
      ['POST', `/api/auditoria/usuarios/${id}/ativar`], ['POST', `/api/auditoria/usuarios/${id}/prorrogar`], ['POST', `/api/auditoria/usuarios/${id}/encerrar`]] as const) {
      for (const c of [admin, func]) expect((await app.inject({ method: m, url: u, headers: { cookie: c }, payload: {} })).statusCode, `${m} ${u}`).toBe(404);
    }
  });

  it('as colunas exclusivas do recurso não existem mais', async () => {
    const r = await pool.query("SELECT 1 FROM information_schema.columns WHERE (table_name = 'lojas' AND column_name = 'segredo_modelos') OR (table_name = 'usuarios' AND column_name = 'auditoria_ate')");
    expect(r.rowCount).toBe(0);
  });

  it('a lista de usuários e a sessão não trazem mais o campo do recurso', async () => {
    const u = (await app.inject({ method: 'GET', url: '/api/usuarios', headers: { cookie: admin } })).json();
    expect(JSON.stringify(u)).not.toMatch(/auditoriaRestanteSeg/);
    const eu = (await app.inject({ method: 'GET', url: '/api/auth/eu', headers: { cookie: func } })).body;
    expect(eu).not.toMatch(/modoAuditoria/);
  });

  it('Funcionário segue sem editar modelo e sem pedir código', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/catalogo/modelos-cortina/00000000-0000-4000-8000-000000000000', headers: { cookie: func }, payload: {} });
    expect(r.statusCode).toBe(403);
    expect(r.json().precisaCodigo).toBeUndefined();
  });
});
