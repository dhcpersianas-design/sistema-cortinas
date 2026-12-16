import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string;
let vend: string;
const URL = '/api/servicos-terceirizados';
const base = { dataServico: '2026-12-10', cliente: 'Maria', endereco: 'Rua A', numero: '10', produto: 'Rolo', quantidade: 2, totalReceber: 150.5 };
type Lista = { servicos: { id: string; dataServico: string }[]; total: string; pecas: number };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN', podeVerCustos: true });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  vend = await entrar(app, 'vendedor@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

const req = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie }, payload: payload as object });
const listar = async (de: string, ate: string) => (await req(admin, 'GET', `${URL}?de=${de}&ate=${ate}`)).json() as Lista;

describe('serviços terceirizados', () => {
  it('exige login e recusa vendedor', async () => {
    expect((await app.inject({ method: 'GET', url: `${URL}?de=2026-12-01&ate=2026-12-31` })).statusCode).toBe(401);
    expect((await req(vend, 'GET', `${URL}?de=2026-12-01&ate=2026-12-31`)).statusCode).toBe(403);
    expect((await req(vend, 'POST', URL, base)).statusCode).toBe(403);
  });

  it('valida campos', async () => {
    expect((await req(admin, 'POST', URL, { ...base, cliente: ' ' })).statusCode).toBe(400);
    expect((await req(admin, 'POST', URL, { ...base, quantidade: 0 })).statusCode).toBe(400);
    expect((await req(admin, 'POST', URL, { ...base, totalReceber: -1 })).statusCode).toBe(400);
    expect((await req(admin, 'GET', `${URL}?de=2026-12-31&ate=2026-12-01`)).statusCode).toBe(400);
  });

  it('cadastra, filtra por período (inclusive nas pontas) e soma', async () => {
    await req(admin, 'POST', URL, { ...base, dataServico: '2026-12-01' });
    await req(admin, 'POST', URL, { ...base, dataServico: '2026-12-15', totalReceber: 99.5, quantidade: 3 });
    await req(admin, 'POST', URL, { ...base, dataServico: '2027-01-02', totalReceber: 1000 });
    const r = await listar('2026-12-01', '2026-12-15');
    expect(r.servicos.map((s) => s.dataServico)).toEqual(['2026-12-01', '2026-12-15']);
    expect(r.total).toBe('250.00');
    expect(r.pecas).toBe(5);
    expect((await listar('2026-12-02', '2026-12-14')).total).toBe('0');
  });

  it('numera o pedido automaticamente (0001, 0002...) sem repetir, mesmo em paralelo', async () => {
    const ped = async () => (await listar('2026-12-01', '2027-01-31')).servicos.map((s) => (s as unknown as { pedido: string }).pedido);
    expect(await ped()).toEqual(['0001', '0002', '0003']);
    await Promise.all([1, 2, 3, 4].map(() => req(admin, 'POST', URL, { ...base, dataServico: '2026-12-20' })));
    const todos = await ped();
    expect(new Set(todos).size).toBe(7);
    expect(todos).toContain('0007');
  });

  it('edita e exclui', async () => {
    const id = (await listar('2026-12-01', '2026-12-01')).servicos[0]!.id;
    expect((await req(admin, 'PUT', `${URL}/${id}`, { ...base, dataServico: '2026-12-01', totalReceber: 200 })).statusCode).toBe(200);
    expect((await listar('2026-12-01', '2026-12-01')).total).toBe('200.00');
    expect((await req(admin, 'DELETE', `${URL}/${id}`)).statusCode).toBe(200);
    expect((await req(admin, 'DELETE', `${URL}/${id}`)).statusCode).toBe(404);
  });

  it('relatório A receber em PDF/XLSX com colunas escolhidas', async () => {
    await req(admin, 'POST', URL, base);
    const q = `${URL}/relatorio?de=2026-12-01&ate=2026-12-31`;
    const pdf = await req(admin, 'GET', q);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((await req(admin, 'GET', `${q}&formato=xlsx&colunas=cliente,total`)).statusCode).toBe(200);
    expect((await req(admin, 'GET', `${q}&colunas=xyz`)).statusCode).toBe(400);
    expect((await req(vend, 'GET', q)).statusCode).toBe(403);
  });

  it('soma serviços adicionais (taxa de retorno etc.) ao total e valida', async () => {
    const extras = [{ descricao: 'Taxa de retorno', quantidade: 1, valor: 40 }, { descricao: 'Rolo', quantidade: 2, valor: 100.25 }];
    const r = await req(admin, 'POST', URL, { ...base, dataServico: '2026-11-05', totalReceber: 110, extras });
    expect(r.statusCode).toBe(201);
    const s = r.json().servico as { id: string; totalReceber: string; extras: unknown[] };
    expect(s.totalReceber).toBe('250.25');
    expect(s.extras).toHaveLength(2);
    expect((await listar('2026-11-01', '2026-11-30')).total).toBe('250.25');
    const u = await req(admin, 'PUT', `${URL}/${s.id}`, { ...base, dataServico: '2026-11-05', totalReceber: 110, extras: [extras[0]] });
    expect(u.json().servico.totalReceber).toBe('150.00');
    expect((await req(admin, 'POST', URL, { ...base, extras: [{ descricao: ' ', quantidade: 1, valor: 1 }] })).statusCode).toBe(400);
    expect((await req(admin, 'POST', URL, { ...base, extras: [{ descricao: 'x', quantidade: 1, valor: -1 }] })).statusCode).toBe(400);
  });
});

