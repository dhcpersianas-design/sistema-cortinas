import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** 0.0.92 (Gabriel, 13/12/2026): a chave "Pode ver custos de fábrica" vale para o Funcionário, somente leitura, com registro no log. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, com: string, sem: string, cliente: string;
const req = (c: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'com@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
  await criarUsuario(pool, { email: 'sem@loja.com', perfil: 'MASTER_VENDAS' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  com = await entrar(app, 'com@loja.com');
  sem = await entrar(app, 'sem@loja.com');
  cliente = (await req(admin, 'POST', '/api/clientes', { nomeCompleto: 'Cliente Custo', telefoneWhatsapp: '11 97777-1234' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Funcionário com a chave de custo', () => {
  it('vê custo no catálogo só com a chave', async () => {
    const a = (await req(com, 'GET', '/api/catalogo/produtos')).json().produtos as Record<string, unknown>[];
    const b = (await req(sem, 'GET', '/api/catalogo/produtos')).json().produtos as Record<string, unknown>[];
    expect(a.some((p) => 'custoUnitario' in p)).toBe(true);
    expect(b.some((p) => 'custoUnitario' in p)).toBe(false);
  });

  it('vê custo no orçamento só com a chave, e fica no log', async () => {
    const id = randomUUID();
    expect((await req(admin, 'PUT', `/api/orcamentos/${id}`, { clienteId: cliente, itens: [] })).statusCode).toBe(200);
    expect((await req(com, 'GET', `/api/orcamentos/${id}`)).json().orcamento.podeVerCustos).toBe(true);
    expect((await req(sem, 'GET', `/api/orcamentos/${id}`)).json().orcamento.podeVerCustos).toBe(false);
    await req(com, 'GET', `/api/orcamentos/${id}`);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM auditoria_log WHERE acao = 'Custo visualizado' AND alvo LIKE 'Orçamento%'`);
    expect(rows[0].n).toBe(1); // 2ª abertura na mesma hora não duplica
  });

  it('continua sem poder alterar custo, preço ou cadastro (403)', async () => {
    expect((await req(com, 'POST', '/api/catalogo/produtos', { nome: 'X' })).statusCode).toBe(403);
    expect((await req(com, 'PATCH', `/api/catalogo/produtos/${randomUUID()}`, { custoUnitario: '1.00' })).statusCode).toBe(403);
    expect((await req(com, 'DELETE', `/api/catalogo/produtos/${randomUUID()}`)).statusCode).toBe(403);
  });
});
