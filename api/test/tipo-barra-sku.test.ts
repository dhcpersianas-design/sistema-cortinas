import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { montarProposta } from '../src/orcamentos/proposta.js';

/** Tipo de barra, SKU automático, Vão Inteiro Por Junção e PDF sem "rascunho" (Gabriel, 01/12/2026). */

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string, cliente: string;

const req = (cookie: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR', podeVerCustos: true });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Regiane Teste', telefoneWhatsapp: '41 99904-2613' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('tipos de barra (migração 0033)', () => {
  it('cadastrados em Serviços › Mão de Obra Confecção, venda = 2x custo, na ordem do Gabriel', async () => {
    const { rows } = await pool.query(`SELECT sku, nome, categoria_id, custo_unitario::float AS custo, preco_venda_unitario::float AS venda,
      metadata_tecnica->>'tipo_barra' AS chave FROM produtos WHERE metadata_tecnica ? 'tipo_barra' ORDER BY (metadata_tecnica->>'ordem')::int`);
    expect(rows.map((r) => [r.chave, r.custo, r.venda])).toEqual([
      ['PONTA_PALITO', 10, 20], ['SOUTACHE', 5, 10], ['THOMA_1', 5, 10], ['THOMA_2', 10, 20], ['THOMA_3', 15, 30],
    ]);
    expect(new Set(rows.map((r) => r.categoria_id))).toEqual(new Set([5]));
    expect(rows.every((r) => /^MOW-\d{4}$/.test(r.sku))).toBe(true);
  });

  it('orçamento com Ponta Palito em 2 m: componente de custo R$ 20,00 e venda R$ 40,00; PDF mostra o tipo', async () => {
    const ponta = (await pool.query(`SELECT sku FROM produtos WHERE metadata_tecnica->>'tipo_barra' = 'PONTA_PALITO'`)).rows[0].sku as string;
    const id = randomUUID();
    const r = await req(ana, 'PUT', `/api/orcamentos/${id}`, {
      clienteId: cliente, titulo: null, itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', ajustes: [], entrada: {
        larguraTrilho: '2.00', alturaPronta: '2.00', numFolhas: 2, confeccao: 'WAVE', tipoBarra: ponta,
        tecido: { sku: 'TEC-001' }, skus: { trilho: 'TRI-002' },
      } }],
    });
    expect(r.statusCode, r.body).toBe(200);
    const comp = r.json().orcamento.itens[0].componentes.find((c: { sku: string }) => c.sku === ponta);
    expect(comp.custoTotal).toBe('20.00');
    expect(comp.precoTotal).toBe('40.00');
    expect(comp.descricao).toBe('Tipo de Barra Ponta Palito');
    const p = await montarProposta(app.db, id, false);
    expect(JSON.stringify(p)).toContain('20 cm · Ponta Palito');
  });

  it('cortina de 8,00 m é aceita como Vão Inteiro Por Junção (aviso informativo)', async () => {
    const r = await req(ana, 'PUT', `/api/orcamentos/${randomUUID()}`, {
      clienteId: cliente, titulo: null, itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', ajustes: [], entrada: {
        larguraTrilho: '8.00', alturaPronta: '2.50', numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'TEC-001' }, skus: { trilho: 'TRI-002' },
      } }],
    });
    expect(r.statusCode, r.body).toBe(200);
    const alertas = r.json().orcamento.itens[0].alertas as { codigo: string; severidade: string }[];
    expect(alertas.find((a) => a.codigo === 'VAO_INTEIRO_JUNCAO')?.severidade).toBe('INFO');
  });
});

describe('SKU automático', () => {
  it('sugere o próximo número do último cadastro da subcategoria', async () => {
    const r = await req(admin, 'GET', '/api/catalogo/proximo-sku?categoriaId=5');
    expect(r.statusCode, r.body).toBe(200);
    const ultimo = (await pool.query(`SELECT MAX(substring(sku FROM '^MOW-(\\d+)$')::int) AS n FROM produtos WHERE sku ~ '^MOW-\\d+$'`)).rows[0].n as number;
    expect(r.json().sugestao).toBe(`MOW-${String(ultimo + 1).padStart(4, '0')}`);
    expect((await req(ana, 'GET', '/api/catalogo/proximo-sku?categoriaId=5')).statusCode).toBe(403);
  });

  it('dois cadastros com o mesmo SKU automático: o segundo pega o número seguinte, sem duplicar', async () => {
    const sugestao = (await req(admin, 'GET', '/api/catalogo/proximo-sku?categoriaId=5')).json().sugestao as string;
    const corpo = (nome: string) => ({ sku: sugestao, skuAutomatico: true, nome, categoriaId: 5, unidadeMedida: 'ML', custoUnitario: '12,00' });
    const [a, b] = await Promise.all([req(admin, 'POST', '/api/catalogo/produtos', corpo('Barra teste A')), req(admin, 'POST', '/api/catalogo/produtos', corpo('Barra teste B'))]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    const skus = [a.json().sku, b.json().sku].sort();
    const n = Number(sugestao.slice(4));
    expect(skus).toEqual([sugestao, `MOW-${String(n + 1).padStart(4, '0')}`]);
  });

  it('SKU digitado à mão que já existe continua sendo recusado', async () => {
    const r = await req(admin, 'POST', '/api/catalogo/produtos', { sku: 'TEC-001', nome: 'Repetido', categoriaId: 1, unidadeMedida: 'ML', custoUnitario: '1,00' });
    expect(r.statusCode).toBe(409);
  });
});

describe('PDF da proposta', () => {
  it('não marca "rascunho" para o cliente (o status continua RASCUNHO no sistema)', async () => {
    const id = randomUUID();
    await req(ana, 'PUT', `/api/orcamentos/${id}`, { clienteId: cliente, titulo: null, itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', ajustes: [], entrada: {
      larguraTrilho: '2.00', alturaPronta: '2.00', numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'TEC-001' }, skus: { trilho: 'TRI-002' } } }] });
    const pdf = await req(ana, 'GET', `/api/orcamentos/${id}/proposta.pdf`);
    expect(pdf.statusCode).toBe(200);
    // Nome do arquivo: <empresa>-<cliente>-Ref-orc-<ano>-NNNN-versão 1 (UTF-8, RFC 5987)
    expect(String(pdf.headers['content-disposition'])).toMatch(/-Ref-orc-\d{4}-\d{4}-vers%C3%A3o%201\.pdf$/);
    const fonte = (await import('node:fs')).readFileSync(new URL('../src/orcamentos/proposta.ts', import.meta.url), 'utf-8');
    expect(fonte).not.toMatch(/\.text\('RASCUNHO/);
    expect((await pool.query('SELECT status FROM orcamentos WHERE id = $1', [id])).rows[0].status).toBe('RASCUNHO');
  });

  it('WhatsApp: o link abre a conversa do cliente sem texto', async () => {
    const id = randomUUID();
    await req(ana, 'PUT', `/api/orcamentos/${id}`, { clienteId: cliente, titulo: null, itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', ajustes: [], entrada: {
      larguraTrilho: '2.00', alturaPronta: '2.00', numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'TEC-001' }, skus: { trilho: 'TRI-002' } } }] });
    expect((await req(ana, 'POST', `/api/orcamentos/${id}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
    const r = await req(ana, 'POST', `/api/orcamentos/${id}/mensagem-whatsapp`, {});
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().whatsapp).toBe('https://wa.me/5541999042613');
  });
});
