import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { situacaoMeta } from '../src/financeiro/meta.js';
import { lucroPedidos } from '../src/financeiro/servico.js';
import { marcarInstalacaoRealizada } from '../src/pedidos/servico.js';

/**
 * Estoque de insumos (0.0.135): pacote de 1.000 deslizantes, rolo de 150 m de entretela (consumo em metros), baixa por pedido no momento certo
 * (costura / instalação), caixa só na compra do pacote, custo do pedido e meta pelo custo unitário, saldo negativo com aviso, inventário,
 * estorno, API só leitura, permissões e isolamento entre empresas.
 */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, func: string, ana: string, adminB: string;
let lojaB: string, costureira: string;
const P: Record<string, string> = {};

const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const num = (x: string | number) => Number(x);
const saldo = async (sku: string) => num((await pool.query('SELECT saldo FROM estoque_itens WHERE produto_id = $1', [P[sku]])).rows[0].saldo);

const cortina = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' }, forro: { sku: 'TEC-002', fator: '2.0' }, skus: { trilho: 'TRI-002' },
};
async function pedidoComCompras(cookie: string, clienteId: string) {
  const id = randomUUID();
  const r = await chamar(cookie, 'PUT', `/api/orcamentos/${id}`, {
    clienteId, titulo: 'Apto estoque',
    condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', parcelas: 1, medidasConferidas: true, formaPagamento: 'PIX' },
    itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }],
  });
  expect(r.statusCode, r.body).toBe(200);
  expect((await chamar(cookie, 'POST', `/api/orcamentos/${id}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
  const p = (await chamar(cookie, 'POST', `/api/orcamentos/${id}/aprovar`, {})).json().pedido;
  const lib = await chamar(admin, 'POST', `/api/pedidos/${p.id}/liberar-compras`, { valor: '2.000,00', forma: 'PIX', recebidoEm: '2026-11-27' });
  expect(lib.statusCode, lib.body).toBe(200);
  return { orcamentoId: id, pedidoId: p.id as string, ordens: lib.json().pedido.compras as { id: string; tipo: string; itens: { sku: string; quantidade: string }[] }[] };
}

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'func@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  func = await entrar(app, 'func@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  lojaB = (await chamar(admin, 'POST', '/api/empresas', { nome: 'Empresa B' })).json().id;
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
  for (const sku of ['DES-001', 'DES-003', 'FIX-001', 'FIX-002', 'TEC-001']) P[sku] = (await pool.query('SELECT id FROM produtos WHERE sku = $1 AND loja_id = $2', [sku, LOJA])).rows[0].id;
  costureira = (await chamar(admin, 'POST', '/api/fornecedores', { nomeFantasia: 'Ateliê da Rosa', categoria: 'COSTUREIRA', whatsapp: '11 91234-5678' })).json().fornecedor.id;
  await pool.query('UPDATE produtos SET fornecedor_padrao_id = $1 WHERE categoria_id IN (3, 4, 5)', [costureira]);
  const tecidos = (await chamar(admin, 'POST', '/api/fornecedores', { nomeFantasia: 'Tecidos Brasil', categoria: 'TECIDO', whatsapp: '11 91234-5678' })).json().fornecedor.id;
  await pool.query('UPDATE produtos SET fornecedor_padrao_id = $1 WHERE categoria_id = 1', [tecidos]);
});
afterAll(async () => { await app.close(); await pool.end(); });

const config = (sku: string, c: object) => chamar(admin, 'PUT', `/api/estoque/itens/${P[sku]}`, c);

describe('configuração e permissões', () => {
  it('só quem edita o catálogo marca "controla estoque"; Funcionário e vendedor não', async () => {
    const c = { embalagem: 'pacote', fatorEmbalagem: '1000', local: 'COSTUREIRA', minimo: '200', baixaEm: 'COSTURA' };
    expect((await chamar(func, 'PUT', `/api/estoque/itens/${P['DES-001']}`, c)).statusCode).toBe(403);
    expect((await chamar(ana, 'PUT', `/api/estoque/itens/${P['DES-001']}`, c)).statusCode).toBe(403);
    expect((await config('DES-001', { ...c, fatorEmbalagem: '0' })).statusCode).toBe(400);
    expect((await config('DES-001', c)).statusCode).toBe(200);
    expect((await config('DES-003', { embalagem: 'rolo', fatorEmbalagem: '150', local: 'COSTUREIRA', minimo: '20', baixaEm: 'COSTURA' })).statusCode).toBe(200);
    expect((await config('FIX-002', { embalagem: 'pacote', fatorEmbalagem: '100', local: 'CASA', minimo: '10', baixaEm: 'INSTALACAO' })).statusCode).toBe(200);
    expect((await config('FIX-001', { embalagem: 'pacote', fatorEmbalagem: '100', local: 'CASA', minimo: '10', baixaEm: 'MANUAL' })).statusCode).toBe(200);
    expect((await chamar(ana, 'GET', '/api/estoque')).statusCode).toBe(403);
    expect((await chamar(func, 'GET', '/api/estoque')).statusCode).toBe(200);
  });
});

describe('entrada: pacote de 1.000 e rolo de 150 m, sem duplicar o caixa', () => {
  it('pacote de 1.000 deslizantes: custo unitário calculado e UMA conta a pagar', async () => {
    const r = await chamar(admin, 'POST', '/api/estoque/entradas', { produtoId: P['DES-001'], data: '2026-11-20', embalagens: '1', custoTotal: '350,00' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ quantidade: '1000.00', custoUnitario: '0.3500', saldo: '1000.00' });
    const { rows } = await pool.query(`SELECT l.valor_bruto, l.status, l.origem, pc.codigo FROM lancamentos_financeiros l JOIN plano_contas pc ON pc.id = l.plano_conta_id WHERE l.origem = 'ESTOQUE'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ valor_bruto: '350.00', status: 'PREVISTO', codigo: '3.06' });
  });
  it('rolo de 150 m: consumo em metros; custo médio da segunda compra', async () => {
    const r = await chamar(admin, 'POST', '/api/estoque/entradas', { produtoId: P['DES-003'], data: '2026-11-20', embalagens: '1', custoTotal: '450', pago: true });
    expect(r.json()).toMatchObject({ quantidade: '150.00', custoUnitario: '3.0000', saldo: '150.00' });
    const l = (await pool.query(`SELECT status FROM lancamentos_financeiros WHERE id = $1`, [r.json().lancamentoId])).rows[0];
    expect(l.status).toBe('LIQUIDADO');
    await chamar(admin, 'POST', '/api/estoque/entradas', { produtoId: P['DES-003'], data: '2026-11-21', embalagens: '1', custoTotal: '600' }); // 4,00/m
    const item = (await chamar(admin, 'GET', '/api/estoque')).json().itens.find((i: { sku: string }) => i.sku === 'DES-003');
    expect(item).toMatchObject({ saldo: '300.0000', unidade: 'ML', embalagensNoSaldo: '2.00' });
    expect(num(item.custoMedio)).toBeCloseTo(3.5, 4);
  });
  it('garra e terminal: compra e permissões da entrada', async () => {
    await chamar(admin, 'POST', '/api/estoque/entradas', { produtoId: P['FIX-002'], data: '2026-11-20', embalagens: '1', custoTotal: '150' });
    await chamar(admin, 'POST', '/api/estoque/entradas', { produtoId: P['FIX-001'], data: '2026-11-20', embalagens: '1', custoTotal: '200' });
    expect((await chamar(ana, 'POST', '/api/estoque/entradas', { produtoId: P['FIX-001'], data: '2026-11-20', embalagens: '1', custoTotal: '200' })).statusCode).toBe(403);
    expect((await chamar(admin, 'POST', '/api/estoque/entradas', { produtoId: P['FIX-001'], data: '2026-11-20', custoTotal: '200' })).statusCode).toBe(400);
    expect((await chamar(admin, 'POST', '/api/estoque/entradas', { produtoId: P['TEC-001'], data: '2026-11-20', embalagens: '1', custoTotal: '200' })).statusCode).toBe(404);
  });
});

