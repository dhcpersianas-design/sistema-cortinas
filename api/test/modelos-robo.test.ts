import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/**
 * Campos do robô nos modelos prontos (Gabriel, 19/12/2026): a Gabrielly (API, /api/v1/modelos-robo) completa
 * código, limites e folga de um modelo já cadastrado na tela; só o Presidente (tela "Modelos do robô",
 * /api/modelos-robo) liga a chave liberado_robo. Nunca mexe em preço, produto, acessório nem cria modelo
 * novo. "Completo" (20/12/2026, pedido do Gabriel) só exige o CÓDIGO: limites de largura/altura/área são
 * um teto opcional por cima do que o sistema já aceita, não uma condição para ligar a chave.
 */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, token: string, modeloCortina: string, modeloPersiana: string;
const HTTPS = { 'x-forwarded-proto': 'https' };

type M = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const api = (tk: string | null, method: M, url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...HTTPS, ...(tk ? { authorization: `Bearer ${tk}` } : {}) }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object) => api(token, m, url, p);
const tela = (cookie: string, method: M, url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  const gabriellyId = await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  admin = await entrar(app, 'presidente@loja.com');
  token = (await tela(admin, 'POST', '/api/api-tokens', { usuarioId: gabriellyId, nome: 'teste' })).json().token as string;

  const c = await tela(admin, 'POST', '/api/catalogo/modelos-cortina', {
    nome: 'Wave Linho', confeccao: 'WAVE', tecidoSku: 'TEC-001', trilhoSku: 'TRI-001', acessorios: [],
  });
  modeloCortina = c.json().id;
  const p = await tela(admin, 'POST', '/api/catalogo/modelos-persiana', {
    nome: 'Rolô Solar manual', sku: 'PER-001', acionamento: 'MANUAL', ladoComando: 'ESQUERDO', possuiBando: false, extras: [],
  });
  modeloPersiana = p.json().id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('API da Gabrielly: completar modelo para o robô', () => {
  it('GET lista os dois tipos com "completo" calculado', async () => {
    const r = await g('GET', '/api/v1/modelos-robo');
    expect(r.statusCode).toBe(200);
    const lista = r.json().modelos;
    expect(lista).toHaveLength(2);
    for (const m of lista) expect(m.completo).toBe(false);
  });

  it('PATCH completa código e limites da cortina; liberado_robo continua falso', async () => {
    const r = await g('PATCH', `/api/v1/modelos-robo/CORTINA/${modeloCortina}`, {
      codigoRobo: 'wave-tra', larguraMinM: '0,80', larguraMaxM: '4', alturaMinM: '1', alturaMaxM: '3', folgaLarguraM: 0, folgaAlturaM: '0,10',
    });
    expect(r.statusCode, r.body).toBe(200);
    const m = r.json().modelo;
    expect(m).toMatchObject({ codigoRobo: 'WAVE-TRA', liberadoRobo: false, larguraMinM: '0.80', larguraMaxM: '4.00', folgaAlturaM: '0.10' });
    expect(m.completo).toBe(true);
  });

  it('PATCH completa a persiana e liga motorizavel; sem folga não entra (não é cortina)', async () => {
    const r = await g('PATCH', `/api/v1/modelos-robo/PERSIANA/${modeloPersiana}`, {
      codigoRobo: 'rolo-ts1', larguraMaxM: '2,80', alturaMaxM: '2,60', areaMaxM2: '6', motorizavel: true,
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().modelo).toMatchObject({ codigoRobo: 'ROLO-TS1', liberadoRobo: false, motorizavel: true, areaMaxM2: '6.00' });
    expect(r.json().modelo.completo).toBe(true);
  });

  it('recusa código repetido entre as duas tabelas da mesma empresa', async () => {
    const r = await g('PATCH', `/api/v1/modelos-robo/PERSIANA/${modeloPersiana}`, { codigoRobo: 'WAVE-TRA' });
    expect(r.statusCode).toBe(400);
    expect(r.json().erro).toMatch(/já está em uso/);
  });

  it('recusa largura mínima maior ou igual à máxima', async () => {
    const r = await g('PATCH', `/api/v1/modelos-robo/CORTINA/${modeloCortina}`, { larguraMinM: '3', larguraMaxM: '2' });
    expect(r.statusCode).toBe(400);
  });

  it('nunca muda preço, produto nem conteúdo do modelo (só os campos do robô)', async () => {
    const antes = (await tela(admin, 'GET', '/api/catalogo/modelos-persiana')).json().modelos.find((x: { id: string }) => x.id === modeloPersiana);
    await g('PATCH', `/api/v1/modelos-robo/PERSIANA/${modeloPersiana}`, { alturaMinM: '0,50' });
    const depois = (await tela(admin, 'GET', '/api/catalogo/modelos-persiana')).json().modelos.find((x: { id: string }) => x.id === modeloPersiana);
    expect(depois).toMatchObject({ sku: antes.sku, acionamento: antes.acionamento, ladoComando: antes.ladoComando });
  });

  it('quem não tem modelos.criar (vendedor comum) não acessa', async () => {
    const vendedorId = await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
    const tokenVendedor = (await tela(admin, 'POST', '/api/api-tokens', { usuarioId: vendedorId, nome: 'Token de teste' })).json().token as string;
    expect((await api(tokenVendedor, 'GET', '/api/v1/modelos-robo')).statusCode).toBe(403);
  });
});

describe('Tela do admin: "Modelos do robô" liga/desliga liberado_robo', () => {
  it('Gabrielly (MASTER_VENDAS, sem catalogo.editar) não acessa a tela do admin', async () => {
    const sessaoGabrielly = await entrar(app, 'gabrielly@loja.com');
    expect((await tela(sessaoGabrielly, 'GET', '/api/modelos-robo')).statusCode).toBe(403);
  });

  it('GET lista para o admin; modelo completo pode ser liberado', async () => {
    const lista = (await tela(admin, 'GET', '/api/modelos-robo')).json().modelos;
    const cortina = lista.find((m: { id: string }) => m.id === modeloCortina);
    expect(cortina.completo).toBe(true);
    const r = await tela(admin, 'PATCH', `/api/modelos-robo/CORTINA/${modeloCortina}/liberar`, { liberar: true });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ id: modeloCortina, liberadoRobo: true });
  });

  it('recusa liberar modelo incompleto', async () => {
    const p = await tela(admin, 'POST', '/api/catalogo/modelos-persiana', {
      nome: 'Rolô Blackout manual', sku: 'PER-002', acionamento: 'MANUAL', ladoComando: 'DIREITO', possuiBando: false, extras: [],
    });
    const r = await tela(admin, 'PATCH', `/api/modelos-robo/PERSIANA/${p.json().id}/liberar`, { liberar: true });
    expect(r.statusCode).toBe(400);
  });

  it('editar pela API da Gabrielly desliga de novo a chave liberada', async () => {
    expect((await tela(admin, 'GET', '/api/modelos-robo')).json().modelos.find((m: { id: string }) => m.id === modeloCortina).liberadoRobo).toBe(true);
    await g('PATCH', `/api/v1/modelos-robo/CORTINA/${modeloCortina}`, { folgaAlturaM: '0,15' });
    expect((await tela(admin, 'GET', '/api/modelos-robo')).json().modelos.find((m: { id: string }) => m.id === modeloCortina).liberadoRobo).toBe(false);
  });

  it('desligar não exige completo', async () => {
    const r = await tela(admin, 'PATCH', `/api/modelos-robo/CORTINA/${modeloCortina}/liberar`, { liberar: false });
    expect(r.statusCode).toBe(200);
  });

  it('libera com só o código, sem nenhum limite preenchido (Gabriel, 20/12/2026: limite é opcional, não condição)', async () => {
    const p = await tela(admin, 'POST', '/api/catalogo/modelos-persiana', {
      nome: 'Rolô Screen sem limite', sku: 'PER-003', acionamento: 'MANUAL', ladoComando: 'DIREITO', possuiBando: false, extras: [],
    });
    const id = p.json().id;
    await g('PATCH', `/api/v1/modelos-robo/PERSIANA/${id}`, { codigoRobo: 'SCREEN-SL' });
    const lista = (await tela(admin, 'GET', '/api/modelos-robo')).json().modelos;
    expect(lista.find((m: { id: string }) => m.id === id).completo).toBe(true);
    const r = await tela(admin, 'PATCH', `/api/modelos-robo/PERSIANA/${id}/liberar`, { liberar: true });
    expect(r.statusCode, r.body).toBe(200);
  });
});

