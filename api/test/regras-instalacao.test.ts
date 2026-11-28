import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string;

const rolo = (acionamento: 'MANUAL' | 'MOTORIZADO', sku = 'PER-001') => ({
  sku, medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.50' },
  acionamento, ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL', possuiBando: false,
});
const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object, cookie = admin) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const instalacao = (r: { componentes: { sku: string; precoTotal: string }[] }) => r.componentes.filter((c) => /^(SRV|INS)-/.test(c.sku));

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'vend@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  // Serviço novo só para a linha Rolo (categoria 29 = Persianas › Rolo › Rolo).
  await pool.query(`INSERT INTO produtos (sku, categoria_id, nome, unidade_medida, custo_unitario, preco_venda_unitario)
                    VALUES ('SRV-010', 9, 'Instalação Rolo', 'PC', 40, 99), ('SRV-011', 9, 'Instalação Especial', 'PC', 70, 199)`);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('regras de instalação por linha', () => {
  it('persiana manual de rolo usa INS-001 (Rolo / Romana)', async () => {
    const r = (await req('POST', '/api/calculo/persiana', rolo('MANUAL'))).json();
    expect(instalacao(r)).toEqual([expect.objectContaining({ sku: 'INS-001', precoTotal: '65.00' })]);
  });

  it('tela mostra os padrões, as linhas de persiana e os serviços', async () => {
    const r = await req('GET', '/api/catalogo/regras-instalacao');
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.padroes.map((p: { sku: string }) => p.sku)).toEqual(['INS-001', 'INS-008', 'INS-010', 'INS-011', 'INS-013']);
    expect(d.padroes[0].produto.precoVendaUnitario).toBeTruthy();
    expect(d.categorias.find((c: { id: number }) => c.id === 29).manualEfetiva).toBe('INS-001');
    expect(d.servicos.map((s: { sku: string }) => s.sku)).toContain('SRV-010');
  });

  it('vendedor não acessa a tela', async () => {
    const vend = await entrar(app, 'vend@loja.com');
    expect((await req('GET', '/api/catalogo/regras-instalacao', undefined, vend)).statusCode).toBe(403);
  });

  it('regra na linha Rolo troca o serviço só do manual; outras linhas seguem o padrão', async () => {
    const r = await req('PUT', '/api/catalogo/categorias/24/instalacao', { manual: 'srv-010', motorizada: null });
    expect(r.statusCode).toBe(200);
    // 24 = Rolo (pai de 29): a subcategoria herda.
    const man = (await req('POST', '/api/calculo/persiana', rolo('MANUAL'))).json();
    expect(instalacao(man)).toEqual([expect.objectContaining({ sku: 'SRV-010', precoTotal: '99.00' })]);
    const mot = (await req('POST', '/api/calculo/persiana', rolo('MOTORIZADO'))).json();
    expect(instalacao(mot).map((c) => c.sku)).toEqual(['INS-008']);
    const linhas = (await req('GET', '/api/catalogo/regras-instalacao')).json().categorias;
    expect(linhas.find((c: { id: number }) => c.id === 29)).toMatchObject({ manualEfetiva: 'SRV-010', manualOrigem: 'Rolo' });
  });

  it('lista de produtos leva a regra (cálculo offline aplica igual)', async () => {
    const ps = (await req('GET', '/api/catalogo/produtos')).json().produtos;
    expect(ps.find((p: { sku: string }) => p.sku === 'PER-001').instalacao).toEqual({ manual: 'SRV-010', motorizada: 'INS-008' });
    expect(ps.find((p: { sku: string }) => p.sku === 'TEC-001').instalacao).toBeNull();
  });

  it('exceção no produto vence a regra da linha', async () => {
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM produtos WHERE sku = 'PER-001'`);
    const p = await req('PATCH', `/api/catalogo/produtos/${rows[0]!.id}`, { metadataTecnica: { larg_min: 0, alt_min: 1.2, area_min: 1.5, larg_max: 2.8, skus: { instalacaoManual: 'SRV-011' } } });
    expect(p.statusCode).toBe(200);
    expect(instalacao((await req('POST', '/api/calculo/persiana', rolo('MANUAL'))).json()).map((c) => c.sku)).toEqual(['SRV-011']);
    // PER-002 (mesma linha, sem exceção) continua com a regra da linha.
    expect(instalacao((await req('POST', '/api/calculo/persiana', rolo('MANUAL', 'PER-002'))).json()).map((c) => c.sku)).toEqual(['SRV-010']);
    const exc = (await req('GET', '/api/catalogo/regras-instalacao')).json().excecoes;
    expect(exc).toEqual([expect.objectContaining({ sku: 'PER-001', manual: 'SRV-011', motorizada: null })]);
  });

  it('recusa serviço que não existe, avisa inativo e não aceita regra em cortina', async () => {
    expect((await req('PUT', '/api/catalogo/categorias/24/instalacao', { manual: 'SRV-999' })).json().erro).toMatch(/não existe/);
    await pool.query(`UPDATE produtos SET ativo = false WHERE sku = 'SRV-011'`);
    expect((await req('PUT', '/api/catalogo/categorias/22/instalacao', { manual: 'SRV-011' })).json().avisos[0]).toMatch(/inativo/);
    expect((await req('PUT', '/api/catalogo/categorias/1/instalacao', { manual: 'SRV-010' })).statusCode).toBe(400);
  });

  it('em branco volta a seguir a linha de cima', async () => {
    await req('PUT', '/api/catalogo/categorias/24/instalacao', { manual: null, motorizada: null });
    const linhas = (await req('GET', '/api/catalogo/regras-instalacao')).json().categorias;
    expect(linhas.find((c: { id: number }) => c.id === 29)).toMatchObject({ manualEfetiva: 'INS-001', manualOrigem: 'Persianas' });
  });
});
