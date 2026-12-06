import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Numeração separada por empresa: a original mantém o formato de sempre; a 2ª usa ORC-062006.N, PED-062006.N etc. */
let pool: pg.Pool;
let app: FastifyInstance;
let adminA: string, adminB: string;
let lojaB: string;

const cortina = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' }, forro: { sku: 'TEC-002', fator: '2.0' }, skus: { trilho: 'TRI-002' },
};
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

async function novoOrcamento(cookie: string, clienteId: string) {
  const id = randomUUID();
  const r = await chamar(cookie, 'PUT', `/api/orcamentos/${id}`, {
    clienteId, titulo: 'Apto',
    condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', parcelas: 1, medidasConferidas: false, formaPagamento: 'PIX' },
    itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }],
  });
  expect(r.statusCode, r.body).toBe(200);
  return { id, codigo: r.json().orcamento?.codigo as string | undefined };
}
const codigoDe = async (id: string) => (await pool.query('SELECT codigo_sequencial AS c, versao FROM orcamentos WHERE id = $1', [id])).rows[0] as { c: string; versao: number };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  app = await appTeste();
  adminA = await entrar(app, 'admin@loja.com');
  const r = await chamar(adminA, 'POST', '/api/empresas', { nome: 'Empresa B', codigoNumeracao: '062006' });
  expect(r.statusCode, r.body).toBe(201);
  lojaB = r.json().id;
  expect(r.json().empresa.codigoNumeracao).toBe('062006');
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('numeração por empresa', () => {
  it('a empresa original segue ORC-ano-NNNN e a 2ª começa em ORC-062006.1', async () => {
    const cA = (await chamar(adminA, 'POST', '/api/clientes', { nomeCompleto: 'Cliente da A', telefoneWhatsapp: '11 98765-4321' })).json().cliente.id;
    const cB = (await chamar(adminB, 'POST', '/api/clientes', { nomeCompleto: 'Cliente da B', telefoneWhatsapp: '11 98765-4322' })).json().cliente.id;
    const a = await novoOrcamento(adminA, cA);
    expect((await codigoDe(a.id)).c).toMatch(/^ORC-\d{4}-\d{4}$/);
    const b1 = await novoOrcamento(adminB, cB);
    const b2 = await novoOrcamento(adminB, cB);
    expect((await codigoDe(b1.id)).c).toBe('ORC-062006.1');
    expect((await codigoDe(b2.id)).c).toBe('ORC-062006.2');
    // mais um da A não mexe na B, e vice-versa
    const a2 = await novoOrcamento(adminA, cA);
    expect((await codigoDe(a2.id)).c).toMatch(/^ORC-\d{4}-\d{4}$/);
    const b3 = await novoOrcamento(adminB, cB);
    expect((await codigoDe(b3.id)).c).toBe('ORC-062006.3');
    // nova versão mantém o código
    expect((await chamar(adminB, 'POST', `/api/orcamentos/${b1.id}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
    const nv = await chamar(adminB, 'POST', `/api/orcamentos/${b1.id}/nova-versao`, {});
    expect(nv.statusCode, nv.body).toBeLessThan(300);
    const v2 = (await pool.query("SELECT codigo_sequencial AS c, versao FROM orcamentos WHERE codigo_sequencial = 'ORC-062006.1' ORDER BY versao")).rows;
    expect(v2.map((x) => x.versao)).toEqual([1, 2]);
    // pedido e medição da B
    const ap = await chamar(adminB, 'POST', `/api/orcamentos/${b2.id}/status`, { status: 'ENVIADO' });
    expect(ap.statusCode).toBe(200);
    const ped = await chamar(adminB, 'POST', `/api/orcamentos/${b2.id}/aprovar`, {});
    expect(ped.statusCode, ped.body).toBe(201);
    expect(ped.json().pedido.numero).toBe('PED-062006.1');
    const med = await chamar(adminB, 'POST', '/api/medicoes', { dataAgendada: new Date(Date.now() + 86_400_000).toISOString(), clienteId: cB });
    expect(med.json().medicao.numero).toBe('MED-062006.1');
  });

  it('a próxima empresa ganha código sozinho ou o informado; repetido é recusado', async () => {
    const c = await chamar(adminA, 'POST', '/api/empresas', { nome: 'Empresa C' });
    expect(c.statusCode, c.body).toBe(201);
    expect(c.json().empresa.codigoNumeracao).toBe('000002');
    const d = await chamar(adminA, 'POST', '/api/empresas', { nome: 'Empresa D', codigoNumeracao: '062006' });
    expect(d.statusCode).toBe(409);
    const e = await chamar(adminA, 'POST', '/api/empresas', { nome: 'Empresa E', codigoNumeracao: 'a b' });
    expect(e.statusCode).toBe(400);
  });

  it('a empresa original continua sem código (formato antigo)', async () => {
    expect((await pool.query('SELECT codigo_numeracao FROM lojas WHERE id = loja_padrao()')).rows[0].codigo_numeracao).toBeNull();
  });
});
