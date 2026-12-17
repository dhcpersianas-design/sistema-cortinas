import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/** API da Gabrielly, item 5: relatório mensal de terceirizados e edição de extras / taxa de retorno. */
let pool: pg.Pool;
let app: FastifyInstance;
let token: string, outroToken: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
type M = 'GET' | 'POST' | 'PATCH';
const api = (tk: string, method: M, url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...HTTPS, authorization: `Bearer ${tk}` }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object) => api(token, m, url, p);
const base = { numero: '10', produto: 'Persiana', quantidade: 2, totalReceber: 100 };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'outra@loja.com', perfil: 'VENDEDOR' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  const admin = await entrar(app, 'presidente@loja.com');
  const gerar = async (email: string) => (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: admin }, payload: {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste',
  } })).json().token as string;
  token = await gerar('gabrielly@loja.com');
  outroToken = await gerar('outra@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: relatório mensal de terceirizados', () => {
  it('serviços por empresa, peças, total, recebidos e pendências; extras e taxa de retorno editáveis', async () => {
    const mk = async (corpo: object) => (await g('POST', '/api/v1/terceirizados', { ...base, dataServico: '2026-11-10', ...corpo })).json().servico.id as string;
    const a1 = await mk({ cliente: 'Empresa Alfa', endereco: 'Rua A', pedido: undefined, horaInicio: '09:00', duracaoHoras: 1 });
    const a2 = await mk({ cliente: 'Empresa Alfa', endereco: 'Rua B', dataServico: '2026-11-12', horaInicio: '14:00', duracaoHoras: 1, quantidade: 3, totalReceber: 200 });
    await mk({ cliente: 'Empresa Beta', endereco: '-', dataServico: '2026-11-15' });
    const cancelado = await mk({ cliente: 'Empresa Beta', endereco: 'Rua C', dataServico: '2026-11-16', horaInicio: '10:00', duracaoHoras: 1 });
    await mk({ cliente: 'Empresa Alfa', endereco: 'Rua A', dataServico: '2026-12-01', horaInicio: '08:00', duracaoHoras: 1 }); // fora do mês
    expect((await g('POST', `/api/v1/terceirizados/${cancelado}/cancelar`, { motivo: 'Cliente desistiu' })).statusCode).toBe(200);
    await pool.query("UPDATE servicos_terceirizados SET status = 'RECEBIDO', data_recebimento = '2026-11-20' WHERE id = $1", [a1]);

    // Taxa de retorno e extras pelo PATCH: o total acompanha.
    const ed = await g('PATCH', `/api/v1/terceirizados/${a2}`, { extras: [{ descricao: 'Taxa de retorno', quantidade: 1, valor: 30 }] });
    expect(ed.statusCode, ed.body).toBe(200);
    expect(ed.json().servico).toMatchObject({ totalReceber: '230.00' });

    const r = await g('GET', '/api/v1/terceirizados/relatorio?mes=2026-11');
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j.periodo).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    expect(j.totais).toMatchObject({ servicos: 3, pecas: 7, totalReceber: '430.00', recebido: '100.00', aReceber: '330.00', servicosRecebidos: 1, servicosAReceber: 2, cancelados: 1 });
    expect(j.porEmpresa).toHaveLength(2);
    expect(j.porEmpresa[0]).toMatchObject({ empresa: 'Empresa Alfa', servicos: 2, pecas: 5, totalReceber: '330.00', recebido: '100.00', aReceber: '230.00' });
    expect(j.porEmpresa[1]).toMatchObject({ empresa: 'Empresa Beta', servicos: 1, totalReceber: '100.00', cancelados: 1 });
    expect(j.pendencias.semEndereco.total).toBe(1);
    expect(j.pendencias.semEndereco.servicos[0]).toMatchObject({ empresa: 'Empresa Beta', endereco: '-' });
    expect(j.pendencias.semHora.total).toBe(1);

    expect((await g('GET', '/api/v1/terceirizados/relatorio?mes=2026-11&empresa=alfa')).json().totais).toMatchObject({ servicos: 2 });
    expect((await g('GET', '/api/v1/terceirizados/relatorio?mes=2026-13')).statusCode).toBe(400);
    expect((await api(outroToken, 'GET', '/api/v1/terceirizados/relatorio')).statusCode).toBe(403);
    // Leitura: nada entra na auditoria.
    expect((await pool.query("SELECT count(*)::int AS n FROM auditoria_log WHERE acao ILIKE '%relat%'")).rows[0].n).toBe(0);
  });
});
