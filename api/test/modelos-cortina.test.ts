import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { montarProposta } from '../src/orcamentos/proposta.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string, cliente: string;

async function req(cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}

const modelo = {
  nome: 'Cortina Wave Linho + Forro',
  confeccao: 'WAVE',
  tecidoSku: 'TEC-001', secundarioSku: 'TEC-002', trilhoSku: 'TRI-002',
  acessorios: [
    { sku: 'DES-002', aplica: 'PRIMARIO', regra: 'DESLIZANTE' },
    { sku: 'DES-003', aplica: 'PRIMARIO', regra: 'ENTRETELA' },
    { sku: 'DES-002', aplica: 'SECUNDARIO', regra: 'DESLIZANTE' },
    { sku: 'FIX-001', aplica: 'CORTINA', regra: 'TERMINAL' },
    { sku: 'FIX-002', aplica: 'CORTINA', regra: 'GARRA' },
  ],
  maoObraSku: 'MDO-001',
};

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Cliente Modelo', telefoneWhatsapp: '11 97777-4321' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('modelos prontos de cortina', () => {
  it('só o ADMIN cadastra; o vendedor lista', async () => {
    expect((await req(ana, 'POST', '/api/catalogo/modelos-cortina', modelo)).statusCode).toBe(403);
    const r = await req(admin, 'POST', '/api/catalogo/modelos-cortina', modelo);
    expect(r.statusCode, r.body).toBe(201);
    const lista = (await req(ana, 'GET', '/api/catalogo/modelos-cortina')).json().modelos;
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ nome: modelo.nome, tecidoSku: 'TEC-001', secundarioSku: 'TEC-002', trilhoSku: 'TRI-002', maoObraSku: 'MDO-001' });
    expect(lista[0].acessorios).toHaveLength(5);
  });

  it('recusa SKU que não existe, e entretela fora do wave', async () => {
    const r1 = await req(admin, 'POST', '/api/catalogo/modelos-cortina', { ...modelo, nome: 'Outro', trilhoSku: 'XYZ-999' });
    expect(r1.statusCode).toBe(400);
    expect(r1.json().erro).toContain('XYZ-999');
    expect((await req(admin, 'POST', '/api/catalogo/modelos-cortina', { ...modelo, nome: 'Prega', confeccao: 'PREGA' })).statusCode).toBe(400);
  });

  it('aceita dois modelos com o mesmo nome (cada um com seu id)', async () => {
    const a = await req(admin, 'POST', '/api/catalogo/modelos-cortina', modelo);
    const b = await req(admin, 'POST', '/api/catalogo/modelos-cortina', { ...modelo, titulo: 'Segundo' });
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json().id).not.toBe(b.json().id);
    const ids = (await req(admin, 'GET', '/api/catalogo/modelos-cortina')).json().modelos.filter((m: { nome: string }) => m.nome === modelo.nome);
    expect(ids.length).toBeGreaterThanOrEqual(3);
    for (const x of [a, b]) expect((await req(admin, 'DELETE', `/api/catalogo/modelos-cortina/${x.json().id}`)).statusCode).toBe(200);
  });

  it('orçamento com o modelo: usa os acessórios do modelo nas quantidades do Gabriel', async () => {
    const id = randomUUID();
    const r = await req(ana, 'PUT', `/api/orcamentos/${id}`, {
      clienteId: cliente,
      itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', ajustes: [], entrada: {
        larguraTrilho: '2.50', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
        tecido: { sku: 'TEC-001' }, forro: { sku: 'TEC-002' }, skus: { trilho: 'TRI-002' },
        modelo: { nome: modelo.nome, acessorios: modelo.acessorios, maoObra: 'MDO-001' },
      } }],
    });
    expect(r.statusCode, r.body).toBe(200);
    const comps = r.json().orcamento.itens[0].componentes as { sku: string; quantidade: string }[];
    const q = (sku: string) => comps.filter((c) => c.sku === sku).map((c) => Number(c.quantidade));
    expect(q('DES-002')).toEqual([64, 32]);
    expect(q('DES-003')).toEqual([7]);
    expect(q('FIX-001')).toEqual([6]);
    expect(q('FIX-002')).toEqual([8]);
    expect(q('MDO-001')).toEqual([2.5]);
    expect(q('MDO-002')).toEqual([]);
    // Cortina não tem garantia: a proposta não fala em garantia.
    const p = (await montarProposta(app.db, id, false))!;
    expect(p.garantia).toBeNull();
    expect(p.ambientes[0]!.itens[0]!.garantia).toBe('');
  });

  it('orçamento novo, sem itens, não pede liberação de margem', async () => {
    const id = randomUUID();
    const r = await req(ana, 'PUT', `/api/orcamentos/${id}`, { clienteId: cliente, itens: [] });
    expect(r.statusCode, r.body).toBe(200);
    const o = r.json().orcamento;
    expect(o.liberacao.exige).toBe(false);
  });

  it('migração marcou "pode virar o tecido" nos tecidos que já existiam', async () => {
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM produtos p JOIN categorias_produto c ON c.id = p.categoria_id
      WHERE c.perfil = 'TECIDO' AND COALESCE((p.metadata_tecnica->>'permite_corte_horizontal')::boolean, false) = false`);
    // O catálogo de exemplo dos testes já vem marcado; produção é marcada pela migração 0017.
    expect(rows[0].n).toBe(0);
  });

  it('tecido: largura do rolo no fim do nome e muda junto com a largura', async () => {
    await pool.query(`UPDATE produtos SET nome = 'Linho Teste 3,30 Médio', metadata_tecnica = metadata_tecnica - 'largura_rolo' WHERE sku = 'TEC-001'`);
    const n = async () => (await pool.query(`SELECT nome, metadata_tecnica->>'largura_rolo' AS l FROM produtos WHERE sku = 'TEC-001'`)).rows[0];
    expect(await n()).toEqual({ nome: 'Linho Teste Médio - 3,00 MT', l: '3.0' }); // sem largura: 3,00
    await pool.query(`UPDATE produtos SET metadata_tecnica = metadata_tecnica || '{"largura_rolo": 2.8}' WHERE sku = 'TEC-001'`);
    expect((await n()).nome).toBe('Linho Teste Médio - 2,80 MT');
  });

  it('título de identificação: opcional, salva, edita e some ao apagar', async () => {
    const atual = (await req(admin, 'GET', '/api/catalogo/modelos-cortina')).json().modelos[0];
    expect(atual.titulo).toBeNull(); // modelo antigo, sem título, continua valendo
    const corpo = { ...modelo, titulo: '  Wave Linho + Forro  ' };
    expect((await req(admin, 'PUT', `/api/catalogo/modelos-cortina/${atual.id}`, corpo)).statusCode).toBe(200);
    expect((await req(ana, 'GET', '/api/catalogo/modelos-cortina')).json().modelos[0].titulo).toBe('Wave Linho + Forro');
    expect((await req(admin, 'PUT', `/api/catalogo/modelos-cortina/${atual.id}`, { ...modelo, titulo: 'x'.repeat(61) })).statusCode).toBe(400);
    expect((await req(admin, 'PUT', `/api/catalogo/modelos-cortina/${atual.id}`, { ...modelo, titulo: '' })).statusCode).toBe(200);
    expect((await req(ana, 'GET', '/api/catalogo/modelos-cortina')).json().modelos[0].titulo).toBeNull();
  });

  it('exclui o modelo', async () => {
    const id = (await req(ana, 'GET', '/api/catalogo/modelos-cortina')).json().modelos[0].id;
    expect((await req(admin, 'DELETE', `/api/catalogo/modelos-cortina/${id}`)).statusCode).toBe(200);
    expect((await req(ana, 'GET', '/api/catalogo/modelos-cortina')).json().modelos).toHaveLength(0);
  });
});

describe('modelo com trilho motorizado: 1 trilho por tecido', () => {
  it('Wave: trilho WAVE no principal; com forro, exige 2º trilho STANDER no forro', async () => {
    const meta = (modelo: string) => JSON.stringify({ trilho_motorizado: true, modelo, cor: 'BRANCO', vias: 1, faixa_ate: 1 });
    for (const [sku, m] of [['TMW-001', 'WAVE'], ['TMS-001', 'FRANZIDA']] as const) {
      await pool.query(`INSERT INTO produtos (sku, categoria_id, nome, unidade_medida, custo_unitario, preco_venda_unitario, metadata_tecnica)
        VALUES ($1, 33, $2, 'PC', 700, 1400, $3::jsonb) ON CONFLICT (loja_id, sku) DO NOTHING`, [sku, `TRILHO MOTORIZADO - ${m} - ATÉ 1,00 MT - BRANCO`, meta(m)]);
    }
    const post = async (extra: object) => req(admin, 'POST', '/api/catalogo/modelos-cortina', { ...modelo, nome: `Motorizada ${randomUUID().slice(0, 6)}`, acessorios: [], maoObraSku: null, ...extra });
    // Wave com trilho Stander no principal: recusa.
    expect((await post({ secundarioSku: null, trilhoSku: 'TMS-001' })).statusCode).toBe(400);
    // Wave sem forro: 1 trilho Wave basta.
    const sem = await post({ secundarioSku: null, trilhoSku: 'TMW-001' });
    expect(sem.statusCode, sem.body).toBe(201);
    // Wave com forro: falta o trilho do forro.
    const falta = await post({ trilhoSku: 'TMW-001' });
    expect(falta.statusCode).toBe(400);
    expect(falta.json().erro).toMatch(/2 trilhos/);
    // Forro com trilho Wave: recusa; com Stander: aceita.
    expect((await post({ trilhoSku: 'TMW-001', trilhoSecundarioSku: 'TMW-001' })).statusCode).toBe(400);
    const ok = await post({ trilhoSku: 'TMW-001', trilhoSecundarioSku: 'TMS-001' });
    expect(ok.statusCode, ok.body).toBe(201);
    const lista = (await req(admin, 'GET', '/api/catalogo/modelos-cortina')).json().modelos as { id: string; trilhoSecundarioSku: string | null }[];
    expect(lista.find((m) => m.id === ok.json().id)!.trilhoSecundarioSku).toBe('TMS-001');
    // Prega com forro: Stander no principal + Stander no forro.
    expect((await post({ confeccao: 'PREGA', trilhoSku: 'TMS-001', trilhoSecundarioSku: 'TMS-001' })).statusCode).toBe(201);
    // Trilho do forro em cortina sem forro: recusa.
    expect((await post({ secundarioSku: null, trilhoSku: 'TMW-001', trilhoSecundarioSku: 'TMS-001' })).statusCode).toBe(400);
  });
});
