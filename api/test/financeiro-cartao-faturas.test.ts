import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { faturaDaCompra } from '../src/financeiro/cartao.js';

/** Financeiro etapa 3: compras no cartão, parcelas na fatura certa, fatura em A pagar sem duplicar despesa no DRE, isolamento por empresa. */
let pool: pg.Pool;
let app: FastifyInstance;
let adminA: string, adminB: string;
let lojaB: string;
let nubank: string, mercado: string, banco: string, cat: number;
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const planoId = async (loja: string, codigo: string) => (await pool.query('SELECT id FROM plano_contas WHERE loja_id = $1 AND codigo = $2', [loja, codigo])).rows[0]?.id as number;
type Fatura = { id: string; cartao: string; mes: string; fechamento: string | null; vencimento: string; total: string; situacao: string; lancamentoId: string; unica: boolean; itens: { valor: string; numero: number; totalParcelas: number; compraId: string | null }[] };
const faturas = async (cookie: string, q = '') => ((await chamar(cookie, 'GET', `/api/financeiro/faturas?${q}`)).json().faturas as Fatura[]);
const ano = new Date().getUTCFullYear() + 1; // sempre no futuro: nada vence nem fecha "hoje"
const DRE = `/api/relatorios/dre?de=${ano}-01-01&ate=${ano + 1}-12-31&regime=competencia`;
const despesaFixa = async (cookie: string, url = DRE) => {
  const r = (await chamar(cookie, 'GET', url)).json();
  return JSON.stringify(r);
};

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  app = await appTeste();
  adminA = await entrar(app, 'admin@loja.com');
  lojaB = (await chamar(adminA, 'POST', '/api/empresas', { nome: 'Empresa B' })).json().id;
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
  await chamar(adminA, 'POST', '/api/financeiro/contas', { nome: 'Nubank', tipo: 'CARTAO_CREDITO', saldoInicial: '0', diaFechamento: 9, diaVencimento: 16 });
  await chamar(adminA, 'POST', '/api/financeiro/contas', { nome: 'Mercado Pago', tipo: 'CARTAO_CREDITO', saldoInicial: '0', diaVencimento: 14 });
  await chamar(adminA, 'POST', '/api/financeiro/contas', { nome: 'Itaú', tipo: 'CONTA_CORRENTE', saldoInicial: '10000' });
  const contas = (await chamar(adminA, 'GET', '/api/financeiro/config')).json().contas as { id: string; nome: string }[];
  nubank = contas.find((c) => c.nome === 'Nubank')!.id;
  mercado = contas.find((c) => c.nome === 'Mercado Pago')!.id;
  banco = contas.find((c) => c.nome === 'Itaú')!.id;
  cat = await planoId(LOJA, '4.02');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('regra de fechamento', () => {
  const c = { diaFechamento: 9, diaVencimento: 16 };
  it('até o dia 9 entra na fatura do mês; depois do 9, na seguinte', () => {
    expect(faturaDaCompra(c, '2027-03-09')).toMatchObject({ fechamento: '2027-03-09', vencimento: '2027-03-16', referencia: '2027-03-01' });
    expect(faturaDaCompra(c, '2027-03-10')).toMatchObject({ fechamento: '2027-04-09', vencimento: '2027-04-16' });
    expect(faturaDaCompra(c, '2027-12-20')).toMatchObject({ fechamento: '2028-01-09', vencimento: '2028-01-16' });
  });
  it('vencimento antes do fechamento cai no mês seguinte ao fechamento', () => {
    expect(faturaDaCompra({ diaFechamento: 25, diaVencimento: 5 }, '2027-03-10')).toMatchObject({ fechamento: '2027-03-25', vencimento: '2027-04-05' });
  });
});

