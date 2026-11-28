import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { agruparCiclos, custoDoKm, enderecoCliente, totaisViagem } from '../src/combustivel/calculo.js';
import { d } from '@sistema/motor-calculo';
import { hojeLoja } from '../src/pedidos/dias-uteis.js';

/** Custo de combustível por cliente (interno: só o administrador). Mapa do Google simulado. */

let pool: pg.Pool;
let app: FastifyInstance;      // com chave do mapa (simulado)
let semMapa: FastifyInstance;  // sem chave: km digitado
let admin: string, ana: string, adminSem: string;
let clienteAna: string, clienteSemEndereco: string;
const consultas: { origem: string; destino: string }[] = [];

const BASE = 'Rua Rosamélia de Oliveira, 666 - Curitiba - PR';
const FABRICA = 'Rua Cezinando Dias Paredes, 100 - Curitiba - PR';
const CLIENTE = 'Rua Carlos de Laet, 500 - Hauer - Curitiba - PR';
// Distâncias de mentira (metros) por par de endereços.
const METROS: Record<string, number> = {
  [`${BASE}|${CLIENTE}`]: 12_300, [`${CLIENTE}|${BASE}`]: 12_700,
  [`${BASE}|${FABRICA}`]: 8_000, [`${FABRICA}|${CLIENTE}`]: 15_000,
};
const fetchFalso = (async (_url: string, init: RequestInit) => {
  const h = init.headers as Record<string, string>;
  if (h['X-Goog-Api-Key'] !== 'chave-teste') return new Response('{}', { status: 403 });
  const b = JSON.parse(String(init.body)) as { origin: { address: string }; destination: { address: string } };
  consultas.push({ origem: b.origin.address, destino: b.destination.address });
  const m = METROS[`${b.origin.address}|${b.destination.address}`];
  return new Response(JSON.stringify(m == null ? {} : { routes: [{ distanceMeters: m }] }), { status: 200 });
}) as unknown as typeof fetch;

const PNG = 'data:image/png;base64,' + Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f30000000049454e44ae426082'
  + '00'.repeat(60), 'hex').toString('base64');
const vaos = [{ id: 'v1', ambiente: 'Quarto', descricao: 'Janela', tipo: 'PERSIANA', modo: 'FORA_VAO', larguras: ['1.42'], alturas: ['1.02'] }];
const persiana = {
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MANUAL', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL',
};

