import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/**
 * API da Gabrielly (/api/v1), Fase 2. Teste de ACEITE: criar rascunho de teste, incluir item por modelo pronto, ler totais e margem,
 * listar parados, tudo na auditoria como "Gabrielly (API)". Também: pedidos e Financeiro só em leitura, chat só em conversa direta
 * e nada enviado a cliente.
 */
let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, gabriellyId: string, token: string, outroToken: string, tokenSemCusto: string, colegaId: string;
let clienteId: string, modeloPersiana: string, orcId: string, codigo: string;
const HTTPS = { 'x-forwarded-proto': 'https' };

type M = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const api = (tk: string | null, method: M, url: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { ...HTTPS, ...(tk ? { authorization: `Bearer ${tk}` } : {}), ...headers }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object, h?: Record<string, string>) => api(token, m, url, p, h);
const tela = (cookie: string, method: M, url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

const itemPersiana = (extra: object = {}) => ({ tipo: 'PERSIANA', ambiente: 'Sala', modeloId: modeloPersiana, larguraM: 1.4, alturaM: '1,6', ...extra });

beforeAll(async () => {
  pool = await bancoLimpo();
  await pool.query('ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 2');
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  gabriellyId = await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
  await pool.query("UPDATE usuarios SET nome = 'Gabrielly Pazello' WHERE id = $1", [gabriellyId]);
  colegaId = await criarUsuario(pool, { email: 'colega@loja.com', perfil: 'VENDEDOR' });
  await criarUsuario(pool, { email: 'semcusto@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'outra@loja.com', perfil: 'VENDEDOR' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  admin = await entrar(app, 'presidente@loja.com');
  const gerar = async (email: string) => (await tela(admin, 'POST', '/api/api-tokens', {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste',
  })).json().token as string;
  token = await gerar('gabrielly@loja.com');
  tokenSemCusto = await gerar('semcusto@loja.com');
  outroToken = await gerar('outra@loja.com');
  clienteId = (await tela(admin, 'POST', '/api/clientes', { nomeCompleto: 'Cliente de Teste API', telefoneWhatsapp: '11 97777-1111' })).json().cliente.id;
  const m = await tela(admin, 'POST', '/api/catalogo/modelos-persiana', {
    nome: 'Rolô Solar manual', sku: 'PER-001', acionamento: 'MANUAL', ladoComando: 'ESQUERDO', possuiBando: false, extras: [],
  });
  modeloPersiana = m.json().id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('permissões e escopo', () => {
  it('herda as permissões do usuário; chat só direto; token não envia nada a cliente', async () => {
    const semFin = await api(outroToken, 'GET', '/api/v1/financeiro/resumo');
    expect(semFin.statusCode).toBe(403);
    expect(semFin.json()).toMatchObject({ sucesso: false, codigo: 'SEM_PERMISSAO' });
    // Rotas de envio não existem na API.
    expect((await g('POST', `/api/v1/orcamentos/${'00000000-0000-4000-8000-000000000000'}/enviar`, {})).json()).toMatchObject({ codigo: 'ROTA_INEXISTENTE' });
    expect((await g('DELETE', '/api/v1/orcamentos/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });
});

describe('ACEITE: orçamento em rascunho', () => {
  it('lista os modelos prontos aprovados', async () => {
    const r = await g('GET', '/api/v1/modelos?tipo=PERSIANA');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().modelos).toHaveLength(1);
    expect(r.json().modelos[0]).toMatchObject({ id: modeloPersiana, tipo: 'PERSIANA', acionamento: 'MANUAL' });
  });

  it('cria só o RASCUNHO (com Idempotency-Key, sem duplicar) e audita como Gabrielly (API)', async () => {
    const chave = 'orc-aceite-0001';
    const c = await g('POST', '/api/v1/orcamentos', { clienteId, titulo: 'Apto de teste' }, { 'idempotency-key': chave });
    expect(c.statusCode, c.body).toBe(201);
    orcId = c.json().orcamento.id;
    codigo = c.json().orcamento.codigo;
    expect(c.json().orcamento).toMatchObject({ status: 'RASCUNHO', versao: 1, editavel: true, titulo: 'Apto de teste' });
    expect(codigo).toMatch(/^ORC-\d{4}-\d{4}$/);
    const rep = await g('POST', '/api/v1/orcamentos', { clienteId, titulo: 'Apto de teste' }, { 'idempotency-key': chave });
    expect(rep.statusCode).toBe(200);
    expect(rep.json()).toMatchObject({ idempotenteRepetido: true, orcamento: { id: orcId } });
    expect((await pool.query('SELECT count(*)::int AS n FROM orcamentos')).rows[0].n).toBe(1);
    const aud = await pool.query("SELECT acao, usuario_nome, detalhes FROM auditoria_log WHERE acao = 'Orçamento criado em rascunho (API)'");
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0].usuario_nome).toBe('Gabrielly Pazello (API)');
    expect(aud.rows[0].detalhes.depois).toMatchObject({ status: 'RASCUNHO', cliente: 'Cliente de Teste API' });
  });

  it('cliente inexistente: 404; dados inválidos: 400 em JSON claro', async () => {
    expect((await g('POST', '/api/v1/orcamentos', { clienteId: '00000000-0000-4000-8000-000000000000' })).json()).toMatchObject({ codigo: 'NAO_ENCONTRADO' });
    expect((await g('POST', '/api/v1/orcamentos', { titulo: 'sem cliente' })).json()).toMatchObject({ sucesso: false, codigo: 'VALIDACAO' });
  });

  it('simulação mostra totais e atenção COMO FICARIA, sem gravar nada', async () => {
    const s = await g('POST', `/api/v1/orcamentos/${orcId}/itens/simular`, itemPersiana());
    expect(s.statusCode, s.body).toBe(200);
    expect(s.json()).toMatchObject({ simulacao: true, gravado: false, orcamento: { itens: [{ ambiente: 'Sala', tipo: 'PERSIANA' }] } });
    expect(Number(s.json().orcamento.totais.total)).toBeGreaterThan(0);
    expect(s.json().atencao).toHaveProperty('componentesSemPreco');
    const depois = await g('GET', `/api/v1/orcamentos/${orcId}`);
    expect(depois.json().orcamento.itens).toHaveLength(0);
    expect((await pool.query('SELECT count(*)::int AS n FROM orcamento_itens_compostos')).rows[0].n).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS n FROM auditoria_log WHERE acao LIKE 'Item incluído%'")).rows[0].n).toBe(0);
  });

  it('inclui item por modelo pronto (idempotente) e devolve totais, margem % e semáforo', async () => {
    const chave = 'item-aceite-0001';
    const r = await g('POST', `/api/v1/orcamentos/${orcId}/itens`, itemPersiana(), { 'idempotency-key': chave });
    expect(r.statusCode, r.body).toBe(201);
    const o = r.json().orcamento;
    expect(o.itens).toHaveLength(1);
    expect(o.itens[0].componentes.length).toBeGreaterThan(0);
    expect(Number(o.totais.total)).toBeGreaterThan(0);
    expect(o.totais.semaforo).toMatch(/VERDE|AMARELO|VERMELHO/);
    expect(r.json().mostraMargem).toBe(true);
    expect(o.totais.margemLiquidaPct).toBeDefined();
    expect(o.itens[0].componentes[0].custoUnitario).toBeDefined();
    expect(r.json().atencao).toMatchObject({ componentesSemPreco: expect.any(Array), alertasDoSistema: expect.any(Array), produtosIndisponiveis: expect.any(Array) });

    const rep = await g('POST', `/api/v1/orcamentos/${orcId}/itens`, itemPersiana(), { 'idempotency-key': chave });
    expect(rep.statusCode).toBe(200);
    expect(rep.json().idempotenteRepetido).toBe(true);
    expect((await pool.query('SELECT count(*)::int AS n FROM orcamento_itens_compostos')).rows[0].n).toBe(1);

    const aud = await pool.query("SELECT usuario_nome, detalhes FROM auditoria_log WHERE acao = 'Item incluído no orçamento por modelo pronto (API)'");
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0].usuario_nome).toBe('Gabrielly Pazello (API)');
    expect(aud.rows[0].detalhes.antes.itens).toHaveLength(0);
    expect(aud.rows[0].detalhes.depois.itens).toHaveLength(1);
    const hist = await pool.query("SELECT acao FROM orcamento_auditoria WHERE orcamento_id = $1 AND acao = 'ITEM_INCLUIDO_API'", [orcId]);
    expect(hist.rows).toHaveLength(1);
  });

  it('lê pelo código; sem "Pode ver custos" a margem e o custo não aparecem (só semáforo)', async () => {
    const r = await g('GET', `/api/v1/orcamentos/${codigo}`);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().orcamento.id).toBe(orcId);
    // Outra Funcionária sem custos lê o mesmo orçamento (vê todos) e não recebe margem nem custo.
    const sem = await api(tokenSemCusto, 'GET', `/api/v1/orcamentos/${orcId}`);
    expect(sem.statusCode, sem.body).toBe(200);
    expect(sem.json().mostraMargem).toBe(false);
    expect(sem.body).not.toMatch(/margemLiquidaPct|margemBrutaPct|custoUnitario|custoTotal|lucro/);
    expect(sem.json().orcamento.totais.semaforo).toBeTruthy();
  });

  it('modelo inexistente, tipo errado e orçamento fechado são recusados com mensagem clara', async () => {
    const m = await g('POST', `/api/v1/orcamentos/${orcId}/itens`, itemPersiana({ modeloId: '00000000-0000-4000-8000-000000000000' }));
    expect(m.statusCode).toBe(400);
    expect(m.json()).toMatchObject({ sucesso: false, codigo: 'VALIDACAO' });
    expect(m.json().mensagem).toMatch(/não encontrado|aprovação/);
    expect((await g('POST', `/api/v1/orcamentos/${orcId}/itens`, itemPersiana({ larguraM: 0 }))).statusCode).toBe(400);
    expect((await g('POST', `/api/v1/orcamentos/${codigo}/itens`, itemPersiana())).json()).toMatchObject({ codigo: 'VALIDACAO' }); // escrita só por UUID
    await pool.query("UPDATE orcamentos SET status = 'ENVIADO', congelado_em = NOW() WHERE id = $1", [orcId]);
    const fechado = await g('POST', `/api/v1/orcamentos/${orcId}/itens`, itemPersiana());
    expect(fechado.statusCode).toBe(409);
    expect(fechado.json().mensagem).toMatch(/congelado|ENVIADO/);
    await pool.query("UPDATE orcamentos SET status = 'RASCUNHO', congelado_em = NULL WHERE id = $1", [orcId]);
  });

  it('lista e parados: rascunho sem mexer há N dias', async () => {
    const lista = await g('GET', '/api/v1/orcamentos?situacao=NAO_ENVIADO');
    expect(lista.statusCode, lista.body).toBe(200);
    expect(lista.json().orcamentos.map((x: { id: string }) => x.id)).toContain(orcId);
    expect(lista.json().orcamentos[0]).toMatchObject({ situacao: 'NAO_ENVIADO', cliente: { nome: 'Cliente de Teste API' } });
    expect((await g('GET', '/api/v1/orcamentos/parados?dias=3')).json().orcamentos).toHaveLength(0);
    await pool.query("UPDATE orcamentos SET atualizado_em = NOW() - INTERVAL '10 days' WHERE id = $1", [orcId]);
    const p = await g('GET', '/api/v1/orcamentos/parados?dias=7');
    expect(p.json()).toMatchObject({ diasParado: 7, total: 1 });
    expect(p.json().orcamentos[0]).toMatchObject({ id: orcId, diasParado: 10 });
  });

  it('nada foi enviado a cliente: sem link, sem WhatsApp, sem mudar status', async () => {
    expect((await pool.query("SELECT status FROM orcamentos WHERE id = $1", [orcId])).rows[0].status).toBe('RASCUNHO');
    expect((await pool.query("SELECT count(*)::int AS n FROM auditoria_log WHERE tipo = 'PROPOSTA'")).rows[0].n).toBe(0);
  });
});

describe('item de cortina por modelo pronto', () => {
  it('inclui cortina Wave pelo modelo; a lista de modelos traz o tipo e a API calcula pelo motor da tela', async () => {
    const m = await tela(admin, 'POST', '/api/catalogo/modelos-cortina', {
      nome: 'Cortina Wave Linho', confeccao: 'WAVE', tecidoSku: 'TEC-001', trilhoSku: 'TRI-002',
      acessorios: [{ sku: 'DES-002', aplica: 'PRIMARIO', regra: 'DESLIZANTE' }, { sku: 'FIX-001', aplica: 'CORTINA', regra: 'TERMINAL' }], maoObraSku: 'MDO-001',
    });
    expect(m.statusCode, m.body).toBe(201);
    const lista = await g('GET', '/api/v1/modelos?tipo=CORTINA');
    expect(lista.json().modelos).toMatchObject([{ id: m.json().id, tipo: 'CORTINA', confeccao: 'WAVE', motorizado: false }]);
    const r = await g('POST', `/api/v1/orcamentos/${orcId}/itens`, { tipo: 'CORTINA', ambiente: 'Quarto', modeloId: m.json().id, larguraM: 3, alturaM: 2.6, cortina: { folhas: 2 } });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().orcamento.itens).toHaveLength(2);
    expect(r.json().orcamento.itens[1]).toMatchObject({ ambiente: 'Quarto', tipo: 'CORTINA' });
    expect(Number(r.json().orcamento.itens[1].valor)).toBeGreaterThan(0);
  });
});

describe('pedidos e Financeiro: só leitura', () => {
  let pedidoId: string;

  it('pedidos: lista e detalhe sem custo nem lucro', async () => {
    // Pedido criado direto no banco só para a leitura (a aprovação é da tela).
    const { rows: [o] } = await pool.query('SELECT id, grupo_id, loja_id, cliente_id, vendedor_id FROM orcamentos WHERE id = $1', [orcId]);
    const { rows: [p] } = await pool.query(`INSERT INTO pedidos (loja_id, numero_pedido, orcamento_id, grupo_orcamento_id, orcamento_aprovado_id, cliente_id, vendedor_id, status_operacional, valor_total_final)
      VALUES ($1, 'PED-TESTE-0001', $2, $3, $2, $4, $5, 'AGUARDANDO_SINAL', 1234.50) RETURNING id`, [o.loja_id, o.id, o.grupo_id, o.cliente_id, o.vendedor_id]);
    pedidoId = p.id;
    const l = await g('GET', '/api/v1/pedidos?abertos=true');
    expect(l.statusCode, l.body).toBe(200);
    expect(l.json().pedidos[0]).toMatchObject({ numero: 'PED-TESTE-0001', clienteNome: 'Cliente de Teste API' });
    const d = await g('GET', `/api/v1/pedidos/${pedidoId}`);
    expect(d.statusCode, d.body).toBe(200);
    expect(d.json().pedido).toMatchObject({ numero: 'PED-TESTE-0001', status: 'AGUARDANDO_SINAL', cliente: { nome: 'Cliente de Teste API' } });
    expect(d.body).not.toMatch(/custoPrevisto|custoReal|lucro|compras|eventos/);
    expect((await g('GET', '/api/v1/pedidos/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await g('POST', `/api/v1/pedidos/${pedidoId}/cancelar`, {})).json()).toMatchObject({ codigo: 'ROTA_INEXISTENTE' });
  });

  it('financeiro: resumo, a receber e vencimentos sem dado bancário; sem rota de escrita', async () => {
    const { rows: [pl] } = await pool.query('SELECT id FROM plano_contas ORDER BY id LIMIT 1');
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()); // dia de São Paulo, como o servidor (UTC dava 1 dia a mais depois das 21h)
    await pool.query(`INSERT INTO lancamentos_financeiros (loja_id, tipo, origem, descricao, pedido_id, plano_conta_id, valor_bruto, valor_liquido, data_competencia, data_vencimento, status)
      VALUES ('00000000-0000-0000-0000-000000000001', 'RECEITA', 'SALDO', 'Saldo do pedido', $1, $2, 500, 500, $3, $3, 'PREVISTO')`, [pedidoId, pl.id, hoje]);
    const r = await g('GET', '/api/v1/financeiro/resumo');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().aReceber.totalEmAberto).toBe('500.00');
    expect(r.json().aReceber.hoje).toBe('500.00');
    expect(r.json()).toHaveProperty('contas');
    expect(r.body).not.toMatch(/limite|diaFechamento|diaVencimento|agencia|chave_?pix/i);
    const ar = await g('GET', '/api/v1/financeiro/a-receber');
    expect(ar.json()).toMatchObject({ total: '500.00', lancamentos: [{ descricao: 'Saldo do pedido', cliente: 'Cliente de Teste API', status: 'PREVISTO' }] });
    const v = await g('GET', '/api/v1/financeiro/vencimentos?dias=7');
    expect(v.json().lancamentos).toHaveLength(1);
    expect((await g('GET', '/api/v1/financeiro/vencimentos?dias=0&tipo=DESPESA')).json().lancamentos).toHaveLength(0);
    for (const rota of ['lancamentos', 'contas', 'liquidar']) {
      expect((await g('POST', `/api/v1/financeiro/${rota}`, {})).json()).toMatchObject({ codigo: 'ROTA_INEXISTENTE' });
    }
    // A leitura não grava nada (nem log de auditoria).
    expect((await pool.query("SELECT count(*)::int AS n FROM auditoria_log WHERE tipo = 'FINANCEIRO' AND acao LIKE '%(API)'")).rows[0].n).toBe(0);
  });
});

describe('chat interno: conversas diretas, só texto', () => {
  it('lista pessoas, responde, marca como lida; canais e Sistema ficam de fora; sem senha no texto', async () => {
    const colega = await entrar(app, 'colega@loja.com');
    const antes = await tela(colega, 'POST', '/api/chat/mensagens', { conversa: `d:${gabriellyId}`, texto: 'Gabrielly, o cliente confirmou a medição?' });
    expect(antes.statusCode, antes.body).toBe(201);

    const conv = await g('GET', '/api/v1/chat/conversas');
    expect(conv.statusCode, conv.body).toBe(200);
    const c = conv.json().conversas.find((x: { usuarioId: string }) => x.usuarioId === colegaId);
    expect(c).toMatchObject({ conversa: `d:${colegaId}`, naoLidas: 1, podeResponder: true });
    expect(c.ultima.texto).toMatch(/medição/);

    const msgs = await g('GET', `/api/v1/chat/mensagens?conversa=d:${colegaId}`);
    expect(msgs.statusCode, msgs.body).toBe(200);
    expect(msgs.json().mensagens).toHaveLength(1);
    expect(msgs.json().mensagens[0]).toMatchObject({ texto: 'Gabrielly, o cliente confirmou a medição?', minha: false });
    expect(msgs.json().mensagens[0].em).toMatch(/-03:00$/);

    const r = await g('POST', '/api/v1/chat/mensagens', { conversa: `d:${colegaId}`, texto: 'Confirmou sim, amanhã às 9h.' }, { 'idempotency-key': 'chat-resp-0001' });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().mensagem).toMatchObject({ texto: 'Confirmou sim, amanhã às 9h.', minha: true });
    const rep = await g('POST', '/api/v1/chat/mensagens', { conversa: `d:${colegaId}`, texto: 'Confirmou sim, amanhã às 9h.' }, { 'idempotency-key': 'chat-resp-0001' });
    expect(rep.json().idempotenteRepetido).toBe(true);
    expect((await pool.query("SELECT count(*)::int AS n FROM chat_mensagens WHERE texto LIKE 'Confirmou sim%'")).rows[0].n).toBe(1);
    // O colega recebe pela tela normal.
    const lado = await tela(colega, 'GET', `/api/chat/mensagens?conversa=d:${gabriellyId}`);
    expect(lado.json().mensagens.at(-1)).toMatchObject({ texto: 'Confirmou sim, amanhã às 9h.', autor: 'Gabrielly Pazello (API)' });

    expect((await g('POST', '/api/v1/chat/leituras', { conversa: `d:${colegaId}` })).json()).toMatchObject({ lida: true });
    expect((await g('GET', '/api/v1/chat/conversas')).json().conversas.find((x: { usuarioId: string }) => x.usuarioId === colegaId).naoLidas).toBe(0);

    // Canais que o cargo dela não enxerga, Sistema (só leitura) e senha no texto.
    expect((await g('GET', '/api/v1/chat/mensagens?conversa=geral')).json()).toMatchObject({ codigo: 'SEM_PERMISSAO' });
    expect((await g('POST', '/api/v1/chat/mensagens', { conversa: 'vendas', texto: 'oi' })).statusCode).toBe(403);
    const sis = await g('POST', '/api/v1/chat/mensagens', { conversa: 'd:00000000-0000-0000-0000-000000000000', texto: 'oi' });
    expect(sis.statusCode).toBe(403);
    expect((await g('POST', '/api/v1/chat/mensagens', { conversa: `d:${colegaId}`, texto: 'senha: 123456' })).statusCode).toBe(422);
    // Auditoria sem o conteúdo.
    const aud = await pool.query("SELECT usuario_nome, detalhes FROM auditoria_log WHERE acao = 'Mensagem enviada no chat interno (API)'");
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0].usuario_nome).toBe('Gabrielly Pazello (API)');
    expect(JSON.stringify(aud.rows[0].detalhes)).not.toContain('amanhã');
  });
});

describe('ACEITE: chat com canais, menções e não lidas (item 9)', () => {
  it('lê #Financeiro com a permissão de leitura, vê a menção e as não lidas, mas não escreve nele', async () => {
    // Sem a permissão "Lê avisos financeiros": nenhum canal.
    expect((await g('GET', '/api/v1/chat/conversas')).json().conversas.filter((x: { tipo?: string }) => x.tipo === 'canal')).toHaveLength(0);
    await pool.query('UPDATE usuarios SET ler_avisos_financeiros = true WHERE id = $1', [gabriellyId]);
    const post = await tela(admin, 'POST', '/api/chat/mensagens', { conversa: 'financeiro', texto: '@Gabrielly confira o vencimento de hoje' });
    expect(post.statusCode, post.body).toBe(201);

    const conv = (await g('GET', '/api/v1/chat/conversas')).json().conversas;
    const fin = conv.find((x: { conversa: string }) => x.conversa === 'financeiro');
    expect(fin).toMatchObject({ tipo: 'canal', nome: 'Financeiro', podeResponder: false, naoLidas: 1, mencoesNaoLidas: 1 });
    expect(conv.some((x: { conversa: string }) => x.conversa === 'geral')).toBe(false);

    const msgs = (await g('GET', '/api/v1/chat/mensagens?conversa=financeiro')).json().mensagens;
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ texto: '@Gabrielly confira o vencimento de hoje', mencionaMim: true, minha: false });

    // Lê, mas não escreve.
    const esc = await g('POST', '/api/v1/chat/mensagens', { conversa: 'financeiro', texto: 'oi' });
    expect(esc.statusCode).toBe(403);
    expect(esc.json().codigo).toBe('SEM_PERMISSAO');
    expect((await pool.query("SELECT count(*)::int AS n FROM chat_mensagens WHERE conversa = 'financeiro' AND texto = 'oi'")).rows[0].n).toBe(0);

    expect((await g('POST', '/api/v1/chat/leituras', { conversa: 'financeiro' })).json()).toMatchObject({ lida: true });
    const depois = (await g('GET', '/api/v1/chat/conversas')).json().conversas.find((x: { conversa: string }) => x.conversa === 'financeiro');
    expect(depois).toMatchObject({ naoLidas: 0, mencoesNaoLidas: 0 });
    // Outros canais continuam fechados.
    expect((await g('GET', '/api/v1/chat/mensagens?conversa=vendas')).statusCode).toBe(403);
  });
});
