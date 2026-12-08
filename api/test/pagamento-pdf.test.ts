import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { crc16, gerarBrCode, matrizQr } from '../src/orcamentos/pix-brcode.js';
import { urlDaResposta, criarLinkInfinitePay, telefoneApi, corpoComprador } from '../src/orcamentos/infinitepay.js';
import { montarProposta } from '../src/orcamentos/proposta.js';
import { montarPagamentoQr } from '../src/orcamentos/pagamento-qr.js';
import { gerarPdfConfigurado } from '../src/orcamentos/config-pdf.js';
import { d } from '@sistema/motor-calculo';

/** Bloco "Pague com PIX / no cartão" do PDF (Gabriel, 08/12/2026). */
describe('BR Code PIX', () => {
  it('CRC16/CCITT-FALSE confere com o vetor de teste padrão', () => expect(crc16('123456789')).toBe('29B1'));
  it('monta o payload estático com valor, nome e cidade sem acento e CRC válido', () => {
    const b = gerarBrCode({ chave: '00000000000191', nome: 'Loja Ação', cidade: 'São José', valor: '1234.5' });
    expect(b.startsWith('000201010211')).toBe(true);
    expect(b).toContain('0014br.gov.bcb.pix0114' + '00000000000191');
    expect(b).toContain('54071234.50');
    expect(b).toContain('5909LOJA ACAO');
    expect(b).toContain('6008SAO JOSE');
    expect(b.slice(-4)).toBe(crc16(b.slice(0, -4)));
  });
  it('recusa valor zero e gera a matriz do QR', () => {
    expect(() => gerarBrCode({ chave: 'a@b.com', nome: 'X', cidade: 'Y', valor: '0' })).toThrow();
    const m = matrizQr(gerarBrCode({ chave: 'a@b.com', nome: 'X', cidade: 'Y', valor: '10.00' }));
    expect(m.length).toBeGreaterThan(20);
    expect(m.length).toBe(m[0]!.length);
  });
});

describe('InfinitePay', () => {
  it('acha a URL em formatos de resposta prováveis', () => {
    expect(urlDaResposta({ url: 'https://checkout.infinitepay.io/x/1' })).toBe('https://checkout.infinitepay.io/x/1');
    expect(urlDaResposta({ data: { checkout_url: 'https://c.io/2' } })).toBe('https://c.io/2');
    expect(urlDaResposta({ ok: true })).toBeNull();
  });
  it('envia handle sem $, preço em centavos e devolve null se a API falhar', async () => {
    let corpo: { handle: string; items: { price: number }[] } | null = null;
    const ok = (async (_u: string, i: { body: string }) => { corpo = JSON.parse(i.body); return { ok: true, json: async () => ({ url: 'https://c.io/3' }) }; }) as never;
    expect(await criarLinkInfinitePay({ tag: '$minhaloja', valorCentavos: 525000, descricao: 'x', nsu: 'n' }, ok)).toBe('https://c.io/3');
    expect(corpo!.handle).toBe('minhaloja');
    expect(corpo!.items[0]!.price).toBe(525000);
    expect(await criarLinkInfinitePay({ tag: 'a', valorCentavos: 100, descricao: 'x', nsu: 'n' }, (async () => ({ ok: false })) as never)).toBeNull();
    expect(await criarLinkInfinitePay({ tag: 'a', valorCentavos: 100, descricao: 'x', nsu: 'n' }, (async () => { throw new Error('rede'); }) as never)).toBeNull();
    expect(await criarLinkInfinitePay({ tag: '', valorCentavos: 100, descricao: 'x', nsu: 'n' })).toBeNull();
  });
});

describe('comprador no checkout', () => {
  it('envia customer e address só com o que existe; telefone no formato +55', async () => {
    expect(telefoneApi('(41) 99999-8888')).toBe('+5541999998888');
    expect(telefoneApi('123')).toBeUndefined();
    expect(corpoComprador({ nome: 'Ana', email: '', endereco: { cep: '80000-000', street: 'Rua A' } })).toEqual({ customer: { name: 'Ana' }, address: { cep: '80000000', street: 'Rua A' } });
    expect(corpoComprador()).toEqual({});
  });
});

