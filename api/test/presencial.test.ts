import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Cargo Presencial (23/12/2026): vendedor da visita na casa do cliente, no tablet. Dados fictícios. */
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
const id: Record<string, string> = {};
const req = (k: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });

const cortina = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' }, forro: { sku: 'TEC-002', fator: '2.0' }, skus: { trilho: 'TRI-002' },
};
async function orcamento(k: string, clienteId: string, pct = '0') {
  const oid = randomUUID();
  const r = await req(k, 'PUT', `/api/orcamentos/${oid}`, {
    clienteId, titulo: 'Casa de teste',
    condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: pct, acrescimo: '0', parcelas: 1, medidasConferidas: false, formaPagamento: 'PIX' },
    itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] }],
  });
  expect(r.statusCode, r.body).toBe(200);
  return oid;
}

beforeAll(async () => {
  pool = await bancoLimpo();
  await pool.query('ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 2');
  for (const [k, perfil] of [['adm', 'ADMIN'], ['fun', 'MASTER_VENDAS'], ['fun2', 'MASTER_VENDAS'], ['at', 'ATENDENTE'], ['pre', 'PRESENCIAL']] as const) {
    id[k] = await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  await pool.query("UPDATE usuarios SET desconto_max_pct = 7 WHERE perfil = 'PRESENCIAL'");
  app = await appTeste();
  for (const k of ['adm', 'fun', 'fun2', 'at', 'pre']) c[k] = await entrar(app, `${k}@loja.com`);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('Presencial: permissões', () => {
  it('só o mínimo necessário (sem custo, financeiro, chat, instalação)', async () => {
    const eu = (await req('pre', 'GET', '/api/auth/eu')).json().usuario;
    expect(eu.perfil).toBe('PRESENCIAL');
    expect(eu.podeVerCustos).toBe(false);
    for (const p of ['clientes.ver', 'clientes.editar', 'clientes.todos', 'orcamentos.proprios', 'orcamentos.enviar', 'medicoes.proprias', 'pedidos.proprios', 'calculo.usar', 'catalogo.ver', 'proposta.pdf']) {
      expect(eu.permissoes, p).toContain(p);
    }
    for (const p of ['custos.ver', 'financeiro.gerenciar', 'relatorios.ver', 'terceirizados.gerenciar', 'chat.usar', 'chat.avisos', 'fornecedores.ver', 'compras.gerenciar', 'producao.gerenciar',
      'instalacao.gerenciar', 'orcamentos.todos', 'pedidos.todos', 'medicoes.todas', 'whatsapp.enviar', 'margem.liberar_vermelho', 'catalogo.editar', 'precos.editar', 'usuarios.gerenciar',
      'social.ver', 'social.editar', 'logs.ver', 'parametros.editar', 'backups.gerenciar', 'modelos.criar', 'orcamentos.excluir', 'pedidos.cancelar']) {
      expect(eu.permissoes, p).not.toContain(p);
    }
  });

  it('403 no servidor (não só no menu) nas telas e rotas proibidas', async () => {
    const bloqueios: [string, string, object?][] = [
      ['GET', '/api/financeiro/lancamentos'], ['GET', '/api/financeiro/resumo'], ['GET', '/api/relatorios'], ['GET', '/api/fornecedores'],
      ['GET', '/api/chat/conversas'], ['GET', '/api/chat/mensagens?conversa=geral'], ['GET', '/api/usuarios'], ['GET', '/api/empresas'], ['GET', '/api/logs'], ['GET', '/api/admin/backups'],
      ['POST', '/api/catalogo/produtos', { nome: 'X' }], ['GET', '/api/catalogo/importacoes'], ['PUT', '/api/config-pdf', {}], ['GET', '/api/permissoes-cargo/ATENDENTE'],
    ];
    for (const [m, url, corpo] of bloqueios) {
      const r = await req('pre', m as 'GET', url, corpo);
      expect([401, 403], `${m} ${url} -> ${r.statusCode}`).toContain(r.statusCode);
    }
  });

  it('a conta Presencial não recebe token de API', async () => {
    const r = await req('adm', 'POST', '/api/api-tokens', { usuarioId: id.pre, nome: 'x' });
    expect([404, 409, 400]).toContain(r.statusCode);
    expect(r.statusCode).not.toBe(201);
  });
});

describe('Presencial: catálogo e orçamento sem custo', () => {
  it('catálogo e orçamento sem custo, margem nem lucro; PDF sai', async () => {
    const cat = (await req('pre', 'GET', '/api/catalogo/produtos')).json();
    expect(JSON.stringify(cat)).not.toMatch(/"custo/);
    const cli = (await req('pre', 'POST', '/api/clientes', { nomeCompleto: 'Cliente Presencial', telefoneWhatsapp: '11 97777-1001' })).json().cliente.id;
    const oid = await orcamento('pre', cli);
    const o = (await req('pre', 'GET', `/api/orcamentos/${oid}`)).json().orcamento;
    expect(o.podeVerCustos).toBe(false);
    for (const k of ['custoTotal', 'lucroBruto', 'margemBrutaPct', 'margemLiquidaPct', 'lucroLiquido', 'comissaoPct']) expect(o.totais, k).not.toHaveProperty(k);
    expect(JSON.stringify(o)).not.toMatch(/custoUnitario|custoTotal|margemLiquidaPct/);
    const pdf = await req('pre', 'GET', `/api/orcamentos/${oid}/proposta.pdf`);
    expect(pdf.statusCode, pdf.body.slice(0, 200)).toBe(200);
  });
});

describe('Presencial: clientes (todos) e orçamentos/pedidos (só os dele)', () => {
  let cliFun: string;
  it('vê o cliente cadastrado por outro vendedor, mas não o orçamento nem o pedido dele', async () => {
    cliFun = (await req('fun', 'POST', '/api/clientes', { nomeCompleto: 'Cliente do Funcionário', telefoneWhatsapp: '11 97777-2002' })).json().cliente.id;
    const lista = (await req('pre', 'GET', '/api/clientes')).json().clientes as { id: string }[];
    expect(lista.some((x) => x.id === cliFun)).toBe(true);
    const oFun = await orcamento('fun', cliFun);
    expect((await req('fun', 'POST', `/api/orcamentos/${oFun}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
    const ap = await req('fun', 'POST', `/api/orcamentos/${oFun}/aprovar`, {});
    expect(ap.statusCode, ap.body).toBe(201);
    const ficha = (await req('pre', 'GET', `/api/clientes/${cliFun}`)).json();
    expect(ficha.historico.pedidos).toHaveLength(0);
    expect(ficha.historico.orcamentos).toHaveLength(0);
    expect(((await req('pre', 'GET', '/api/orcamentos')).json().orcamentos as { id: string }[]).some((x) => x.id === oFun)).toBe(false);
    expect((await req('pre', 'GET', `/api/orcamentos/${oFun}`)).statusCode).toBe(404);
    expect((await req('pre', 'GET', `/api/pedidos/${ap.json().pedido.id}`)).statusCode).toBe(404);
  });
  it('avisa se o cadastro já existe (duplicado)', async () => {
    const r = await req('pre', 'POST', '/api/clientes', { nomeCompleto: 'Cliente do Funcionário', telefoneWhatsapp: '11 97777-2002' });
    expect([200, 201, 409]).toContain(r.statusCode);
    expect(JSON.stringify(r.json())).toMatch(/duplic|já existe|existente|outrosVendedores|parecid/i);
  });
});

describe('Presencial: teto de desconto de 7% à vista', () => {
  const enviar = async (pct: string) => {
    const cli = (await req('pre', 'POST', '/api/clientes', { nomeCompleto: `Desc ${pct}`, telefoneWhatsapp: `11 9${Math.floor(10000000 + Math.random() * 89999999)}` })).json().cliente.id;
    const oid = await orcamento('pre', cli, pct);
    return { oid, r: await req('pre', 'POST', `/api/orcamentos/${oid}/status`, { status: 'ENVIADO' }) };
  };
  it('5% (PIX padrão) e 7% (limite exato) passam; 7,01% exige a senha do Presidente', async () => {
    expect((await enviar('5')).r.statusCode).toBe(200);
    expect((await enviar('7')).r.statusCode).toBe(200);
    const acima = await enviar('7.01');
    expect(acima.r.statusCode, acima.r.body).toBe(409);
    expect(acima.r.json().exigeLiberacao).toBe(true);
    expect((await enviar('10')).r.statusCode).toBe(409);
  });
  it('Equipe: o desconto máximo do Presencial nunca passa de 7%, mesmo se alguém digitar mais', async () => {
    const r = await req('adm', 'PATCH', `/api/usuarios/${id.pre}`, { descontoMaxPct: '20.00' });
    expect(r.statusCode, r.body).toBe(200);
    const { rows } = await pool.query('SELECT desconto_max_pct::text AS d FROM usuarios WHERE id = $1', [id.pre]);
    expect(Number(rows[0].d)).toBeLessThanOrEqual(7);
    const novo = await req('adm', 'POST', '/api/usuarios', { nome: 'Pessoa Tablet', email: 'tablet@loja.com', perfil: 'PRESENCIAL', descontoMaxPct: '15.00', podeVerCustos: true });
    expect(novo.statusCode, novo.body).toBe(201);
    const { rows: n } = await pool.query("SELECT desconto_max_pct::text AS d, pode_ver_custos AS c FROM usuarios WHERE email = 'tablet@loja.com'");
    expect(Number(n[0].d)).toBe(7);
    expect(n[0].c).toBe(false);
  });
});

describe('Presencial: fecha a venda na hora, sem ver saldo, sinal nem forma de pagamento', () => {
  let pedido: string;
  it('envia e aprova sem aprovação do Presidente; sinal e compras continuam do Financeiro', async () => {
    const cli = (await req('pre', 'POST', '/api/clientes', { nomeCompleto: 'Fecha Venda', telefoneWhatsapp: '11 97777-3003' })).json().cliente.id;
    const oid = await orcamento('pre', cli);
    expect((await req('pre', 'POST', `/api/orcamentos/${oid}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
    const ap = await req('pre', 'POST', `/api/orcamentos/${oid}/aprovar`, { formaPagamento: 'PIX', medidasConferidas: true });
    expect(ap.statusCode, ap.body).toBe(201);
    pedido = ap.json().pedido.id;
    expect((await req('pre', 'POST', `/api/pedidos/${pedido}/liberar-compras`, { semSinal: true })).statusCode).toBe(403);
    expect((await req('pre', 'POST', `/api/pedidos/${pedido}/agendar`, {})).statusCode).toBe(403);
    expect((await req('pre', 'POST', `/api/pedidos/${pedido}/aceite`, {})).statusCode).toBe(403);
    expect((await req('pre', 'POST', `/api/pedidos/${pedido}/nota-fiscal`, {})).statusCode).toBe(403);
  });
  it('a ficha do pedido do Presencial não mostra saldo, sinal, forma de pagamento nem financeiro', async () => {
    const p = (await req('pre', 'GET', `/api/pedidos/${pedido}`)).json().pedido;
    expect(p.numero).toBeTruthy();
    expect(p.valorTotal).toBeTruthy();
    for (const k of ['saldo', 'sinalValor', 'sinalForma', 'sinalRecebidoEm', 'formaPagamento', 'liberadoSemSinal', 'custoPrevisto', 'custoReal']) expect(p, k).not.toHaveProperty(k);
    expect(p.financeiro).toBeNull();
    expect(p.compras).toEqual([]);
    expect(p.acoes).not.toContain('REGISTRAR_SINAL');
    expect(p.acoes).not.toContain('AGENDAR');
    expect(p.acoes).not.toContain('ACEITE');
    expect(JSON.stringify(p.eventos)).not.toMatch(/Sinal de R\$|recebid/i);
    const lista = (await req('pre', 'GET', '/api/pedidos')).json().pedidos as { id: string }[];
    expect(lista.map((x) => x.id)).toContain(pedido);
    const inst = (await req('pre', 'GET', '/api/pedidos/instalacoes')).json();
    expect(JSON.stringify(inst)).not.toContain('"saldo"');
  });
  it('Funcionário, Presidente e Atendente seguem vendo o saldo como antes', async () => {
    const pAdm = (await req('adm', 'GET', `/api/pedidos/${pedido}`)).json().pedido;
    expect(pAdm.saldo).toBeDefined();
    expect(pAdm.formaPagamento).toBe('PIX');
    expect(pAdm.financeiro).not.toBeNull();
    const cliF = (await req('fun', 'POST', '/api/clientes', { nomeCompleto: 'Cliente Func Saldo', telefoneWhatsapp: '11 97777-4004' })).json().cliente.id;
    const oid = await orcamento('fun', cliF);
    await req('fun', 'POST', `/api/orcamentos/${oid}/status`, { status: 'ENVIADO' });
    const ped = (await req('fun', 'POST', `/api/orcamentos/${oid}/aprovar`, { formaPagamento: 'PIX' })).json().pedido.id;
    const pFun = (await req('fun', 'GET', `/api/pedidos/${ped}`)).json().pedido;
    expect(pFun.saldo).toBeDefined();
    expect(pFun).toHaveProperty('sinalValor');
    expect(pFun.formaPagamento).toBe('PIX');
  });
});
