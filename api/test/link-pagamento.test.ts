import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { montarProposta } from '../src/orcamentos/proposta.js';
import { simularCartao, taxaDe } from '../src/financeiro/servico.js';
import { d } from '@sistema/motor-calculo';

/**
 * Link de pagamento InfinitePay (Gabriel, 08/12/2026): até 4x sem juros (a loja paga a taxa maior do link),
 * 5x a 12x com a taxa do link embutida. Só aparece no PDF se o vendedor ligar "Oferecer link"; sem taxa nem margem.
 */
let pool: pg.Pool;
let app: FastifyInstance;
let ana: string;
let cliente: string;

const cortina = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' },
  forro: { sku: 'TEC-002', fator: '2.0' },
  skus: { trilho: 'TRI-002' },
};
const req = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const documento = (condicoes: Record<string, unknown>) => ({
  clienteId: cliente, titulo: 'Casa',
  itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }],
  condicoes,
});

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  ana = await entrar(app, 'ana@loja.com');
  await pool.query('UPDATE usuarios SET desconto_max_pct = NULL');
  cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Ana Teste', telefoneWhatsapp: '41 99957-8704' })).json().cliente.id;
  await pool.query('ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 2');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('tabela do link', () => {
  it('migração cadastra as 12 taxas do link e a da maquininha segue igual', async () => {
    const link = await pool.query("SELECT parcelas, taxa_mdr_pct::float AS t FROM taxas_pagamento WHERE bandeira = 'LINK' AND loja_id = $1 ORDER BY parcelas", [LOJA]);
    expect(link.rows.map((r) => r.t)).toEqual([4.2, 6.09, 7.01, 7.91, 8.8, 9.67, 12.59, 13.42, 14.25, 15.06, 15.87, 16.66]);
    expect((await taxaDe(app.db, LOJA, 'CREDITO_PARCELADO', 12, 'VISA_MASTER')).pct.toFixed(2)).toBe('12.40');
    expect((await taxaDe(app.db, LOJA, 'DEBITO', 1, 'LINK')).pct.toFixed(2)).toBe('1.37'); // débito não existe no link
  });
  it('simulação: 4x sem juros (valor cheio) e 12x com a taxa do link embutida', async () => {
    const s4 = await simularCartao(app.db, LOJA, d(1000), 'CREDITO_PARCELADO', 4, 'LINK');
    expect(s4.cobrado).toBe('1000.00');
    expect(s4.taxaPct).toBe('7.91');
    const s12 = await simularCartao(app.db, LOJA, d(1000), 'CREDITO_PARCELADO', 12, 'LINK');
    expect(s12.cobrado).toBe('1199.90'); // 1000 / (1 - 16,66%)
    const m12 = await simularCartao(app.db, LOJA, d(1000), 'CREDITO_PARCELADO', 12, 'VISA_MASTER');
    expect(m12.cobrado).toBe('1141.55');
  });
});

describe('orçamento com link', () => {
  it('sem ligar o link o PDF fica como antes; ligado traz o bloco, sem taxa nem margem', async () => {
    const sem = randomUUID();
    expect((await req(ana, 'PUT', `/api/orcamentos/${sem}`, documento({}))).statusCode).toBe(200);
    expect(JSON.stringify(await montarProposta(app.db, sem, false))).not.toMatch(/link de pagamento/i);
    const com = randomUUID();
    expect((await req(ana, 'PUT', `/api/orcamentos/${com}`, documento({ oferecerLink: true }))).statusCode).toBe(200);
    const p = (await montarProposta(app.db, com, false))!;
    expect(p.condicoesPagamento).toMatch(/link de pagamento, crédito em até 4x sem juros/i);
    expect(p.condicoesPagamento).toMatch(/Link de pagamento em até 12x de/);
    expect(JSON.stringify(p)).not.toMatch(/taxa|margem/i);
    const o = (await req(ana, 'GET', `/api/orcamentos/${com}`)).json().orcamento;
    expect(o.condicoes.oferecerLink).toBe(true);
  });
  it('Negociação traz o link: valor cheio, taxa 7,91% na maior parcela e margem menor que a da maquininha', async () => {
    const id = randomUUID();
    await req(ana, 'PUT', `/api/orcamentos/${id}`, documento({ oferecerLink: true }));
    const { rows } = await pool.query('UPDATE usuarios SET pode_ver_custos = true WHERE email = $1 RETURNING id', ['ana@loja.com']);
    expect(rows.length).toBe(1);
    const t = (await req(ana, 'GET', `/api/orcamentos/${id}`)).json().orcamento.teto;
    expect(t.linkSemJuros.parcelas).toBe(4);
    expect(t.linkSemJuros.taxaPct).toBe('7.91');
    expect(t.linkSemJuros.valor).toBe(t.cartaoSemJuros.valor);
    if (t.linkSemJuros.margemPct != null) expect(Number(t.linkSemJuros.margemPct)).toBeLessThan(Number(t.cartaoSemJuros.margemPct));
    expect(t.oferecerLink).toBe(true);
  });
});
