import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Consulta sem internet (0.0.183): pacotes de pedidos e de histórico do cliente seguem o mesmo escopo e os mesmos campos escondidos da tela online. Dados fictícios. */
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
const req = (k: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });
const cortina = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' }, forro: { sku: 'TEC-002', fator: '2.0' }, skus: { trilho: 'TRI-002' },
};
async function pedidoDe(k: string, clienteId: string): Promise<string> {
  const oid = randomUUID();
  const r = await req(k, 'PUT', `/api/orcamentos/${oid}`, {
    clienteId, titulo: 'Casa de teste',
    condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', parcelas: 1, medidasConferidas: false, formaPagamento: 'PIX' },
    itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }],
  });
  expect(r.statusCode, r.body).toBe(200);
  await req(k, 'POST', `/api/orcamentos/${oid}/status`, { status: 'ENVIADO' });
  const ap = await req(k, 'POST', `/api/orcamentos/${oid}/aprovar`, { formaPagamento: 'PIX' });
  expect(ap.statusCode, ap.body).toBe(201);
  return ap.json().pedido.id;
}
let cliente: string;
const ped: Record<string, string> = {};

beforeAll(async () => {
  pool = await bancoLimpo();
  await pool.query('ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 2');
  for (const [k, perfil] of [['adm', 'ADMIN'], ['fun', 'MASTER_VENDAS'], ['pre', 'PRESENCIAL']] as const) await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  app = await appTeste();
  for (const k of ['adm', 'fun', 'pre']) c[k] = await entrar(app, `${k}@loja.com`);
  cliente = (await req('adm', 'POST', '/api/clientes', { nomeCompleto: 'Cliente Offline Teste', telefoneWhatsapp: '11 97777-5005' })).json().cliente.id;
  ped.fun = await pedidoDe('fun', cliente);
  ped.pre = await pedidoDe('pre', cliente);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('pacote de pedidos para consulta offline', () => {
  it('Presencial recebe só os pedidos dele, sem saldo, sinal, forma de pagamento nem custo', async () => {
    const r = await req('pre', 'GET', '/api/pedidos/pacote-offline');
    expect(r.statusCode).toBe(200);
    const { pedidos } = r.json() as { pedidos: Record<string, unknown>[] };
    expect(pedidos.map((p) => p.id)).toEqual([ped.pre]);
    const p = pedidos[0]!;
    expect(p.itens).toBeTruthy();
    for (const k of ['saldo', 'sinalValor', 'sinalForma', 'sinalRecebidoEm', 'formaPagamento', 'liberadoSemSinal', 'custoPrevisto', 'custoReal']) expect(p, k).not.toHaveProperty(k);
    expect(p.financeiro).toBeNull();
    expect(p.compras).toEqual([]);
  });
  it('Presidente recebe todos, com saldo e forma de pagamento como na tela', async () => {
    const { pedidos } = (await req('adm', 'GET', '/api/pedidos/pacote-offline')).json() as { pedidos: Record<string, unknown>[] };
    expect(pedidos.map((p) => p.id).sort()).toEqual([ped.fun, ped.pre].sort());
    expect(pedidos[0]!.saldo).toBeDefined();
    expect(pedidos[0]!.formaPagamento).toBe('PIX');
  });
  it('quem não tem permissão de pedidos recebe 403', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/pedidos/pacote-offline' });
    expect([401, 403]).toContain(r.statusCode);
  });
});

describe('histórico do cliente no pacote offline', () => {
  it('Presencial: só os pedidos dele e sem forma de pagamento (igual à ficha online)', async () => {
    const pac = (await req('pre', 'GET', '/api/clientes/pacote-offline')).json() as { historicos: Record<string, { pedidos: { pedidoId: string; formaPagamento: string | null }[] }> };
    const h = pac.historicos[cliente]!;
    expect(h.pedidos.map((p) => p.pedidoId)).toEqual([ped.pre]);
    expect(h.pedidos[0]!.formaPagamento).toBeNull();
    const ficha = (await req('pre', 'GET', `/api/clientes/${cliente}`)).json();
    expect(ficha.historico.pedidos).toEqual(h.pedidos);
  });
  it('Presidente: todos os pedidos do cliente, com forma de pagamento, igual à ficha', async () => {
    const pac = (await req('adm', 'GET', '/api/clientes/pacote-offline')).json() as { historicos: Record<string, { pedidos: { pedidoId: string; formaPagamento: string | null }[]; orcamentos: unknown[] }> };
    const h = pac.historicos[cliente]!;
    expect(h.pedidos.map((p) => p.pedidoId).sort()).toEqual([ped.fun, ped.pre].sort());
    expect(h.pedidos[0]!.formaPagamento).toBe('PIX');
    expect(h.orcamentos.length).toBeGreaterThan(0);
    const ficha = (await req('adm', 'GET', `/api/clientes/${cliente}`)).json();
    expect(ficha.historico).toEqual(h);
  });
});