async function req(a: FastifyInstance, cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return a.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}
/** As viagens automáticas são calculadas sem segurar a resposta do vendedor: espera aparecerem. */
async function esperarViagem(pedidoOuCliente: string, tipo: string, campo = 'cliente_id') {
  for (let i = 0; i < 50; i++) {
    const { rows } = await pool.query(`SELECT * FROM viagens_combustivel WHERE ${campo} = $1 AND tipo = $2`, [pedidoOuCliente, tipo]);
    if (rows[0] && (rows[0].custo != null || rows[0].pendencia)) return rows[0];
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('viagem não apareceu');
}

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR', podeVerCustos: true });
  app = await appTeste(1000, { chaveMapas: 'chave-teste', fetchMapas: fetchFalso });
  semMapa = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  adminSem = await entrar(semMapa, 'admin@loja.com');
  clienteAna = (await req(app, ana, 'POST', '/api/clientes', {
    nomeCompleto: 'Maria Souza', telefoneWhatsapp: '41 98765-4321', logradouro: 'Rua Carlos de Laet', numero: '500', bairro: 'Hauer', cidade: 'Curitiba', uf: 'PR',
  })).json().cliente.id;
  clienteSemEndereco = (await req(app, ana, 'POST', '/api/clientes', { nomeCompleto: 'Carlos Lima', telefoneWhatsapp: '41 98888-1111' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await semMapa.close(); await pool.end(); });

describe('conta do combustível (regras puras)', () => {
  it('km / 8 km por litro x R$ 6,50', () => {
    expect(custoDoKm(d('100'), '8', '6.50')).toEqual({ litros: '12.50', custo: '81.25' });
    // Rota do print: 12,3 + 12,7 (medição) + 8 + 15 + 12,7 (instalação) = 60,7 km
    expect(totaisViagem([{ km: '12.30' }, { km: '12.70' }], '8', '6.50')).toEqual({ kmTotal: '25.00', litros: '3.13', custo: '20.31' });
    expect(totaisViagem([{ km: '8.00' }, { km: null }], '8', '6.50')).toEqual({ kmTotal: null, litros: null, custo: null });
  });

  it('ciclo de 30 dias começa na primeira viagem; depois disso começa do zero', () => {
    const c = agruparCiclos([{ data: '2026-12-01' }, { data: '2026-12-30' }, { data: '2026-12-31' }, { data: '2027-02-15' }]);
    expect(c.map((x) => [x.inicio, x.fim, x.viagens.length])).toEqual([
      ['2026-12-01', '2026-12-30', 2], ['2026-12-31', '2027-01-29', 1], ['2027-02-15', '2027-03-16', 1],
    ]);
  });

  it('endereço do cliente em uma linha; sem rua ou cidade fica nulo', () => {
    expect(enderecoCliente({ logradouro: 'Rua A', numero: '10', bairro: 'Hauer', cidade: 'Curitiba', uf: 'pr', cep: null }))
      .toBe('Rua A, 10 - Hauer - Curitiba - PR');
    expect(enderecoCliente({ logradouro: null, numero: null, bairro: null, cidade: 'Curitiba', uf: 'PR', cep: null })).toBeNull();
  });
});

describe('confidencial: só o administrador', () => {
  it('vendedor (mesmo com acesso a custos) não vê nada de combustível', async () => {
    for (const url of ['/api/combustivel/config', '/api/combustivel/relatorio', `/api/combustivel/clientes/${clienteAna}`]) {
      expect((await req(app, ana, 'GET', url)).statusCode, url).toBe(403);
    }
    expect((await req(app, ana, 'POST', '/api/combustivel/viagens', { clienteId: clienteAna, tipo: 'VISITA', data: hojeLoja() })).statusCode).toBe(403);
  });

  it('configuração nasce com os valores do Gabriel e pode ser alterada', async () => {
    const c = (await req(app, admin, 'GET', '/api/combustivel/config')).json();
    expect(c.config).toMatchObject({ enderecoBase: BASE, nomeFabrica: 'Slim Persianas', enderecoFabrica: FABRICA, kmPorLitro: '8.00', precoLitro: '6.50' });
    expect(c.mapaConfigurado).toBe(true);
    expect((await req(semMapa, adminSem, 'GET', '/api/combustivel/config')).json().mapaConfigurado).toBe(false);
    expect((await req(app, admin, 'PUT', '/api/combustivel/config', { ...c.config, kmPorLitro: '0' })).statusCode).toBe(400);
    const r = await req(app, admin, 'PUT', '/api/combustivel/config', { ...c.config, precoLitro: '6,50' });
    expect(r.statusCode, r.body).toBe(200);
  });
});

describe('viagens automáticas: medição e instalação', () => {
  let pedidoId: string;

  it('medição registrada vira viagem base -> cliente -> base com km do mapa', async () => {
    const orc = randomUUID();
    expect((await req(app, ana, 'PUT', `/api/orcamentos/${orc}`, {
      clienteId: clienteAna, titulo: 'Casa', condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', parcelas: 1, formaPagamento: 'PIX', medidasConferidas: true },
      itens: [{ id: randomUUID(), ambiente: 'Quarto', tipo: 'PERSIANA', entrada: persiana, ajustes: [] }],
    })).statusCode).toBe(200);
    await req(app, ana, 'POST', `/api/orcamentos/${orc}/status`, { status: 'ENVIADO' });
    const med = (await req(app, ana, 'POST', '/api/medicoes', { clienteId: clienteAna, orcamentoId: orc, dataAgendada: new Date().toISOString() })).json().medicao;
    const reg = await req(app, ana, 'POST', `/api/medicoes/${med.id}/registro`, { registroId: randomUUID(), vaos, realizadaEm: new Date().toISOString() });
    expect(reg.statusCode, reg.body).toBe(201);
    expect(reg.body).not.toContain('combust'); // nada disso volta para o vendedor
    const v = await esperarViagem(clienteAna, 'MEDICAO');
    expect(v.km_total).toBe('25.00');
    expect(v.custo).toBe('20.31');
    expect(v.trechos.map((t: { de: string; para: string; fonte: string }) => `${t.de}>${t.para}:${t.fonte}`)).toEqual(['BASE>CLIENTE:MAPA', 'CLIENTE>BASE:MAPA']);
    expect(consultas.at(-2)).toEqual({ origem: BASE, destino: CLIENTE });

    const p = await req(app, ana, 'POST', `/api/orcamentos/${orc}/aprovar`, {});
    expect(p.statusCode, p.body).toBe(201);
    pedidoId = p.json().pedido.id;
    expect(p.body).not.toContain('combust');
  });

  it('aceite do cliente vira viagem base -> fábrica -> cliente -> base; cache não consulta de novo', async () => {
    expect((await req(app, admin, 'POST', `/api/pedidos/${pedidoId}/liberar-compras`, { semSinal: true })).statusCode).toBe(200);
    const antes = consultas.length;
    const r = await req(app, ana, 'POST', `/api/pedidos/${pedidoId}/aceite`, {
      id: randomUUID(), nomeRecebedor: 'Maria Souza', assinaturaPng: PNG, checklist: [{ descricao: 'Quarto', ok: true }], assinadoEm: new Date().toISOString(),
    });
    expect(r.statusCode, r.body).toBe(201);
    const v = await esperarViagem(pedidoId, 'INSTALACAO', 'pedido_id');
    expect(v.km_total).toBe('35.70'); // 8 + 15 + 12,7
    expect(v.custo).toBe('29.01');    // 35,7 / 8 x 6,50 = 29,006
    // Cliente -> base já estava no cache: só 2 consultas novas (base -> fábrica, fábrica -> cliente)
    expect(consultas.length - antes).toBe(2);

    const c = (await req(app, admin, 'GET', `/api/combustivel/pedidos/${pedidoId}`)).json().combustivel;
    expect(c.viagens.map((x: { tipo: string }) => x.tipo)).toEqual(['MEDICAO', 'INSTALACAO']); // medição feita antes de virar pedido entra
    expect(c.total).toMatchObject({ viagens: 2, pendentes: 0, km: '60.70', custo: '49.32' });
    expect(c.ciclos).toHaveLength(1);
  });

  it('visita extra e retorno somam no pedido; km digitado vale e fica guardado', async () => {
    const r = await req(app, admin, 'POST', '/api/combustivel/viagens', { pedidoId, tipo: 'RETORNO', data: hojeLoja(), observacao: '2º dia de instalação' });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().viagem.custo).toBe('20.31');
    const outra = await req(app, admin, 'POST', '/api/combustivel/viagens', { pedidoId, tipo: 'OUTRA', data: hojeLoja(), kmManual: '40' });
    expect(outra.json().viagem.custo).toBe('32.50');
    expect((await req(app, admin, 'POST', '/api/combustivel/viagens', { pedidoId, tipo: 'OUTRA', data: hojeLoja() })).statusCode).toBe(400);
    const c = (await req(app, admin, 'GET', `/api/combustivel/pedidos/${pedidoId}`)).json().combustivel;
    expect(c.total.custo).toBe('102.13');
    // Apagar uma viagem tira do total
    expect((await req(app, admin, 'DELETE', `/api/combustivel/viagens/${outra.json().viagem.id}`)).statusCode).toBe(200);
    expect((await req(app, admin, 'GET', `/api/combustivel/pedidos/${pedidoId}`)).json().combustivel.total.custo).toBe('69.63');
  });
});

describe('sem mapa ou sem endereço: fica pendente e o km é digitado', () => {
  it('sem chave do mapa: viagem pendente com o motivo; km digitado completa e vira cache', async () => {
    const r = await req(semMapa, adminSem, 'POST', '/api/combustivel/viagens', { clienteId: clienteAna, tipo: 'BUSCA_MATERIAL', data: hojeLoja() });
    expect(r.statusCode, r.body).toBe(201);
    const v = r.json().viagem;
    // base -> fábrica já estava no cache (do mapa); fábrica -> base não
    expect(v.trechos.map((t: { km: string | null }) => t.km)).toEqual(['8.00', null]);
    expect(v.custo).toBeNull();
    expect(v.pendencia).toContain('não configurado');
    const k = await req(semMapa, adminSem, 'POST', `/api/combustivel/viagens/${v.id}/km`, { trecho: 1, km: '8,4' });
    expect(k.statusCode, k.body).toBe(200);
    expect(k.json().viagem).toMatchObject({ kmTotal: '16.40', custo: '13.33', pendencia: null });
    // Próxima viagem igual já usa o km digitado
    const de2 = (await req(semMapa, adminSem, 'POST', '/api/combustivel/viagens', { clienteId: clienteAna, tipo: 'BUSCA_MATERIAL', data: hojeLoja() })).json().viagem;
    expect(de2.trechos[1]).toMatchObject({ km: '8.40', fonte: 'MANUAL' });
  });

  it('cliente sem endereço: pendente pedindo para completar o cadastro', async () => {
    const v = (await req(app, admin, 'POST', '/api/combustivel/viagens', { clienteId: clienteSemEndereco, tipo: 'VISITA', data: hojeLoja() })).json().viagem;
    expect(v.custo).toBeNull();
    expect(v.pendencia).toContain('sem endereço');
    const rel = (await req(app, admin, 'GET', '/api/combustivel/relatorio')).json();
    expect(rel.pendentes.map((x: { id: string }) => x.id)).toContain(v.id);
  });
});

describe('ciclo de 30 dias e relatório', () => {
  it('cliente que comprou de novo depois de 30 dias começa do zero', async () => {
    // Viagem antiga (60 dias atrás), digitada.
    const antiga = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
    expect((await req(app, admin, 'POST', '/api/combustivel/viagens', { clienteId: clienteAna, tipo: 'OUTRA', data: antiga, kmManual: '16' })).statusCode).toBe(201);
    const c = (await req(app, admin, 'GET', `/api/combustivel/clientes/${clienteAna}`)).json();
    expect(c.ciclos).toHaveLength(2);
    expect(c.ciclos[0].atual).toBe(true);
    expect(c.ciclos[1]).toMatchObject({ inicio: antiga, atual: false, resumo: { viagens: 1, custo: '13.00' } });
    expect(Number(c.ciclos[0].resumo.custo)).toBeGreaterThan(0);
    // No pedido, o ciclo antigo não soma
    const p = (await req(app, admin, 'GET', `/api/combustivel/pedidos/${(await pool.query('SELECT id FROM pedidos LIMIT 1')).rows[0].id}`)).json().combustivel;
    expect(p.ciclos.every((x: { inicio: string }) => x.inicio !== antiga)).toBe(true);
  });

  it('relatório do mês por cliente', async () => {
    const r = await req(app, admin, 'GET', `/api/combustivel/relatorio?mes=${hojeLoja().slice(0, 7)}`);
    expect(r.statusCode, r.body).toBe(200);
    const rel = r.json().relatorio;
    const maria = rel.clientes.find((x: { clienteNome: string }) => x.clienteNome === 'Maria Souza');
    expect(maria.viagens).toBeGreaterThanOrEqual(3);
    expect(rel.meses[0].mes).toBe(hojeLoja().slice(0, 7));
    expect((await req(app, admin, 'GET', '/api/combustivel/relatorio?mes=2026-13')).statusCode).toBe(400);
  });
});
