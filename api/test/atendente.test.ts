import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { publicarAvisoSistema } from '../src/chat/avisos-sistema.js';

/** Cargo Atendente - Nível 1 (16/12/2026): atendimento básico, orçamento só em rascunho, sem financeiro/custo/avisos; permissões por empresa. Dados fictícios. */
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
const id: Record<string, string> = {};
let lojaB = '';
const req = (k: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  const { rows } = await pool.query("INSERT INTO lojas (nome, codigo_numeracao) VALUES ('Empresa B', '000085') RETURNING id");
  lojaB = rows[0].id as string;
  for (const [k, perfil] of [['adm', 'ADMIN'], ['fun', 'MASTER_VENDAS'], ['at', 'ATENDENTE'], ['at2', 'ATENDENTE']] as const) {
    id[k] = await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  id.admB = await criarUsuario(pool, { email: 'admb@loja.com', perfil: 'ADMIN', lojaId: lojaB });
  id.atB = await criarUsuario(pool, { email: 'atb@loja.com', perfil: 'ATENDENTE', lojaId: lojaB });
  app = await appTeste();
  for (const k of ['adm', 'fun', 'at', 'at2', 'admB', 'atB']) c[k] = await entrar(app, `${k.toLowerCase()}@loja.com`);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Atendente: acesso básico', () => {
  it('cadastra cliente, monta orçamento em rascunho e usa o cálculo', async () => {
    const cli = await req('at', 'POST', '/api/clientes', { nomeCompleto: 'Cliente Atendente', telefoneWhatsapp: '11 97777-0001' });
    expect(cli.statusCode).toBe(201);
    expect((await req('at', 'GET', '/api/clientes')).statusCode).toBe(200);
    const orc = randomUUID();
    expect((await req('at', 'PUT', `/api/orcamentos/${orc}`, { clienteId: cli.json().cliente.id, itens: [] })).statusCode).toBe(200);
    expect((await req('at', 'GET', '/api/orcamentos')).statusCode).toBe(200);
    expect((await req('at', 'GET', '/api/catalogo/produtos')).statusCode).toBe(200);
  });

  it('não envia nem aprova: só rascunho (403)', async () => {
    const cli = (await req('at', 'POST', '/api/clientes', { nomeCompleto: 'Outro Cliente', telefoneWhatsapp: '11 97777-0002' })).json().cliente.id;
    const orc = randomUUID();
    await req('at', 'PUT', `/api/orcamentos/${orc}`, { clienteId: cli, itens: [] });
    const lista = (await req('at', 'GET', '/api/orcamentos')).json().orcamentos as { id: string; status: string; vendedorPerfil: string }[];
    const meu = lista.find((o) => o.id === orc)!;
    expect(meu.status).toBe('RASCUNHO');
    expect(meu.vendedorPerfil).toBe('ATENDENTE');
    expect((await req('at', 'POST', `/api/orcamentos/${orc}/status`, { status: 'ENVIADO' })).statusCode).toBe(403);
    expect((await req('at', 'POST', `/api/orcamentos/${orc}/aprovar`, {})).statusCode).toBe(403);
  });

  it('Funcionário vê o rascunho do Atendente (para enviar); outro Atendente não vê', async () => {
    const todos = (await req('fun', 'GET', '/api/orcamentos')).json().orcamentos as { vendedorPerfil: string }[];
    expect(todos.some((o) => o.vendedorPerfil === 'ATENDENTE')).toBe(true);
    expect(((await req('at2', 'GET', '/api/orcamentos')).json().orcamentos as unknown[]).length).toBe(0);
    expect(((await req('at2', 'GET', '/api/clientes')).json().clientes as unknown[]).length).toBe(0);
  });

  it('bloqueado no servidor: financeiro, custos, cadastros, equipe, WhatsApp, logs, backups', async () => {
    const bloqueios: [string, string, object?][] = [
      ['GET', '/api/financeiro/lancamentos'], ['GET', '/api/financeiro/resumo'], ['GET', '/api/relatorios'],
      ['POST', '/api/catalogo/produtos', { nome: 'X' }], ['GET', '/api/catalogo/importacoes'],
      ['GET', '/api/usuarios'], ['POST', '/api/usuarios', { nome: 'Fulano', email: 'f@x.com' }],
      ['GET', '/api/empresas'], ['GET', '/api/admin/backups'], ['GET', '/api/logs'],
      ['POST', '/api/fornecedores', { nome: 'X' }], ['PUT', '/api/config-pdf', {}],
      ['GET', '/api/permissoes-cargo/ATENDENTE'],
    ];
    for (const [m, url, corpo] of bloqueios) {
      const r = await req('at', m as 'GET', url, corpo);
      expect([401, 403], `${m} ${url} -> ${r.statusCode}`).toContain(r.statusCode);
    }
  });

  it('não vê custo nem permissões de financeiro no /auth/eu', async () => {
    const eu = (await req('at', 'GET', '/api/auth/eu')).json().usuario;
    expect(eu.perfil).toBe('ATENDENTE');
    expect(eu.podeVerCustos).toBe(false);
    for (const p of ['financeiro.gerenciar', 'relatorios.ver', 'custos.ver', 'catalogo.editar', 'precos.editar', 'whatsapp.enviar', 'usuarios.gerenciar', 'orcamentos.enviar', 'orcamentos.todos', 'clientes.todos']) {
      expect(eu.permissoes, p).not.toContain(p);
    }
    for (const p of ['clientes.editar', 'orcamentos.proprios', 'medicoes.proprias', 'chat.usar', 'calculo.usar']) expect(eu.permissoes, p).toContain(p);
  });
});

