import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';

/** Financeiro etapa 2: contas fixas (valor variável, ajuste de um mês, pausar/encerrar, categoria 5.06) e isolamento por empresa. */
let pool: pg.Pool;
let app: FastifyInstance;
let adminA: string, adminB: string;
let lojaB: string;
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const planoId = async (loja: string, codigo: string) => (await pool.query('SELECT id FROM plano_contas WHERE loja_id = $1 AND codigo = $2', [loja, codigo])).rows[0]?.id as number;
type Fixa = { id: number; descricao: string; variavel: boolean; ativo: boolean; pagos: number };
type Mes = { id: string; fixaId: number; mes: string; valor: string; status: string; estimado: boolean; editado: boolean };
const listar = async (cookie: string) => (await chamar(cookie, 'GET', '/api/financeiro/contas-fixas')).json() as { fixas: Fixa[]; meses: Mes[] };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  app = await appTeste();
  adminA = await entrar(app, 'admin@loja.com');
  lojaB = (await chamar(adminA, 'POST', '/api/empresas', { nome: 'Empresa B' })).json().id;
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('contas fixas', () => {
  let copel: number;
  it('categorias 5.06 e 5.07 existem em cada empresa, no grupo de despesa fixa', async () => {
    for (const loja of [LOJA, lojaB]) {
      for (const cod of ['5.06', '5.07']) {
        const r = await pool.query("SELECT grupo_dre FROM plano_contas WHERE loja_id = $1 AND codigo = $2", [loja, cod]);
        expect(r.rows[0]?.grupo_dre).toBe('DESPESA_FIXA');
      }
    }
  });
  it('cadastra a Copel como variável e gera os meses em A pagar, marcados "a confirmar"', async () => {
    const r = await chamar(adminA, 'POST', '/api/financeiro/contas-fixas', { descricao: 'Copel', planoContaId: await planoId(LOJA, '5.01'), valor: '250,00', variavel: true, dia: 12 });
    expect(r.statusCode, r.body).toBe(201);
    const l = await listar(adminA);
    const f = l.fixas.find((x) => x.descricao === 'Copel')!;
    copel = f.id;
    const meses = l.meses.filter((m) => m.fixaId === copel);
    expect(meses.length).toBeGreaterThanOrEqual(4);
    expect(meses.every((m) => m.estimado && m.valor === '250.00')).toBe(true);
  });
  it('ajusta o valor de um mês sem mexer nos outros e sem quebrar a série', async () => {
    const meses = (await listar(adminA)).meses.filter((m) => m.fixaId === copel);
    const alvo = meses[1]!;
    const r = await chamar(adminA, 'PUT', `/api/financeiro/contas-fixas/${copel}/mes/${alvo.mes}`, { valor: '311,47' });
    expect(r.statusCode, r.body).toBe(200);
    // mudar a conta fixa depois não derruba o mês ajustado
    await chamar(adminA, 'PUT', `/api/financeiro/contas-fixas/${copel}`, { descricao: 'Copel', planoContaId: await planoId(LOJA, '5.01'), valor: '270,00', variavel: true, dia: 12 });
    const depois = (await listar(adminA)).meses.filter((m) => m.fixaId === copel);
    expect(depois.find((m) => m.mes === alvo.mes)).toMatchObject({ valor: '311.47', estimado: false, editado: true });
    expect(depois.filter((m) => m.mes !== alvo.mes).every((m) => m.valor === '270.00' && m.estimado)).toBe(true);
  });
  it('pausar tira só os meses futuros em aberto; mês pago e atual ficam no histórico', async () => {
    const meses = (await listar(adminA)).meses.filter((m) => m.fixaId === copel);
    const atual = meses[0]!;
    await pool.query("UPDATE lancamentos_financeiros SET status = 'LIQUIDADO', data_liquidacao = CURRENT_DATE WHERE despesa_recorrente_id = $1 AND mes_referencia = $2::date", [copel, `${atual.mes}-01`]);
    const r = await chamar(adminA, 'PUT', `/api/financeiro/contas-fixas/${copel}`, { descricao: 'Copel', planoContaId: await planoId(LOJA, '5.01'), valor: '270,00', variavel: true, dia: 12, ativo: false });
    expect(r.statusCode, r.body).toBe(200);
    const l = await listar(adminA);
    const restantes = l.meses.filter((m) => m.fixaId === copel);
    expect(restantes.some((m) => m.mes === atual.mes && m.status === 'LIQUIDADO')).toBe(true);
    expect(restantes.filter((m) => m.status === 'PREVISTO' && m.mes > atual.mes)).toHaveLength(0);
    expect(l.fixas.find((x) => x.id === copel)).toMatchObject({ ativo: false, pagos: 1 });
  });
  it('fim da conta fixa limita os meses gerados; financiamento usa 5.06', async () => {
    const hoje = new Date();
    const fim = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() + 1, 28)).toISOString().slice(0, 10);
    const r = await chamar(adminA, 'POST', '/api/financeiro/contas-fixas', { descricao: 'Financiamento carro', planoContaId: await planoId(LOJA, '5.06'), valor: '1.200,00', dia: 5, fim });
    expect(r.statusCode, r.body).toBe(201);
    const l = await listar(adminA);
    const f = l.fixas.find((x) => x.descricao === 'Financiamento carro')!;
    expect(l.meses.filter((m) => m.fixaId === f.id).length).toBeLessThanOrEqual(2);
  });
  it('categoria de receita é recusada; valor zero também', async () => {
    const rec = (await pool.query("SELECT id FROM plano_contas WHERE loja_id = $1 AND grupo_dre = 'RECEITA' LIMIT 1", [LOJA])).rows[0].id;
    expect((await chamar(adminA, 'POST', '/api/financeiro/contas-fixas', { descricao: 'Errada', planoContaId: rec, valor: '10', dia: 5 })).statusCode).toBe(400);
    expect((await chamar(adminA, 'POST', '/api/financeiro/contas-fixas', { descricao: 'Zero', planoContaId: await planoId(LOJA, '5.01'), valor: '0', dia: 5 })).statusCode).toBe(400);
  });
});

