import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** 0.0.95 (Gabriel, 13/12/2026): Funcionário (assessora) com Financeiro/Terceirizados/Relatórios totais, sem a aba Configurar; Catálogo só leitura com log. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, func: string;
const req = (c: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'func@loja.com', perfil: 'MASTER_VENDAS' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  func = await entrar(app, 'func@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Funcionário no financeiro', () => {
  it('usa Resumo, lançamentos, terceirizados, relatórios e opções', async () => {
    for (const url of ['/api/financeiro/resumo', '/api/financeiro/lancamentos', '/api/financeiro/opcoes', '/api/financeiro/mei', '/api/relatorios', '/api/servicos-terceirizados?de=2026-01-01&ate=2026-12-31']) {
      expect((await req(func, 'GET', url)).statusCode, url).toBe(200);
    }
    expect((await req(func, 'GET', '/api/relatorios/dre')).statusCode).toBe(200);
  });

  it('opções não trazem saldo inicial, taxas nem parâmetros', async () => {
    const o = (await req(func, 'GET', '/api/financeiro/opcoes')).json();
    expect(Object.keys(o).sort()).toEqual(['contas', 'planoContas']);
    expect(o.contas.every((c: Record<string, unknown>) => !('saldoInicial' in c) && !('saldo' in c))).toBe(true);
  });

  it('Configurar fica só com o Presidente (403 para ela, 200 para ele)', async () => {
    expect((await req(func, 'GET', '/api/financeiro/config')).statusCode).toBe(403);
    expect((await req(admin, 'GET', '/api/financeiro/config')).statusCode).toBe(200);
    for (const [m, u] of [['PUT', '/api/financeiro/taxas'], ['POST', '/api/financeiro/taxas'], ['POST', '/api/financeiro/contas'], ['PUT', '/api/financeiro/contas/1'],
      ['POST', '/api/financeiro/recorrentes'], ['PUT', '/api/financeiro/recorrentes/1'], ['PUT', '/api/financeiro/parametros']] as const) {
      expect((await req(func, m, u, { x: 1 })).statusCode, `${m} ${u}`).toBe(403);
    }
  });

  it('continua sem usuários, preços e cadastros', async () => {
    expect((await req(func, 'GET', '/api/usuarios')).statusCode).toBe(403);
    expect((await req(func, 'POST', '/api/catalogo/produtos', { nome: 'X' })).statusCode).toBe(403);
    expect((await req(func, 'PUT', '/api/financeiro/parametros', {})).statusCode).toBe(403);
  });
});

describe('Catálogo só leitura com log', () => {
  it('lê, não edita, e a consulta entra no log 1x por hora', async () => {
    expect((await req(func, 'GET', '/api/catalogo/produtos?consulta=1')).statusCode).toBe(200);
    await req(func, 'GET', '/api/catalogo/produtos?consulta=1');
    await req(func, 'GET', '/api/catalogo/produtos'); // seletor do orçamento: sem registro
    await req(admin, 'GET', '/api/catalogo/produtos?consulta=1'); // Presidente: sem registro
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM auditoria_log WHERE acao = 'Catálogo consultado'`);
    expect(rows[0].n).toBe(1);
    expect((await req(func, 'DELETE', '/api/catalogo/produtos/00000000-0000-0000-0000-000000000000')).statusCode).toBe(403);
  });
});
