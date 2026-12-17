import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, URL_TESTE, SENHA } from './ajuda.js';
import { criarApp } from '../src/app.js';

/**
 * API da Gabrielly (/api/v1), Fase 1. Teste de ACEITE: criar serviço terceirizado pela API, ver na Agenda, mover a data,
 * concluir e cancelar, tudo na auditoria como "Gabrielly (API)". Também: HTTPS atrás do proxy (X-Forwarded-Proto), token, permissões e fuso.
 */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, gabriellyId: string, token: string, outroToken: string;
const HTTPS = { 'x-forwarded-proto': 'https' };

type M = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const api = (tk: string | null, method: M, url: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { ...HTTPS, ...(tk ? { authorization: `Bearer ${tk}` } : {}), ...headers }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object, h?: Record<string, string>) => api(token, m, url, p, h);

const amanha = () => { const d = new Date(Date.now() + 2 * 864e5); return d.toISOString().slice(0, 10); };
const depois = () => { const d = new Date(Date.now() + 5 * 864e5); return d.toISOString().slice(0, 10); };
const servico = (extra: object = {}) => ({
  dataServico: amanha(), cliente: 'Cliente de Teste API', endereco: 'Rua das Flores', numero: '100', produto: 'Persiana', quantidade: 2, totalReceber: 150, ...extra,
});

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  gabriellyId = await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS' });
  await pool.query("UPDATE usuarios SET nome = 'Gabrielly Pazello' WHERE id = $1", [gabriellyId]);
  await criarUsuario(pool, { email: 'outra@loja.com', perfil: 'VENDEDOR' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  admin = await entrar(app, 'presidente@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

const gerar = async (usuarioId: string, nome = 'Token de teste') => app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: admin }, payload: { usuarioId, nome } });

describe('token (tela do Presidente)', () => {
  it('só o Presidente gera; aparece uma vez; guardado só com hash; um ativo por usuário; Presidente não ganha token', async () => {
    const semLogin = await app.inject({ method: 'POST', url: '/api/api-tokens', payload: { usuarioId: gabriellyId, nome: 'x' } });
    expect(semLogin.statusCode).toBe(401);
    const func = await entrar(app, 'outra@loja.com');
    expect((await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: func }, payload: { usuarioId: gabriellyId, nome: 'x' } })).statusCode).toBe(403);

    const r = await gerar(gabriellyId, 'Gabrielly - agente');
    expect(r.statusCode, r.body).toBe(201);
    token = r.json().token;
    expect(token).toMatch(/^dhc_[\w-]{40,}$/);
    const { rows } = await pool.query('SELECT token_hash, prefixo FROM api_tokens WHERE id = $1', [r.json().id]);
    expect(rows[0].token_hash).toHaveLength(64);
    expect(rows[0].token_hash).not.toContain(token);
    expect(token.startsWith(rows[0].prefixo)).toBe(true);
    const lista = await app.inject({ method: 'GET', url: '/api/api-tokens', headers: { cookie: admin } });
    expect(JSON.stringify(lista.json())).not.toContain(token); // nunca de novo
    expect((await gerar(gabriellyId)).statusCode).toBe(409); // já tem um ativo
    const adminId = (await pool.query("SELECT id FROM usuarios WHERE perfil = 'ADMIN'")).rows[0].id;
    expect((await gerar(adminId)).statusCode).toBe(409);
    const outro = await gerar((await pool.query("SELECT id FROM usuarios WHERE email = 'outra@loja.com'")).rows[0].id);
    outroToken = outro.json().token;
    const aud = await pool.query("SELECT acao, detalhes FROM auditoria_log WHERE acao = 'Token da API gerado'");
    expect(aud.rows.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(aud.rows)).not.toContain(token);
  });
});

