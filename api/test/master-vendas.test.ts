import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Cargo Master Vendas (Gabriel, 09/12/2026): faz vendas, não altera cadastros, não usa WhatsApp, modelo novo só vale após aprovação. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, master: string, cliente: string;
const req = (c: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c }, ...(payload ? { payload } : {}) });

const cortina = { nome: 'Cortina Master', confeccao: 'WAVE', tecidoSku: 'TEC-001', trilhoSku: 'TRI-002', acessorios: [], maoObraSku: 'MDO-001' };
const persiana = { nome: 'Rolô Master', sku: 'PER-001', acionamento: 'MANUAL', ladoComando: 'ESQUERDO', possuiBando: false, extras: [] };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'master@loja.com', perfil: 'MASTER_VENDAS' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  master = await entrar(app, 'master@loja.com');
  cliente = (await req(master, 'POST', '/api/clientes', { nomeCompleto: 'Cliente Master', telefoneWhatsapp: '11 97777-1234' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Master Vendas: acesso', () => {
  it('faz o dia a dia de vendas', async () => {
    expect((await req(master, 'GET', '/api/clientes')).statusCode).toBe(200);
    expect((await req(master, 'GET', '/api/orcamentos')).statusCode).toBe(200);
    expect((await req(master, 'GET', '/api/catalogo/produtos')).statusCode).toBe(200);
    const id = randomUUID();
    expect((await req(master, 'PUT', `/api/orcamentos/${id}`, { clienteId: cliente, itens: [] })).statusCode).toBe(200);
  });

  it('não altera nenhum cadastro (403 no servidor)', async () => {
    const bloqueios: [string, string, object?][] = [
      ['POST', '/api/catalogo/produtos', { nome: 'X' }],
      ['DELETE', `/api/catalogo/produtos/${randomUUID()}`],
      ['GET', '/api/catalogo/importacoes'],
      ['POST', '/api/usuarios', { nome: 'Fulano', email: 'f@x.com' }],
      ['GET', '/api/usuarios'],
      ['GET', '/api/empresas'],
      ['GET', '/api/admin/backups'],
      ['GET', '/api/logs'],
      // (rota /api/permissoes-gerente desativada)
      ['POST', '/api/fornecedores', { nome: 'X' }],
      ['POST', '/api/mensagens-rapidas', { texto: 'x' }],
      ['PUT', '/api/config-pdf', {}],
      ['PUT', '/api/financeiro/parametros', {}],
    ];
    for (const [m, u, b] of bloqueios) {
      const r = await req(master, m as 'GET', u, b);
      expect([401, 403], `${m} ${u} -> ${r.statusCode} ${r.body}`).toContain(r.statusCode);
    }
  });

  it('não envia nada pelo WhatsApp nem libera margem', async () => {
    const o = (await req(master, 'GET', '/api/orcamentos')).json().orcamentos?.[0]?.id ?? randomUUID();
    for (const u of [`/api/orcamentos/${o}/link-publico`, `/api/orcamentos/${o}/mensagem-whatsapp`]) {
      const r = await req(master, 'POST', u, {});
      expect(r.statusCode, u).toBe(403);
    }
    const eu = (await req(master, 'GET', '/api/auth/eu')).json().usuario;
    expect(eu.permissoes).not.toContain('whatsapp.enviar');
    expect(eu.permissoes).toContain('proposta.pdf');
    expect(eu.permissoes).not.toContain('custos.ver');
  });
});

describe('Master Vendas: modelos aguardam aprovação do administrador', () => {
  for (const [nome, caminho, corpo] of [['cortina', '/api/catalogo/modelos-cortina', cortina], ['persiana', '/api/catalogo/modelos-persiana', persiana]] as const) {
    it(`modelo de ${nome}: nasce pendente, fora do seletor, só vale depois de aprovado`, async () => {
      const c = await req(master, 'POST', caminho, corpo);
      expect(c.statusCode, c.body).toBe(201);
      expect(c.json().aprovacao).toBe('PENDENTE');
      const id = c.json().id as string;
      // seletor do orçamento (sem parâmetro): não aparece, nem para o Master nem para o Admin
      expect((await req(master, 'GET', caminho)).json().modelos).toHaveLength(0);
      expect((await req(admin, 'GET', caminho)).json().modelos).toHaveLength(0);
      // tela de modelos: o Master vê o próprio pendente; o Admin vê tudo para aprovar
      expect((await req(master, 'GET', `${caminho}?meus=1`)).json().modelos.map((m: { id: string }) => m.id)).toEqual([id]);
      expect((await req(admin, 'GET', `${caminho}?inativos=1`)).json().modelos[0].aprovacao).toBe('PENDENTE');
      // 0.0.98: editar modelo (até o próprio pendente) só com o Modo Auditoria (senha provisória); aprovar nunca
      expect((await req(master, 'PUT', `${caminho}/${id}`, { ...corpo, nome: 'Renomeado' })).statusCode).toBe(403);
      await pool.query("UPDATE usuarios SET auditoria_ate = NOW() + interval '5 minutes' WHERE email = 'master@loja.com'");
      expect((await req(master, 'PUT', `${caminho}/${id}`, { ...corpo, nome: 'Renomeado' })).statusCode).toBe(200);
      await pool.query("UPDATE usuarios SET auditoria_ate = NULL WHERE email = 'master@loja.com'");
      expect((await req(master, 'POST', `${caminho}/${id}/aprovar`)).statusCode).toBe(403);
      expect((await req(master, 'POST', `${caminho}/${id}/aprovar`)).statusCode).toBe(403);
      // item de orçamento com o modelo pendente é recusado pelo servidor
      const ped = await req(master, 'PUT', `/api/orcamentos/${randomUUID()}`, { clienteId: cliente, itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: nome === 'cortina' ? 'CORTINA' : 'PERSIANA', ajustes: [], entrada: nome === 'cortina'
        ? { larguraTrilho: '2.50', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'TEC-001' }, skus: { trilho: 'TRI-002' }, modelo: { id, nome: 'Renomeado', acessorios: [] } }
        : { sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.20', altura: '1.60' }, acionamento: 'MANUAL', ladoComando: 'ESQUERDO', sentidoEnrolamento: 'NORMAL', modelo: { id, nome: 'Renomeado' } } }] });
      expect(ped.statusCode, ped.body).toBe(400);
      expect(ped.json().erro).toMatch(/aguarda aprovação/);
      // Admin aprova: entra no seletor
      expect((await req(admin, 'POST', `${caminho}/${id}/aprovar`)).statusCode).toBe(200);
      expect((await req(master, 'GET', caminho)).json().modelos.map((m: { id: string }) => m.id)).toEqual([id]);
      // aprovado é do administrador: o Master não altera nem exclui mais
      expect((await req(master, 'PUT', `${caminho}/${id}`, corpo)).statusCode).toBe(403);
      expect((await req(master, 'DELETE', `${caminho}/${id}`)).statusCode).toBe(403);
      // aprovação ficou no log
      const log = await pool.query(`SELECT 1 FROM auditoria_log WHERE acao ILIKE $1`, [`Modelo de ${nome} aprovado%`]);
      expect(log.rowCount).toBe(1);
    });
  }

  it('modelo criado pelo administrador já nasce aprovado; modelos antigos seguem aprovados', async () => {
    const r = await req(admin, 'POST', '/api/catalogo/modelos-cortina', { ...cortina, nome: 'Do Admin' });
    expect(r.json().aprovacao).toBe('APROVADO');
  });

  it('Master só exclui o próprio modelo pendente com a senha provisória (Modo Auditoria)', async () => {
    const c = await req(master, 'POST', '/api/catalogo/modelos-cortina', { ...cortina, nome: 'Descartar' });
    expect((await req(master, 'DELETE', `/api/catalogo/modelos-cortina/${c.json().id}`)).statusCode).toBe(403);
    await pool.query("UPDATE usuarios SET auditoria_ate = NOW() + interval '5 minutes' WHERE email = 'master@loja.com'");
    expect((await req(master, 'DELETE', `/api/catalogo/modelos-cortina/${c.json().id}`)).statusCode).toBe(200);
    await pool.query("UPDATE usuarios SET auditoria_ate = NULL WHERE email = 'master@loja.com'");
  });
});

describe('Funcionário e Social Mídia (0.0.90)', () => {
  it('tem acesso total ao Social e segue sem custo/preço', async () => {
    const { permissoesDe } = await import('../src/auth/permissoes.js');
    const p = [...permissoesDe({ perfil: 'MASTER_VENDAS', podeVerCustos: null })];
    for (const x of ['social.ver', 'social.editar', 'social.publicar', 'medicoes.todas', 'instalacao.gerenciar']) expect(p, x).toContain(x);
    for (const x of ['custos.ver', 'precos.editar', 'catalogo.editar', 'parametros.editar', 'whatsapp.enviar']) expect(p, x).not.toContain(x);
  });
});
