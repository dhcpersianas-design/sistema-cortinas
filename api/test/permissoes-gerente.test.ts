import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Tela "Permissões do Gerente Geral" (Gabriel, 09/12/2026): usuários de teste, nunca dados reais. */
const MSG = 'Acesso não autorizado para o seu perfil';
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
let adminId = '';
const ch = (k: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });
const salvar = (itens: Record<string, boolean>) => ch('adm', 'PUT', '/api/permissoes-gerente', { itens });
const permsDoGerente = async () => (await ch('ger', 'GET', '/api/auth/eu')).json().usuario.permissoes as string[];

beforeAll(async () => {
  pool = await bancoLimpo();
  adminId = await criarUsuario(pool, { email: 'adm@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ger@loja.com', perfil: 'GERENTE' });
  app = await appTeste();
  c.adm = await entrar(app, 'adm@loja.com');
  c.ger = await entrar(app, 'ger@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

// Tela desativada em 09/12/2026 (Gerente Geral aposentado): testes mantidos como histórico.
describe.skip('tela de permissões: só o Administrador', () => {
  it('o Gerente não vê nem altera a tela', async () => {
    expect((await ch('ger', 'GET', '/api/permissoes-gerente')).statusCode).toBe(403);
    expect((await ch('ger', 'PUT', '/api/permissoes-gerente', { itens: { orc_whatsapp: true } })).statusCode).toBe(403);
    expect((await ch('ger', 'POST', '/api/permissoes-gerente/restaurar')).statusCode).toBe(403);
    expect(await permsDoGerente()).not.toContain('gerente.permissoes');
  });
  it('padrão: tudo ligado, só o WhatsApp desligado', async () => {
    const r = await ch('adm', 'GET', '/api/permissoes-gerente');
    expect(r.statusCode).toBe(200);
    const itens = r.json().grupos.flatMap((g: { itens: { chave: string; ligado: boolean }[] }) => g.itens);
    expect(itens.filter((i: { ligado: boolean }) => !i.ligado).map((i: { chave: string }) => i.chave)).toEqual(['orc_whatsapp']);
    expect(itens.length).toBeGreaterThan(20);
  });
  it('chave desconhecida é recusada', async () => {
    expect((await salvar({ inventada: true })).statusCode).toBe(400);
  });
});

describe.skip('o servidor aplica cada interruptor (não só a tela)', () => {
  it('WhatsApp desligado: 403; ligado: passa da trava (409 = orçamento inexistente/rascunho, não 403)', async () => {
    const id = randomUUID();
    expect((await ch('ger', 'POST', `/api/orcamentos/${id}/mensagem-whatsapp`, {})).statusCode).toBe(403);
    expect((await ch('adm', 'POST', `/api/orcamentos/${id}/mensagem-whatsapp`, {})).statusCode).toBe(404);
    expect((await salvar({ orc_whatsapp: true })).statusCode).toBe(200);
    expect(await permsDoGerente()).toContain('whatsapp.enviar');
    expect((await ch('ger', 'POST', `/api/orcamentos/${id}/mensagem-whatsapp`, {})).statusCode).toBe(404);
    expect((await salvar({ orc_whatsapp: false })).statusCode).toBe(200);
    expect((await ch('ger', 'POST', `/api/orcamentos/${id}/mensagem-whatsapp`, {})).statusCode).toBe(403);
  });

  it('Alterar preços desligado: o catálogo vira só consulta; ligado: libera', async () => {
    const id = randomUUID();
    expect((await ch('ger', 'PATCH', `/api/catalogo/produtos/${id}`, { nome: 'x' })).statusCode).not.toBe(403); // padrão: ligado
    expect((await salvar({ precos_alterar: false })).statusCode).toBe(200);
    expect((await ch('ger', 'PATCH', `/api/catalogo/produtos/${id}`, { nome: 'x' })).statusCode).toBe(403);
    expect((await ch('ger', 'PUT', '/api/financeiro/taxas', { taxas: [] })).statusCode).toBe(403);
    expect((await ch('ger', 'GET', '/api/catalogo/produtos')).statusCode).toBe(200); // consultar continua
    expect((await salvar({ precos_alterar: true })).statusCode).toBe(200);
    expect((await ch('ger', 'PATCH', `/api/catalogo/produtos/${id}`, { nome: 'x' })).statusCode).not.toBe(403);
  });

  it('Logs: desligar vale já na próxima chamada; exportar é separado', async () => {
    expect((await ch('ger', 'GET', '/api/logs')).statusCode).toBe(200);
    expect((await salvar({ logs_ver: false })).statusCode).toBe(200);
    expect((await ch('ger', 'GET', '/api/logs')).statusCode).toBe(403);
    expect(await permsDoGerente()).not.toContain('logs.ver');
    expect((await salvar({ logs_ver: true })).statusCode).toBe(200);
    expect((await ch('ger', 'GET', '/api/logs')).statusCode).toBe(200);
    expect((await ch('adm', 'GET', '/api/logs')).json().podeExportar).toBe(true);
  });

  it('Serviços terceirizados, backups e Equipe seguem o interruptor', async () => {
    expect((await ch('ger', 'GET', '/api/admin/backups')).statusCode).toBe(200);
    expect((await salvar({ backups: false, terceirizados: false, equipe: false })).statusCode).toBe(200);
    expect((await ch('ger', 'GET', '/api/admin/backups')).statusCode).toBe(403);
    expect((await ch('ger', 'GET', '/api/usuarios')).statusCode).toBe(403);
    expect((await ch('ger', 'GET', '/api/servicos-terceirizados')).statusCode).toBe(403);
    expect((await salvar({ backups: true, terceirizados: true, equipe: true })).statusCode).toBe(200);
  });
});

describe.skip('travas fixas', () => {
  it('Gerente com Equipe ligada nunca mexe no Administrador', async () => {
    expect((await ch('ger', 'GET', '/api/usuarios')).statusCode).toBe(200);
    expect((await ch('ger', 'PATCH', `/api/usuarios/${adminId}`, { perfil: 'GERENTE' })).statusCode).toBe(403);
    expect((await ch('ger', 'PATCH', `/api/usuarios/${adminId}`, { ativo: false })).statusCode).toBe(403);
    expect((await ch('ger', 'POST', `/api/usuarios/${adminId}/redefinir-senha`, {})).statusCode).toBe(403);
    expect((await ch('ger', 'DELETE', `/api/usuarios/${adminId}`)).statusCode).toBe(403);
    expect((await ch('ger', 'POST', '/api/usuarios', { nome: 'Novo Admin', email: 'novo@loja.com', perfil: 'ADMIN' })).statusCode).toBe(403);
    expect((await ch('adm', 'GET', '/api/usuarios')).statusCode).toBe(200);
  });
  it('a conta de Administrador só o próprio dono altera; ninguém a rebaixa nem exclui', async () => {
    const outro = await criarUsuario(pool, { email: 'adm2@loja.com', perfil: 'ADMIN' });
    expect((await ch('adm', 'PATCH', `/api/usuarios/${outro}`, { perfil: 'GERENTE' })).statusCode).toBe(403);
    expect((await ch('adm', 'DELETE', `/api/usuarios/${outro}`)).statusCode).toBe(403);
  });
  it('o Administrador sempre tem tudo, mesmo com tudo desligado', async () => {
    const todas = (await ch('ger', 'GET', '/api/permissoes-gerente')).statusCode; // 403
    expect(todas).toBe(403);
    const itens = Object.fromEntries((await ch('adm', 'GET', '/api/permissoes-gerente')).json().grupos
      .flatMap((g: { itens: { chave: string }[] }) => g.itens).map((i: { chave: string }) => [i.chave, false]));
    expect((await salvar(itens)).statusCode).toBe(200);
    const eu = (await ch('adm', 'GET', '/api/auth/eu')).json().usuario.permissoes as string[];
    expect(eu).toEqual(expect.arrayContaining(['logs.exportar', 'gerente.permissoes', 'whatsapp.enviar', 'usuarios.gerenciar']));
    expect((await ch('adm', 'GET', '/api/permissoes-gerente')).statusCode).toBe(200);
    expect((await ch('ger', 'GET', '/api/orcamentos')).statusCode).toBe(403); // Gerente sem nada
  });
});

describe.skip('restaurar padrão e log de auditoria', () => {
  it('Restaurar padrão volta ao combinado e registra antes/depois', async () => {
    const r = await ch('adm', 'POST', '/api/permissoes-gerente/restaurar');
    expect(r.statusCode).toBe(200);
    const itens = r.json().grupos.flatMap((g: { itens: { chave: string; ligado: boolean }[] }) => g.itens);
    expect(itens.filter((i: { ligado: boolean }) => !i.ligado).map((i: { chave: string }) => i.chave)).toEqual(['orc_whatsapp']);
    expect((await ch('ger', 'GET', '/api/orcamentos')).statusCode).toBe(200);
    const { rows } = await pool.query(`SELECT usuario_nome, acao, alvo, detalhes FROM auditoria_log WHERE tipo = 'EQUIPE' AND acao LIKE 'Permissão do Gerente Geral%' ORDER BY id`);
    expect(rows.length).toBeGreaterThan(5);
    const wa = rows.find((x) => x.alvo === 'Enviar por WhatsApp e link ao cliente' && x.acao.endsWith('ligado'));
    expect(wa.usuario_nome).toBe('adm');
    expect(wa.detalhes).toEqual({ antes: 'desligado', depois: 'ligado' });
    expect(rows.some((x) => x.acao.includes('restaurou o padrão'))).toBe(true);
    const { rows: gravados } = await pool.query('SELECT count(*)::int AS n FROM permissoes_gerente');
    expect(gravados[0].n).toBe(0);
  });
});