describe('compra parcelada', () => {
  it('Nubank depois do dia 9: 3 parcelas nas faturas certas, uma conta em A pagar por fatura', async () => {
    const r = await chamar(adminA, 'POST', '/api/financeiro/compras-cartao', { cartaoId: nubank, descricao: 'Notebook', planoContaId: cat, valor: '1.000,00', parcelas: 3, dataCompra: `${ano}-03-10` });
    expect(r.statusCode, r.body).toBe(201);
    const todas = (await faturas(adminA, `mes=${ano}-04`)).concat(await faturas(adminA, `mes=${ano}-05`), await faturas(adminA, `mes=${ano}-06`));
    expect(todas.map((f) => [f.mes, f.vencimento, f.total])).toEqual([[`${ano}-04`, `${ano}-04-16`, '333.34'], [`${ano}-05`, `${ano}-05-16`, '333.33'], [`${ano}-06`, `${ano}-06-16`, '333.33']]);
    expect((await faturas(adminA, `mes=${ano}-03`)).length).toBe(0);
    const ap = await pool.query("SELECT COUNT(*)::int n FROM lancamentos_financeiros WHERE loja_id = $1 AND origem = 'FATURA_CARTAO' AND status = 'PREVISTO'", [LOJA]);
    expect(ap.rows[0].n).toBe(3);
  });
  it('compra até o dia 9 entra na fatura do próprio mês e soma na mesma fatura', async () => {
    await chamar(adminA, 'POST', '/api/financeiro/compras-cartao', { cartaoId: nubank, descricao: 'Material', planoContaId: cat, valor: '100,00', parcelas: 1, dataCompra: `${ano}-04-09` });
    const f = (await faturas(adminA, `mes=${ano}-04`))[0]!;
    expect(f.total).toBe('433.34');
    expect(f.itens.length).toBe(2);
  });
  it('cartão sem fechamento não aceita compra detalhada, mas aceita fatura de valor único', async () => {
    const r = await chamar(adminA, 'POST', '/api/financeiro/compras-cartao', { cartaoId: mercado, descricao: 'Compra X', planoContaId: cat, valor: '10', parcelas: 1, dataCompra: `${ano}-03-10` });
    expect(r.statusCode).toBe(400);
    expect(r.json().erro).toMatch(/fechamento/);
    const u = await chamar(adminA, 'POST', '/api/financeiro/faturas/unica', { cartaoId: mercado, mes: `${ano}-04`, planoContaId: cat, valor: '800,00' });
    expect(u.statusCode, u.body).toBe(201);
    const f = (await faturas(adminA, `mes=${ano}-04`)).find((x) => x.cartao === 'Mercado Pago')!;
    expect(f).toMatchObject({ vencimento: `${ano}-04-14`, total: '800.00', unica: true });
    const dup = await chamar(adminA, 'POST', '/api/financeiro/faturas/unica', { cartaoId: mercado, mes: `${ano}-04`, planoContaId: cat, valor: '1' });
    expect(dup.statusCode).toBe(409);
  });
  it('saldo do Nubank mostra o usado; não entra no caixa e banco', async () => {
    const r = (await chamar(adminA, 'GET', '/api/financeiro/resumo')).json();
    expect(r.contas.find((c: { nome: string }) => c.nome === 'Nubank').saldo).toBe('-1100.00');
    expect(r.saldo).toBe('10000.00');
  });
});

