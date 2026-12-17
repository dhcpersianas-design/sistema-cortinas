import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/** API da Gabrielly, item 3: clientes completos (criar, editar, duplicado por telefone, histórico), com as mesmas validações da tela. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, token: string, vendToken: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
type M = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const api = (tk: string, method: M, url: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { ...HTTPS, authorization: `Bearer ${tk}`, ...headers }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object, h?: Record<string, string>) => api(token, m, url, p, h);
const tela = (cookie: string, method: M, url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'vend@loja.com', perfil: 'VENDEDOR' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  admin = await entrar(app, 'presidente@loja.com');
  const gerar = async (email: string) => (await tela(admin, 'POST', '/api/api-tokens', {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste',
  })).json().token as string;
  token = await gerar('gabrielly@loja.com');
  vendToken = await gerar('vend@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: cliente de ponta a ponta pela API', () => {
  let id: string;
  it('duplicado antes de criar, cria, recusa duplicado, edita endereço e lê histórico; auditoria com antes/depois', async () => {
    expect((await g('GET', '/api/v1/clientes/duplicado?telefone=11 98888-0001')).json()).toMatchObject({ existe: false, clientes: [] });

    const c = await g('POST', '/api/v1/clientes', { nomeCompleto: 'Cliente Teste API', telefoneWhatsapp: '(11) 98888-0001', logradouro: 'Rua A', numero: '10', cidade: 'São Paulo', uf: 'SP' }, { 'idempotency-key': 'cli-0001-criar' });
    expect(c.statusCode, c.body).toBe(201);
    id = c.json().cliente.id;
    expect(c.json().cliente).toMatchObject({ nomeCompleto: 'Cliente Teste API', logradouro: 'Rua A', uf: 'SP' });
    const rep = await g('POST', '/api/v1/clientes', { nomeCompleto: 'Cliente Teste API', telefoneWhatsapp: '(11) 98888-0001', logradouro: 'Rua A', numero: '10', cidade: 'São Paulo', uf: 'SP' }, { 'idempotency-key': 'cli-0001-criar' });
    expect(rep.json()).toMatchObject({ idempotenteRepetido: true, cliente: { id } });

    // Duplicado por telefone (formatos diferentes) e recusa na criação.
    const dup = await g('GET', '/api/v1/clientes/duplicado?telefone=5511988880001');
    expect(dup.json()).toMatchObject({ existe: true, clientes: [{ id, nome: 'Cliente Teste API' }] });
    const dup2 = await g('POST', '/api/v1/clientes', { nomeCompleto: 'Outro', telefoneWhatsapp: '11988880001' });
    expect(dup2.statusCode).toBe(409);
    expect(dup2.json()).toMatchObject({ sucesso: false, codigo: 'CLIENTE_DUPLICADO', clienteId: id });

    // Mesmas validações da tela.
    expect((await g('POST', '/api/v1/clientes', { nomeCompleto: 'X', telefoneWhatsapp: '123' })).statusCode).toBe(400);
    expect((await g('POST', '/api/v1/clientes', { nomeCompleto: 'Fulano Silva', telefoneWhatsapp: '11977770002', documento: '111.111.111-11' })).json().codigo).toBe('VALIDACAO');

    const ed = await g('PATCH', `/api/v1/clientes/${id}`, { logradouro: 'Rua B', numero: '99', bairro: 'Centro' });
    expect(ed.statusCode, ed.body).toBe(200);
    expect(ed.json().cliente).toMatchObject({ logradouro: 'Rua B', numero: '99', bairro: 'Centro' });
    // Transferir/inativar segue só com o Presidente.
    const inativa = await g('PATCH', `/api/v1/clientes/${id}`, { ativo: false });
    expect(inativa.statusCode).toBe(403);
    expect(inativa.json().codigo).toBe('SEM_PERMISSAO');
    // Conflito de edição concorrente.
    const velho = await g('PATCH', `/api/v1/clientes/${id}`, { bairro: 'X', atualizadoEmBase: '2020-01-01T00:00:00.000-03:00' });
    expect(velho.statusCode).toBe(409);
    expect(velho.json().codigo).toBe('CONFLITO');

    const h = await g('GET', `/api/v1/clientes/${id}/historico`);
    expect(h.statusCode, h.body).toBe(200);
    expect(h.json()).toMatchObject({ cliente: { id }, orcamentos: [], pedidos: [], instalacoes: [], visitas: [], reunioes: [], ultimaInteracao: null });
    expect((await g('GET', '/api/v1/clientes/not-a-uuid/historico')).statusCode).toBe(404);

    const { rows } = await pool.query("SELECT acao, detalhes FROM auditoria_log WHERE usuario_nome LIKE '%(API)' AND tipo = 'CLIENTE' ORDER BY em");
    expect(rows.map((r) => r.acao)).toEqual(['Cliente criado (API)', 'Cliente editado (API)']);
    expect(rows[1].detalhes.antes).toMatchObject({ logradouro: 'Rua A' });
    expect(rows[1].detalhes.depois).toMatchObject({ logradouro: 'Rua B' });
  });

  it('histórico traz orçamento e a última interação; vendedor não vê cliente de outro', async () => {
    const v = await api(vendToken, 'GET', `/api/v1/clientes/${id}/historico`);
    expect(v.statusCode).toBe(404);
    const d = await api(vendToken, 'GET', '/api/v1/clientes/duplicado?telefone=11988880001');
    expect(d.json()).toMatchObject({ existe: true, clientes: [], outrosVendedores: 1 });
    const o = await g('POST', '/api/v1/orcamentos', { clienteId: id, titulo: 'Sala' });
    expect(o.statusCode, o.body).toBe(201);
    const h = (await g('GET', `/api/v1/clientes/${id}/historico`)).json();
    expect(h.orcamentos).toHaveLength(1);
    expect(h.ultimaInteracao).toMatch(/-03:00$/);
  });

  it('a tela continua igual (criar e editar pelo mesmo serviço)', async () => {
    const c = await tela(admin, 'POST', '/api/clientes', { nomeCompleto: 'Cliente Tela', telefoneWhatsapp: '11 96666-0003' });
    expect(c.statusCode).toBe(201);
    const e = await tela(admin, 'PATCH', `/api/clientes/${c.json().cliente.id}`, { cidade: 'Campinas' });
    expect(e.json().cliente.cidade).toBe('Campinas');
    expect((await tela(admin, 'POST', '/api/clientes', { nomeCompleto: 'Dup', telefoneWhatsapp: '11 96666-0003' })).statusCode).toBe(409);
  });
});
