import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { montarProposta } from '../src/orcamentos/proposta.js';

/**
 * Tabela comercial nova (Gabriel, 04/12/2026): PIX 5% (7% e 8% na renegociação), até 4x sem juros e preços
 * novos só para orçamentos NOVOS. Os que já existiam (e as versões deles) seguem na tabela antiga.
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
const documento = (extra: Record<string, unknown> = {}) => ({
  clienteId: cliente, titulo: 'Casa',
  itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }],
  ...extra,
});
/** Soma da venda que NÃO é instalação (base do desconto do PIX). */
const baseDesconto = (o: { itens: { componentes: { sku: string; precoTotal: string }[] }[] }) =>
  o.itens.flatMap((i) => i.componentes).filter((c) => !c.sku.startsWith('INS-')).reduce((s, c) => s + Number(c.precoTotal), 0);
const ler = async (id: string) => (await req(ana, 'GET', `/api/orcamentos/${id}`)).json().orcamento;

let antigo: string;
let subtotalAntigo: string;

beforeAll(async () => {
  pool = await bancoLimpo(); // nasce na tabela antiga (default 1)
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  ana = await entrar(app, 'ana@loja.com');
  await pool.query('UPDATE usuarios SET desconto_max_pct = NULL');
  cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Ana Teste', telefoneWhatsapp: '41 99957-8704' })).json().cliente.id;
  // Orçamento que "já existia" antes da regra nova.
  antigo = randomUUID();
  expect((await req(ana, 'PUT', `/api/orcamentos/${antigo}`, documento())).statusCode).toBe(200);
  subtotalAntigo = (await ler(antigo)).totais.subtotal;
  // A partir de agora o catálogo tem preço novo e todo orçamento criado nasce na tabela nova (2).
  await pool.query('UPDATE produtos SET preco_venda_v1 = preco_venda_unitario');
  await pool.query("UPDATE produtos SET preco_venda_unitario = ROUND(preco_venda_unitario * 1.05, 2) WHERE sku IN ('TEC-001', 'TEC-002')");
  await pool.query('ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 2');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('orçamento novo: PIX 5%, 7% e 8%', () => {
  let id: string;
  it('5% padrão entra sozinho e usa os preços novos', async () => {
    id = randomUUID();
    expect((await req(ana, 'PUT', `/api/orcamentos/${id}`, documento())).statusCode).toBe(200);
    const o = await ler(id);
    expect(o.tabelaComercial).toBe(2);
    expect(Number(o.totais.subtotal)).toBeGreaterThan(Number(subtotalAntigo)); // TEC-001/002 mais caros
    const instalacao = o.itens.flatMap((i: { componentes: { sku: string; precoTotal: string }[] }) => i.componentes).filter((c: { sku: string }) => c.sku.startsWith('INS-'));
    expect(instalacao.length).toBeGreaterThan(0); // a cortina leva a instalação: ela fica sem desconto
    expect(o.totais.descontoPix).toBe((baseDesconto(o) * 0.05).toFixed(2));
    expect(o.teto.pix).toMatchObject({ padraoPct: '5', renegociacaoPct: '7', tetoPct: '7' });
    expect(o.teto.maximo.pelo).toBe('REGRA_PIX');
  });
  it('vendedor sobe até 7% (renegociação); acima de 7% vale, mas exige senha do adm', async () => {
    const com = async (pct: string) => {
      await req(ana, 'PUT', `/api/orcamentos/${id}`, { ...documento(), itens: (await ler(id)).itens.map((i: Record<string, unknown>) => ({ id: i.id, ambiente: i.ambiente, tipo: i.tipo, entrada: i.entrada, ajustes: i.ajustes })), condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: pct } });
      return ler(id);
    };
    const sub = baseDesconto(await ler(id));
    expect((await com('7')).totais.descontoPix).toBe((sub * 0.07).toFixed(2));
    expect((await com('7')).liberacao.exige).toBe(false);
    const o8 = await com('8');
    expect(o8.totais.descontoPix).toBe((sub * 0.08).toFixed(2));
    expect(o8.liberacao.exige).toBe(true);
    expect(o8.liberacao.pendente).toBe(true);
    expect(o8.liberacao.motivos.join(' ')).toMatch(/acima do teto/);
    expect((await com('2')).totais.descontoPix).toBe((sub * 0.05).toFixed(2)); // menor que o padrão: fica 5%
  });
});

describe('instalação fixa (Gabriel, 08/12/2026)', () => {
  const inst = (o: { itens: { componentes: { sku: string; precoTotal: string }[] }[] }, n = 0) => o.itens[n]!.componentes.find((c) => c.sku.startsWith('INS-'))!.precoTotal;
  it('até 2 peças: R$ 110 no total; 3 peças: R$ 35 cada; fora do desconto do PIX', async () => {
    const um = randomUUID();
    expect((await req(ana, 'PUT', `/api/orcamentos/${um}`, documento())).statusCode).toBe(200);
    expect(inst(await ler(um))).toBe('110.00');
    const tres = randomUUID();
    const itens = [1, 2, 3].map((n) => ({ id: randomUUID(), ambiente: `Sala ${n}`, tipo: 'CORTINA', entrada: cortina, ajustes: [] }));
    expect((await req(ana, 'PUT', `/api/orcamentos/${tres}`, documento({ itens }))).statusCode).toBe(200);
    const o = await ler(tres);
    expect([inst(o, 0), inst(o, 1), inst(o, 2)]).toEqual(['35.00', '35.00', '35.00']);
    expect(o.totais.descontoPix).toBe((baseDesconto(o) * 0.05).toFixed(2));
  });
});

describe('orçamento antigo continua na tabela antiga', () => {
  it('preço, PIX automático e versão nova seguem as regras de antes', async () => {
    const o = await ler(antigo);
    expect(o.tabelaComercial).toBe(1);
    expect(o.totais.subtotal).toBe(subtotalAntigo);
    // Regrava com um item alterado: o preço continua o antigo (TEC-001 antigo), nunca o novo.
    const r = await req(ana, 'PUT', `/api/orcamentos/${antigo}`, {
      ...documento(), itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: { ...cortina, numFolhas: 2 }, ajustes: [] }],
    });
    expect(r.statusCode, r.body).toBe(200);
    expect((await ler(antigo)).totais.subtotal).toBe(subtotalAntigo);
    // Envia e gera nova versão: continua na tabela antiga.
    expect((await req(ana, 'POST', `/api/orcamentos/${antigo}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
    const nv = await req(ana, 'POST', `/api/orcamentos/${antigo}/nova-versao`, {});
    expect(nv.statusCode, nv.body).toBeLessThan(300);
    const idNovo = nv.json().id ?? nv.json().orcamento?.id;
    expect((await ler(idNovo)).tabelaComercial).toBe(1);
  });
});

describe('cartão: até 4x sem juros (novo) e 3x (antigo)', () => {
  it('regra do cartão traz as duas', async () => {
    const r = (await req(ana, 'GET', '/api/orcamentos/regra-cartao')).json();
    expect([r.semJuros, r.semJurosAntiga]).toEqual([4, 3]);
  });
  it('PDF novo: 4x sem juros no valor cheio; 5x com taxa embutida (sem falar em taxa)', async () => {
    const id = randomUUID();
    await req(ana, 'PUT', `/api/orcamentos/${id}`, documento({ condicoes: { formaPagamento: 'CREDITO_PARCELADO', parcelas: 4 } }));
    const t = (await ler(id)).totais;
    expect(t.total).toBe(t.valorCheio); // 4x: valor cheio
    const p = (await montarProposta(app.db, id, false))!;
    expect(p.condicoesPagamento).toMatch(/Crédito: 4x sem juros de /);
    const id5 = randomUUID();
    await req(ana, 'PUT', `/api/orcamentos/${id5}`, documento({ condicoes: { formaPagamento: 'CREDITO_PARCELADO', parcelas: 5 } }));
    const p5 = (await montarProposta(app.db, id5, false))!;
    expect(p5.condicoesPagamento).not.toMatch(/sem juros/);
    expect(JSON.stringify(p5)).not.toMatch(/taxa|margem/i);
  });
  it('orçamento antigo: 4x já leva a taxa (só 3x é sem juros)', async () => {
    const p = (await montarProposta(app.db, antigo, false))!;
    expect(p.condicoesPagamento).toMatch(/até 3x sem juros/);
  });
});
