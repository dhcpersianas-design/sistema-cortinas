import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { definirEnvio, enviarLembretes, limparCacheChaves, type Mensagem } from '../src/push/servico.js';

/** Avisos da Agenda no celular (0.0.120). O envio real é trocado por um de mentira; dados fictícios. */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string, anaId: string, admId: string;
const enviados: { endpoint: string; m: Mensagem }[] = [];
let resposta: 'ok' | 'expirada' | 'erro' = 'ok';
const req = (cookie: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const sub = (n: string) => ({ endpoint: `https://push.exemplo.com/${n}`, keys: { p256dh: 'BPchaveFicticiaDeTesteParaOAparelho1234567890', auth: 'authFicticio123' } });

beforeAll(async () => {
  pool = await bancoLimpo();
  admId = await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  anaId = await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  definirEnvio(async (i, m) => { enviados.push({ endpoint: i.endpoint, m }); return resposta; });
});
afterAll(async () => { definirEnvio(null, app.db); limparCacheChaves(); await app.close(); await pool.end(); });

const reuniao = (titulo: string, quando: string, resp: string) => pool.query(
  "INSERT INTO reunioes (loja_id, titulo, responsavel_id, data_inicio, duracao_horas, local) VALUES ($1, $2, $3, $4, 1, 'Rua das Flores, 10') RETURNING id", [LOJA, titulo, resp, quando]);

describe('avisos da Agenda no celular', () => {
  it('gera as chaves sozinho, inscreve o aparelho e manda o teste', async () => {
    const c = await req(ana, 'GET', '/api/push/chave');
    expect(c.statusCode).toBe(200);
    expect(c.json().chave.length).toBeGreaterThan(40);
    expect((await req(ana, 'GET', '/api/push/chave')).json().chave).toBe(c.json().chave); // estável
    expect((await req(ana, 'POST', '/api/push/inscrever', sub('ana1'))).statusCode).toBe(200);
    expect((await req(ana, 'POST', '/api/push/inscrever', { endpoint: 'http://inseguro', keys: { p256dh: 'x', auth: 'y' } })).statusCode).toBe(400);
    expect((await req(ana, 'GET', `/api/push/estado?endpoint=${encodeURIComponent(sub('ana1').endpoint)}`)).json()).toEqual({ ativo: true, receberTodos: false });
    enviados.length = 0;
    expect((await req(ana, 'POST', '/api/push/teste')).json().enviados).toBe(1);
    expect(enviados[0]!.m.title).toMatch(/ativados/);
  });

  it('só o Presidente pode receber o aviso de todos', async () => {
    const r = await req(ana, 'POST', '/api/push/inscrever', { ...sub('ana2'), receberTodos: true });
    expect(r.json().receberTodos).toBe(false);
    expect((await req(admin, 'POST', '/api/push/inscrever', { ...sub('adm1'), receberTodos: true })).json().receberTodos).toBe(true);
  });

  it('1 hora antes: sai uma vez só, com cliente/título, horário e endereço, para o responsável e para o Presidente', async () => {
    await pool.query('DELETE FROM reunioes');
    await reuniao('Alinhar fornecedor', '2026-12-22T17:00:00Z', anaId); // 14:00 em São Paulo
    enviados.length = 0;
    const agora = new Date('2026-12-22T16:10:00Z'); // faltam 50 min
    const n = await enviarLembretes(app.db, agora);
    expect(n).toBe(3); // 2 aparelhos da Ana + 1 do Presidente (receber de todos)
    const m = enviados.find((e) => e.endpoint.endsWith('ana1'))!.m;
    expect(m.title).toBe('Em 1 hora (14:00) · Reunião');
    expect(m.body).toContain('Alinhar fornecedor');
    expect(m.body).toContain('Rua das Flores, 10');
    expect(await enviarLembretes(app.db, new Date('2026-12-22T16:20:00Z'))).toBe(0); // não repete
  });

  it('véspera: só a partir das 18h do dia anterior e não antes', async () => {
    await pool.query('DELETE FROM reunioes'); await pool.query('DELETE FROM agenda_lembretes');
    await reuniao('Entrega de cortina', '2026-12-23T17:00:00Z', anaId); // 14:00 de 23/12
    enviados.length = 0;
    expect(await enviarLembretes(app.db, new Date('2026-12-22T20:30:00Z'))).toBe(0); // 17:30 em SP
    const n = await enviarLembretes(app.db, new Date('2026-12-22T21:30:00Z')); // 18:30 em SP
    expect(n).toBe(3);
    expect(enviados[0]!.m.title).toBe('Amanhã às 14:00 · Reunião');
    expect(await enviarLembretes(app.db, new Date('2026-12-22T22:30:00Z'))).toBe(0);
    // Remarcou: avisa de novo
    await pool.query("UPDATE reunioes SET data_inicio = '2026-12-23T18:00:00Z'");
    expect(await enviarLembretes(app.db, new Date('2026-12-22T23:00:00Z'))).toBe(3);
  });

  it('marcado depois das 18h da véspera só recebe o de 1 hora; cancelado não avisa; outra pessoa não recebe', async () => {
    await pool.query('DELETE FROM reunioes'); await pool.query('DELETE FROM agenda_lembretes');
    const { rows } = await reuniao('Visita', '2026-12-24T13:00:00Z', admId); // 10:00 de 24/12, do Presidente
    enviados.length = 0;
    await enviarLembretes(app.db, new Date('2026-12-23T21:30:00Z'));
    expect(enviados.every((e) => !e.endpoint.endsWith('ana1'))).toBe(true); // Ana não é responsável nem recebe de todos
    expect(enviados.some((e) => e.endpoint.endsWith('adm1'))).toBe(true);
    await pool.query("UPDATE reunioes SET status = 'CANCELADA' WHERE id = $1", [rows[0].id]);
    enviados.length = 0;
    expect(await enviarLembretes(app.db, new Date('2026-12-24T12:30:00Z'))).toBe(0);
  });

  it('aparelho que não existe mais (expirada) é apagado; desinscrever funciona', async () => {
    await pool.query('DELETE FROM reunioes'); await pool.query('DELETE FROM agenda_lembretes');
    await reuniao('Teste expirada', '2026-12-25T13:00:00Z', anaId);
    resposta = 'expirada';
    await enviarLembretes(app.db, new Date('2026-12-25T12:30:00Z'));
    resposta = 'ok';
    expect((await pool.query("SELECT COUNT(*)::int AS n FROM push_inscricoes WHERE usuario_id = $1", [anaId])).rows[0].n).toBe(0);
    await req(admin, 'POST', '/api/push/desinscrever', { endpoint: sub('adm1').endpoint });
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM push_inscricoes')).rows[0].n).toBe(0);
  });
});
