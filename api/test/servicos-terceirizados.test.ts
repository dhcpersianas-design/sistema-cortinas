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

  describe('espelho na Agenda (0.0.107)', () => {
    const hoje = '2026-12-21';
    const ag = async (cookie = admin) => (await req(cookie, 'GET', `/api/agenda?de=${hoje}&ate=${hoje}`)).json() as { terceirizados: { id: string; horaInicio: string | null; inicio: string | null; status: string; responsavelNome: string | null; observacoes: string | null }[] };
    const novo = (extra: object = {}) => req(admin, 'POST', URL, { ...base, dataServico: hoje, ...extra });

    it('serviço com hora aparece na Agenda e edição/exclusão refletem na hora', async () => {
      await pool.query('DELETE FROM servicos_terceirizados');
      const c = await novo({ horaInicio: '09:00', duracaoHoras: 1.5, observacoes: 'Levar escada' });
      expect(c.statusCode).toBe(201);
      const id = c.json().servico.id as string;
      let a = (await ag()).terceirizados;
      expect(a).toHaveLength(1);
      expect(a[0]).toMatchObject({ id, horaInicio: '09:00', status: 'A_RECEBER', observacoes: 'Levar escada' });
      expect(a[0]!.responsavelNome).toBeTruthy();
      expect(new Date(a[0]!.inicio!).toISOString()).toBe('2026-12-21T12:00:00.000Z'); // 09:00 em São Paulo (UTC-3)
      expect((await req(admin, 'PUT', `${URL}/${id}`, { ...base, dataServico: hoje, horaInicio: '14:00', cliente: 'Joana' })).statusCode).toBe(200);
      a = (await ag()).terceirizados;
      expect(a).toHaveLength(1);
      expect(a[0]!.horaInicio).toBe('14:00');
      expect((await req(admin, 'DELETE', `${URL}/${id}`)).statusCode).toBe(200);
      expect((await ag()).terceirizados).toHaveLength(0);
    });

    it('serviço só com data aparece sem hora; baixa vira concluído e estorno volta', async () => {
      await pool.query('DELETE FROM servicos_terceirizados');
      const id = (await novo()).json().servico.id as string;
      let a = (await ag()).terceirizados;
      expect(a[0]).toMatchObject({ id, horaInicio: null, inicio: null });
      await req(admin, 'POST', `${URL}/baixa`, { ids: [id], dataRecebimento: hoje });
      expect((await ag()).terceirizados[0]!.status).toBe('RECEBIDO');
      await req(admin, 'POST', `${URL}/${id}/estornar`);
      a = (await ag()).terceirizados;
      expect(a[0]!.status).toBe('A_RECEBER');
    });

    it('conflito do mesmo responsável alerta, só salva com confirmação, e horário vizinho não conflita', async () => {
      await pool.query('DELETE FROM servicos_terceirizados');
      expect((await novo({ horaInicio: '10:00', duracaoHoras: 2 })).statusCode).toBe(201);
      const c = await novo({ horaInicio: '11:00' });
      expect(c.statusCode).toBe(409);
      expect(c.json()).toMatchObject({ exigeConfirmacao: true });
      expect(c.json().conflitos).toHaveLength(1);
      expect((await novo({ horaInicio: '11:00', confirmarConflito: true })).statusCode).toBe(201);
      expect((await novo({ horaInicio: '12:00', duracaoHoras: 1 })).statusCode).toBe(409); // 11:00 (2 h) vai até 13:00
      expect((await novo({ horaInicio: '15:30' })).statusCode).toBe(201); // 2h30 livres após as 13:00
    });

    it('conflita também com reunião marcada e valida responsável/hora', async () => {
      await pool.query('DELETE FROM servicos_terceirizados');
      const adm = (await pool.query("SELECT id FROM usuarios WHERE email = 'admin@loja.com'")).rows[0].id as string;
      await pool.query("INSERT INTO reunioes (loja_id, titulo, responsavel_id, data_inicio, duracao_horas) VALUES ('00000000-0000-0000-0000-000000000001', 'Alinhamento', $1, '2026-12-21T17:00:00Z', 1)", [adm]); // 14:00 SP
      expect((await novo({ horaInicio: '14:30' })).statusCode).toBe(409);
      expect((await novo({ horaInicio: '9h' })).statusCode).toBe(400);
      expect((await novo({ horaInicio: '08:00', responsavelId: '11111111-1111-4111-8111-111111111111' })).statusCode).toBe(400);
    });

    it('período Manhã/Tarde/Dia todo vale como horário sem hora e entra no conflito (0.0.119)', async () => {
      await pool.query('DELETE FROM servicos_terceirizados');
      await pool.query('DELETE FROM reunioes');
      const c = await novo({ periodo: 'TARDE' });
      expect(c.statusCode).toBe(201);
      expect(c.json().servico).toMatchObject({ periodo: 'TARDE', horaInicio: null });
      const a = (await ag()).terceirizados[0]!;
      expect(a).toMatchObject({ periodo: 'TARDE', horaInicio: null });
      expect(new Date(a.inicio!).toISOString()).toBe('2026-12-21T16:00:00.000Z'); // 13:00 em São Paulo
      expect((await novo({ periodo: 'MANHA' })).statusCode).toBe(201); // manhã + tarde no mesmo dia: bloco de período, sem aviso de 2h30
      expect((await novo({ horaInicio: '12:30', duracaoHoras: 1 })).statusCode).toBe(409); // hora digitada não tem a exceção
      await pool.query("DELETE FROM servicos_terceirizados WHERE hora_inicio IS NOT NULL");
      expect((await novo({ periodo: 'DIA_TODO' })).statusCode).toBe(409); // sobrepõe
      expect((await novo({ periodo: 'XX' })).statusCode).toBe(400);
      const sem = await novo({ horaInicio: '21:00', periodo: 'TARDE' }); // hora digitada manda (3h após o fim das 18:00)
      expect(sem.statusCode).toBe(201);
      expect(sem.json().servico).toMatchObject({ periodo: 'TARDE', horaInicio: '21:00' });
    });

    it('intervalo mínimo de 2h30 livres (fim → início) vale para serviço terceirizado e pede confirmação', async () => {
      await pool.query('DELETE FROM servicos_terceirizados');
      await pool.query('DELETE FROM reunioes');
      expect((await novo({ horaInicio: '08:00', duracaoHoras: 1 })).statusCode).toBe(201);
      // 08:00-09:00: o próximo só pode começar às 11:30
      const perto = await novo({ horaInicio: '10:30', duracaoHoras: 1 }); // começa 1h30 depois do fim: antes, contando início → início, passaria
      expect(perto.statusCode).toBe(409);
      expect(perto.json().conflitos[0]).toMatch(/menos de 2h30 de intervalo/);
      expect((await novo({ horaInicio: '11:00', duracaoHoras: 1 })).statusCode).toBe(409); // 2h livres
      expect((await novo({ horaInicio: '05:30', duracaoHoras: 1 })).statusCode).toBe(409); // antes: termina 06:30, só 1h30 livre
      expect((await novo({ horaInicio: '11:30', duracaoHoras: 1 })).statusCode).toBe(201); // 2h30 livres exatas
      expect((await novo({ horaInicio: '04:30', duracaoHoras: 1 })).statusCode).toBe(201); // termina 05:30, 2h30 livres até 08:00
    });

    it('grava quem criou e quem editou', async () => {
      await pool.query('DELETE FROM servicos_terceirizados');
      const id = (await novo({ horaInicio: '07:00', duracaoHoras: 1 })).json().servico.id as string;
      const r = (await req(admin, 'PUT', `${URL}/${id}`, { ...base, dataServico: hoje, horaInicio: '07:00', duracaoHoras: 1 })).json().servico;
      expect(r.criadoPor).toBeTruthy();
      expect(r.atualizadoPor).toBeTruthy();
    });
  });
  describe('reuniões duplicadas (0.0.108)', () => {
    const LOJA = '00000000-0000-0000-0000-000000000001';
    it('lista só reunião marcada de mesma data e cliente; cancela sem mexer no serviço', async () => {
      await pool.query('DELETE FROM servicos_terceirizados');
      await pool.query('DELETE FROM reunioes');
      const adm = (await pool.query("SELECT id FROM usuarios WHERE email = 'admin@loja.com'")).rows[0].id as string;
      const s1 = (await req(admin, 'POST', URL, { ...base, dataServico: '2026-12-22', cliente: 'João da Conceição', totalReceber: 200 })).json().servico as { id: string; pedido: string };
      await req(admin, 'POST', URL, { ...base, dataServico: '2026-12-23', cliente: 'Outra Pessoa' });
      const ins = (t: string, d: string) => pool.query("INSERT INTO reunioes (loja_id, titulo, responsavel_id, data_inicio, duracao_horas) VALUES ($1, $2, $3, $4, 1) RETURNING id", [LOJA, t, adm, d]);
      const a = (await ins('Instalação Joao da Conceicao', '2026-12-22T17:00:00Z')).rows[0].id as string; // título cita o cliente (sem acento)
      await ins('Instalação Joao da Conceicao', '2026-12-24T17:00:00Z'); // outra data
      await ins('Alinhamento', '2026-12-22T18:00:00Z'); // não cita
      const l = (await req(admin, 'GET', `${URL}/duplicatas`)).json() as { duplicatas: { reuniaoId: string; servicoId: string; confianca: string }[] };
      expect(l.duplicatas.map((d) => d.reuniaoId)).toEqual([a]);
      expect(l.duplicatas[0]!.confianca).toBe('MEDIA');
      expect((await req(vend, 'GET', `${URL}/duplicatas`)).statusCode).toBe(403);
      const r = (await req(admin, 'POST', `${URL}/duplicatas/cancelar`, { itens: [{ reuniaoId: a, servicoId: s1.id }, { reuniaoId: a, servicoId: s1.id }] })).json() as { canceladas: number };
      expect(r.canceladas).toBe(1);
      const reu = (await pool.query('SELECT status, motivo_cancelamento FROM reunioes WHERE id = $1', [a])).rows[0];
      expect(reu.status).toBe('CANCELADA');
      expect(reu.motivo_cancelamento).toBe(`Duplicada de serviço terceirizado nº ${s1.pedido}`);
      expect((await pool.query('SELECT total_receber::text AS t, status FROM servicos_terceirizados WHERE id = $1', [s1.id])).rows[0]).toEqual({ t: '200.00', status: 'A_RECEBER' });
      // Aviso no chat (conversa direta do Sistema com o responsável), visível por /api/chat e sem resposta possível.
      const msg = (await pool.query("SELECT texto, etiqueta, autor_nome FROM chat_mensagens WHERE conversa LIKE 'd:%' AND autor_nome = 'Sistema'")).rows;
      expect(msg).toHaveLength(1);
      expect(msg[0].etiqueta).toBe('AGENDA');
      expect(msg[0].texto).toContain(`Duplicada de serviço terceirizado nº ${s1.pedido}`);
      const conv = (await req(admin, 'GET', '/api/chat/conversas')).json() as { pessoas: { nome: string; podePostar: boolean; naoLidas: number }[] };
      const sis = conv.pessoas.find((p) => p.nome === 'Sistema');
      expect(sis).toMatchObject({ podePostar: false, naoLidas: 1 });
      expect((await req(admin, 'POST', '/api/chat/mensagens', { conversa: 'd:00000000-0000-0000-0000-000000000000', texto: 'oi' })).statusCode).toBe(403);
      expect(((await req(admin, 'GET', `${URL}/duplicatas`)).json() as { duplicatas: unknown[] }).duplicatas).toHaveLength(0);
    });
  });
});
