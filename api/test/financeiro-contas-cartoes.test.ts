import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';

/** Financeiro etapa 1: cartões como conta, lançamento completo (forma, conta, observação, anexo), baixa com valor pago e isolamento. */
let pool: pg.Pool;
let app: FastifyInstance;
let adminA: string, adminB: string;
let lojaB: string;
let plano: number;
const hoje = new Date().toISOString().slice(0, 10);
const PDF = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 teste de anexo do boleto').toString('base64');
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  app = await appTeste();
  adminA = await entrar(app, 'admin@loja.com');
  lojaB = (await chamar(adminA, 'POST', '/api/empresas', { nome: 'Empresa B' })).json().id;
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
  plano = (await pool.query("SELECT id FROM plano_contas WHERE loja_id = $1 AND codigo = '4.02'", [LOJA])).rows[0].id;
});
afterAll(async () => { await app.close(); await pool.end(); });

async function conta(cookie: string, corpo: object) {
  const r = await chamar(cookie, 'POST', '/api/financeiro/contas', corpo);
  expect(r.statusCode, r.body).toBe(201);
}
const config = async (cookie: string) => (await chamar(cookie, 'GET', '/api/financeiro/config')).json().contas as { id: string; nome: string; tipo: string; saldo: string; diaFechamento: number | null; diaVencimento: number | null; limite: string | null }[];

describe('contas e cartões', () => {
  it('cadastra cartão com fechamento, vencimento e limite; cartão não soma no caixa e banco', async () => {
    await conta(adminA, { nome: 'Nubank', tipo: 'CARTAO_CREDITO', saldoInicial: '999', diaFechamento: 9, diaVencimento: 16, limite: '5.000,00' });
    const c = (await config(adminA)).find((x) => x.nome === 'Nubank')!;
    expect(c).toMatchObject({ tipo: 'CARTAO_CREDITO', diaFechamento: 9, diaVencimento: 16, limite: '5000.00', saldo: '0.00' });
    const resumo = (await chamar(adminA, 'GET', '/api/financeiro/resumo')).json();
    expect(resumo.saldo).toBe('0.00');
    expect(resumo.contas.some((x: { nome: string }) => x.nome === 'Nubank')).toBe(true);
  });
  it('dia inválido é recusado', async () => {
    const r = await chamar(adminA, 'POST', '/api/financeiro/contas', { nome: 'Ruim', tipo: 'CARTAO_CREDITO', saldoInicial: '0', diaFechamento: 40 });
    expect(r.statusCode).toBe(400);
  });
  it('empresa B não vê o cartão da A', async () => {
    expect((await config(adminB)).some((x) => x.nome === 'Nubank')).toBe(false);
    await conta(adminB, { nome: 'Mercado Pago', tipo: 'CARTAO_CREDITO', saldoInicial: '0', diaVencimento: 14 });
    expect((await config(adminA)).some((x) => x.nome === 'Mercado Pago')).toBe(false);
  });
});

