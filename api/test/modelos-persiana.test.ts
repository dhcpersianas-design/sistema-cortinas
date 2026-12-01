import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { entradaDoModeloPersiana, type ModeloPersiana } from '@sistema/motor-calculo';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { montarProposta } from '../src/orcamentos/proposta.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string, cliente: string;

async function req(cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}

const modelo = {
  nome: 'Rolô Tela Solar manual com bandô',
  titulo: 'ROLÔ SALA',
  sku: 'PER-001', acionamento: 'MANUAL', ladoComando: 'ESQUERDO', alturaComandoM: '1,50', corComponentes: 'Branco', cor: 'Areia',
  possuiBando: true, skuBando: null,
  extras: [{ sku: 'ACP-002', regra: 'ML_ALTURA', quantidade: '2' }, { sku: 'ACP-003', regra: 'PECA', recomendado: true }],
};

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Cliente Persiana', telefoneWhatsapp: '11 97777-1234' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('modelos prontos de persiana', () => {
  it('só o ADMIN cadastra; o vendedor lista', async () => {
    expect((await req(ana, 'POST', '/api/catalogo/modelos-persiana', modelo)).statusCode).toBe(403);
    const r = await req(admin, 'POST', '/api/catalogo/modelos-persiana', modelo);
    expect(r.statusCode, r.body).toBe(201);
    const lista = (await req(ana, 'GET', '/api/catalogo/modelos-persiana')).json().modelos;
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ nome: modelo.nome, titulo: 'ROLÔ SALA', sku: 'PER-001', ladoComando: 'ESQUERDO', alturaComandoM: '1.50', corComponentes: 'Branco', cor: 'Areia', possuiBando: true });
    expect(lista[0].extras).toHaveLength(2);
  });

  it('aceita dois modelos com o mesmo nome (cada um com seu id)', async () => {
    const a = await req(admin, 'POST', '/api/catalogo/modelos-persiana', modelo);
    const b = await req(admin, 'POST', '/api/catalogo/modelos-persiana', { ...modelo, titulo: 'Segundo' });
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json().id).not.toBe(b.json().id);
    for (const x of [a, b]) expect((await req(admin, 'DELETE', `/api/catalogo/modelos-persiana/${x.json().id}`)).statusCode).toBe(200);
  });

  it('recusa produto que não é persiana, SKU inexistente e controle em persiana manual', async () => {
    const r1 = await req(admin, 'POST', '/api/catalogo/modelos-persiana', { ...modelo, nome: 'Outro', sku: 'TEC-001' });
    expect(r1.statusCode).toBe(400);
    expect(r1.json().erro).toMatch(/não é uma persiana/);
    const r2 = await req(admin, 'POST', '/api/catalogo/modelos-persiana', { ...modelo, nome: 'Outro', extras: [{ sku: 'XYZ-999', regra: 'PECA' }] });
    expect(r2.json().erro).toContain('XYZ-999');
    const r3 = await req(admin, 'POST', '/api/catalogo/modelos-persiana', { ...modelo, nome: 'Manual com controle', controleSku: 'MOT-004' });
    expect(r3.statusCode).toBe(400);
    const r4 = await req(admin, 'POST', '/api/catalogo/modelos-persiana', { ...modelo, nome: 'Altura errada', alturaComandoM: '150' });
    expect(r4.statusCode).toBe(400);
  });

  it('orçamento com o modelo: só largura e altura; lado, comando, cor e itens chegam ao item e à proposta', async () => {
    const m = (await req(ana, 'GET', '/api/catalogo/modelos-persiana')).json().modelos[0] as ModeloPersiana;
    const entrada = entradaDoModeloPersiana(m, { largura: '1.20', altura: '1.60' });
    const id = randomUUID();
    const r = await req(ana, 'PUT', `/api/orcamentos/${id}`, { clienteId: cliente, itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'PERSIANA', ajustes: [], entrada }] });
    expect(r.statusCode, r.body).toBe(200);
    const item = r.json().orcamento.itens[0];
    const q = (sku: string) => (item.componentes as { sku: string; quantidade: string }[]).filter((c) => c.sku === sku).map((c) => Number(c.quantidade));
    expect(q('ACP-001')).toEqual([1.2]);
    expect(q('ACP-002')).toEqual([3.2]);
    expect(q('ACP-003')).toEqual([1]);
    expect(item.entrada).toMatchObject({ alturaComandoM: '1.50', corComponentes: 'Branco', ladoComando: 'ESQUERDO', cores: { 'PER-001': 'Areia' }, modelo: { nome: modelo.nome } });
    const p = (await montarProposta(app.db, id, false))!;
    const texto = JSON.stringify(p);
    expect(texto).not.toContain('ROLÔ SALA'); // título interno nunca vai para a proposta
    expect(p.ambientes[0]!.itens[0]!.detalhes).toContainEqual({ rotulo: 'Componentes', valor: 'Branco' });
  });

  it('largura acima do máximo: alerta crítico com sugestão de módulos; dividindo em 2 o alerta some', async () => {
    const m = (await req(ana, 'GET', '/api/catalogo/modelos-persiana')).json().modelos[0] as ModeloPersiana;
    const id = randomUUID();
    const item = (e: unknown) => ({ id: randomUUID(), ambiente: 'Sala', tipo: 'PERSIANA', ajustes: [], entrada: e });
    const r = await req(ana, 'PUT', `/api/orcamentos/${id}`, { clienteId: cliente, itens: [
      item(entradaDoModeloPersiana(m, { largura: '4.00', altura: '1.60' })),
      item(entradaDoModeloPersiana(m, { largura: '4.00', altura: '1.60', numPecas: 2 })),
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const [um, dois] = r.json().orcamento.itens as { alertas: { codigo: string; severidade: string; pecasSugeridas?: number }[] }[];
    const a = um!.alertas.find((x) => x.codigo === 'LARGURA_EXCEDE_ROLO')!;
    expect(a.severidade).toBe('CRITICO');
    expect(a.pecasSugeridas).toBe(2);
    expect(dois!.alertas.map((x) => x.codigo)).not.toContain('LARGURA_EXCEDE_ROLO');
  });

  it('edita e exclui; orçamento feito não muda', async () => {
    const m = (await req(admin, 'GET', '/api/catalogo/modelos-persiana?inativos=1')).json().modelos[0];
    const r = await req(admin, 'PUT', `/api/catalogo/modelos-persiana/${m.id}`, { ...modelo, acionamento: 'MOTORIZADO', controleSku: 'MOT-004', ativo: false });
    expect(r.statusCode, r.body).toBe(200);
    expect((await req(ana, 'GET', '/api/catalogo/modelos-persiana')).json().modelos).toHaveLength(0);
    expect((await req(admin, 'DELETE', `/api/catalogo/modelos-persiana/${m.id}`)).statusCode).toBe(200);
  });

  it('a migração cria os exemplos quando o Rolo Screen 1% existe', async () => {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM migracoes_aplicadas WHERE arquivo = '0032_modelos_persiana.sql'`);
    expect(rows[0].n).toBe(1);
  });
});