describe('bloco no orçamento', () => {
  let pool: pg.Pool; let app: FastifyInstance; let ana: string; let admin: string; let id: string;
  const cortina = { larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE', tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' }, forro: { sku: 'TEC-002', fator: '2.0' }, skus: { trilho: 'TRI-002' } };
  const req = (cookie: string, method: 'GET' | 'PUT', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
  beforeAll(async () => {
    pool = await bancoLimpo();
    await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
    await criarUsuario(pool, { email: 'adm@loja.com', perfil: 'ADMIN' });
    app = await appTeste();
    ana = await entrar(app, 'ana@loja.com'); admin = await entrar(app, 'adm@loja.com');
    await pool.query('UPDATE usuarios SET desconto_max_pct = NULL');
    const c = await app.inject({ method: 'POST', url: '/api/clientes', headers: { cookie: ana }, payload: { nomeCompleto: 'Ana Teste', telefoneWhatsapp: '41 99957-8704' } });
    id = randomUUID();
    await req(ana, 'PUT', `/api/orcamentos/${id}`, { clienteId: c.json().cliente.id, titulo: 'Casa', itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }], condicoes: { oferecerLink: true } });
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it('sem chave PIX nem InfiniteTag o PDF sai como antes', async () => {
    expect((await montarProposta(app.db, id, false))!.pagamentoQr).toBeUndefined();
  });
  it('só o administrador salva os dados de pagamento da empresa', async () => {
    const corpo = { pixChave: '00000000000191', pixNome: 'Loja Exemplo', pixCidade: 'Curitiba', infinitepayTag: '$minhaloja' };
    expect((await app.inject({ method: 'PUT', url: '/api/empresa/pagamento', headers: { cookie: ana }, payload: corpo })).statusCode).toBe(403);
    const r = await app.inject({ method: 'PUT', url: '/api/empresa/pagamento', headers: { cookie: admin }, payload: corpo });
    expect(r.statusCode).toBe(200);
    expect(r.json().empresa).toMatchObject({ pixChave: '00000000000191', infinitepayTag: 'minhaloja' });
  });
  it('orçamento criado ANTES da configuração não ganha o bloco; criado depois, ganha', async () => {
    const { rows } = await pool.query('SELECT pagamento_pdf_desde AS d, (SELECT data_criacao FROM orcamentos WHERE id = $1) AS c FROM lojas WHERE id = $2', [id, LOJA]);
    expect(rows[0].d).not.toBeNull();
    expect((await montarProposta(app.db, id, false))!.pagamentoQr).toBeUndefined();
    await pool.query("UPDATE lojas SET pagamento_pdf_desde = NOW() - interval '1 day' WHERE id = $1", [LOJA]);
    expect((await montarProposta(app.db, id, false))!.pagamentoQr).toBeDefined();
  });
  it('com a chave: 2 QRs (integral e sinal de 50% do valor PIX), sem taxa/margem', async () => {
    const p = (await montarProposta(app.db, id, false))!;
    const op = p.pagamentoQr!.pix!.opcoes;
    expect(op.map((o) => o.rotulo)).toEqual(['Valor integral', 'Sinal de 50%']);
    expect(op[0]!.valor).toBe(p.total);
    const num = (s: string) => Number(s.replace(/[^\d,]/g, '').replace(',', '.'));
    expect(num(op[1]!.valor)).toBeCloseTo(num(op[0]!.valor) / 2, 2);
    expect(op[0]!.brcode).toContain(`5407${num(op[0]!.valor).toFixed(2)}`);
    expect(JSON.stringify(p.pagamentoQr)).not.toMatch(/taxa|margem/i);
    const pdf = await gerarPdfConfigurado(p, { layout: 'ATUAL', corPrincipal: '#000000', corDestaque: '#000000', efeito: 'LISO', sigla: 'X' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('link do cartão: valor cheio, guardado no orçamento e reaproveitado; falha da API = sem cartão', async () => {
    const cab = (await pool.query('SELECT codigo_sequencial AS codigo, versao FROM orcamentos WHERE id = $1', [id])).rows[0];
    const o = { id, lojaId: LOJA, codigo: cab.codigo, versao: cab.versao, oferecerLink: true };
    let chamadas = 0; let enviado = 0; let comprador: { nome?: string; telefone?: string; endereco?: { cep?: string } } | undefined;
    const criarLink = (async (e: { valorCentavos: number; comprador?: typeof comprador }) => { chamadas++; enviado = e.valorCentavos; comprador = e.comprador; return 'https://c.io/abc'; }) as never;
    // Sem CPF e endereço completo no cadastro o link do cartão não sai (Gabriel, 08/12/2026).
    const semCad = await montarPagamentoQr(app.db, o, d(1050), d(1000), 4, { criarLink });
    expect(semCad!.cartao).toBeUndefined();
    expect(chamadas).toBe(0);
    await pool.query(`UPDATE clientes SET cpf_cnpj = '123.456.789-09', cep = '80000-000', logradouro = 'Rua A', numero = '10', bairro = 'Centro', cidade = 'Curitiba', uf = 'PR'
      WHERE id = (SELECT cliente_id FROM orcamentos WHERE id = $1)`, [id]);
    const a = await montarPagamentoQr(app.db, o, d(1050), d(1000), 4, { criarLink });
    expect(a!.cartao).toMatchObject({ url: 'https://c.io/abc', parcelas: 4, valor: 'R$ 1.050,00' });
    expect(enviado).toBe(105000);
    expect(comprador!.nome).toBeTruthy();
    expect(comprador!.endereco!.cep).toBe('80000-000');
    await montarPagamentoQr(app.db, o, d(1050), d(1000), 4, { criarLink });
    expect(chamadas).toBe(1);
    await montarPagamentoQr(app.db, o, d(1100), d(1000), 4, { criarLink });
    expect(chamadas).toBe(2);
    await pool.query('UPDATE orcamentos SET link_cartao_url = NULL WHERE id = $1', [id]);
    const f = await montarPagamentoQr(app.db, o, d(1100), d(1000), 4, { criarLink: (async () => null) as never });
    expect(f!.cartao).toBeUndefined();
    expect(f!.pix).toBeDefined();
    const sem = await montarPagamentoQr(app.db, { ...o, oferecerLink: false }, d(1100), d(1000), 4, { criarLink });
    expect(sem!.cartao).toBeUndefined();
  });
});
