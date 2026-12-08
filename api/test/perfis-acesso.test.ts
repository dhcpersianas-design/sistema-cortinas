import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Perfis de acesso (08/12/2026): usuários de teste, nunca dados reais. */
const MSG = 'Acesso não autorizado para o seu perfil';
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
let clienteId = '';
let orcId = '';
const ch = (k: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });

const persiana = {
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MOTORIZADO', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL', possuiBando: true,
};

beforeAll(async () => {
  pool = await bancoLimpo();
  for (const [k, perfil] of [['adm', 'ADMIN'], ['ger', 'GERENTE'], ['ven', 'VENDEDOR'], ['fin', 'FINANCEIRO'], ['aux', 'AUXILIAR'], ['age', 'AGENDA']] as const) {
    await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  app = await appTeste();
  for (const k of ['adm', 'ger', 'ven', 'fin', 'aux', 'age']) c[k] = await entrar(app, `${k}@loja.com`);
  clienteId = (await ch('adm', 'POST', '/api/clientes', { nomeCompleto: 'Cliente Teste', telefoneWhatsapp: '11 98765-4321' })).json().cliente.id;
  // orçamento do auxiliar (rascunho)
  orcId = randomUUID();
  const r = await ch('aux', 'PUT', `/api/orcamentos/${orcId}`, { clienteId, titulo: 'Teste', itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'PERSIANA', entrada: persiana, ajustes: [] }] });
  expect(r.statusCode, r.body).toBe(200);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('perfis: cada um vê só o que é seu', () => {
  it('o /eu devolve as permissões de cada perfil', async () => {
    const p = async (k: string) => (await ch(k, 'GET', '/api/auth/eu')).json().usuario.permissoes as string[];
    expect(await p('ven')).not.toContain('financeiro.gerenciar');
    expect(await p('fin')).toContain('financeiro.gerenciar');
    expect(await p('fin')).not.toContain('orcamentos.proprios');
    expect(await p('ger')).toContain('relatorios.ver');
    expect(await p('ger')).not.toContain('usuarios.gerenciar');
    expect(await p('age')).toContain('instalacao.gerenciar');
    expect(await p('aux')).not.toContain('orcamentos.enviar');
  });

  it('Vendas não abre Financeiro, Relatórios, Compras, Equipe, Backups nem Fornecedores (rota direta)', async () => {
    for (const url of ['/api/financeiro/resumo', '/api/relatorios', '/api/compras', '/api/usuarios', '/api/admin/backups', '/api/config-pdf', '/api/fornecedores']) {
      const r = await ch('ven', 'GET', url);
      expect(r.statusCode, url).toBe(403);
      expect(r.json().erro).toBe(MSG);
    }
    expect((await ch('ven', 'GET', '/api/orcamentos')).statusCode).toBe(200);
    expect((await ch('ven', 'GET', '/api/pedidos')).statusCode).toBe(200);
    expect((await ch('ven', 'GET', '/api/clientes')).statusCode).toBe(200);
    expect((await ch('ven', 'GET', '/api/mensagens-rapidas')).statusCode).toBe(200);
  });

  it('Financeiro vê o financeiro, mas não cria usuário, produto nem orçamento', async () => {
    expect((await ch('fin', 'GET', '/api/financeiro/resumo')).statusCode).toBe(200);
    expect((await ch('fin', 'GET', '/api/relatorios')).statusCode).toBe(200);
    expect((await ch('fin', 'POST', '/api/usuarios', { nome: 'Novo Teste', email: 'n@x.com' })).statusCode).toBe(403);
    expect((await ch('fin', 'GET', '/api/usuarios')).statusCode).toBe(403);
    expect((await ch('fin', 'POST', '/api/catalogo/produtos', {})).statusCode).toBe(403);
    expect((await ch('fin', 'GET', '/api/orcamentos')).statusCode).toBe(403);
    expect((await ch('fin', 'GET', '/api/clientes')).statusCode).toBe(403);
  });

  it('Gerente Geral vê todas as áreas, mas qualquer gravação é recusada', async () => {
    for (const url of ['/api/financeiro/resumo', '/api/relatorios', '/api/compras', '/api/pedidos', '/api/orcamentos', '/api/clientes', '/api/agenda', '/api/fornecedores']) {
      expect((await ch('ger', 'GET', url)).statusCode, url).toBe(200);
    }
    expect((await ch('ger', 'GET', '/api/usuarios')).statusCode).toBe(403);
    for (const [m, url] of [['POST', '/api/usuarios'], ['POST', '/api/clientes'], ['PATCH', `/api/usuarios/${randomUUID()}`], ['POST', `/api/orcamentos/${orcId}/status`], ['PUT', '/api/financeiro/taxas']] as const) {
      const r = await ch('ger', m, url, { x: 1 });
      expect(r.statusCode, `${m} ${url}`).toBe(403);
      expect(r.json().erro).toBe(MSG);
    }
    // trocar a própria senha / ping continuam livres
    expect((await ch('ger', 'POST', '/api/auth/ping')).statusCode).toBe(200);
  });

  it('Auxiliar: salva rascunho, mas não envia, não aprova e não abre Financeiro', async () => {
    expect((await ch('aux', 'GET', `/api/orcamentos/${orcId}`)).statusCode).toBe(200);
    const env = await ch('aux', 'POST', `/api/orcamentos/${orcId}/status`, { status: 'ENVIADO' });
    expect(env.statusCode).toBe(403);
    expect((await ch('aux', 'POST', `/api/orcamentos/${orcId}/aprovar`, {})).statusCode).toBe(403);
    expect((await ch('aux', 'GET', '/api/financeiro/resumo')).statusCode).toBe(403);
    expect((await ch('aux', 'GET', '/api/pedidos')).statusCode).toBe(200);
    // o orçamento continua rascunho
    expect((await ch('adm', 'GET', `/api/orcamentos/${orcId}`)).json().orcamento.status).toBe('RASCUNHO');
  });

  it('Responsável pela Agenda: agenda e pedidos sim; financeiro, orçamentos e equipe não', async () => {
    expect((await ch('age', 'GET', '/api/agenda')).statusCode).toBe(200);
    expect((await ch('age', 'GET', '/api/pedidos')).statusCode).toBe(200);
    expect((await ch('age', 'GET', '/api/clientes')).statusCode).toBe(200);
    for (const url of ['/api/financeiro/resumo', '/api/orcamentos', '/api/usuarios', '/api/relatorios']) {
      expect((await ch('age', 'GET', url)).statusCode, url).toBe(403);
    }
  });

  it('só o Administrador cria usuário com perfil novo e ninguém vê senha', async () => {
    const r = await ch('adm', 'POST', '/api/usuarios', { nome: 'Perfil Novo', email: 'pn@x.com', perfil: 'GERENTE' });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().usuario.perfil).toBe('GERENTE');
    expect(JSON.stringify(r.json())).not.toMatch(/senha_?hash|scrypt/i);
    expect((await ch('adm', 'POST', '/api/usuarios', { nome: 'Perfil X', email: 'px@x.com', perfil: 'INVALIDO' })).statusCode).toBe(400);
  });
});
