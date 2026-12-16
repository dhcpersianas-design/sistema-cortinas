import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { codigoAtual, codigoConfere, codigoDoPeriodo } from '../src/auth/codigo-modelos.js';

/** 0.0.98 (Gabriel, 13/12/2026): senha provisória de 6 dígitos (5 min) e Modo Auditoria do Funcionário. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, func: string, funcId: string;
const req = (c: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'func@loja.com', perfil: 'MASTER_VENDAS' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  func = await entrar(app, 'func@loja.com');
  funcId = (await pool.query("SELECT id FROM usuarios WHERE email = 'func@loja.com'")).rows[0].id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('código de 6 dígitos', () => {
  it('muda a cada 5 min, tem só números e o anterior vale só 10 s depois da troca', () => {
    const seg = 'ab'.repeat(20);
    const t0 = 1_800_000_000_000 - (1_800_000_000_000 % 300_000); // início de um período
    const c1 = codigoDoPeriodo(seg, t0 / 300_000);
    expect(c1).toMatch(/^\d{6}$/);
    expect(codigoDoPeriodo(seg, t0 / 300_000 + 1)).not.toBe(c1);
    expect(codigoConfere(seg, c1, t0 + 100_000)).toBe(true);
    const c2 = codigoDoPeriodo(seg, t0 / 300_000 + 1);
    expect(codigoConfere(seg, c1, t0 + 300_000 + 5_000)).toBe(true); // 5 s depois da troca
    expect(codigoConfere(seg, c1, t0 + 300_000 + 20_000)).toBe(false);
    expect(codigoConfere(seg, c2, t0 + 300_000 + 20_000)).toBe(true);
    expect(codigoAtual(seg, t0 + 100_000).restanteSeg).toBe(200);
  });

  it('só o Presidente vê o código', async () => {
    expect((await req(func, 'GET', '/api/auditoria/codigo')).statusCode).toBe(403);
    const r = await req(admin, 'GET', '/api/auditoria/codigo');
    expect(r.statusCode).toBe(200);
    expect(r.json().codigo).toMatch(/^\d{6}$/);
    expect(r.json().restanteSeg).toBeLessThanOrEqual(300);
  });
});

describe('Modo Auditoria', () => {
  it('sem ativar: Funcionário não altera catálogo nem modelos', async () => {
    expect((await req(func, 'GET', '/api/auditoria/situacao')).json().ativo).toBe(false);
    expect((await req(func, 'PUT', '/api/catalogo/modelos-cortina/00000000-0000-4000-8000-000000000000', {})).json().precisaCodigo).toBe(true);
    const p = (await pool.query('SELECT id FROM produtos LIMIT 1')).rows[0].id;
    expect((await req(func, 'PATCH', `/api/catalogo/produtos/${p}`, { ativo: true })).statusCode).toBe(403);
  });

  it('código errado é recusado; o certo (digitado pelo Presidente no campo da Equipe) ativa por 5 min', async () => {
    expect((await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/ativar`, { codigo: '000000' })).statusCode).toBe(403);
    expect((await req(func, 'POST', `/api/auditoria/usuarios/${funcId}/ativar`, { codigo: '123456' })).statusCode).toBe(403);
    const { codigo } = (await req(admin, 'GET', '/api/auditoria/codigo')).json();
    const r = await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/ativar`, { codigo });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().auditoriaRestanteSeg).toBeGreaterThan(290);
    const s = (await req(func, 'GET', '/api/auditoria/situacao')).json();
    expect(s.ativo).toBe(true);
    const eq = (await req(admin, 'GET', '/api/usuarios')).json().usuarios.find((u: { id: string }) => u.id === funcId);
    expect(eq.auditoriaRestanteSeg).toBeGreaterThan(290);
  });

  it('em auditoria: tem as permissões do Presidente, menos excluir produto', async () => {
    const perms: string[] = (await req(func, 'GET', '/api/auth/eu')).json().usuario.permissoes;
    expect(perms).toContain('catalogo.editar');
    expect(perms).toContain('modelos.criar');
    expect(perms).not.toContain('catalogo.excluir');
    for (const p of ['precos.editar', 'usuarios.gerenciar', 'backups.gerenciar', 'parametros.editar', 'whatsapp.enviar', 'financeiro.configurar']) expect(perms, p).toContain(p);
    expect((await req(func, 'GET', '/api/usuarios')).statusCode).toBe(200);
    expect((await req(func, 'GET', '/api/auditoria/codigo')).statusCode).toBe(403);
  });

  it('em auditoria: o chat mostra todos os canais, só para leitura', async () => {
    const canais = (await req(func, 'GET', '/api/chat/conversas')).json().canais as { id: string; podePostar: boolean }[];
    expect(canais.map((c) => c.id).sort()).toEqual(['agenda', 'avisos', 'financeiro', 'geral', 'social', 'vendas']);
    expect(canais.some((c) => c.podePostar)).toBe(false);
  });

  it('em auditoria: edita produto (inclusive nome/preço/custo), mas não exclui produto nem cadastros', async () => {
    const p = (await pool.query('SELECT id, nome, custo_unitario FROM produtos LIMIT 1')).rows[0];
    expect((await req(func, 'PATCH', `/api/catalogo/produtos/${p.id}`, { ativo: true })).statusCode).toBe(200);
    expect((await req(func, 'PATCH', `/api/catalogo/produtos/${p.id}`, { nome: `${p.nome} X` })).statusCode).toBe(200);
    expect((await req(func, 'DELETE', `/api/catalogo/produtos/${p.id}`)).statusCode).toBe(403);
    expect((await req(func, 'DELETE', '/api/catalogo/modelos-cortina/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404); // modelo próprio pendente segue liberado; este não existe
    expect((await req(func, 'DELETE', '/api/clientes/00000000-0000-4000-8000-000000000000')).statusCode).toBe(403);
    expect((await req(func, 'DELETE', '/api/usuarios/00000000-0000-4000-8000-000000000000')).statusCode).toBe(403);
  });

  it('tudo fica no log, marcado "(Modo Auditoria)"', async () => {
    const r = await pool.query("SELECT acao FROM auditoria_log WHERE acao LIKE '%(Modo Auditoria)'");
    expect(r.rowCount).toBeGreaterThan(0);
    const a = await pool.query("SELECT 1 FROM auditoria_log WHERE acao LIKE 'MODO AUDITORIA ATIVADO%'");
    expect(a.rowCount).toBe(1);
  });

  it('vencido: volta a pedir código; encerrar pelo Presidente também derruba', async () => {
    await pool.query("UPDATE usuarios SET auditoria_ate = NOW() - interval '1 second' WHERE id = $1", [funcId]);
    expect((await req(func, 'GET', '/api/auditoria/situacao')).json().ativo).toBe(false);
    expect((await req(func, 'PUT', '/api/catalogo/modelos-cortina/00000000-0000-4000-8000-000000000000', {})).json().precisaCodigo).toBe(true);
    const { codigo } = (await req(admin, 'GET', '/api/auditoria/codigo')).json();
    await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/ativar`, { codigo });
    expect((await req(func, 'GET', '/api/auditoria/situacao')).json().ativo).toBe(true);
    expect((await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/encerrar`)).statusCode).toBe(200);
    expect((await req(func, 'GET', '/api/auditoria/situacao')).json().ativo).toBe(false);
  });

  it('PRORROGAR: +1 soma 1 minuto só com o modo ativo e só o Presidente', async () => {
    expect((await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/prorrogar`, { minutos: 1 })).statusCode).toBe(409); // inativo
    const { codigo } = (await req(admin, 'GET', '/api/auditoria/codigo')).json();
    await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/ativar`, { codigo });
    expect((await req(func, 'POST', `/api/auditoria/usuarios/${funcId}/prorrogar`, { minutos: 1 })).statusCode).toBe(403);
    const a = (await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/prorrogar`, { minutos: 1 })).json().auditoriaRestanteSeg;
    const b = (await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/prorrogar`, { minutos: 1 })).json().auditoriaRestanteSeg;
    expect(a).toBeGreaterThan(355);
    expect(b - a).toBeGreaterThanOrEqual(59);
    expect((await pool.query("SELECT 1 FROM auditoria_log WHERE acao LIKE 'Modo Auditoria prorrogado%'")).rowCount).toBe(2);
    await req(admin, 'POST', `/api/auditoria/usuarios/${funcId}/encerrar`);
  });

  it('o próprio Funcionário também pode digitar o código (enviado pelo Presidente) e encerrar', async () => {
    const { codigo } = (await req(admin, 'GET', '/api/auditoria/codigo')).json();
    expect((await req(func, 'POST', '/api/auditoria/ativar', { codigo: '111111' })).statusCode).toBe(403);
    expect((await req(func, 'POST', '/api/auditoria/ativar', { codigo })).json().ativo).toBe(true);
    expect((await req(func, 'POST', '/api/auditoria/encerrar')).json().ativo).toBe(false);
  });
});