describe('Atendente: chat', () => {
  it('não vê canais, avisos do sistema nem a conversa do Sistema; só direta com Funcionário/Presidente', async () => {
    await publicarAvisoSistema(app.db, { lojaId: LOJA, setor: 'FINANCEIRO', texto: 'Aviso fictício' });
    const conv = (await req('at', 'GET', '/api/chat/conversas')).json() as { canais: unknown[]; pessoas: { usuarioId: string }[] };
    expect(conv.canais).toEqual([]);
    const ids = conv.pessoas.map((p) => p.usuarioId);
    expect(ids).toContain(id.adm);
    expect(ids).toContain(id.fun);
    expect(ids).not.toContain(id.at2); // outro Atendente
    expect(ids).not.toContain('00000000-0000-0000-0000-000000000000'); // Sistema
    expect(ids).not.toContain(id.atB); // outra empresa
    for (const canal of ['financeiro', 'geral', 'avisos', 'vendas']) expect((await req('at', 'GET', `/api/chat/mensagens?conversa=${canal}`)).statusCode).toBe(403);
    expect((await req('at', 'GET', '/api/chat/mensagens?conversa=d:00000000-0000-0000-0000-000000000000')).statusCode).toBe(403);
    expect((await req('at', 'GET', `/api/chat/mensagens?conversa=d:${id.at2}`)).statusCode).toBe(403);
    expect((await req('at', 'GET', '/api/chat/busca?q=fictício')).json().mensagens).toHaveLength(0);
  });

  it('conversa direta com o Funcionário funciona; chave de avisos financeiros não vale para Atendente', async () => {
    expect((await req('at', 'POST', '/api/chat/mensagens', { conversa: `d:${id.fun}`, texto: 'Olá' })).statusCode).toBe(201);
    await pool.query('UPDATE usuarios SET ler_avisos_financeiros = true WHERE id = $1', [id.at]);
    expect((await req('at', 'GET', '/api/chat/mensagens?conversa=financeiro')).statusCode).toBe(403);
    await pool.query('UPDATE usuarios SET ler_avisos_financeiros = false WHERE id = $1', [id.at]);
  });
});

