import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { d, totalizarOrcamento } from '@sistema/motor-calculo';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { montarProposta } from '../src/orcamentos/proposta.js';

/** Condição de pagamento da proposta (Gabriel, 01/12/2026). */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string;
let cliente: string;

const cortina = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' },
  forro: { sku: 'TEC-002', fator: '2.0' },
  skus: { trilho: 'TRI-002' },
};
const persiana = {
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MOTORIZADO', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL', possuiBando: true,
};
const req = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const documento = (extra: Record<string, unknown> = {}) => ({
  clienteId: cliente, titulo: 'Casa',
  itens: [
    { id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] },
    { id: randomUUID(), ambiente: 'Quarto', tipo: 'PERSIANA', entrada: persiana, ajustes: [] },
  ],
  ...extra,
});
const brl = (v: string) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

beforeAll(async () => {
  pool = await bancoLimpo();
  await pool.query("UPDATE parametros_sistema SET valor = 1 WHERE chave = 'DESCONTO_PIX_AUTOMATICO'");
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  // Sem limite de desconto: o teto é só a margem saudável (o limite do vendedor tem teste próprio).
  await pool.query('UPDATE usuarios SET desconto_max_pct = NULL');
  ana = await entrar(app, 'ana@loja.com');
  cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Ananda Teste', telefoneWhatsapp: '41 99957-8704' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('desconto automático do PIX', () => {
  let id: string;
  let o: { totais: Record<string, string>; teto: Record<string, unknown> };

  it('aplica sozinho o máximo que mantém a margem saudável (45%), sem o vendedor digitar', async () => {
    id = randomUUID();
    const r = await req(admin, 'PUT', `/api/orcamentos/${id}`, documento());
    expect(r.statusCode, r.body).toBe(200);
    o = (await req(admin, 'GET', `/api/orcamentos/${id}`)).json().orcamento;
    const t = o.totais;
    expect(t.subtotal).toBe('4762.00');
    expect(Number(t.descontoPix)).toBeGreaterThan(0);
    expect(t.descontoValor).toBe(t.descontoPix); // forma "a combinar" = preço do PIX
    expect(t.totalPix).toBe(d(t.valorCheio!).minus(t.descontoPix!).toFixed(2));
    expect(t.total).toBe(t.totalPix);
    // Nunca derruba a margem abaixo do saudável.
    expect(Number(t.margemLiquidaPct)).toBeGreaterThanOrEqual(45);
    expect(t.semaforo).toBe('VERDE');
    // R$ 1 a mais de desconto já sairia do verde: é o máximo.
    const mais = totalizarOrcamento([{ vendaTotal: t.subtotal!, custoTotal: t.custoTotal! }], { descontoTipo: 'VALOR', descontoValor: d(t.descontoPix!).plus(1).toFixed(2) });
    expect(mais.margemLiquidaPct.lt(45)).toBe(true);
  });

  it('vendedor não vê custo nem a margem, mas vê o desconto aplicado; não precisa de senha', async () => {
    const n = randomUUID();
    await req(ana, 'PUT', `/api/orcamentos/${n}`, documento());
    const v = (await req(ana, 'GET', `/api/orcamentos/${n}`)).json().orcamento;
    expect(v.totais.margemLiquidaPct).toBeUndefined();
    expect(v.totais.custoTotal).toBeUndefined();
    expect(v.totais.descontoPix).toBe(o.totais.descontoPix);
    expect(v.liberacao.exige).toBe(false);
  });

  it('PDF: TOTAL em destaque = à vista no PIX; mostra o desconto; débito e crédito até 3x pelo valor cheio; 12x com a taxa repassada', async () => {
    const p = (await montarProposta(app.db, id, false))!;
    const t = o.totais;
    expect(p.total).toBe(brl(t.totalPix!));
    expect(p.subtotal).toBe('R$ 4.762,00');
    expect(p.desconto).toBe(`- ${brl(t.descontoPix!)}`);
    // 12x: 4762 / (1 - 12,40%) = 5436,07; 12x de 453,01 (parcela para cima)
    expect(p.condicoesPagamento).toBe(
      `À vista no PIX: ${brl(t.totalPix!)} (desconto de ${brl(t.descontoPix!)}). Cartão de débito à vista: R$ 4.762,00. `
      + 'Cartão de crédito em até 3x sem juros: R$ 4.762,00 (3x de R$ 1.587,34). Ou no cartão de crédito em até 12x de R$ 453,01',
    );
    expect(JSON.stringify({ ...p, loja: { ...p.loja, logo: null } })).not.toMatch(/taxa|margem|12,40/i);
  });

  it('forma escolhida no cartão: o PDF continua com o TOTAL do PIX e oferece o PIX com desconto', async () => {
    const id2 = randomUUID();
    await req(admin, 'PUT', `/api/orcamentos/${id2}`, documento({ condicoes: { formaPagamento: 'CREDITO_PARCELADO', parcelas: 12 } }));
    const t2 = (await req(admin, 'GET', `/api/orcamentos/${id2}`)).json().orcamento.totais;
    expect(t2.total).toBe('4762.00'); // no cartão o cliente paga o cheio (a taxa da 12x vai embutida na parcela)
    const p = (await montarProposta(app.db, id2, false))!;
    expect(p.total).toBe(brl(t2.totalPix));
    expect(p.condicoesPagamento).toBe(`Cartão de crédito parcelado em 12x de R$ 453,01. Ou à vista no PIX: ${brl(t2.totalPix)} (desconto de ${brl(t2.descontoPix)})`);
  });

  it('desconto digitado maior que o automático vale (com a senha); menor fica o automático', async () => {
    const id3 = randomUUID();
    await req(admin, 'PUT', `/api/orcamentos/${id3}`, documento({ condicoes: { descontoTipo: 'VALOR', descontoValor: '10' } }));
    const a = (await req(admin, 'GET', `/api/orcamentos/${id3}`)).json().orcamento.totais;
    expect(a.descontoPix).toBe(o.totais.descontoPix);
    const id4 = randomUUID();
    await req(admin, 'PUT', `/api/orcamentos/${id4}`, documento({ condicoes: { descontoTipo: 'VALOR', descontoValor: '2000' } }));
    const b = (await req(admin, 'GET', `/api/orcamentos/${id4}`)).json().orcamento;
    expect(b.totais.descontoPix).toBe('2000.00');
    expect(b.liberacao.exige).toBe(true);
  });

  it('aprovado no PIX o pedido leva o desconto; no cartão, o valor cheio', async () => {
    const enviado = async () => {
      const n = randomUUID();
      await req(ana, 'PUT', `/api/orcamentos/${n}`, documento());
      expect((await req(ana, 'POST', `/api/orcamentos/${n}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
      return n;
    };
    const x = await enviado();
    const px = (await req(ana, 'POST', `/api/orcamentos/${x}/aprovar`, { formaPagamento: 'PIX' })).json().pedido;
    expect(px.valorTotal).toBe(o.totais.totalPix);
    // Outro cliente para o segundo pedido (um projeto = um pedido).
    cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Outro Cliente', telefoneWhatsapp: '41 98888-0000' })).json().cliente.id;
    const y = await enviado();
    const py = (await req(ana, 'POST', `/api/orcamentos/${y}/aprovar`, { formaPagamento: 'DEBITO' })).json().pedido;
    expect(py.valorTotal).toBe('4762.00');
  });
  it('respeita o desconto máximo do vendedor (10%)', async () => {
    await pool.query("UPDATE usuarios SET desconto_max_pct = 10 WHERE email = 'admin@loja.com'");
    cliente = (await req(admin, 'POST', '/api/clientes', { nomeCompleto: 'Cliente Limite', telefoneWhatsapp: '41 97777-0000' })).json().cliente.id ?? cliente;
    const n = randomUUID();
    await req(admin, 'PUT', `/api/orcamentos/${n}`, documento());
    const t = (await req(admin, 'GET', `/api/orcamentos/${n}`)).json().orcamento.totais;
    expect([t.descontoPix, t.totalPix]).toEqual(['476.20', '4285.80']);
  });

});
