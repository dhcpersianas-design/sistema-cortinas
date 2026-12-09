import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, SENHA } from './ajuda.js';
import { limparAuditoria } from '../src/auditoria/servico.js';

/** Log de auditoria (09/12/2026): usuários de teste, nunca dados reais. */
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
const ch = (k: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });
const persiana = {
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MOTORIZADO', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL', possuiBando: true,
};
const log = async (q = '') => (await ch('adm', 'GET', `/api/logs${q}`)).json();

beforeAll(async () => {
  pool = await bancoLimpo();
  for (const [k, perfil] of [['adm', 'ADMIN'], ['ger', 'GERENTE'], ['ven', 'VENDEDOR'], ['aux', 'AUXILIAR']] as const) {
    await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  app = await appTeste();
  for (const k of ['adm', 'ger', 'ven', 'aux']) c[k] = await entrar(app, `${k}@loja.com`);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('log de auditoria', () => {
  it('registra login com usuário e perfil, e a tentativa errada sem gravar a senha', async () => {
    await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'ven@loja.com', senha: 'SenhaErrada999' } });
    const j = await log();
    expect(j.registros.some((r: any) => r.acao === 'Login' && r.perfil === 'VENDEDOR')).toBe(true);
    expect(j.registros.some((r: any) => r.acao === 'Tentativa de login recusada')).toBe(true);
    expect(JSON.stringify(j.registros)).not.toContain('SenhaErrada999');
  });

  it('registra cliente, orçamento, envio de proposta e preço (antes e depois)', async () => {
    const cli = (await ch('ven', 'POST', '/api/clientes', { nomeCompleto: 'Cliente Auditoria', telefoneWhatsapp: '11 98765-4321' })).json().cliente;
    await ch('ven', 'PATCH', `/api/clientes/${cli.id}`, { observacoes: 'x' });
    const orcId = randomUUID();
    const r = await ch('ven', 'PUT', `/api/orcamentos/${orcId}`, { clienteId: cli.id, titulo: 'T', itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'PERSIANA', entrada: persiana, ajustes: [] }] });
    expect(r.statusCode, r.body).toBe(200);
    const prod = (await ch('adm', 'GET', '/api/catalogo/produtos?busca=PER-001')).json();
    const p = (prod.produtos ?? prod)[0];
    expect(p).toBeTruthy();
    {
      const antes = p.precoVendaUnitario;
      await ch('adm', 'PATCH', `/api/catalogo/produtos/${p.id}`, { ...p, precoVendaUnitario: '123.45', motivo: 'teste' });
      const reg = (await log('?tipo=PRECO')).registros[0];
      expect(reg.detalhes.antes.precoVendaUnitario).toBe(antes);
      expect(reg.detalhes.depois.precoVendaUnitario).toBe('123.45');
    }
    const j = await log();
    const acoes = j.registros.map((x: any) => x.acao);
    expect(acoes).toContain('Cliente criado');
    expect(acoes).toContain('Cliente editado');
    expect(acoes).toContain('Orçamento editado');
    const c1 = j.registros.find((x: any) => x.acao === 'Cliente criado');
    expect(c1.alvo).toBe('Cliente Cliente Auditoria');
    expect(c1.usuario).toBeTruthy();
  });

  it('filtra por usuário, tipo e data; pesquisa por texto', async () => {
    const todos = await log();
    const venId = todos.usuarios.find((u: any) => u.nome)?.id;
    expect(todos.usuarios.length).toBeGreaterThan(0);
    const soCliente = await log('?tipo=CLIENTE');
    expect(soCliente.registros.length).toBeGreaterThan(0);
    expect(soCliente.registros.every((r: any) => r.tipo === 'CLIENTE')).toBe(true);
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    expect((await log(`?de=${hoje}&ate=${hoje}`)).total).toBeGreaterThan(0);
    expect((await log('?de=2000-01-01&ate=2000-01-02')).total).toBe(0);
    expect((await log('?busca=Auditoria')).total).toBeGreaterThan(0);
    expect((await log(`?usuarioId=${venId}`)).registros.every((r: any) => r.usuarioId === venId)).toBe(true);
    expect((await ch('adm', 'GET', '/api/logs?tipo=INVENTADO')).statusCode).toBe(400);
  });

  it('Administrador exporta CSV; Gerente só consulta; Vendas e Auxiliar não abrem', async () => {
    const csv = await ch('adm', 'GET', '/api/logs/exportar.csv?tipo=CLIENTE');
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('Cliente criado');
    expect((await ch('ger', 'GET', '/api/logs')).statusCode).toBe(200);
    expect((await ch('ger', 'GET', '/api/logs')).json().podeExportar).toBe(false);
    expect((await ch('ger', 'GET', '/api/logs/exportar.csv')).statusCode).toBe(403);
    for (const k of ['ven', 'aux']) expect((await ch(k, 'GET', '/api/logs')).statusCode, k).toBe(403);
    expect((await ch('adm', 'GET', '/api/logs')).json().registros.some((r: any) => r.acao === 'Log de auditoria exportado')).toBe(true);
  });

  it('não há rota para alterar ou apagar, e o banco recusa mesmo direto', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) expect((await ch('adm', m, '/api/logs')).statusCode).toBe(404);
    await expect(pool.query('UPDATE auditoria_log SET acao = $1', ['x'])).rejects.toThrow(/não pode ser alterado/);
    await expect(pool.query('DELETE FROM auditoria_log')).rejects.toThrow(/não pode ser alterado/);
    await expect(pool.query('TRUNCATE auditoria_log')).rejects.toThrow(/não pode ser alterado/);
  });

  it('a limpeza apaga só o que passou de 30 dias', async () => {
    await pool.query('BEGIN');
    await pool.query("SELECT set_config('app.limpeza_auditoria','on',true)");
    await pool.query("INSERT INTO auditoria_log (em, usuario_nome, tipo, acao) VALUES (NOW() - INTERVAL '31 days', 'Antigo', 'SISTEMA', 'Velho'), (NOW() - INTERVAL '29 days', 'Recente', 'SISTEMA', 'Novo')");
    await pool.query('COMMIT');
    const antes = (await pool.query('SELECT COUNT(*)::int n FROM auditoria_log')).rows[0].n;
    await limparAuditoria((app as any).db);
    const dep = (await pool.query("SELECT acao FROM auditoria_log WHERE acao IN ('Velho','Novo')")).rows.map((r) => r.acao);
    expect(dep).toEqual(['Novo']);
    expect((await pool.query('SELECT COUNT(*)::int n FROM auditoria_log')).rows[0].n).toBe(antes - 1);
  });

  it('não grava senhas nem e-mails nos detalhes', async () => {
    await ch('adm', 'POST', '/api/usuarios', { nome: 'Fulano Teste', email: 'fulano@teste.com', perfil: 'VENDEDOR' });
    const txt = JSON.stringify((await log('?tipo=EQUIPE')).registros);
    expect(txt).toContain('Usuário criado');
    expect(txt).not.toContain('fulano@teste.com');
    expect(txt).not.toContain(SENHA);
  });
});
