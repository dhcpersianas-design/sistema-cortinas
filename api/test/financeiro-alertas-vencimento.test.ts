import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { gerarAlertasVencimento, contarAlertas } from '../src/financeiro/alertas.js';
import { hojeLoja } from '../src/pedidos/dias-uteis.js';

/** Alertas de vencimento (16/12/2026): D-2 e vencida uma vez só, some na baixa, isolado por empresa. Dados fictícios. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, lojaB: string, adminB: string;
const HOJE = hojeLoja();
const dia = (n: number) => new Date(Date.parse(HOJE) + n * 86_400_000).toISOString().slice(0, 10);
const chamar = (cookie: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

async function lancar(loja: string, descricao: string, venc: string, extra: { tipo?: string; status?: string } = {}) {
  const plano = (await pool.query('SELECT id FROM plano_contas WHERE loja_id = $1 ORDER BY id LIMIT 1', [loja])).rows[0].id;
  const r = await pool.query(
    `INSERT INTO lancamentos_financeiros (loja_id, tipo, plano_conta_id, descricao, valor_bruto, valor_liquido, data_competencia, data_vencimento, status, origem)
     VALUES ($1, $2, $3, $4, 350.5, 350.5, $5, $5, $6, 'MANUAL') RETURNING id`,
    [loja, extra.tipo ?? 'DESPESA', plano, descricao, venc, extra.status ?? 'PREVISTO']);
  return r.rows[0].id as string;
}
const mensagens = async (loja: string, conversa: string) =>
  (await pool.query("SELECT texto, etiqueta, autor_perfil, resolvida_em FROM chat_mensagens WHERE loja_id = $1 AND conversa = $2 AND etiqueta = 'FINANCEIRO' ORDER BY id", [loja, conversa])).rows as
    { texto: string; etiqueta: string; autor_perfil: string; resolvida_em: Date | null }[];

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  lojaB = (await chamar(admin, 'POST', '/api/empresas', { nome: 'Empresa B' })).json().id;
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('alertas de vencimento de contas a pagar', () => {
  let em2: string, em5: string, vencida: string, receita: string, paga: string;
  it('avisa só o que vence em até 2 dias (ou já venceu) e só despesa em aberto', async () => {
    em2 = await lancar(LOJA, 'Copel teste', dia(2));
    em5 = await lancar(LOJA, 'Internet distante', dia(5));
    vencida = await lancar(LOJA, 'Aluguel atrasado', dia(-1));
    receita = await lancar(LOJA, 'Receita qualquer', dia(1), { tipo: 'RECEITA' });
    paga = await lancar(LOJA, 'Conta já paga', dia(1), { status: 'LIQUIDADO' });
    await lancar(lojaB, 'Conta da empresa B', dia(2));
    expect(await gerarAlertasVencimento(app.db, HOJE)).toBe(3); // em2, vencida, B
    const fin = await mensagens(LOJA, 'financeiro');
    const ger = await mensagens(LOJA, 'geral');
    expect(fin.length).toBe(2);
    expect(ger.length).toBe(2);
    expect(fin.every((m) => m.autor_perfil === 'SISTEMA')).toBe(true);
    const copel = fin.find((m) => m.texto.includes('Copel teste'))!;
    expect(copel.texto).toMatch(/vence em 2 dias \(\d\d\/\d\d\/\d{4}\)/);
    expect(copel.texto).toMatch(/R\$\s350,50/);
    expect(fin.find((m) => m.texto.includes('Aluguel atrasado'))!.texto).toMatch(/VENCIDA/);
    expect(fin.some((m) => /Internet distante|Receita qualquer|Conta já paga/.test(m.texto))).toBe(false);
  });
  it('não repete o aviso nas rodadas seguintes', async () => {
    expect(await gerarAlertasVencimento(app.db, HOJE)).toBe(0);
    expect((await mensagens(LOJA, 'financeiro')).length).toBe(2);
  });
  it('quando a conta chega no vencimento sem baixa, ganha um (e só um) aviso de vencida', async () => {
    expect(await gerarAlertasVencimento(app.db, dia(3))).toBeGreaterThanOrEqual(1); // em2 já passou de dia(2); em5 chega a D-2
    const venc = (await mensagens(LOJA, 'financeiro')).filter((m) => m.texto.includes('Copel teste'));
    expect(venc.length).toBe(2); // D2 (rodada de hoje) + VENCIDA (dia(3) > dia(2))
    expect(venc[1]!.texto).toMatch(/VENCIDA/);
    expect(await gerarAlertasVencimento(app.db, dia(3))).toBe(0);
    const copel = (await mensagens(LOJA, 'financeiro')).filter((m) => m.texto.includes('Copel teste'));
    expect(copel.length).toBe(2); // D2 + VENCIDA, cada um uma vez
  });
  it('contador do menu: vencendo + vencidas, só da empresa, e some na baixa', async () => {
    const antes = await contarAlertas(app.db, LOJA, HOJE);
    expect(antes).toEqual({ vencidas: 1, vencendo: 1, total: 2 });
    const r = await chamar(admin, 'GET', '/api/financeiro/alertas/contagem');
    expect(r.statusCode).toBe(200);
    expect(r.json().total).toBe(2);
    expect((await chamar(adminB, 'GET', '/api/financeiro/alertas/contagem')).json().total).toBe(1);
    const baixa = await chamar(admin, 'POST', `/api/financeiro/lancamentos/${em2}/liquidar`, { data: HOJE });
    expect(baixa.statusCode, baixa.body).toBe(200);
    expect((await chamar(admin, 'GET', '/api/financeiro/alertas/contagem')).json().total).toBe(1);
  });
  it('a baixa marca as mensagens do alerta como resolvidas; as outras seguem abertas', async () => {
    const fin = await mensagens(LOJA, 'financeiro');
    expect(fin.filter((m) => m.texto.includes('Copel teste')).every((m) => m.resolvida_em)).toBe(true);
    expect(fin.find((m) => m.texto.includes('Aluguel atrasado'))!.resolvida_em).toBeNull();
    const ger = await mensagens(LOJA, 'geral');
    expect(ger.filter((m) => m.texto.includes('Copel teste')).every((m) => m.resolvida_em)).toBe(true);
  });
  it('cancelar também tira do contador e resolve o aviso', async () => {
    expect((await chamar(admin, 'POST', `/api/financeiro/lancamentos/${vencida}/cancelar`)).statusCode).toBe(200);
    expect((await contarAlertas(app.db, LOJA, HOJE)).total).toBe(0);
    expect((await mensagens(LOJA, 'financeiro')).filter((m) => m.texto.includes('Aluguel atrasado')).every((m) => m.resolvida_em)).toBe(true);
  });
  it('isolamento: o aviso da empresa B fica só na B', async () => {
    const b = await mensagens(lojaB, 'financeiro');
    expect(b.length).toBe(2); // D2 e depois VENCIDA, só da B
    expect(b.every((m) => m.texto.includes('Conta da empresa B'))).toBe(true);
    expect((await mensagens(LOJA, 'financeiro')).some((m) => m.texto.includes('empresa B'))).toBe(false);
    expect(paga && receita && em5).toBeTruthy();
  });
});