describe('isolamento entre empresas', () => {
  it('conta fixa da A não aparece nem gera lançamento na B, e a B não mexe na da A', async () => {
    const a = await listar(adminA);
    const idA = a.fixas.find((x) => x.descricao === 'Financiamento carro')!.id;
    const b = await listar(adminB);
    expect(b.fixas.some((x) => x.descricao === 'Financiamento carro' || x.descricao === 'Copel')).toBe(false);
    expect(b.meses.some((m) => m.fixaId === idA)).toBe(false);
    const planoB = await planoId(lojaB, '5.01');
    const put = await chamar(adminB, 'PUT', `/api/financeiro/contas-fixas/${idA}`, { descricao: 'Invadida', planoContaId: planoB, valor: '1', dia: 1 });
    expect(put.statusCode).toBe(404);
    const mes = a.meses.find((m) => m.fixaId === idA)!;
    expect((await chamar(adminB, 'PUT', `/api/financeiro/contas-fixas/${idA}/mes/${mes.mes}`, { valor: '1' })).statusCode).toBe(404);
    const dre = await pool.query("SELECT COUNT(*)::int n FROM lancamentos_financeiros WHERE loja_id = $1 AND despesa_recorrente_id = $2", [lojaB, idA]);
    expect(dre.rows[0].n).toBe(0);
  });
  it('conta/categoria da outra empresa é recusada', async () => {
    const r = await chamar(adminB, 'POST', '/api/financeiro/contas-fixas', { descricao: 'X', planoContaId: await planoId(LOJA, '5.01'), valor: '10', dia: 5 });
    expect(r.statusCode).toBe(400);
  });
});