describe('baixa de serviços terceirizados (vira receita no Financeiro)', () => {
  const lancs = async () => (await pool.query("SELECT valor_bruto::text AS v, status, data_liquidacao::text AS liq, data_competencia::text AS comp, plano_conta_id FROM lancamentos_financeiros WHERE origem = 'TERCEIRIZADO'")).rows;
  const criar = async (total: number, dataServico = '2026-10-15') =>
    (await req(admin, 'POST', URL, { ...base, dataServico, totalReceber: total })).json().servico.id as string;

  it('baixa em lote gera 1 receita por serviço na data do recebimento, sem duplicar', async () => {
    await pool.query("DELETE FROM servicos_terceirizados; DELETE FROM lancamentos_financeiros WHERE origem = 'TERCEIRIZADO'");
    const a = await criar(1000); const b = await criar(530);
    const r = await req(admin, 'POST', `${URL}/baixa`, { ids: [a, b], dataRecebimento: '2026-12-16' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ baixados: 2, total: '1530.00' });
    const l = await lancs();
    expect(l).toHaveLength(2);
    expect(l.every((x) => x.status === 'LIQUIDADO' && x.liq === '2026-12-16' && x.comp === '2026-12-16')).toBe(true);
    // baixar de novo não duplica
    expect((await req(admin, 'POST', `${URL}/baixa`, { ids: [a, b], dataRecebimento: '2026-12-16' })).statusCode).toBe(409);
    expect(await lancs()).toHaveLength(2);
    // filtros por status e período (Recebidos usa a data do recebimento)
    const rec = (await req(admin, 'GET', `${URL}?de=2026-12-01&ate=2026-12-31&status=RECEBIDO`)).json() as Lista & { servicos: { baixadoPor: string; dataRecebimento: string }[] };
    expect(rec.total).toBe('1530.00');
    expect(rec.servicos[0]!.dataRecebimento).toBe('2026-12-16');
    expect(rec.servicos[0]!.baixadoPor).toBeTruthy();
    expect((await req(admin, 'GET', `${URL}?de=2026-10-01&ate=2026-10-31&status=A_RECEBER`)).json().total).toBe('0');
    expect((await req(admin, 'GET', `${URL}?de=2026-10-01&ate=2026-10-31&status=TODOS`)).json().total).toBe('1530.00');
    expect((await req(admin, 'GET', `${URL}/relatorio?de=2026-12-01&ate=2026-12-31&status=RECEBIDO`)).statusCode).toBe(200);
  });

  it('serviço baixado não edita nem exclui; estorno devolve para A receber e apaga a receita', async () => {
    await pool.query("DELETE FROM servicos_terceirizados; DELETE FROM lancamentos_financeiros WHERE origem = 'TERCEIRIZADO'");
    const a = await criar(200);
    await req(admin, 'POST', `${URL}/baixa`, { ids: [a], dataRecebimento: '2026-12-10' });
    expect((await req(admin, 'PUT', `${URL}/${a}`, { ...base, totalReceber: 999 })).statusCode).toBe(409);
    expect((await req(admin, 'DELETE', `${URL}/${a}`)).statusCode).toBe(409);
    expect((await req(admin, 'POST', `${URL}/${a}/estornar`)).statusCode).toBe(200);
    expect(await lancs()).toHaveLength(0);
    expect((await req(admin, 'POST', `${URL}/${a}/estornar`)).statusCode).toBe(409);
    expect((await req(admin, 'PUT', `${URL}/${a}`, { ...base, totalReceber: 250 })).statusCode).toBe(200);
    expect((await req(admin, 'POST', `${URL}/baixa`, { ids: [a], dataRecebimento: '2026-12-11' })).statusCode).toBe(200);
    expect(await lancs()).toHaveLength(1);
  });

  it('receita aparece no DRE por caixa e exige permissão', async () => {
    expect((await req(vend, 'POST', `${URL}/baixa`, { ids: [], dataRecebimento: '2026-12-11' })).statusCode).toBe(403);
    expect((await req(admin, 'POST', `${URL}/baixa`, { ids: [], dataRecebimento: '2026-12-11' })).statusCode).toBe(400);
    const dre = await req(admin, 'GET', '/api/relatorios/dre?de=2026-12-01&ate=2026-12-31&regime=caixa');
    expect(dre.statusCode).toBe(200);
    expect(JSON.stringify(dre.json())).toContain('1.05 Serviços Terceirizados');
    expect(dre.json().relatorio.resumo[0].valor).toBe('250.00');
  });
});
