import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;

const caso1 = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' },
  forro: { sku: 'TEC-002', fator: '2.0' },
  skus: { trilho: 'TRI-002' },
};
const caso2 = {
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MOTORIZADO', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL', possuiBando: true,
};

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  await criarUsuario(pool, { email: 'gerente@loja.com', perfil: 'VENDEDOR', podeVerCustos: true });
  app = await appTeste();
});
afterAll(async () => { await app.close(); await pool.end(); });

const post = async (cookie: string, url: string, payload: object) => app.inject({ method: 'POST', url, headers: { cookie }, payload });

describe('motor de cálculo com o catálogo do banco', () => {
  it('Caso 1 da especificação: R$ 2.645,40 e margem 63,18% (instalação sem custo)', async () => {
    const r = (await post(await entrar(app, 'admin@loja.com'), '/api/calculo/cortina', caso1)).json();
    expect(r.vendaTotalItem).toBe('2645.40');
    expect(r.custoTotalItem).toBe('973.95');
    expect(r.margemBrutaPct).toBe('63.18');
    expect(r.semaforo).toBe('VERDE');
    expect(r.componentes).toHaveLength(11);
  });

  it('Caso 2 da especificação: R$ 2.156,60 e margem 60,37%', async () => {
    const r = (await post(await entrar(app, 'admin@loja.com'), '/api/calculo/persiana', caso2)).json();
    expect(r.vendaTotalItem).toBe('2156.60');
    expect(r.margemBrutaPct).toBe('60.37');
  });

  it('vendedor sem pode_ver_custos não recebe custo, lucro nem margem; só o semáforo', async () => {
    const r = (await post(await entrar(app, 'vendedor@loja.com'), '/api/calculo/cortina', caso1)).json();
    expect(r.vendaTotalItem).toBe('2645.40');
    expect(r.semaforo).toBe('VERDE');
    const texto = JSON.stringify(r);
    for (const campo of ['custoTotalItem', 'lucroBrutoItem', 'margemBrutaPct', 'custoUnitario', 'custoTotal']) {
      expect(texto).not.toContain(`"${campo}"`);
    }
  });

  it('vendedor com pode_ver_custos vê a margem', async () => {
    const r = (await post(await entrar(app, 'gerente@loja.com'), '/api/calculo/cortina', caso1)).json();
    expect(r.margemBrutaPct).toBe('63.18');
  });

  it('cortina larga usa a mesma instalação da tabela (sem regra por tamanho)', async () => {
    const r = (await post(await entrar(app, 'admin@loja.com'), '/api/calculo/cortina', { ...caso1, larguraTrilho: '4.20' })).json();
    const inst = r.componentes.filter((c: { sku: string }) => c.sku.startsWith('INS-'));
    expect(inst.map((c: { sku: string; precoTotal: string }) => `${c.sku}:${c.precoTotal}`)).toEqual(['INS-011:80.00']);
  });

  it('entrada inválida volta 400 com a mensagem do motor', async () => {
    const r = await post(await entrar(app, 'admin@loja.com'), '/api/calculo/cortina', { ...caso1, larguraTrilho: '-1' });
    expect(r.statusCode).toBe(400);
    expect(r.json().erro).toBeTruthy();
  });

  it('com a tabela de barras completa no banco, o trilho passa a ser cobrado por barra', async () => {
    await pool.query(`INSERT INTO precos_barra_trilho (produto_id, tamanho_m, custo, venda)
      SELECT id, t, t * 30, t * 80 FROM produtos, generate_series(1, 6) t WHERE sku = 'TRI-002'`);
    const r = (await post(await entrar(app, 'admin@loja.com'), '/api/calculo/cortina', caso1)).json();
    const trilho = r.componentes.filter((c: { sku: string }) => c.sku === 'TRI-002');
    expect(trilho).toHaveLength(1);
    expect(trilho[0]).toMatchObject({ precoTotal: '240.00', custoTotal: '90.00' });
    await pool.query('DELETE FROM precos_barra_trilho');
  });
});

describe('catálogo', () => {
  it('vendedor vê preço de venda, sem custo', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/catalogo/produtos', headers: { cookie: await entrar(app, 'vendedor@loja.com') } })).json();
    expect(r.produtos).toHaveLength(53); // 27 do exemplo + 21 serviços de instalação (INS-...) + 5 tipos de barra (0033)
    expect(r.produtos[0]).toHaveProperty('precoVendaUnitario');
    expect(r.produtos[0]).not.toHaveProperty('custoUnitario');
  });

  it('admin vê custo', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/catalogo/produtos', headers: { cookie: await entrar(app, 'admin@loja.com') } })).json();
    expect(r.produtos[0]).toHaveProperty('custoUnitario');
  });
});
