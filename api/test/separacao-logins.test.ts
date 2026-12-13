import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Separação de logins (13/12/2026): com a troca de empresa DESLIGADA (produção), cada login vê só a sua empresa. */
let pool: pg.Pool;
let app: FastifyInstance;
let admA: string, admB: string;

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  const { rows } = await pool.query(`INSERT INTO lojas (nome, codigo_numeracao) VALUES ('Empresa Secreta B', '000002') RETURNING id`);
  await pool.query(`INSERT INTO usuarios (loja_id, nome, email, senha_hash, perfil, ativo, login) SELECT $1, 'Admin B', 'b@b.com', senha_hash, 'ADMIN', true, 'adminb@' FROM usuarios WHERE email = 'admin@loja.com'`, [rows[0].id]);
  app = await appTeste(1000, { trocaEmpresaAtiva: false });
  admA = await entrar(app, 'admin@loja.com');
  admB = await entrar(app, 'b@b.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

const chamar = (cookie: string, method: 'GET' | 'POST', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

describe('separação de logins por empresa', () => {
  it('/api/auth/eu não lista outras empresas', async () => {
    const r = await chamar(admA, 'GET', '/api/auth/eu');
    expect(r.json().empresas).toEqual([]);
    expect(JSON.stringify(r.json())).not.toContain('Empresa Secreta B');
  });
  it('trocar, listar e criar empresas ficam desligados', async () => {
    const { rows } = await pool.query(`SELECT id FROM lojas WHERE nome = 'Empresa Secreta B'`);
    expect((await chamar(admA, 'POST', '/api/auth/empresa', { lojaId: rows[0].id })).statusCode).toBe(404);
    expect((await chamar(admA, 'POST', '/api/empresas', { nome: 'Outra' })).statusCode).toBe(404);
    const l = await chamar(admA, 'GET', '/api/empresas');
    expect(l.json().empresas).toHaveLength(1);
    expect(JSON.stringify(l.json())).not.toContain('Empresa Secreta B');
  });
  it('a equipe e os acessos mostram só a empresa do login', async () => {
    const ea = await chamar(admA, 'GET', '/api/usuarios');
    expect(ea.json().usuarios.map((u: { nome: string }) => u.nome)).not.toContain('Admin B');
    const eb = await chamar(admB, 'GET', '/api/usuarios');
    expect(eb.json().usuarios.map((u: { nome: string }) => u.nome)).toEqual(['Admin B']);
    const ac = await chamar(admA, 'GET', '/api/usuarios/acessos');
    expect(JSON.stringify(ac.json())).not.toContain('Admin B');
  });
  it('não mexe em usuário de outra empresa por id', async () => {
    const { rows } = await pool.query(`SELECT id FROM usuarios WHERE email = 'b@b.com'`);
    const r = await app.inject({ method: 'PATCH', url: `/api/usuarios/${rows[0].id}`, headers: { cookie: admA }, payload: { cargo: 'x' } });
    expect(r.statusCode).toBe(404);
  });
  it('o log de auditoria não mistura empresas', async () => {
    const r = await chamar(admA, 'GET', '/api/logs');
    expect(r.statusCode).toBe(200);
    expect(JSON.stringify(r.json())).not.toContain('Admin B');
  });
});