describe('pedido: custo unitário, fora do a pagar da ordem, baixa na costura e na instalação', () => {
  let pedido: Awaited<ReturnType<typeof pedidoComCompras>>;
  let nessario: Record<string, number>;
  const nec = (sku: string) => nessario[sku]!;
  it('as linhas do insumo ficam na ordem, mas o valor a pagar da ordem não leva elas', async () => {
    const { rows: [c] } = await pool.query(`SELECT id FROM clientes LIMIT 1`).then((r) => (r.rows.length ? r : { rows: [{ id: null }] }));
    const cli = c.id ?? (await chamar(ana, 'POST', '/api/clientes', { nomeCompleto: 'João Estoque', telefoneWhatsapp: '11 98765-4321', cidade: 'São Paulo', uf: 'SP' })).json().cliente.id;
    pedido = await pedidoComCompras(ana, cli);
    const { rows } = await pool.query(`SELECT it.sku, it.estoque, it.quantidade::float AS q, it.custo_total::float AS ct FROM ordem_compra_itens it JOIN ordens_compra o ON o.id = it.ordem_id WHERE o.pedido_id = $1`, [pedido.pedidoId]);
    const marcadas = rows.filter((r) => r.estoque).map((r) => r.sku).sort();
    expect(marcadas).toEqual(expect.arrayContaining(['DES-001', 'DES-003']));
    expect(rows.filter((r) => !r.estoque).every((r) => !['DES-001', 'DES-003', 'FIX-001', 'FIX-002'].includes(r.sku))).toBe(true);
    nessario = Object.fromEntries(rows.filter((r) => r.estoque).map((r) => [r.sku, r.q]));
    // valor das ordens = soma das linhas SEM estoque
    const oc = (await pool.query(`SELECT COALESCE(SUM(custo_previsto), 0)::float AS v FROM ordens_compra WHERE pedido_id = $1`, [pedido.pedidoId])).rows[0].v;
    const semEstoque = rows.filter((r) => !r.estoque).reduce((s, r) => s + r.ct, 0);
    expect(oc).toBeCloseTo(semEstoque, 1);
    const pagar = (await pool.query(`SELECT COALESCE(SUM(valor_bruto), 0)::float AS v FROM lancamentos_financeiros WHERE origem = 'ORDEM_COMPRA' AND pedido_id = $1`, [pedido.pedidoId])).rows[0].v;
    expect(pagar).toBeCloseTo(semEstoque, 1);
  });
  it('lucro real e meta usam o custo unitário do insumo (nunca a compra do pacote)', async () => {
    const est = (await pool.query(`SELECT COALESCE(SUM(it.custo_total), 0)::float AS v FROM ordem_compra_itens it JOIN ordens_compra o ON o.id = it.ordem_id WHERE o.pedido_id = $1 AND it.estoque`, [pedido.pedidoId])).rows[0].v;
    expect(est).toBeGreaterThan(0);
    const [l] = await lucroPedidos(app.db as never, [pedido.pedidoId], LOJA);
    const ocs = (await pool.query(`SELECT COALESCE(SUM(valor_bruto), 0)::float AS v FROM lancamentos_financeiros WHERE origem = 'ORDEM_COMPRA' AND pedido_id = $1`, [pedido.pedidoId])).rows[0].v;
    expect(num(l!.custoReal)).toBeGreaterThanOrEqual(ocs + est - 0.01);
    const meta = await situacaoMeta(app.db as never, LOJA, '2026-11', '2026-11-30');
    expect(num(meta.dhcDetalhe.custoEstoque)).toBeCloseTo(est, 1);
    // a compra de pacote (origem ESTOQUE) não entra na meta
    expect(Object.keys(meta.origens)).toEqual(['dhcLiquido', 'terceirizado', 'fixo', 'comissao']);
  });
  it('prévia mostra o que será baixado e o aviso de saldo no orçamento e no pedido (sem bloquear)', async () => {
    const pre = (await chamar(ana, 'GET', `/api/pedidos/${pedido.pedidoId}/estoque?momento=COSTURA`)).json();
    const des = pre.linhas.find((l: { sku: string }) => l.sku === 'DES-001');
    expect(num(des.pendente)).toBe(nec('DES-001'));
    expect(num(des.saldoApos)).toBe(1000 - nec('DES-001'));
    expect(pre.linhas.every((l: { momento: string }) => l.momento === 'COSTURA')).toBe(true);
    expect((await chamar(ana, 'GET', `/api/orcamentos/${pedido.orcamentoId}/estoque`)).json().aviso).toEqual([]);
  });
  it('enviar a ordem de costura baixa os insumos do pedido (uma vez só) e permite ajuste com motivo', async () => {
    const costura = pedido.ordens.find((o) => o.tipo === 'COSTURA')!;
    // ajuste sem motivo é recusado
    const ruim = await chamar(admin, 'POST', `/api/compras/${costura.id}`, { acao: 'ENVIAR', baixasEstoque: [{ produtoId: P['DES-001'], quantidade: '1' }] });
    expect(ruim.statusCode).toBe(400);
    expect((await pool.query(`SELECT status FROM ordens_compra WHERE id = $1`, [costura.id])).rows[0].status).toBe('ABERTA'); // nada foi gravado
    const ok = await chamar(admin, 'POST', `/api/compras/${costura.id}`, {
      acao: 'ENVIAR', baixasEstoque: [{ produtoId: P['DES-001'], quantidade: String(nec('DES-001') + 2), motivo: 'Costureira levou 2 de reserva' }],
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(await saldo('DES-001')).toBe(1000 - nec('DES-001') - 2);
    expect(await saldo('DES-003')).toBeCloseTo(300 - nec('DES-003'), 3);
    // reabrir, enviar e receber não baixam de novo
    for (const acao of ['REABRIR', 'ENVIAR', 'RECEBER']) expect((await chamar(admin, 'POST', `/api/compras/${costura.id}`, { acao })).statusCode, acao).toBe(200);
    expect(await saldo('DES-001')).toBe(1000 - nec('DES-001') - 2);
    const { rows } = await pool.query(`SELECT tipo, motivo, quantidade::float AS q, pedido_id FROM estoque_movimentos WHERE produto_id = $1 AND tipo = 'BAIXA'`, [P['DES-001']]);
    expect(rows).toHaveLength(1);
    expect(rows[0].motivo).toContain('reserva');
    expect(rows[0].pedido_id).toBe(pedido.pedidoId);
  });
  it('garra baixa só na instalação realizada; terminal (manual) nunca baixa sozinho', async () => {
    const antesGarra = await saldo('FIX-002');
    const antesTerminal = await saldo('FIX-001');
    // o pedido precisa usar garra/terminal: coloca uma linha de componente para o teste
    const { rows: [it] } = await pool.query(`SELECT oc.item_composto_id AS i FROM orcamento_componentes oc JOIN orcamento_itens_compostos c ON c.id = oc.item_composto_id JOIN pedidos p ON p.orcamento_id = c.orcamento_id WHERE p.id = $1 LIMIT 1`, [pedido.pedidoId]);
    for (const [sku, q] of [['FIX-002', 12], ['FIX-001', 4]] as const) {
      await pool.query(`INSERT INTO orcamento_componentes (item_composto_id, produto_id, sku_snapshot, descricao_snapshot, unidade_medida_snapshot, quantidade_calculada, quantidade_final, custo_unitario_snapshot, custo_total, preco_unitario_snapshot, preco_total, ordem)
        SELECT $1, id, sku, nome, unidade_medida, $2::numeric, $2::numeric, custo_unitario, custo_unitario * $2::numeric, preco_venda_unitario, preco_venda_unitario * $2::numeric, 99 FROM produtos WHERE id = $3`, [it.i, q, P[sku]]);
    }
    expect(await saldo('FIX-002')).toBe(antesGarra); // ainda não instalou
    const previa = (await chamar(ana, 'GET', `/api/pedidos/${pedido.pedidoId}/estoque?momento=INSTALACAO`)).json().linhas;
    expect(previa.map((l: { sku: string }) => l.sku)).toEqual(['FIX-002']); // o terminal é manual e a garra é da instalação
    const garraDoPedido = num(previa[0].pendente);
    expect(garraDoPedido).toBeGreaterThanOrEqual(12);
    const u = (await pool.query(`SELECT id, nome, email, perfil FROM usuarios WHERE email = 'admin@loja.com'`)).rows[0];
    await marcarInstalacaoRealizada(app.db as never, { id: u.id, lojaId: LOJA, lojaOrigemId: LOJA, nome: u.nome, email: u.email, perfil: 'ADMIN', podeVerCustos: true, descontoMaxPct: null, lerAvisosFinanceiros: true, deveTrocarSenha: false, modoAuditoria: false }, pedido.pedidoId, { data: '2026-11-28' });
    expect(await saldo('FIX-002')).toBe(antesGarra - garraDoPedido);
    expect(await saldo('FIX-001')).toBe(antesTerminal);
    const ev = (await pool.query(`SELECT descricao FROM pedido_eventos WHERE pedido_id = $1 AND acao = 'ESTOQUE' ORDER BY criado_em`, [pedido.pedidoId])).rows;
    expect(ev.length).toBeGreaterThanOrEqual(2);
  });
});

describe('inventário, saldo negativo e estorno', () => {
  it('inventário (contagem) exige motivo e registra a diferença', async () => {
    const antes = await saldo('DES-001');
    expect((await chamar(admin, 'POST', '/api/estoque/ajustes', { produtoId: P['DES-001'], contagem: '500' })).statusCode).toBe(400);
    expect((await chamar(admin, 'POST', '/api/estoque/ajustes', { produtoId: P['DES-001'], contagem: '500', diferenca: '1', motivo: 'duplo' })).statusCode).toBe(400);
    const r = await chamar(func, 'POST', '/api/estoque/ajustes', { produtoId: P['DES-001'], contagem: '500', motivo: 'Contagem com a costureira' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ saldo: '500.00', diferenca: String((500 - antes).toFixed(2)) });
    const mov = (await chamar(admin, 'GET', `/api/estoque/${P['DES-001']}/movimentos`)).json().movimentos;
    expect(mov[0]).toMatchObject({ tipo: 'AJUSTE', motivo: 'Contagem com a costureira' });
  });
  it('saldo negativo é permitido, com aviso, alerta e orçamento avisando sem bloquear', async () => {
    const r = await chamar(admin, 'POST', '/api/estoque/ajustes', { produtoId: P['FIX-001'], diferenca: '-500', motivo: 'Perda de material' });
    expect(r.json().avisos).toContain('O saldo ficou negativo.');
    const lista = (await chamar(admin, 'GET', '/api/estoque')).json();
    expect(lista.itens.find((i: { sku: string }) => i.sku === 'FIX-001').situacao).toBe('NEGATIVO');
    expect(lista.alertas).toBeGreaterThanOrEqual(1);
    // orçamento que usa um item sem saldo: aviso, e ainda envia/aprova (não bloqueia)
    await pool.query(`UPDATE estoque_itens SET saldo = 3 WHERE produto_id = $1`, [P['DES-001']]);
    const cli = (await chamar(ana, 'POST', '/api/clientes', { nomeCompleto: 'Maria Aviso', telefoneWhatsapp: '11 98765-0000', cidade: 'São Paulo', uf: 'SP' })).json().cliente.id;
    const id = randomUUID();
    const s = await chamar(ana, 'PUT', `/api/orcamentos/${id}`, { clienteId: cli, itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }] });
    expect(s.statusCode, s.body).toBe(200);
    const av = (await chamar(ana, 'GET', `/api/orcamentos/${id}/estoque`)).json().aviso;
    expect(av.find((a: { sku: string }) => a.sku === 'DES-001')).toMatchObject({ saldo: '3.00' });
    expect((await chamar(ana, 'POST', `/api/orcamentos/${id}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
  });
  it('estorno da entrada cancela a conta a pagar em aberto; estorno duplo e de estorno são recusados', async () => {
    const e = (await chamar(admin, 'POST', '/api/estoque/entradas', { produtoId: P['FIX-002'], data: '2026-12-01', embalagens: '1', custoTotal: '90' })).json();
    expect((await chamar(admin, 'POST', `/api/estoque/movimentos/${e.movimentoId}/estornar`, {})).statusCode).toBe(400);
    const r = await chamar(admin, 'POST', `/api/estoque/movimentos/${e.movimentoId}/estornar`, { motivo: 'Lançada por engano' });
    expect(r.statusCode, r.body).toBe(200);
    expect((await pool.query(`SELECT status FROM lancamentos_financeiros WHERE id = $1`, [e.lancamentoId])).rows[0].status).toBe('CANCELADO');
    expect((await chamar(admin, 'POST', `/api/estoque/movimentos/${e.movimentoId}/estornar`, { motivo: 'de novo' })).statusCode).toBe(409);
    const est = (await pool.query(`SELECT id FROM estoque_movimentos WHERE estorno_de = $1`, [e.movimentoId])).rows[0].id;
    expect((await chamar(admin, 'POST', `/api/estoque/movimentos/${est}/estornar`, { motivo: 'desfazer' })).statusCode).toBe(409);
  });
  it('nada é apagado: o log guarda todos os movimentos', async () => {
    const n = (await pool.query(`SELECT COUNT(*)::int AS n FROM estoque_movimentos`)).rows[0].n;
    expect(n).toBeGreaterThanOrEqual(10);
  });
});

describe('API da Gabrielly (só leitura) e empresas independentes', () => {
  it('o documento da API descreve GET /estoque e /estoque/alertas', async () => {
    const txt = await (await import('../src/rotas/api-v1-docs.js')).lerDocumentoApi();
    expect(txt).toContain('GET /estoque');
    expect(txt).toContain('GET /estoque/alertas');
  });
  it('outra empresa não vê itens, saldo nem movimentos', async () => {
    const b = (await chamar(adminB, 'GET', '/api/estoque')).json();
    expect(b.itens).toHaveLength(0);
    expect((await chamar(adminB, 'POST', '/api/estoque/ajustes', { produtoId: P['DES-001'], diferenca: '5', motivo: 'invasão' })).statusCode).toBe(404);
    expect((await chamar(adminB, 'GET', `/api/estoque/${P['DES-001']}/movimentos`)).json().movimentos).toHaveLength(0);
  });
});