describe('Permissões por cargo (por empresa)', () => {
  it('só o Presidente vê e altera; Funcionário recebe 403', async () => {
    expect((await req('fun', 'GET', '/api/permissoes-cargo/ATENDENTE')).statusCode).toBe(403);
    const tela = await req('adm', 'GET', '/api/permissoes-cargo/ATENDENTE');
    expect(tela.statusCode).toBe(200);
    const itens = tela.json().grupos.flatMap((g: { itens: { chave: string; ligado: boolean }[] }) => g.itens);
    expect(itens.find((i: { chave: string }) => i.chave === 'financeiro').ligado).toBe(false);
    expect((await req('adm', 'GET', '/api/permissoes-cargo/MASTER_VENDAS')).statusCode).toBe(404);
    expect((await req('adm', 'PUT', '/api/permissoes-cargo/ATENDENTE', { itens: { usuarios: true } })).statusCode).toBe(400); // nada de Equipe/WhatsApp
  });

  it('liberar e restaurar valem na próxima ação, ficam no log e NÃO vazam para outra empresa', async () => {
    const r = await req('adm', 'PUT', '/api/permissoes-cargo/ATENDENTE', { itens: { orc_enviar: true, financeiro: true } });
    expect(r.statusCode).toBe(200);
    expect(r.json().alterados).toBe(2);
    const eu = (await req('at', 'GET', '/api/auth/eu')).json().usuario;
    expect(eu.permissoes).toContain('orcamentos.enviar');
    expect(eu.permissoes).toContain('financeiro.gerenciar');
    expect(eu.permissoes).not.toContain('financeiro.configurar');
    const euB = (await req('atB', 'GET', '/api/auth/eu')).json().usuario;
    expect(euB.permissoes).not.toContain('orcamentos.enviar');
    expect(euB.permissoes).not.toContain('financeiro.gerenciar');
    expect((await req('admB', 'GET', '/api/permissoes-cargo/ATENDENTE')).json().grupos.flatMap((g: { itens: { ligado: boolean; padrao: boolean }[] }) => g.itens).every((i: { ligado: boolean; padrao: boolean }) => i.ligado === i.padrao)).toBe(true);
    const { rows } = await pool.query("SELECT acao, loja_id FROM auditoria_log WHERE acao LIKE 'Permissão do Atendente%' ORDER BY id");
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.every((l) => l.loja_id === LOJA)).toBe(true);
    const rest = await req('adm', 'POST', '/api/permissoes-cargo/ATENDENTE/restaurar', {});
    expect(rest.statusCode).toBe(200);
    const eu2 = (await req('at', 'GET', '/api/auth/eu')).json().usuario;
    expect(eu2.permissoes).not.toContain('orcamentos.enviar');
    expect((await pool.query('SELECT 1 FROM permissoes_cargo WHERE loja_id = $1', [LOJA])).rowCount).toBe(0);
  });
});

describe('Promover e rebaixar', () => {
  it('troca de cargo derruba a sessão, vale no próximo login e fica registrado (quem, quando, de/para)', async () => {
    const r = await req('adm', 'PATCH', `/api/usuarios/${id.at2}`, { perfil: 'MASTER_VENDAS' });
    expect(r.statusCode).toBe(200);
    expect(r.json().usuario.perfil).toBe('MASTER_VENDAS');
    expect((await req('at2', 'GET', '/api/auth/eu')).statusCode).toBe(401); // sessão antiga encerrada
    c.at2 = await entrar(app, 'at2@loja.com');
    expect((await req('at2', 'GET', '/api/auth/eu')).json().usuario.permissoes).toContain('orcamentos.todos');
    const { rows } = await pool.query("SELECT usuario_nome, acao, alvo, detalhes, em FROM auditoria_log WHERE acao LIKE 'Cargo alterado%'");
    expect(rows).toHaveLength(1);
    expect(rows[0].acao).toContain('Atendente - Nível 1');
    expect(rows[0].acao).toContain('Funcionário');
    expect(rows[0].usuario_nome).toBe('adm');
    // volta a Atendente: perde o acesso no próximo login
    await req('adm', 'PATCH', `/api/usuarios/${id.at2}`, { perfil: 'ATENDENTE' });
    c.at2 = await entrar(app, 'at2@loja.com');
    expect((await req('at2', 'GET', '/api/auth/eu')).json().usuario.permissoes).not.toContain('orcamentos.todos');
  });

  it('o Presidente cadastra um Atendente na própria empresa (login fixo na empresa)', async () => {
    const r = await req('adm', 'POST', '/api/usuarios', { nome: 'Novo Atendente', email: 'novo@loja.com', perfil: 'ATENDENTE', lerAvisosFinanceiros: true });
    expect(r.statusCode).toBe(201);
    expect(r.json().usuario.perfil).toBe('ATENDENTE');
    expect(r.json().usuario.lerAvisosFinanceiros).toBe(false);
    expect(r.json().usuario.lojaId).toBe(LOJA);
    // Atendente de uma empresa não entra em outra: dados da empresa B são invisíveis
    const lista = (await req('atB', 'GET', '/api/clientes')).json().clientes as unknown[];
    expect(lista).toHaveLength(0);
  });
});
