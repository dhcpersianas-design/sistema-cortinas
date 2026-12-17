import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { definirProvedor, type Endereco, type Provedor } from '../src/logistica/provedores.js';
import { haversineKm } from '../src/logistica/regras.js';
import { passoDaFila } from '../src/logistica/servico.js';
import { hojeLoja } from '../src/pedidos/dias-uteis.js';

/** Logística da Agenda por proximidade (0.0.123). Endereços, CEPs e coordenadas fictícios; nenhum provedor real é chamado. */
let pool: pg.Pool;
let app: FastifyInstance;
let adm: string, func: string, aten: string, admId: string, funcId: string;
const ceps: Record<string, { lat: number; lon: number }> = {
  '80000000': { lat: -25.3, lon: -49.3 }, // base fictícia
  '81000001': { lat: -25.48, lon: -49.31 }, // P
  '81000002': { lat: -25.5, lon: -49.3 }, // Q (perto de P)
  '83000000': { lat: -25.48, lon: -49.5 }, // longe (a mais de 15 km por rua de P)
  '80000100': { lat: -25.305, lon: -49.3 }, // perto da base
  '80000200': { lat: -25.31, lon: -49.3 },
};
const chamadas = { geo: [] as string[], matriz: 0, rota: 0 };
let provedorCaiu = false;
const falso: Provedor = {
  async geocodificar(e: Endereco) {
    chamadas.geo.push((e.cep ?? '').replace(/\D/g, ''));
    if (provedorCaiu) return { falha: 'indisponivel' };
    const c = ceps[(e.cep ?? '').replace(/\D/g, '')];
    return c ? { achou: { ...c, origem: 'CEP' } } : { falha: 'nao_achou' };
  },
  async matriz(pontos) {
    chamadas.matriz++;
    if (provedorCaiu) return null;
    const km = pontos.map((a) => pontos.map((b) => haversineKm(a, b) * 1.3));
    return { km, min: km.map((l) => l.map((v) => v * 2.4)) };
  },
  async rota(pontos) {
    chamadas.rota++;
    if (provedorCaiu) return null;
    const trechos = pontos.slice(0, -1).map((a, i) => { const km = haversineKm(a, pontos[i + 1]!) * 1.3; return { km, min: km * 2.4 }; });
    return { trechos, tracado: pontos.map((p) => [p.lat, p.lon] as [number, number]) };
  },
};
const req = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const somar = (n: number) => { const d = new Date(`${hojeLoja()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const D3 = somar(3), D5 = somar(5), D8 = somar(8);
const quando = (dia: string, hora: string) => `${dia}T${hora}:00-03:00`;

let seq = 0;
async function cliente(nome: string, cep: string, loja = LOJA) {
  const { rows } = await pool.query(`INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp, cep, logradouro, numero, bairro, cidade, uf)
    VALUES ($1, $2, $3, $4, 'Rua Teste', '10', 'Bairro Teste', 'Curitiba', 'PR') RETURNING id`, [loja, nome, `4190000${String(++seq).padStart(4, '0')}`, cep]);
  return rows[0].id as string;
}
const visita = async (cli: string, dia: string, hora: string, resp = admId, dur = 1, loja = LOJA) => (await pool.query(
  `INSERT INTO medicoes (loja_id, cliente_id, tecnico_id, status, data_agendada, duracao_horas, numero) VALUES ($1, $2, $3, 'AGENDADA', $4, $5, 'MED-' || substr(gen_random_uuid()::text, 1, 8)) RETURNING id`,
  [loja, cli, resp, quando(dia, hora), dur])).rows[0].id as string;
const terc = async (nome: string, cep: string, dia: string, o: { hora?: string; periodo?: string; dur?: number; resp?: string; loja?: string } = {}) => {
  const loja = o.loja ?? LOJA;
  const { rows } = await pool.query(`INSERT INTO servicos_terceirizados (loja_id, data_servico, cliente, pedido, endereco, numero, produto, quantidade, total_receber, numero_pedido, extras, status,
      hora_inicio, duracao_horas, periodo, responsavel_id, cep_teste)
    VALUES ($1, $2, $3, '0001', 'Rua Teste', '10', 'Persiana', 1, 100, (SELECT COALESCE(MAX(numero_pedido), 0) + 1 FROM servicos_terceirizados), '[]'::jsonb, 'A_RECEBER', $4, $5, $6, $7, $8) RETURNING id`.replace(', cep_teste', '').replace(', $8)', ')'),
    [loja, dia, nome, o.hora ?? null, o.dur ?? null, o.periodo ?? null, o.resp ?? admId]);
  // O serviço terceirizado não tem CEP: o endereço próprio do compromisso dá o ponto (como pela tela).
  await pool.query(`INSERT INTO locais_compromisso (loja_id, tipo, compromisso_id, proprio, cep, logradouro, numero, bairro, cidade, uf, status) VALUES ($1, 'TERCEIRIZADO', $2, true, $3, 'Rua Teste', '10', 'Bairro Teste', 'Curitiba', 'PR', 'PENDENTE')`, [loja, rows[0].id, cep]);
  return rows[0].id as string;
};
const limpar = async () => {
  await pool.query('DELETE FROM medicoes'); await pool.query('DELETE FROM servicos_terceirizados'); await pool.query('DELETE FROM reunioes');
  await pool.query('DELETE FROM locais_compromisso'); await pool.query('DELETE FROM agrupamentos_recusados');
  await pool.query('DELETE FROM logistica_config'); await pool.query('DELETE FROM geo_cache'); await pool.query('DELETE FROM rotas_cache');
};
const oportunidades = async (cookie = adm, de = somar(0), ate = somar(30)) => (await req(cookie, 'GET', `/api/logistica/oportunidades?de=${de}&ate=${ate}`)).json();
/** Localiza os compromissos (ação do usuário ao criar/abrir) e calcula as distâncias que faltam. */
const preparar = async (...ids: [string, string][]) => { for (const [tipo, id] of ids) await req(adm, 'GET', `/api/logistica/sugestoes?tipo=${tipo}&id=${id}`); };
const baseDigitada = { cep: '80000-000', logradouro: 'Rua Fictícia da Base', numero: '100', bairro: 'Bairro Base', cidade: 'Curitiba', uf: 'PR' };

beforeAll(async () => {
  pool = await bancoLimpo();
  admId = await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  funcId = await criarUsuario(pool, { email: 'func@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'aten@loja.com', perfil: 'ATENDENTE' });
  app = await appTeste();
  adm = await entrar(app, 'admin@loja.com'); func = await entrar(app, 'func@loja.com'); aten = await entrar(app, 'aten@loja.com');
  definirProvedor(falso);
});
afterAll(async () => { definirProvedor(null); await app.close(); await pool.end(); });
beforeEach(async () => { await limpar(); provedorCaiu = false; chamadas.geo = []; chamadas.matriz = 0; chamadas.rota = 0; });

describe('base, configurações e privacidade', () => {
  it('só o Presidente cadastra e vê a base; Funcionário e Atendente não', async () => {
    for (const c of [func, aten]) {
      expect((await req(c, 'GET', '/api/logistica/config')).statusCode).toBe(403);
      expect((await req(c, 'PUT', '/api/logistica/config', { base: baseDigitada })).statusCode).toBe(403);
      expect((await req(c, 'GET', `/api/logistica/rota?dia=${D3}`)).statusCode).toBe(403);
      expect((await req(c, 'GET', `/api/logistica/oportunidades?de=${D3}&ate=${D5}`)).statusCode).toBe(403);
    }
    expect((await req(adm, 'GET', '/api/logistica/config')).json().base).toBeNull();
    const r = await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada });
    expect(r.statusCode).toBe(200);
    expect(r.json().base).toMatchObject({ cep: '80000-000', status: 'OK', origem: 'CEP' });
    expect(r.json().raioKm).toBe(15);
  });

  it('combustível em R$ só com consumo e preço digitados, com a data da atualização', async () => {
    await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada });
    const a = (await req(adm, 'GET', '/api/logistica/config')).json();
    expect(a.consumoKmL).toBeNull(); expect(a.precoCombustivel).toBeNull(); expect(a.precoAtualizadoEm).toBeNull();
    const b = (await req(adm, 'PUT', '/api/logistica/config', { consumoKmL: 10, precoCombustivel: 6 })).json();
    expect(b.precoAtualizadoEm).toBe(hojeLoja());
    expect(b.consumoKmL).toBe(10);
  });

  it('o que vai ao provedor é só endereço (nada do cliente)', async () => {
    const espiadas: Endereco[] = [];
    definirProvedor({ ...falso, async geocodificar(e) { espiadas.push(e); return falso.geocodificar(e); } });
    await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada });
    const c = await cliente('Maria Fictícia Silva', '81000001');
    const id = await visita(c, D3, '10:00');
    await req(adm, 'GET', `/api/logistica/sugestoes?tipo=MEDICAO&id=${id}`);
    expect(espiadas.length).toBeGreaterThan(0);
    for (const e of espiadas) expect(Object.keys(e).sort()).toEqual(['bairro', 'cep', 'cidade', 'logradouro', 'numero', 'uf', 'texto'].sort());
    expect(JSON.stringify(espiadas)).not.toMatch(/Maria|90000/);
    definirProvedor(falso);
  });
});

describe('sugestões de agrupamento', () => {
  let base: void;
  beforeEach(async () => { base = await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada }).then(() => undefined); void base; });

  it('visita de um dia perto de uma instalação de outro: sugere visita ANTES da instalação, com economia e rótulo estimado, sem gravar nada', async () => {
    const ci = await cliente('Cliente Instalação', '81000001'), cv = await cliente('Cliente Visita', '81000002');
    const i = await terc('Cliente Instalação', '81000001', D3, { hora: '15:00', dur: 2 });
    const v = await visita(cv, D5, '10:00');
    void ci;
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    const o = await oportunidades();
    expect(o.sugestoes).toHaveLength(1);
    const s = o.sugestoes[0];
    expect(s.mover).toMatchObject({ tipo: 'MEDICAO', id: v });
    expect(s.novo).toMatchObject({ dia: D3, de: '10:00', ate: '11:00' });
    expect(s.economia.km).toBeGreaterThan(10);
    expect(s.estimado).toBe(true);
    expect(s.aproximada).toBe(true); // só CEP
    expect(s.economia.reais).toBeNull(); // sem consumo e preço cadastrados
    // nada reagendado sozinho
    expect((await pool.query('SELECT to_char(data_agendada AT TIME ZONE \'America/Sao_Paulo\', \'YYYY-MM-DD HH24:MI\') AS q FROM medicoes WHERE id = $1', [v])).rows[0].q).toBe(`${D5} 10:00`);
  });

  it('com consumo e preço cadastrados mostra o valor em R$', async () => {
    await req(adm, 'PUT', '/api/logistica/config', { consumoKmL: 10, precoCombustivel: 6 });
    const cv = await cliente('Cliente Visita', '81000002');
    const i = await terc('Cliente Instalação', '81000001', D3, { hora: '15:00', dur: 2 });
    const v = await visita(cv, D5, '10:00');
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    const s = (await oportunidades()).sugestoes[0];
    expect(s.economia.reais).toBeCloseTo((s.economia.km / 10) * 6, 1);
  });

  it('visita não pode ficar depois de uma instalação de manhã', async () => {
    const cv = await cliente('Cliente Visita', '81000002');
    const i = await terc('Cliente Instalação', '81000001', D3, { hora: '08:00', dur: 2 });
    const v = await visita(cv, D5, '15:00');
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    expect((await oportunidades()).sugestoes).toHaveLength(0);
  });

  it('instalação do pedido entra na logística (endereço do cliente) e junta com visita', async () => {
    const ci = await cliente('Cliente do Pedido', '81000001'), cv = await cliente('Cliente Visita', '81000002');
    const { rows: [o] } = await pool.query(`INSERT INTO orcamentos (loja_id, codigo_sequencial, cliente_id, vendedor_id, status, valor_total_venda) VALUES ($1, $2, $3, $4, 'APROVADO', 1000) RETURNING id`, [LOJA, `ORC-L${++seq}`, ci, admId]);
    const { rows: [p] } = await pool.query(`INSERT INTO pedidos (loja_id, numero_pedido, orcamento_id, cliente_id, vendedor_id, valor_total_final, status_operacional, data_instalacao_agendada, instalacao_duracao_horas)
      VALUES ($1, $2, $3, $4, $5, 1000, 'INSTALACAO_AGENDADA', $6, 2) RETURNING id`, [LOJA, `PED-L${seq}`, o.id, ci, admId, quando(D3, '15:00')]);
    const v = await visita(cv, D5, '10:00');
    await preparar(['INSTALACAO', p.id], ['MEDICAO', v]);
    const s = (await oportunidades()).sugestoes[0];
    expect(s).toBeTruthy();
    expect(s.mover.tipo).toBe('MEDICAO');
    expect(s.para).toMatchObject({ tipo: 'INSTALACAO', id: p.id, nomeTipo: 'Instalação' });
    await pool.query('DELETE FROM pedidos'); await pool.query('DELETE FROM orcamentos');
  });

  it('visita + visita e reunião ficam de fora', async () => {
    const c1 = await cliente('V1', '81000001'), c2 = await cliente('V2', '81000002');
    const a = await visita(c1, D3, '10:00'), b = await visita(c2, D5, '10:00');
    await pool.query(`INSERT INTO reunioes (loja_id, titulo, responsavel_id, data_inicio, duracao_horas, local, status) VALUES ($1, 'Reunião', $2, $3, 1, 'Rua Teste', 'AGENDADA')`, [LOJA, admId, quando(D3, '09:00')]);
    await preparar(['MEDICAO', a], ['MEDICAO', b]);
    expect((await oportunidades()).sugestoes).toHaveLength(0);
  });

  it('instalação + terceirizado conta como instalação, e respeita 2h30 do fim ao início', async () => {
    const i1 = await terc('Instalação 1', '81000001', D3, { hora: '10:00', dur: 2 });
    const i2 = await terc('Instalação 2', '81000002', D5, { hora: '14:00', dur: 2 });
    await preparar(['TERCEIRIZADO', i1], ['TERCEIRIZADO', i2]);
    const s = (await oportunidades()).sugestoes[0];
    expect(s).toBeTruthy();
    // quem muda de dia fica com 2h30 livres do FIM de um ao INÍCIO do outro
    const outro = s.para;
    const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
    const [ini1, fim1, ini2, fim2] = [min(s.novo.de), min(s.novo.ate), min(outro.de), min(outro.ate)];
    expect(s.novo.dia).toBe(outro.dia);
    const folga = ini1 >= fim2 ? ini1 - fim2 : ini2 - fim1;
    expect(folga).toBeGreaterThanOrEqual(150);
    if (s.mover.id === i2) expect(s.novo).toMatchObject({ de: '14:30', ate: '16:30' }); // o mais perto das 14:00 que respeita 2h30
  });

  it('só período: manhã + tarde juntam sem aviso; dia todo ocupado não aceita encaixe', async () => {
    const m = await terc('Manhã', '81000001', D3, { periodo: 'MANHA' });
    const t = await terc('Tarde', '81000002', D5, { periodo: 'TARDE' });
    await preparar(['TERCEIRIZADO', m], ['TERCEIRIZADO', t]);
    const s = (await oportunidades()).sugestoes[0];
    expect(s).toBeTruthy();
    expect(s.novo.bloco).toBe(true);
    expect(s.novo.periodo === 'TARDE' ? [s.novo.de, s.novo.ate] : [s.novo.de, s.novo.ate]).toEqual(s.novo.periodo === 'TARDE' ? ['13:00', '18:00'] : ['08:00', '12:00']);
    await limpar();
    const dia = await terc('Dia todo', '81000001', D3, { periodo: 'DIA_TODO' });
    const h = await terc('Com hora', '81000002', D5, { hora: '14:00', dur: 1 });
    await preparar(['TERCEIRIZADO', dia], ['TERCEIRIZADO', h]);
    expect((await oportunidades()).sugestoes.filter((x: { mover: { id: string } }) => x.mover.id === h)).toHaveLength(0);
  });

  it('economia mínima: abaixo de 10 km e 30 min não avisa', async () => {
    const a = await terc('Perto 1', '80000100', D3, { hora: '10:00', dur: 1 });
    const b = await terc('Perto 2', '80000200', D5, { hora: '10:00', dur: 1 });
    await preparar(['TERCEIRIZADO', a], ['TERCEIRIZADO', b]);
    expect((await oportunidades()).sugestoes).toHaveLength(0);
  });

  it('fora do raio de 15 km por rua não avisa; aumentar o raio nas configurações libera', async () => {
    const a = await terc('Perto', '81000001', D3, { hora: '10:00', dur: 1 });
    const b = await terc('Longe', '83000000', D5, { hora: '10:00', dur: 1 });
    await preparar(['TERCEIRIZADO', a], ['TERCEIRIZADO', b]);
    expect((await oportunidades()).sugestoes).toHaveLength(0);
    await req(adm, 'PUT', '/api/logistica/config', { raioKm: 200 });
    await preparar(['TERCEIRIZADO', a], ['TERCEIRIZADO', b]);
    expect((await oportunidades()).sugestoes.length).toBe(1);
  });

  it('par recusado não volta; se data ou horário mudam, pode sugerir de novo', async () => {
    const i = await terc('Instalação', '81000001', D3, { hora: '15:00', dur: 2 });
    const cv = await cliente('Cliente Visita', '81000002');
    const v = await visita(cv, D5, '10:00');
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    expect((await oportunidades()).sugestoes).toHaveLength(1);
    expect((await req(adm, 'POST', '/api/logistica/recusar', { a: { tipo: 'MEDICAO', id: v }, b: { tipo: 'TERCEIRIZADO', id: i } })).statusCode).toBe(200);
    expect((await oportunidades()).sugestoes).toHaveLength(0);
    await pool.query('UPDATE medicoes SET data_agendada = $2 WHERE id = $1', [v, quando(D8, '10:00')]);
    await preparar(['MEDICAO', v]);
    expect((await oportunidades()).sugestoes).toHaveLength(1);
  });

  it('empresas isoladas: nada de outra empresa entra nas sugestões, nem o provedor recebe dado dela', async () => {
    const { rows } = await pool.query(`INSERT INTO lojas (nome) VALUES ('Outra Empresa') RETURNING id`);
    const outra = rows[0].id as string;
    const uo = (await pool.query(`INSERT INTO usuarios (loja_id, nome, email, senha_hash, perfil, ativo, login) SELECT $1, 'po', 'po@outra.com', senha_hash, 'ADMIN', true, 'po@' FROM usuarios WHERE email = 'admin@loja.com' RETURNING id`, [outra])).rows[0].id as string;
    const admOutra = await entrar(app, 'po@outra.com');
    // a outra empresa tem o próprio par, a DHC tem outro
    const i = await terc('DHC inst', '81000001', D3, { hora: '15:00', dur: 2 });
    const cv = await cliente('DHC visita', '81000002');
    const v = await visita(cv, D5, '10:00');
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    expect((await oportunidades()).sugestoes).toHaveLength(1);
    // outra empresa sem base: nada, e não enxerga o da DHC
    const o = (await req(admOutra, 'GET', `/api/logistica/oportunidades?de=${somar(0)}&ate=${somar(30)}`)).json();
    expect(o.semBase).toBe(true); expect(o.sugestoes).toHaveLength(0);
    expect((await req(admOutra, 'GET', '/api/logistica/config')).json().base).toBeNull();
    expect((await req(admOutra, 'GET', `/api/logistica/local/MEDICAO/${v}`)).statusCode).toBe(404);
    expect((await req(admOutra, 'POST', '/api/logistica/remarcar', { tipo: 'MEDICAO', id: v, dia: D3, hora: '10:00', confirmar: true })).statusCode).toBe(404);
    // a base da outra empresa não vaza para a DHC
    await req(admOutra, 'PUT', '/api/logistica/config', { base: { ...baseDigitada, logradouro: 'Rua da Outra' } });
    expect((await req(adm, 'GET', '/api/logistica/config')).json().base.logradouro).toBe('Rua Fictícia da Base');
    void uo;
  });
});

describe('aceitar: revalida e só grava com confirmação', () => {
  beforeEach(async () => { await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada }); });

  it('conferir (sem confirmar) não grava; confirmar grava; visita depois da instalação é recusada', async () => {
    const cv = await cliente('Cliente Visita', '81000002');
    const i = await terc('Instalação', '81000001', D3, { hora: '15:00', dur: 2 });
    const v = await visita(cv, D5, '10:00');
    const q = (id: string) => pool.query(`SELECT to_char(data_agendada AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS q FROM medicoes WHERE id = $1`, [id]).then((r) => r.rows[0].q as string);
    const seco = await req(adm, 'POST', '/api/logistica/remarcar', { tipo: 'MEDICAO', id: v, dia: D3, hora: '10:00', confirmar: false });
    expect(seco.json()).toMatchObject({ ok: true, gravado: false });
    expect(await q(v)).toBe(`${D5} 10:00`);
    // visita depois da instalação no mesmo dia: recusada, nada muda
    const ruim = await req(adm, 'POST', '/api/logistica/remarcar', { tipo: 'MEDICAO', id: v, dia: D3, hora: '17:30', confirmar: true });
    expect(ruim.statusCode).toBe(409);
    expect(ruim.json().problemas.map((p: { cod: string }) => p.cod)).toContain('VISITA_DEPOIS');
    expect(await q(v)).toBe(`${D5} 10:00`);
    // menos de 2h30 do início da instalação (15:00): 12:00-13:00 deixa só 2h
    const apertado = await req(adm, 'POST', '/api/logistica/remarcar', { tipo: 'MEDICAO', id: v, dia: D3, hora: '12:00', confirmar: true });
    expect(apertado.statusCode).toBe(409);
    expect(apertado.json().problemas.map((p: { cod: string }) => p.cod)).toContain('INTERVALO');
    const ok = await req(adm, 'POST', '/api/logistica/remarcar', { tipo: 'MEDICAO', id: v, dia: D3, hora: '10:00', confirmar: true });
    expect(ok.json()).toMatchObject({ ok: true, gravado: true });
    expect(await q(v)).toBe(`${D3} 10:00`);
    void i;
  });

  it('terceirizado remarcado muda o dia (e a hora, quando tem hora); só Presidente', async () => {
    const t = await terc('Instalação', '81000001', D5, { hora: '10:00', dur: 2 });
    expect((await req(func, 'POST', '/api/logistica/remarcar', { tipo: 'TERCEIRIZADO', id: t, dia: D3, hora: '10:00', confirmar: true })).statusCode).toBe(403);
    const r = await req(adm, 'POST', '/api/logistica/remarcar', { tipo: 'TERCEIRIZADO', id: t, dia: D3, hora: '11:00', confirmar: true });
    expect(r.json().gravado).toBe(true);
    const x = (await pool.query(`SELECT to_char(data_servico, 'YYYY-MM-DD') AS d, to_char(hora_inicio, 'HH24:MI') AS h FROM servicos_terceirizados WHERE id = $1`, [t])).rows[0];
    expect(x).toEqual({ d: D3, h: '11:00' });
  });
});

describe('endereço do compromisso, precisão e pino manual', () => {
  beforeEach(async () => { await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada }); });

  it('herda o endereço do cliente; endereço próprio vale só para o compromisso e não altera o cadastro', async () => {
    const c = await cliente('Cliente', '81000001');
    const v = await visita(c, D3, '10:00');
    const l0 = (await req(adm, 'GET', `/api/logistica/local/MEDICAO/${v}`)).json();
    expect(l0).toMatchObject({ proprio: false, situacao: 'PENDENTE' });
    await req(adm, 'GET', `/api/logistica/sugestoes?tipo=MEDICAO&id=${v}`);
    const l1 = (await req(adm, 'GET', `/api/logistica/local/MEDICAO/${v}`)).json();
    expect(l1).toMatchObject({ situacao: 'OK', origem: 'CEP' });
    expect(l1.precisao).toMatch(/Aproximada/);
    const l2 = (await req(adm, 'PUT', `/api/logistica/local/MEDICAO/${v}`, { endereco: { cep: '81000002', logradouro: 'Rua Outra', numero: '5', bairro: 'Outro', cidade: 'Curitiba', uf: 'PR' } })).json();
    expect(l2).toMatchObject({ proprio: true, situacao: 'OK' });
    expect(l2.ponto.lat).toBeCloseTo(-25.5, 3);
    expect((await pool.query('SELECT cep FROM clientes WHERE id = $1', [c])).rows[0].cep).toBe('81000001'); // cadastro intacto
    const l3 = (await req(adm, 'PUT', `/api/logistica/local/MEDICAO/${v}`, { endereco: null })).json();
    expect(l3).toMatchObject({ proprio: false, situacao: 'OK' });
    expect(l3.ponto.lat).toBeCloseTo(-25.48, 3);
  });

  it('pino manual manda sobre o automático e não é sobrescrito; só o Presidente ajusta', async () => {
    const c = await cliente('Cliente', '81000001');
    const v = await visita(c, D3, '10:00');
    await req(adm, 'GET', `/api/logistica/sugestoes?tipo=MEDICAO&id=${v}`);
    const m = (await req(adm, 'PUT', `/api/logistica/local/MEDICAO/${v}/pino`, { pino: { lat: -25.4, lon: -49.2 } })).json();
    expect(m).toMatchObject({ origem: 'MANUAL', situacao: 'OK' });
    expect(m.precisao).toMatch(/à mão/);
    // forçar nova busca automática (ex.: fila lenta) não troca o pino manual
    chamadas.geo = [];
    await passoDaFila(app.db);
    await req(adm, 'GET', `/api/logistica/sugestoes?tipo=MEDICAO&id=${v}`);
    const depois = (await req(adm, 'GET', `/api/logistica/local/MEDICAO/${v}`)).json();
    expect(depois.origem).toBe('MANUAL');
    expect(depois.ponto).toEqual({ lat: -25.4, lon: -49.2 });
    expect(chamadas.geo).toEqual([]);
    expect((await req(adm, 'PUT', `/api/logistica/local/MEDICAO/${v}/pino`, { pino: { lat: 40, lon: 10 } })).statusCode).toBe(400);
    // Funcionário responsável pelo compromisso enxerga o endereço, mas não coordenadas nem ajusta o pino
    const vf = await visita(c, D5, '10:00', funcId);
    const lf = await req(func, 'GET', `/api/logistica/local/MEDICAO/${vf}`);
    expect(lf.statusCode).toBe(200);
    expect(lf.json().ponto).toBeNull();
    expect(lf.json().podeAjustarPino).toBe(false);
    expect((await req(func, 'PUT', `/api/logistica/local/MEDICAO/${vf}/pino`, { pino: { lat: -25.4, lon: -49.2 } })).statusCode).toBe(403);
    // voltar ao automático
    const auto = (await req(adm, 'PUT', `/api/logistica/local/MEDICAO/${v}/pino`, { pino: null })).json();
    expect(auto.origem).toBe('CEP');
  });
});

describe('provedores: cache, fila lenta e queda', () => {
  beforeEach(async () => { await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada }); });

  it('cada endereço é consultado uma vez só (cache permanente) e a abertura do bloco não consulta provedor', async () => {
    const i = await terc('Instalação', '81000001', D3, { hora: '15:00', dur: 2 });
    const cv = await cliente('Cliente Visita', '81000002');
    const v = await visita(cv, D5, '10:00');
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    await pool.query("UPDATE locais_compromisso SET status = 'PENDENTE', lat = NULL, lon = NULL, origem = NULL, endereco_chave = NULL"); // o ponto do compromisso some: o cache de endereço ainda resolve
    chamadas.geo = [];
    const m0 = chamadas.matriz;
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    expect(chamadas.geo).toEqual([]);
    expect(chamadas.matriz).toBe(m0); // distâncias também em cache
    chamadas.geo = []; const mx = chamadas.matriz; const rx = chamadas.rota;
    const o = await oportunidades();
    expect(o.sugestoes).toHaveLength(1);
    expect(chamadas.geo).toEqual([]); expect(chamadas.matriz).toBe(mx); expect(chamadas.rota).toBe(rx);
  });

  it('fila lenta: localiza UM compromisso já cadastrado por passo', async () => {
    const c1 = await cliente('C1', '81000001'), c2 = await cliente('C2', '81000002');
    await visita(c1, D3, '10:00'); await visita(c2, D5, '10:00');
    expect(await passoDaFila(app.db)).toBe('localizou');
    expect((await pool.query('SELECT count(*)::int AS n FROM locais_compromisso WHERE status = $1', ['OK'])).rows[0].n).toBe(1);
    expect(await passoDaFila(app.db)).toBe('localizou');
    expect((await pool.query('SELECT count(*)::int AS n FROM locais_compromisso WHERE status = $1', ['OK'])).rows[0].n).toBe(2);
  });

  it('provedor fora do ar: nada trava, fica sem localização e sem sugestão; volta quando o provedor volta', async () => {
    provedorCaiu = true;
    const i = await terc('Instalação', '81000001', D3, { hora: '15:00', dur: 2 });
    const cv = await cliente('Cliente Visita', '81000002');
    const v = await visita(cv, D5, '10:00');
    const r = await req(adm, 'GET', `/api/logistica/sugestoes?tipo=MEDICAO&id=${v}`);
    expect(r.statusCode).toBe(200);
    expect(r.json().sugestoes).toHaveLength(0);
    const l = (await req(adm, 'GET', `/api/logistica/local/MEDICAO/${v}`)).json();
    expect(l.situacao).not.toBe('OK');
    expect(l.precisao).toMatch(/Sem localização|Ainda não/);
    expect((await oportunidades()).sugestoes).toHaveLength(0);
    // o agendamento segue funcionando (remarcar não depende de localização)
    expect((await req(adm, 'POST', '/api/logistica/remarcar', { tipo: 'MEDICAO', id: v, dia: D8, hora: '10:00', confirmar: true })).json().gravado).toBe(true);
    provedorCaiu = false;
    await pool.query('UPDATE locais_compromisso SET tentar_apos = NULL');
    await preparar(['TERCEIRIZADO', i], ['MEDICAO', v]);
    expect((await req(adm, 'GET', `/api/logistica/local/MEDICAO/${v}`)).json().situacao).toBe('OK');
  });
});

describe('mapa do dia', () => {
  it('rota na ordem do relógio, saindo da base e voltando, com tempo estimado entre os compromissos', async () => {
    await req(adm, 'PUT', '/api/logistica/config', { base: baseDigitada });
    const c1 = await cliente('Cliente 1', '81000001'), c2 = await cliente('Cliente 2', '81000002');
    const v2 = await visita(c2, D3, '14:00'); const v1 = await visita(c1, D3, '09:00'); void v2; void v1;
    const r = (await req(adm, 'GET', `/api/logistica/rota?dia=${D3}`)).json();
    expect(r.estimado).toBe(true);
    expect(r.base.endereco).toMatch(/Base/);
    expect(r.paradas.map((p: { rotulo: string }) => p.rotulo)).toEqual(['Cliente 1', 'Cliente 2']);
    expect(r.paradas[0].trechoMin).toBeGreaterThan(0);
    expect(r.volta.km).toBeGreaterThan(0);
    expect(r.total.reais).toBeNull();
    await req(adm, 'PUT', '/api/logistica/config', { consumoKmL: 10, precoCombustivel: 6 });
    const r2 = (await req(adm, 'GET', `/api/logistica/rota?dia=${D3}`)).json();
    expect(r2.total.reais).toBeCloseTo((r2.total.km / 10) * 6, 1);
    expect(r2.combustivel.atualizadoEm).toBe(hojeLoja());
  });

  it('sem base cadastrada devolve a lista sem rota', async () => {
    await pool.query('DELETE FROM logistica_config');
    const c1 = await cliente('Cliente 1', '81000001');
    await visita(c1, D3, '09:00');
    const r = (await req(adm, 'GET', `/api/logistica/rota?dia=${D3}`)).json();
    expect(r.semBase).toBe(true); expect(r.total).toBeNull(); expect(r.paradas).toHaveLength(1);
  });
});
