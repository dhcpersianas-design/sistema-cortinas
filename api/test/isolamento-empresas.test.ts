import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';

/**
 * Auditoria de isolamento entre empresas: com dados reais na empresa A, o administrador em uso na empresa B
 * (e um vendedor de B) NÃO pode ler, alterar nem referenciar nada da A, nem por id direto.
 */
let pool: pg.Pool;
let app: FastifyInstance;
let adminA: string, adminB: string, vendB: string;
let lojaB: string;
const ids: Record<string, string> = {};

const cortina = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' }, forro: { sku: 'TEC-002', fator: '2.0' }, skus: { trilho: 'TRI-002' },
};
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const amanha = () => new Date(Date.now() + 86_400_000).toISOString();

const TABELAS = ['clientes', 'orcamentos', 'pedidos', 'ordens_compra', 'medicoes', 'lancamentos_financeiros', 'fornecedores', 'produtos',
  'categorias_produto', 'modelos_cortina', 'modelos_persiana', 'mensagens_rapidas', 'usuarios', 'contas_financeiras', 'plano_contas', 'taxas_pagamento', 'parametros_sistema', 'config_pdf', 'lojas'];
async function foto() {
  const o: Record<string, string> = {};
  for (const t of TABELAS) o[t] = (await pool.query(`SELECT COALESCE(md5(string_agg(x::text, '' ORDER BY x::text)), '') AS h FROM ${t} x WHERE ${t === 'lojas' ? 'id' : t === 'usuarios' ? 'loja_id' : 'loja_id'} = $1`, [LOJA])).rows[0].h;
  return o;
}

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  adminA = await entrar(app, 'admin@loja.com');
  const r = await chamar(adminA, 'POST', '/api/empresas', { nome: 'Empresa B' });
  lojaB = r.json().id;
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
  await pool.query(`INSERT INTO usuarios (loja_id, nome, email, senha_hash, perfil, ativo) SELECT $1, 'vb', 'vb@b.com', senha_hash, 'VENDEDOR', true FROM usuarios WHERE email = 'vendedor@loja.com'`, [lojaB]);
  vendB = await entrar(app, 'vb@b.com');

  // Dados da empresa A.
  ids.cliente = (await chamar(adminA, 'POST', '/api/clientes', { nomeCompleto: 'Cliente da A', telefoneWhatsapp: '11 98765-4321' })).json().cliente.id;
  ids.fornecedor = (await chamar(adminA, 'POST', '/api/fornecedores', { nomeFantasia: 'Forn A', categoria: 'TECIDO', whatsapp: '11 91234-5678' })).json().fornecedor.id;
  ids.instalador = (await chamar(adminA, 'POST', '/api/fornecedores', { nomeFantasia: 'Inst A', categoria: 'INSTALADOR', whatsapp: '11 91234-5679' })).json().fornecedor.id;
  await pool.query('UPDATE produtos SET fornecedor_padrao_id = $1 WHERE categoria_id = 1 AND loja_id = $2', [ids.fornecedor, LOJA]);
  ids.orcamento = randomUUID();
  const o = await chamar(adminA, 'PUT', `/api/orcamentos/${ids.orcamento}`, {
    clienteId: ids.cliente, titulo: 'Apto A',
    condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', parcelas: 1, medidasConferidas: false, formaPagamento: 'PIX' },
    itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }],
  });
  expect(o.statusCode, o.body).toBe(200);
  expect((await chamar(adminA, 'POST', `/api/orcamentos/${ids.orcamento}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
  const ap = await chamar(adminA, 'POST', `/api/orcamentos/${ids.orcamento}/aprovar`, {});
  expect(ap.statusCode, ap.body).toBe(201);
  ids.pedido = ap.json().pedido.id;
  ids.compra = (await chamar(adminA, 'GET', `/api/pedidos/${ids.pedido}`)).json().pedido?.compras?.[0]?.id
    ?? (await pool.query('SELECT id FROM ordens_compra WHERE pedido_id = $1 LIMIT 1', [ids.pedido])).rows[0]?.id;
  const m = await chamar(adminA, 'POST', '/api/medicoes', { dataAgendada: amanha(), clienteId: ids.cliente });
  expect(m.statusCode, m.body).toBe(201);
  ids.medicao = m.json().medicao.id;
  const plano = (await pool.query("SELECT id FROM plano_contas WHERE loja_id = $1 AND codigo = '5.01'", [LOJA])).rows[0]?.id;
  const l = await chamar(adminA, 'POST', '/api/financeiro/lancamentos', { tipo: 'DESPESA', descricao: 'Aluguel A', planoContaId: plano, valor: '100', vencimento: new Date().toISOString().slice(0, 10) });
  expect(l.statusCode, l.body).toBe(201);
  ids.lancamento = l.json().lancamento?.id ?? (await pool.query('SELECT id FROM lancamentos_financeiros WHERE loja_id = $1 ORDER BY criado_em DESC LIMIT 1', [LOJA])).rows[0].id;
  ids.conta = (await pool.query('SELECT id FROM contas_financeiras WHERE loja_id = $1 LIMIT 1', [LOJA])).rows[0].id;
  ids.plano = plano;
  ids.produto = (await pool.query('SELECT id FROM produtos WHERE loja_id = $1 LIMIT 1', [LOJA])).rows[0].id;
  ids.categoria = (await pool.query('SELECT id FROM categorias_produto WHERE loja_id = $1 LIMIT 1', [LOJA])).rows[0].id;
  ids.msg = (await pool.query('SELECT id FROM mensagens_rapidas WHERE loja_id = $1 LIMIT 1', [LOJA])).rows[0].id;
  ids.usuario = (await pool.query('SELECT id FROM usuarios WHERE loja_id = $1 LIMIT 1', [LOJA])).rows[0].id;
  ids.modeloC = (await pool.query(`INSERT INTO modelos_cortina (loja_id, nome, confeccao, tecido_sku, tecido_fator) SELECT $1, 'MC A', 'WAVE', 'TEC-001', 2.5 RETURNING id`, [LOJA]).catch(() => ({ rows: [{ id: randomUUID() }] }))).rows[0].id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('empresa B não alcança nada da empresa A', () => {
  const rotas: [string, string, string?][] = [
    ['GET', '/api/clientes/:cliente'], ['PATCH', '/api/clientes/:cliente'],
    ['GET', '/api/fornecedores/:fornecedor'], ['PATCH', '/api/fornecedores/:fornecedor'],
    ['GET', '/api/orcamentos/:orcamento'], ['DELETE', '/api/orcamentos/:orcamento'], ['PUT', '/api/orcamentos/:orcamento'],
    ['GET', '/api/orcamentos/:orcamento/versoes'], ['GET', '/api/orcamentos/:orcamento/auditoria'], ['POST', '/api/orcamentos/:orcamento/nova-versao'],
    ['POST', '/api/orcamentos/:orcamento/status'], ['POST', '/api/orcamentos/:orcamento/liberar'], ['GET', '/api/orcamentos/:orcamento/proposta.pdf'],
    ['POST', '/api/orcamentos/:orcamento/link-publico'], ['POST', '/api/orcamentos/:orcamento/mensagem-whatsapp'], ['GET', '/api/orcamentos/:orcamento/medicoes'],
    ['POST', '/api/orcamentos/:orcamento/aprovar'],
    ['GET', '/api/pedidos/:pedido'], ['POST', '/api/pedidos/:pedido/conferir-medidas'], ['POST', '/api/pedidos/:pedido/aditivo'],
    ['POST', '/api/pedidos/:pedido/aditivo/confirmar'], ['POST', '/api/pedidos/:pedido/aditivo/descartar'], ['POST', '/api/pedidos/:pedido/liberar-compras'],
    ['POST', '/api/pedidos/:pedido/agendar'], ['POST', '/api/pedidos/:pedido/desmarcar'], ['POST', '/api/pedidos/:pedido/aceite'],
    ['POST', '/api/pedidos/:pedido/cancelar'], ['POST', '/api/pedidos/:pedido/nota-fiscal'], ['GET', '/api/pedidos/:pedido/producao.pdf'],
    ['GET', '/api/pedidos/:pedido/os.pdf'], ['GET', '/api/pedidos/:pedido/termo-aceite.pdf'], ['POST', '/api/pedidos/:pedido/link-documento'],
    ['POST', '/api/pedidos/:pedido/receber'],
    ['POST', '/api/compras/:compra'], ['GET', '/api/compras/:compra/pdf'],
    ['GET', '/api/medicoes/:medicao'], ['POST', '/api/medicoes/:medicao/remarcar'], ['POST', '/api/medicoes/:medicao/cancelar'],
    ['POST', '/api/medicoes/:medicao/registro'], ['POST', '/api/medicoes/:medicao/fotos'], ['POST', '/api/medicoes/:medicao/conferir'],
    ['PUT', '/api/financeiro/lancamentos/:lancamento'], ['POST', '/api/financeiro/lancamentos/:lancamento/liquidar'],
    ['POST', '/api/financeiro/lancamentos/:lancamento/desfazer'], ['POST', '/api/financeiro/lancamentos/:lancamento/cancelar'],
    ['PUT', '/api/financeiro/contas/:conta'], ['PUT', '/api/financeiro/contas-fixas/:conta'], ['POST', '/api/pos-venda/:conta'],
    ['GET', '/api/catalogo/produtos/:produto'], ['PATCH', '/api/catalogo/produtos/:produto'], ['DELETE', '/api/catalogo/produtos/:produto'],
    ['PUT', '/api/catalogo/produtos/:produto/barras'], ['PATCH', '/api/catalogo/categorias/:categoria'], ['PUT', '/api/catalogo/categorias/:categoria/instalacao'],
    ['POST', '/api/catalogo/categorias/:categoria/markup/previa'], ['POST', '/api/catalogo/importacoes/:conta/desfazer'],
    ['PUT', '/api/catalogo/modelos-cortina/:modeloC'], ['DELETE', '/api/catalogo/modelos-cortina/:modeloC'],
    ['PUT', '/api/catalogo/modelos-persiana/:modeloC'], ['DELETE', '/api/catalogo/modelos-persiana/:modeloC'],
    ['PUT', '/api/mensagens-rapidas/:msg'], ['DELETE', '/api/mensagens-rapidas/:msg'], ['PATCH', '/api/usuarios/:usuario'],
  ];
  const corpos: Record<string, object> = {
    PUT: {}, POST: {}, PATCH: {},
  };
  for (const quem of ['adminB', 'vendB'] as const) {
    it(`${quem}: nenhuma rota por id da empresa A devolve sucesso`, async () => {
      const cookie = quem === 'adminB' ? adminB : vendB;
      const antes = await foto();
      const falhas: string[] = [];
      for (const [metodo, modelo] of rotas) {
        const url = modelo.replace(/:([a-zA-Z]+)/g, (_, k) => ids[k] ?? randomUUID());
        const r = await chamar(cookie, metodo as 'GET', url, corpos[metodo]);
        if (r.statusCode < 300 || r.statusCode >= 500) falhas.push(`${metodo} ${modelo} -> ${r.statusCode} ${r.body.slice(0, 80)}`);
      }
      expect(falhas).toEqual([]);
      expect(await foto()).toEqual(antes);
    });
  }

  it('listas da empresa B não trazem nada da A', async () => {
    for (const [url, chave] of [['/api/clientes', 'clientes'], ['/api/orcamentos', 'orcamentos'], ['/api/pedidos', 'pedidos'], ['/api/agenda', ''], ['/api/fornecedores', 'fornecedores'],
      ['/api/financeiro/lancamentos', 'lancamentos'], ['/api/compras', 'compras'], ['/api/pos-venda', '']] as const) {
      const r = await chamar(adminB, 'GET', url);
      expect(r.statusCode, url).toBeLessThan(300);
      const texto = r.body;
      for (const k of ['cliente', 'orcamento', 'pedido', 'medicao', 'lancamento', 'compra']) if (ids[k]) expect(texto, `${url} contém ${k} da A`).not.toContain(ids[k]);
      void chave;
    }
    const f = await chamar(adminB, 'GET', '/api/fornecedores');
    expect(f.body).not.toContain(ids.fornecedor);
  });

  it('referências cruzadas: B não consegue usar cliente, fornecedor, conta ou plano da A', async () => {
    const id = randomUUID();
    const o = await chamar(adminB, 'PUT', `/api/orcamentos/${id}`, {
      clienteId: ids.cliente, titulo: 'x',
      condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', parcelas: 1, medidasConferidas: false, formaPagamento: 'PIX' },
      itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }],
    });
    expect(o.statusCode, 'orçamento com cliente da A').toBeGreaterThanOrEqual(400);
    const m = await chamar(adminB, 'POST', '/api/medicoes', { dataAgendada: amanha(), clienteId: ids.cliente });
    expect(m.statusCode, 'medição com cliente da A').toBeGreaterThanOrEqual(400);
    const l = await chamar(adminB, 'POST', '/api/financeiro/lancamentos', { tipo: 'DESPESA', descricao: 'x', planoContaId: ids.plano, contaId: ids.conta, fornecedorId: ids.fornecedor, valor: '10', vencimento: '2026-12-10' });
    expect(l.statusCode, 'lançamento com plano/conta/fornecedor da A').toBeGreaterThanOrEqual(400);
    const cl = await chamar(adminB, 'POST', '/api/clientes', { nomeCompleto: 'Cliente da B', telefoneWhatsapp: '11 98765-4321' });
    expect(cl.statusCode, cl.body).toBeLessThan(300);
  });
  it('mutações com corpo válido também são recusadas (e nada muda na A)', async () => {
    const hoje = new Date().toISOString().slice(0, 10);
    const casos: [string, string, object][] = [
      ['PATCH', '/api/clientes/:cliente', { nomeCompleto: 'Invadido da B' }],
      ['PATCH', '/api/fornecedores/:fornecedor', { nomeFantasia: 'Invadido da B' }],
      ['POST', '/api/orcamentos/:orcamento/status', { status: 'PERDIDO', motivoPerda: 'teste' }],
      ['POST', '/api/pedidos/:pedido/cancelar', { motivo: 'invasão de teste' }],
      ['POST', '/api/pedidos/:pedido/nota-fiscal', { nfeNumero: '123' }],
      ['POST', '/api/pedidos/:pedido/agendar', { data: amanha(), instaladorId: ids.instalador }],
      ['POST', '/api/pedidos/:pedido/liberar-compras', { motivo: 'teste' }],
      ['POST', '/api/financeiro/lancamentos/:lancamento/liquidar', { data: hoje, contaId: ids.conta }],
      ['POST', '/api/financeiro/lancamentos/:lancamento/cancelar', {}],
      ['PUT', '/api/financeiro/lancamentos/:lancamento', { descricao: 'Invadido da B' }],
      ['PATCH', '/api/catalogo/produtos/:produto', { nome: 'Invadido da B' }],
      ['PATCH', '/api/catalogo/categorias/:categoria', { markupPct: '300' }],
      ['PUT', '/api/mensagens-rapidas/:msg', { titulo: 'Invadido', texto: 'Invadido da B' }],
      ['POST', '/api/medicoes/:medicao/cancelar', { motivo: 'teste' }],
      ['POST', '/api/medicoes/:medicao/remarcar', { dataAgendada: amanha() }],
    ];
    const antes = await foto();
    const falhas: string[] = [];
    for (const cookie of [adminB, vendB]) {
      for (const [metodo, modelo, corpo] of casos) {
        const url = modelo.replace(/:([a-zA-Z]+)/g, (_, k) => ids[k] ?? randomUUID());
        const r = await chamar(cookie, metodo as 'POST', url, corpo);
        if (r.statusCode < 300 || r.statusCode >= 500) falhas.push(`${metodo} ${modelo} -> ${r.statusCode} ${r.body.slice(0, 80)}`);
      }
    }
    expect(falhas).toEqual([]);
    expect(await foto()).toEqual(antes);
  });
});