describe('fatura em A pagar, fluxo e DRE', () => {
  it('o DRE soma as parcelas (não a fatura): 1.000 + 100 do Nubank + 800 do Mercado Pago', async () => {
    const txt = await despesaFixa(adminA);
    expect(txt).toContain('"valor":"-1900.00"'); // 4.02 = só as parcelas, sem dobrar com as faturas
    expect(txt).not.toContain('-3800.00');
    const [{ s }] = (await pool.query("SELECT SUM(valor_bruto)::text s FROM lancamentos_financeiros WHERE loja_id = $1 AND origem = 'FATURA_CARTAO'", [LOJA])).rows;
    expect(s).toBe('1900.00'); // as faturas somam o mesmo valor em A pagar
  });
  it('fluxo de caixa enxerga a fatura pelo total e vencimento', async () => {
    const r = await chamar(adminA, 'GET', `/api/relatorios/fluxo-caixa?de=${ano}-04-01&ate=${ano}-04-30`);
    const j = JSON.stringify(r.json());
    expect(j).toContain('"saidasPrevistas":"433.34"'); // dia 16: Nubank
    expect(j).toContain('"saidasPrevistas":"800.00"'); // dia 14: Mercado Pago
  });
  it('não cancela nem edita o valor da fatura em A pagar', async () => {
    const f = (await faturas(adminA, `mes=${ano}-05`))[0]!;
    expect((await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${f.lancamentoId}/cancelar`)).statusCode).toBe(409);
    expect((await chamar(adminA, 'PUT', `/api/financeiro/lancamentos/${f.lancamentoId}`, { valor: '1' })).statusCode).toBe(409);
  });
  it('pagar a fatura baixa o banco e não cria despesa nova no DRE (nem no regime de caixa)', async () => {
    const f = (await faturas(adminA, `mes=${ano}-04`)).find((x) => x.cartao === 'Nubank')!;
    const ruim = await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${f.lancamentoId}/liquidar`, { data: `${ano}-04-16`, contaFinanceiraId: mercado });
    expect(ruim.statusCode).toBe(400);
    const ok = await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${f.lancamentoId}/liquidar`, { data: `${ano}-04-16`, contaFinanceiraId: banco });
    expect(ok.statusCode, ok.body).toBe(200);
    const r = (await chamar(adminA, 'GET', '/api/financeiro/resumo')).json();
    expect(r.contas.find((c: { nome: string }) => c.nome === 'Itaú').saldo).toBe('9566.66');
    expect(r.contas.find((c: { nome: string }) => c.nome === 'Nubank').saldo).toBe('-666.66'); // sobraram maio e junho
    const caixa = await despesaFixa(adminA, `/api/relatorios/dre?de=${ano}-04-01&ate=${ano}-04-30&regime=caixa`);
    expect(caixa).toContain('433.34');
    expect(caixa).not.toContain('866.68');
  });
  it('fatura paga trava compras novas e apagar a compra; desfazer libera', async () => {
    const r = await chamar(adminA, 'POST', '/api/financeiro/compras-cartao', { cartaoId: nubank, descricao: 'Outra', planoContaId: cat, valor: '50', parcelas: 1, dataCompra: `${ano}-04-01` });
    expect(r.statusCode).toBe(409);
    const f = (await faturas(adminA, `mes=${ano}-04`)).find((x) => x.cartao === 'Nubank')!;
    const compra = f.itens.find((i) => i.totalParcelas === 3)!.compraId!;
    expect((await chamar(adminA, 'DELETE', `/api/financeiro/compras-cartao/${compra}`)).statusCode).toBe(409);
    expect((await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${f.lancamentoId}/desfazer`)).statusCode).toBe(200);
    expect((await chamar(adminA, 'DELETE', `/api/financeiro/compras-cartao/${compra}`)).statusCode).toBe(200);
    expect((await faturas(adminA, `mes=${ano}-05`)).filter((x) => x.cartao === 'Nubank').length).toBe(0);
    expect((await faturas(adminA, `mes=${ano}-04`)).find((x) => x.cartao === 'Nubank')!.total).toBe('100.00');
  });
  it('apaga fatura de valor único', async () => {
    const f = (await faturas(adminA, `mes=${ano}-04`)).find((x) => x.unica)!;
    expect((await chamar(adminA, 'DELETE', `/api/financeiro/faturas/${f.id}`)).statusCode).toBe(200);
    expect((await faturas(adminA, `mes=${ano}-04`)).some((x) => x.unica)).toBe(false);
  });
});

describe('isolamento por empresa', () => {
  it('a empresa B não vê faturas nem usa o cartão da A', async () => {
    expect((await faturas(adminB)).length).toBe(0);
    const r = await chamar(adminB, 'POST', '/api/financeiro/compras-cartao', { cartaoId: nubank, descricao: 'Invasão', planoContaId: await planoId(lojaB, '4.02'), valor: '10', parcelas: 1, dataCompra: `${ano}-04-01` });
    expect(r.statusCode).toBe(400);
    const f = (await faturas(adminA, `mes=${ano}-04`))[0]!;
    expect((await chamar(adminB, 'DELETE', `/api/financeiro/faturas/${f.id}`)).statusCode).toBe(404);
    expect((await chamar(adminB, 'GET', '/api/financeiro/resumo')).json().alertasCartao).toEqual([]);
  });
});