describe('Acionamento como campo do item quando o modelo é motorizável (Gabriel, 19/12/2026)', () => {
  let clienteId: string, orcId: string;
  beforeAll(async () => {
    clienteId = (await tela(admin, 'POST', '/api/clientes', { nomeCompleto: 'Cliente Motorizável', telefoneWhatsapp: '11 95555-4444' })).json().cliente.id;
    orcId = (await g('POST', '/api/v1/orcamentos', { clienteId, titulo: 'Teste motorizável' })).json().orcamento.id;
  });

  it('modelo MANUAL com motorizavel=true aceita item MOTORIZADO (entra motor e controle)', async () => {
    const i = await g('POST', `/api/v1/orcamentos/${orcId}/itens`, {
      tipo: 'PERSIANA', ambiente: 'Sala', modeloId: modeloPersiana, larguraM: 1.4, alturaM: 1.6, acionamento: 'MOTORIZADO',
    });
    expect(i.statusCode, i.body).toBe(201);
    const comps = (await g('GET', `/api/v1/orcamentos/${orcId}/itens/${i.json().itemId}/componentes`)).json().item.componentes;
    expect(comps.map((c: { sku: string }) => c.sku)).toEqual(expect.arrayContaining(['MOT-001', 'INS-008']));
  });

  it('modelo MANUAL sem motorizavel continua recusando item MOTORIZADO', async () => {
    const outro = (await tela(admin, 'POST', '/api/catalogo/modelos-persiana', {
      nome: 'Rolô Blackout manual travado', sku: 'PER-002', acionamento: 'MANUAL', ladoComando: 'DIREITO', possuiBando: false, extras: [],
    })).json().id;
    const r = await g('POST', `/api/v1/orcamentos/${orcId}/itens`, { tipo: 'PERSIANA', ambiente: 'Quarto', modeloId: outro, larguraM: 1, alturaM: 1, acionamento: 'MOTORIZADO' });
    expect(r.statusCode).toBe(400);
    expect(r.json().mensagem ?? r.json().erro).toMatch(/é manual/);
  });
});