describe('autenticação, HTTPS e permissões', () => {
  it('HTTPS atrás do proxy: sem X-Forwarded-Proto=https recusa; com ele aceita', async () => {
    const http = await app.inject({ method: 'GET', url: '/api/v1/ping', headers: { authorization: `Bearer ${token}` } });
    expect(http.statusCode).toBe(403);
    expect(http.json()).toMatchObject({ sucesso: false, codigo: 'HTTPS_OBRIGATORIO' });
    const ok = await g('GET', '/api/v1/ping');
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ sucesso: true, fuso: 'America/Sao_Paulo', https: true, usuario: { nome: 'Gabrielly Pazello (API)' } });
    expect(ok.json().agora).toMatch(/-03:00$/);
    expect(ok.json().permissoes.terceirizados).toBe(true);
    expect(Object.keys(ok.json().permissoes).sort()).toEqual(['agenda', 'chat', 'clientes', 'financeiro', 'orcamentos', 'pedidos', 'podeVerCustos', 'social', 'socialEditar', 'terceirizados']);
    expect(ok.json().versaoSistema).toMatch(/^\d+\.\d+\.\d+$/);
    expect((await api(outroToken, 'GET', '/api/v1/ping')).json().permissoes).toMatchObject({ terceirizados: false, financeiro: false, podeVerCustos: false });
  });
  it('GET /docs devolve o documento vigente e exige token', async () => {
    const r = await g('GET', '/api/v1/docs');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/markdown/);
    expect(r.body).toMatch(/^# API da Gabrielly/);
    expect((await api(null, 'GET', '/api/v1/docs')).json()).toMatchObject({ codigo: 'NAO_AUTENTICADO' });
  });
  it('sem token, token errado e cookie de sessão não valem; token não vale fora de /api/v1', async () => {
    expect((await api(null, 'GET', '/api/v1/ping')).json()).toMatchObject({ sucesso: false, codigo: 'NAO_AUTENTICADO' });
    expect((await api('dhc_errado', 'GET', '/api/v1/ping')).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/ping', headers: { ...HTTPS, cookie: admin } })).statusCode).toBe(401);
    expect((await api(token, 'GET', '/api/clientes')).statusCode).toBe(401);
  });
  it('herda as permissões do usuário: sem terceirizados.gerenciar, 403 na API (e na tela)', async () => {
    const r = await api(outroToken, 'GET', '/api/v1/terceirizados');
    expect(r.statusCode).toBe(403);
    expect(r.json()).toMatchObject({ sucesso: false, codigo: 'SEM_PERMISSAO' });
    const tela = await entrar(app, 'outra@loja.com');
    expect((await app.inject({ method: 'GET', url: `/api/servicos-terceirizados?de=2026-01-01&ate=2026-12-31`, headers: { cookie: tela } })).statusCode).toBe(403);
    // Funcionário (Gabrielly) tem terceirizados.gerenciar desde a 0.0.95: opera pela tela e pela API.
    const dela = await entrar(app, 'gabrielly@loja.com');
    expect((await app.inject({ method: 'GET', url: `/api/servicos-terceirizados?de=2026-01-01&ate=2026-12-31`, headers: { cookie: dela } })).statusCode).toBe(200);
  });
  it('erros em JSON claro: validação, rota inexistente, sem DELETE', async () => {
    const v = await g('POST', '/api/v1/terceirizados', { cliente: 'x' });
    expect(v.statusCode).toBe(400);
    expect(v.json()).toMatchObject({ sucesso: false, codigo: 'VALIDACAO' });
    expect(v.json().mensagem).toBeTruthy();
    expect((await g('GET', '/api/v1/nada')).json()).toMatchObject({ codigo: 'ROTA_INEXISTENTE' });
    expect((await g('DELETE', '/api/v1/terceirizados/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });
});

describe('ACEITE: serviço terceirizado de ponta a ponta', () => {
  let id: string;
  it('cria (com Idempotency-Key), vê na Agenda, move a data, conclui e cancela; auditoria como "Gabrielly (API)"', async () => {
    const chave = 'aceite-0001-criar';
    const c = await g('POST', '/api/v1/terceirizados', servico({ horaInicio: '09:00', duracaoHoras: 2 }), { 'idempotency-key': chave });
    expect(c.statusCode, c.body).toBe(201);
    id = c.json().servico.id;
    expect(c.json().servico).toMatchObject({ situacao: 'AGENDADO', status: 'A_RECEBER', totalReceber: '150.00' });

    // Tentativa repetida (mesma chave, mesmo corpo): não duplica.
    const rep = await g('POST', '/api/v1/terceirizados', servico({ horaInicio: '09:00', duracaoHoras: 2 }), { 'idempotency-key': chave });
    expect(rep.statusCode).toBe(200);
    expect(rep.json()).toMatchObject({ idempotenteRepetido: true, servico: { id } });
    expect((await pool.query('SELECT count(*)::int AS n FROM servicos_terceirizados')).rows[0].n).toBe(1);
    // Mesma chave com outro corpo: recusa.
    const outro = await g('POST', '/api/v1/terceirizados', servico({ produto: 'Cortina' }), { 'idempotency-key': chave });
    expect(outro.statusCode).toBe(422);
    expect(outro.json().codigo).toBe('CHAVE_REUTILIZADA');

    // Na Agenda, já espelhado (data/hora com fuso explícito).
    const ag = await g('GET', `/api/v1/agenda?de=${amanha()}&ate=${amanha()}`);
    expect(ag.statusCode, ag.body).toBe(200);
    expect(ag.json().terceirizados.map((s: { id: string }) => s.id)).toContain(id);
    expect(ag.json().fuso).toBe('America/Sao_Paulo');
    expect(ag.json().terceirizados[0].inicio).toMatch(/T09:00:00-03:00$/);

    // Move a data (edição parcial).
    const mv = await g('PATCH', `/api/v1/terceirizados/${id}`, { dataServico: depois() });
    expect(mv.statusCode, mv.body).toBe(200);
    expect(mv.json().servico).toMatchObject({ dataServico: depois(), horaInicio: '09:00', totalReceber: '150.00' });
    expect((await g('GET', `/api/v1/agenda?de=${amanha()}&ate=${amanha()}`)).json().terceirizados).toHaveLength(0);
    expect((await g('GET', `/api/v1/agenda?de=${depois()}&ate=${depois()}`)).json().terceirizados).toHaveLength(1);

    // Conclui.
    const cc = await g('POST', `/api/v1/terceirizados/${id}/concluir`);
    expect(cc.statusCode, cc.body).toBe(200);
    expect(cc.json().servico).toMatchObject({ situacao: 'CONCLUIDO', status: 'A_RECEBER' });
    expect((await g('POST', `/api/v1/terceirizados/${id}/concluir`)).statusCode).toBe(409);

    // Cancela (precisa de motivo); sai da Agenda e do A receber; fica na lista com o motivo; não aceita baixa nem edição.
    expect((await g('POST', `/api/v1/terceirizados/${id}/cancelar`, { motivo: 'x' })).statusCode).toBe(400);
    const ca = await g('POST', `/api/v1/terceirizados/${id}/cancelar`, { motivo: 'Cliente desistiu' });
    expect(ca.statusCode, ca.body).toBe(200);
    expect(ca.json().servico).toMatchObject({ situacao: 'CANCELADO', motivoCancelamento: 'Cliente desistiu' });
    expect((await g('GET', `/api/v1/agenda?de=${depois()}&ate=${depois()}`)).json().terceirizados).toHaveLength(0);
    const lista = await g('GET', `/api/v1/terceirizados?de=${amanha()}&ate=${depois()}&cliente=teste`);
    expect(lista.json().servicos[0]).toMatchObject({ id, situacao: 'CANCELADO', motivoCancelamento: 'Cliente desistiu' });
    const areceber = await app.inject({ method: 'GET', url: `/api/servicos-terceirizados?de=${amanha()}&ate=${depois()}&status=A_RECEBER`, headers: { cookie: admin } });
    expect(areceber.json().servicos).toHaveLength(0);
    expect(areceber.json().total).toBe('0');
    const baixa = await app.inject({ method: 'POST', url: '/api/servicos-terceirizados/baixa', headers: { cookie: admin }, payload: { ids: [id], dataRecebimento: depois() } });
    expect(baixa.statusCode).toBe(409);
    expect((await g('PATCH', `/api/v1/terceirizados/${id}`, { produto: 'Outro' })).statusCode).toBe(409);

    // Auditoria: toda escrita como "Gabrielly Pazello (API)", com antes/depois.
    const { rows } = await pool.query("SELECT acao, usuario_nome, detalhes FROM auditoria_log WHERE usuario_nome = 'Gabrielly Pazello (API)' ORDER BY em");
    const acoes = rows.map((r) => r.acao);
    expect(acoes).toEqual(['Serviço terceirizado criado (API)', 'Serviço terceirizado editado (API)', 'Serviço terceirizado concluído (API)', 'Serviço terceirizado cancelado (API)']);
    expect(rows[1].detalhes.antes.dataServico).toContain(amanha());
    expect(rows[1].detalhes.depois.dataServico).toContain(depois());
    expect(rows[3].detalhes.antes.situacao).toBe('CONCLUIDO');
    expect(rows[3].detalhes.depois).toMatchObject({ situacao: 'CANCELADO', motivoCancelamento: 'Cliente desistiu' });
  });

  it('conflito de agenda e de 2h30 voltam na resposta; só grava com confirmarConflito', async () => {
    const a = await g('POST', '/api/v1/terceirizados', servico({ horaInicio: '14:00', duracaoHoras: 2 }));
    expect(a.statusCode, a.body).toBe(201);
    const b = await g('POST', '/api/v1/terceirizados', servico({ cliente: 'Outro Cliente', horaInicio: '16:30', duracaoHoras: 1 }));
    expect(b.statusCode).toBe(409);
    expect(b.json()).toMatchObject({ sucesso: false, codigo: 'CONFLITO_AGENDA', exigeConfirmacao: true });
    expect(b.json().conflitos.length).toBeGreaterThan(0);
    const ok = await g('POST', '/api/v1/terceirizados', servico({ cliente: 'Outro Cliente', horaInicio: '16:30', duracaoHoras: 1, confirmarConflito: true }));
    expect(ok.statusCode, ok.body).toBe(201);
  });

  it('tabela de itens em leitura e leitura por período/status', async () => {
    await pool.query("INSERT INTO tabela_instalacao_terceirizada (loja_id, produto, valor_unidade) SELECT id, 'Persiana Rolô', 75 FROM lojas LIMIT 1");
    const t = await g('GET', '/api/v1/terceirizados/tabela-itens');
    expect(t.json().itens[0]).toMatchObject({ produto: 'Persiana Rolô', valorUnidade: '75.00' });
    const l = await g('GET', `/api/v1/terceirizados?de=${amanha()}&ate=${depois()}&situacao=AGENDADO&status=A_RECEBER`);
    expect(l.json().total).toBe(2);
  });
});

describe('agenda: visita, ligação e compromisso pessoal; clientes', () => {
  let clienteId: string;
  it('busca cliente por nome e telefone e lê o cadastro', async () => {
    const dela = await entrar(app, 'gabrielly@loja.com');
    const c = await app.inject({ method: 'POST', url: '/api/clientes', headers: { cookie: dela }, payload: { nomeCompleto: 'Maria Souza', telefoneWhatsapp: '11 98765-4321', logradouro: 'Rua A', numero: '10', cidade: 'São Paulo', uf: 'SP' } });
    expect(c.statusCode, c.body).toBe(201);
    clienteId = c.json().cliente.id;
    const porNome = await g('GET', '/api/v1/clientes?busca=maria');
    expect(porNome.json().clientes[0]).toMatchObject({ id: clienteId, nome: 'Maria Souza' });
    const porTel = await g('GET', '/api/v1/clientes?busca=98765-4321');
    expect(porTel.json().clientes[0].id).toBe(clienteId);
    expect((await g('GET', `/api/v1/clientes/${clienteId}`)).json().cliente).toMatchObject({ cidade: 'São Paulo', ativo: true });
    expect((await g('GET', '/api/v1/clientes?busca=a')).statusCode).toBe(400);
  });

  it('visita (medição): cria, remarca com fuso e cancela', async () => {
    const dia = depois();
    const c = await g('POST', '/api/v1/visitas', { clienteId, inicio: `${dia}T10:00`, duracaoHoras: 1 }, { 'idempotency-key': 'visita-0001-aaaa' });
    expect(c.statusCode, c.body).toBe(201);
    expect(c.json().visita.inicio).toBe(`${dia}T10:00:00-03:00`);
    const id = c.json().visita.id;
    const rep = await g('POST', '/api/v1/visitas', { clienteId, inicio: `${dia}T10:00`, duracaoHoras: 1 }, { 'idempotency-key': 'visita-0001-aaaa' });
    expect(rep.json().idempotenteRepetido).toBe(true);
    expect((await pool.query('SELECT count(*)::int AS n FROM medicoes')).rows[0].n).toBe(1);
    const r = await g('PATCH', `/api/v1/visitas/${id}`, { inicio: `${dia}T11:00:00-03:00` });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().visita.inicio).toBe(`${dia}T11:00:00-03:00`);
    const x = await g('POST', `/api/v1/visitas/${id}/cancelar`, { motivo: 'Cliente remarcou' });
    expect(x.json().visita.status).toBeTruthy();
    expect(x.json().visita.motivoCancelamento).toBe('Cliente remarcou');
  });

  it('ligação e compromisso pessoal: criam, aparecem na Agenda com tipo, conferem conflito e concluem/cancelam', async () => {
    const dia = depois();
    const l = await g('POST', '/api/v1/compromissos', { tipo: 'LIGACAO', titulo: 'Ligar para Maria', inicio: `${dia}T15:00`, duracaoHoras: 0.5, clienteId });
    expect(l.statusCode, l.body).toBe(201);
    expect(l.json().compromisso).toMatchObject({ tipo: 'LIGACAO', status: 'AGENDADA' });
    const p = await g('POST', '/api/v1/compromissos', { tipo: 'PESSOAL', titulo: 'Dentista', inicio: `${dia}T15:30` });
    expect(p.statusCode).toBe(409);
    expect(p.json().codigo).toBe('CONFLITO_AGENDA');
    const p2 = await g('POST', '/api/v1/compromissos', { tipo: 'PESSOAL', titulo: 'Dentista', inicio: `${dia}T15:30`, confirmarConflito: true });
    expect(p2.statusCode, p2.body).toBe(201);
    const ag = (await g('GET', `/api/v1/agenda?de=${dia}&ate=${dia}`)).json();
    expect(ag.reunioes.map((x: { tipo: string }) => x.tipo).sort()).toEqual(['LIGACAO', 'PESSOAL']);
    expect(ag.reunioes[0].dataInicio).toMatch(/-03:00$/);
    const idL = l.json().compromisso.id;
    expect((await g('POST', `/api/v1/compromissos/${idL}/concluir`)).json().compromisso.status).toBe('REALIZADA');
    const idP = p2.json().compromisso.id;
    const ed = await g('PATCH', `/api/v1/compromissos/${idP}`, { inicio: `${dia}T19:00`, confirmarConflito: true });
    expect(ed.statusCode, ed.body).toBe(200);
    expect(ed.json().compromisso.inicio).toBe(`${dia}T19:00:00-03:00`);
    expect((await g('POST', `/api/v1/compromissos/${idP}/cancelar`, { motivo: 'Desmarcou' })).json().compromisso.status).toBe('CANCELADA');
    const { rows } = await pool.query("SELECT acao FROM auditoria_log WHERE usuario_nome = 'Gabrielly Pazello (API)' AND tipo = 'AGENDA' ORDER BY em");
    expect(rows.length).toBeGreaterThanOrEqual(8);
  });

  it('migração 0090: serviço já RECEBIDO vira CONCLUIDO, os demais ficam AGENDADO (reaplicar é seguro)', async () => {
    const r1 = await g('POST', '/api/v1/terceirizados', servico({ cliente: 'Cliente Pago' }));
    const r2 = await g('POST', '/api/v1/terceirizados', servico({ cliente: 'Cliente Aberto' }));
    await pool.query("UPDATE servicos_terceirizados SET status = 'RECEBIDO', situacao = 'AGENDADO', data_recebimento = CURRENT_DATE WHERE id = $1", [r1.json().servico.id]);
    const { readFileSync } = await import('node:fs');
    await pool.query(readFileSync(new URL('../db/migracoes/0090_api_gabrielly.sql', import.meta.url), 'utf-8'));
    const q = await pool.query('SELECT id, situacao FROM servicos_terceirizados WHERE id = ANY($1)', [[r1.json().servico.id, r2.json().servico.id]]);
    expect(Object.fromEntries(q.rows.map((x) => [x.id, x.situacao]))).toEqual({ [r1.json().servico.id]: 'CONCLUIDO', [r2.json().servico.id]: 'AGENDADO' });
  });

  it('erro de banco nunca vaza; HTTPS aceita a cadeia "https,http" que o proxy do Next monta', async () => {
    const r = await g('GET', '/api/v1/clientes/not-a-uuid');
    expect(r.statusCode).toBe(404);
    expect(JSON.stringify(r.json())).not.toMatch(/SELECT|pg_|relation/i);
    const cadeia = await api(token, 'GET', '/api/v1/ping', undefined, { 'x-forwarded-proto': 'https,http' });
    expect(cadeia.statusCode).toBe(200);
  });
});
