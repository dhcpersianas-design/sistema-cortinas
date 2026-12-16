import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { hojeLoja } from '../src/pedidos/dias-uteis.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string, beto: string, anaId: string;

const req = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const amanha = (hora: number) => { const d = new Date(Date.now() + 864e5); d.setUTCHours(hora + 3, 0, 0, 0); return d.toISOString(); };
const agenda = async (cookie: string) => (await req(cookie, 'GET', `/api/agenda?de=${hojeLoja()}&ate=2099-01-01`)).json();

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  anaId = await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  await criarUsuario(pool, { email: 'beto@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  beto = await entrar(app, 'beto@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('reuniões na agenda única', () => {
  it('marca, aparece na agenda, edita, conclui e cancela', async () => {
    const r = await req(ana, 'POST', '/api/reunioes', { titulo: 'Alinhar fornecedor', dataInicio: amanha(10), duracaoHoras: '1,5', local: 'Loja' });
    expect(r.statusCode, r.body).toBe(200);
    const id = r.json().id;
    let l = (await agenda(ana)).reunioes;
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ titulo: 'Alinhar fornecedor', duracaoHoras: '1.5', status: 'AGENDADA' });

    const e = await req(ana, 'PUT', `/api/reunioes/${id}`, { titulo: 'Alinhar fornecedor (2)', dataInicio: amanha(11), local: 'Loja' });
    expect(e.statusCode, e.body).toBe(200);
    expect((await agenda(ana)).reunioes[0].titulo).toBe('Alinhar fornecedor (2)');

    expect((await req(ana, 'POST', `/api/reunioes/${id}/cancelar`, { motivo: 'x' })).statusCode).toBe(400);
    expect((await req(ana, 'POST', `/api/reunioes/${id}/cancelar`, { motivo: 'Fornecedor remarcou' })).statusCode).toBe(200);
    l = (await agenda(ana)).reunioes;
    expect(l[0]).toMatchObject({ status: 'CANCELADA', motivoCancelamento: 'Fornecedor remarcou' });
    expect((await req(ana, 'POST', `/api/reunioes/${id}/concluir`)).statusCode).toBe(409);
  });

  it('funcionário só vê as dele; admin vê todas e escolhe o responsável; conflito vira aviso', async () => {
    const a = await req(admin, 'POST', '/api/reunioes', { titulo: 'Reunião da Ana', dataInicio: amanha(15), responsavelId: anaId });
    expect(a.statusCode, a.body).toBe(200);
    const b = await req(admin, 'POST', '/api/reunioes', { titulo: 'Outra da Ana', dataInicio: amanha(16), responsavelId: anaId });
    expect(b.json().avisos[0]).toMatch(/já tem compromisso a menos de 2h30/);
    expect((await agenda(ana)).reunioes.map((x: { titulo: string }) => x.titulo)).toContain('Reunião da Ana');
    expect((await agenda(beto)).reunioes).toHaveLength(0);
    expect((await agenda(admin)).reunioes.length).toBeGreaterThanOrEqual(3);
    // beto não enxerga nem mexe na reunião da Ana
    expect((await req(beto, 'GET', `/api/reunioes/${a.json().id}`)).statusCode).toBe(404);
    expect((await req(beto, 'POST', `/api/reunioes/${a.json().id}/concluir`)).statusCode).toBe(404);
    // o responsável escolhido por funcionário é ignorado (fica nele mesmo)
    const c = await req(beto, 'POST', '/api/reunioes', { titulo: 'Do Beto', dataInicio: amanha(9), responsavelId: anaId });
    expect((await agenda(beto)).reunioes.map((x: { titulo: string }) => x.titulo)).toEqual(['Do Beto']);
    expect(c.statusCode).toBe(200);
  });

  it('recusa dados inválidos', async () => {
    expect((await req(ana, 'POST', '/api/reunioes', { titulo: '', dataInicio: amanha(9) })).statusCode).toBe(400);
    expect((await req(ana, 'POST', '/api/reunioes', { titulo: 'Ok', dataInicio: 'ontem' })).statusCode).toBe(400);
    expect((await req(ana, 'POST', '/api/reunioes', { titulo: 'Ok', dataInicio: amanha(9), clienteId: '00000000-0000-4000-8000-000000000009' })).statusCode).toBe(404);
  });
});

describe('instalação não se marca direto na Agenda (0.0.119, só avisa)', () => {
  it('avisa quando a reunião repete cliente e dia de um serviço terceirizado, e quando cita instalação; não bloqueia', async () => {
    await pool.query('DELETE FROM servicos_terceirizados');
    const dia = amanha(10).slice(0, 10);
    await pool.query(`INSERT INTO servicos_terceirizados (loja_id, data_servico, cliente, numero_pedido, pedido, endereco, numero, produto, quantidade, total_receber)
      VALUES ('00000000-0000-0000-0000-000000000001', $1, 'Cliente Teste Um', 9001, '9001', 'Rua A', '10', 'Persiana', 1, 100)`, [dia]);
    const a = await req(admin, 'POST', '/api/reunioes', { titulo: 'Visita Cliente Teste Um', dataInicio: amanha(14) });
    expect(a.statusCode).toBe(200);
    expect(a.json().avisos.join(' ')).toMatch(/Serviço terceirizado nº 9001/);
    const b = await req(admin, 'POST', '/api/reunioes', { titulo: 'Instalação do João', dataInicio: amanha(20) });
    expect(b.statusCode).toBe(200);
    expect(b.json().avisos.join(' ')).toMatch(/parece uma instalação/);
    const c = await req(admin, 'POST', '/api/reunioes', { titulo: 'Alinhar compras', dataInicio: amanha(23) });
    expect(c.json().avisos.join(' ')).not.toMatch(/parece uma instalação|Serviço terceirizado nº/);
  });
});