describe('lançamento completo e baixa', () => {
  let id: string, cartaoA: string;
  it('cria com forma, conta/cartão, observação; recusa conta de outra empresa', async () => {
    cartaoA = (await config(adminA)).find((x) => x.nome === 'Nubank')!.id;
    const cartaoB = (await config(adminB)).find((x) => x.nome === 'Mercado Pago')!.id;
    const ruim = await chamar(adminA, 'POST', '/api/financeiro/lancamentos', { tipo: 'DESPESA', descricao: 'Copel', planoContaId: plano, valor: '200', vencimento: hoje, contaFinanceiraId: cartaoB });
    expect(ruim.statusCode).toBe(400);
    const r = await chamar(adminA, 'POST', '/api/financeiro/lancamentos', {
      tipo: 'DESPESA', descricao: 'Copel', planoContaId: plano, valor: '200,00', vencimento: hoje,
      forma: 'BOLETO', contaFinanceiraId: cartaoA, observacoes: 'conta de luz',
    });
    expect(r.statusCode, r.body).toBe(201);
    id = r.json().id;
    const l = (await chamar(adminA, 'GET', '/api/financeiro/lancamentos?tipo=DESPESA')).json().lancamentos.find((x: { id: string }) => x.id === id);
    expect(l).toMatchObject({ forma: 'BOLETO', contaFinanceiraId: cartaoA, observacoes: 'conta de luz', anexos: 0, valorOriginal: null });
  });
  it('anexo: envia, lista, baixa o arquivo, e a empresa B não acessa', async () => {
    const up = await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${id}/anexos`, { nome: 'boleto.pdf', dataUrl: PDF });
    expect(up.statusCode, up.body).toBe(201);
    const lista = (await chamar(adminA, 'GET', `/api/financeiro/lancamentos/${id}/anexos`)).json().anexos;
    expect(lista).toHaveLength(1);
    const baixar = await chamar(adminA, 'GET', `/api/financeiro/anexos/${lista[0].id}`);
    expect(baixar.statusCode).toBe(200);
    expect(baixar.headers['content-type']).toContain('application/pdf');
    expect(baixar.rawPayload.toString()).toContain('%PDF');
    expect((await chamar(adminB, 'GET', `/api/financeiro/anexos/${lista[0].id}`)).statusCode).toBe(404);
    expect((await chamar(adminB, 'DELETE', `/api/financeiro/anexos/${lista[0].id}`)).statusCode).toBe(404);
    expect((await chamar(adminB, 'POST', `/api/financeiro/lancamentos/${id}/anexos`, { nome: 'x.pdf', dataUrl: PDF })).statusCode).toBe(404);
    expect((await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${id}/anexos`, { nome: 'x.exe', dataUrl: 'data:application/x-msdownload;base64,AAAA' })).statusCode).toBe(400);
  });
  it('baixa com juros: valor pago vira o valor do lançamento e o original fica guardado; desfazer restaura', async () => {
    const b = await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${id}/liquidar`, { data: hoje, valor: '215,50', forma: 'PIX' });
    expect(b.statusCode, b.body).toBe(200);
    const achar = async () => (await chamar(adminA, 'GET', '/api/financeiro/lancamentos?tipo=DESPESA&situacao=TODOS')).json().lancamentos.find((x: { id: string }) => x.id === id);
    expect(await achar()).toMatchObject({ status: 'LIQUIDADO', valor: '215.50', liquido: '215.50', valorOriginal: '200.00', forma: 'PIX', contaFinanceiraId: cartaoA });
    // saiu do cartão: o cartão mostra o usado (saldo negativo) e o caixa e banco não muda
    const resumo = (await chamar(adminA, 'GET', '/api/financeiro/resumo')).json();
    expect(resumo.contas.find((x: { nome: string }) => x.nome === 'Nubank').saldo).toBe('-215.50');
    expect(resumo.saldo).toBe('0.00');
    expect((await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${id}/desfazer`, {})).statusCode).toBe(200);
    expect(await achar()).toMatchObject({ status: 'PREVISTO', valor: '200.00', liquido: '200.00', valorOriginal: null });
  });
  it('baixa sem alterar o valor não grava valor original; valor zero é recusado', async () => {
    const r = await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${id}/liquidar`, { data: hoje, valor: '0' });
    expect(r.statusCode).toBe(400);
    expect((await chamar(adminA, 'POST', `/api/financeiro/lancamentos/${id}/liquidar`, { data: hoje, valor: '200' })).statusCode).toBe(200);
    const l = (await chamar(adminA, 'GET', '/api/financeiro/lancamentos?tipo=DESPESA&situacao=PAGO')).json().lancamentos.find((x: { id: string }) => x.id === id);
    expect(l.valorOriginal).toBeNull();
  });
  it('lançamentos de A não aparecem em B', async () => {
    const l = (await chamar(adminB, 'GET', '/api/financeiro/lancamentos?situacao=TODOS')).json().lancamentos;
    expect(l.some((x: { id: string }) => x.id === id)).toBe(false);
    const put = await chamar(adminB, 'PUT', `/api/financeiro/lancamentos/${id}`, { observacoes: 'invasão' });
    expect(put.statusCode).toBe(404);
  });
});
