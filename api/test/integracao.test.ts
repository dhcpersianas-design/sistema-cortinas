import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';
import { hashTokenIntegracao } from '../src/integracao/auth.js';

/**
 * Integração com o vendedor do WhatsApp (n8n + Chatwoot + Groq), Gabriel, 12/12/2026: /api/integracao/*.
 * Token do agente monta rascunho; só o token de controle (Nota Privada do Presidente) libera e envia.
 */
let pool: pg.Pool;
let app: FastifyInstance;
let roboId: string, adminId: string, adminCookie: string;
const AGENTE = 'token-do-agente-123';
const CONTROLE = 'token-de-controle-456';

type Metodo = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const chamar = (token: string | null, method: Metodo, url: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({ method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(payload ? { payload } : {}) });
const agente = (m: Metodo, url: string, p?: object, h?: Record<string, string>) => chamar(AGENTE, m, url, p, h);
const controle = (m: Metodo, url: string, p?: object) => chamar(CONTROLE, m, url, p);

beforeAll(async () => {
  pool = await bancoLimpo();
  // Como em produção: orçamento novo nasce na Tabela Comercial 2 (PIX 5%, 4x sem juros).
  await pool.query('ALTER TABLE orcamentos ALTER COLUMN tabela_comercial SET DEFAULT 2');
  adminId = await criarUsuario(pool, { email: 'gabriel@loja.com', perfil: 'ADMIN' });
  roboId = await criarUsuario(pool, { email: 'robo@loja.com', perfil: 'MASTER_VENDAS' });
  app = await criarApp({
    databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000,
    integracao: {
      tokenAgenteHash: hashTokenIntegracao(AGENTE), tokenControleHash: hashTokenIntegracao(CONTROLE),
      usuarioId: roboId, adminId, limitePorMinuto: 10_000,
    },
  }, { log: false });
  adminCookie = await entrar(app, 'gabriel@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

const SIGILO = /custo|margem|semaforo|lucro|taxa/i;

describe('autenticação', () => {
  it('sem token, token errado ou cookie de tela: 401', async () => {
    expect((await chamar(null, 'GET', '/api/integracao/catalogo?tipo=tecido')).statusCode).toBe(401);
    expect((await chamar('outro', 'GET', '/api/integracao/catalogo?tipo=tecido')).statusCode).toBe(401);
    const r = await app.inject({ method: 'GET', url: '/api/integracao/catalogo?tipo=tecido', headers: { cookie: adminCookie } });
    expect(r.statusCode).toBe(401);
  });

  it('conta do robô precisa ser Funcionário (nunca ADMIN)', async () => {
    const outro = await criarApp({
      databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000,
      integracao: { tokenAgenteHash: hashTokenIntegracao(AGENTE), usuarioId: adminId },
    }, { log: false });
    const r = await outro.inject({ method: 'GET', url: '/api/integracao/catalogo?tipo=tecido', headers: { authorization: `Bearer ${AGENTE}` } });
    await outro.close();
    expect(r.statusCode).toBe(503);
  });
});

describe('fluxo do agente', () => {
  let clienteId: string, orcId: string, codigo: string;
  let persiana1: string, persiana2: string, cortina: string;

  it('busca e cadastra cliente sem duplicar pelo WhatsApp', async () => {
    const nada = await agente('GET', '/api/integracao/clientes?whatsapp=41999998888');
    expect(nada.json()).toEqual({ encontrado: false, cliente: null });
    const c = await agente('POST', '/api/integracao/clientes', { nome_completo: 'Maria Cliente', whatsapp: '41999998888', tipo_imovel: 'Apartamento', endereco: { cidade: 'Curitiba', uf: 'PR' } });
    expect(c.statusCode, c.body).toBe(201);
    clienteId = c.json().cliente.id;
    const de_novo = await agente('POST', '/api/integracao/clientes', { nome_completo: 'Maria C.', whatsapp: '(41) 99999-8888' });
    expect(de_novo.statusCode).toBe(200);
    expect(de_novo.json()).toMatchObject({ criado: false, cliente: { id: clienteId } });
    const achou = await agente('GET', '/api/integracao/clientes?whatsapp=41999998888');
    expect(achou.json()).toMatchObject({ encontrado: true, cliente: { id: clienteId, nome_completo: 'Maria Cliente', cadastro_completo_para_link: false } });
  });

  it('catálogo: preço de venda, sem custo e sem fora de linha', async () => {
    await pool.query("UPDATE produtos SET disponibilidade = 'FORA_DE_LINHA' WHERE sku = 'TEC-003'");
    const r = await agente('GET', '/api/integracao/catalogo?tipo=tecido');
    expect(r.statusCode, r.body).toBe(200);
    const skus = r.json().itens.map((i: { sku: string }) => i.sku);
    expect(skus).toContain('TEC-001');
    expect(skus).not.toContain('TEC-003');
    expect(r.body).not.toMatch(/custo/i);
    expect(r.json().itens[0].preco_venda).toBeGreaterThan(0);
    const serv = await agente('GET', '/api/integracao/catalogo?tipo=servico&q=instala');
    expect(serv.json().itens.length).toBeGreaterThan(0);
    expect((await agente('GET', '/api/integracao/catalogo?tipo=xyz')).statusCode).toBe(400);
  });

  it('cria orçamento em rascunho com código ORC-AAAA-NNNN', async () => {
    const r = await agente('POST', '/api/integracao/orcamentos', { cliente_id: clienteId, projeto_obra: 'Apto 302', observacoes_internas: 'Lead do WhatsApp' });
    expect(r.statusCode, r.body).toBe(201);
    orcId = r.json().orcamento_id;
    codigo = r.json().orcamento_codigo;
    expect(codigo).toMatch(/^ORC-\d{4}-\d{4}$/);
    expect(r.json()).toMatchObject({ status: 'RASCUNHO', versao: 1 });
  });

  it('adiciona persianas motorizadas e aplica os controles da casa toda', async () => {
    const p = { tipo_item: 'persiana', ambiente: 'Quarto', largura_m: 1.4, altura_m: '1,6', modelo_id: 'PER-001', acionamento: 'Motorizada', dados_persiana: { lado_comando: 'Direito' } };
    const r1 = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, p);
    expect(r1.statusCode, r1.body).toBe(201);
    persiana1 = r1.json().item_id;
    const r2 = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, { ...p, ambiente: 'Sala' });
    expect(r2.statusCode, r2.body).toBe(201);
    persiana2 = r2.json().item_id;
    // 2 peças motorizadas na casa: 1 controle de 5 canais só no primeiro item.
    const itens = r2.json().itens as { item_id: string; componentes: { sku: string; quantidade: number }[] }[];
    const ctl = (id: string) => itens.find((i) => i.item_id === id)!.componentes.filter((c) => c.sku.startsWith('MOT-00') && c.sku !== 'MOT-001' && c.sku !== 'MOT-003');
    expect(ctl(persiana1)).toEqual([expect.objectContaining({ sku: 'MOT-002', quantidade: 1 })]);
    expect(ctl(persiana2)).toEqual([]);
    // Sigilo: nada de custo, margem, semáforo ou taxa na resposta ao agente.
    expect(JSON.stringify(r2.json())).not.toMatch(SIGILO);
    expect(r2.json().supervisao).toEqual({ precisa_supervisor: false, codigos: [] });
  });

  it('mesmo valor da tela (motor oficial) e PIX 5% sem a instalação', async () => {
    const tela = (await app.inject({ method: 'GET', url: `/api/orcamentos/${orcId}`, headers: { cookie: adminCookie } })).json().orcamento;
    const r = (await agente('GET', `/api/integracao/orcamentos/${orcId}`)).json();
    expect(r.resumo_financeiro.subtotal).toBe(Number(tela.totais.valorCheio));
    expect(r.resumo_financeiro.total_pix).toBe(Number(tela.totais.totalPix));
    expect(r.resumo_financeiro.desconto_pix_pct).toBe(5);
    expect(r.controle_interno).toBeUndefined();
    expect(r.itens_detalhe).toHaveLength(2);
  });

  it('cortina com tecido, forro, trilho e tipo de barra', async () => {
    const r = await agente('POST', `/api/integracao/orcamentos/${codigo}/itens`, {
      tipo_item: 'cortina', ambiente: 'Sala', largura_m: 3, altura_m: 2.6,
      dados_cortina: { confeccao: 'Wave', tecido_principal_sku: 'TEC-001', forro_sku: 'TEC-002', trilho_sku: 'TRI-002', tipo_barra: 'Ponta Palito' },
    });
    expect(r.statusCode, r.body).toBe(201);
    cortina = r.json().item_id;
    const item = r.json().itens.find((i: { item_id: string }) => i.item_id === cortina);
    expect(item.componentes.map((c: { sku: string }) => c.sku)).toEqual(expect.arrayContaining(['TEC-001', 'TEC-002', 'TRI-002', 'MOW-0001']));
  });

  it('erro do motor ou dado faltando volta 400 com mensagem para o agente perguntar', async () => {
    const sem = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, { tipo_item: 'persiana', ambiente: 'Suite', largura_m: 1, altura_m: 1, modelo_id: 'PER-001', acionamento: 'Manual' });
    // Regra do Gabriel (12/12/2026): persiana só exige largura, altura e produto; lado e cor vazios/null não bloqueiam.
    expect(sem.statusCode).toBe(201);
    const nulos = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, { tipo_item: 'persiana', ambiente: 'Sala', largura_m: 1, altura_m: 1, modelo_id: 'PER-001', cor: null, acionamento: null, dados_persiana: { lado_comando: null, enrolamento: '' } });
    expect(nulos.statusCode).toBe(201);
    const sku = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, { tipo_item: 'cortina', ambiente: 'Suite', largura_m: 2, altura_m: 2, dados_cortina: { confeccao: 'Wave', tecido_principal_sku: 'NAO-EXISTE', trilho_sku: 'TRI-002' } });
    expect(sku.statusCode).toBe(400);
    expect(sku.json().erro).toMatch(/NAO-EXISTE/);
  });

  it('Idempotency-Key: repetir a mesma chamada não duplica o item', async () => {
    const corpo = { tipo_item: 'servico', ambiente: 'Sala', dados_servico: { servico_sku: 'INS-021', quantidade: 1 } };
    const a = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, corpo, { 'idempotency-key': 'msg-777' });
    const b = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, corpo, { 'idempotency-key': 'msg-777' });
    expect(a.statusCode, a.body).toBe(201);
    expect(b.statusCode).toBe(200);
    expect(b.json().item_id).toBe(a.json().item_id);
    expect(b.json().itens).toHaveLength(a.json().itens.length);
    const rem = await agente('DELETE', `/api/integracao/orcamentos/${orcId}/itens/${a.json().item_id}`, { motivo_remocao: 'Cliente não quer o serviço' });
    expect(rem.statusCode, rem.body).toBe(200);
  });

  it('edita item com motivo e recalcula; remover exige motivo', async () => {
    const antes = (await agente('GET', `/api/integracao/orcamentos/${orcId}`)).json();
    const v0 = antes.itens.find((i: { item_id: string }) => i.item_id === persiana2).valor;
    const sem = await agente('PATCH', `/api/integracao/orcamentos/${orcId}/itens/${persiana2}`, { largura_m: 2.2 });
    expect(sem.statusCode).toBe(400);
    const r = await agente('PATCH', `/api/integracao/orcamentos/${orcId}/itens/${persiana2}`, { largura_m: 2.2, motivo_alteracao: 'Cliente remediu o vão' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().itens.find((i: { item_id: string }) => i.item_id === persiana2).valor).toBeGreaterThan(v0);
    const { rows } = await pool.query("SELECT descricao FROM orcamento_auditoria WHERE acao = 'ITEM_EDITADO_WHATSAPP'");
    expect(rows[0].descricao).toMatch(/remediu/);
    expect((await agente('DELETE', `/api/integracao/orcamentos/${orcId}/itens/${cortina}`)).statusCode).toBe(400);
  });

  it('mesma Idempotency-Key em várias edições/itens da mesma mensagem não engole nenhuma', async () => {
    const h = { 'idempotency-key': 'msg-888' };
    const mk = (sku: string) => ({ tipo_item: 'servico', ambiente: 'Sala', dados_servico: { servico_sku: sku, quantidade: 1 } });
    const a = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, mk('INS-021'), h);
    const b = await agente('POST', `/api/integracao/orcamentos/${orcId}/itens`, { ...mk('INS-021'), ambiente: 'Quarto' }, h);
    expect(a.statusCode, a.body).toBe(201);
    expect(b.statusCode, b.body).toBe(201);
    expect(b.json().item_id).not.toBe(a.json().item_id);
    const ra = await agente('DELETE', `/api/integracao/orcamentos/${orcId}/itens/${a.json().item_id}`, { motivo_remocao: 'Teste um' }, h);
    const rb = await agente('DELETE', `/api/integracao/orcamentos/${orcId}/itens/${b.json().item_id}`, { motivo_remocao: 'Teste dois' }, h);
    expect(ra.statusCode, ra.body).toBe(200);
    expect(rb.statusCode, rb.body).toBe(200);
    const final = (await agente('GET', `/api/integracao/orcamentos/${orcId}`)).json();
    expect(final.itens.some((i: { item_id: string }) => [a.json().item_id, b.json().item_id].includes(i.item_id))).toBe(false);
  });

  it('cliente inativo: busca informa, cadastro e orçamento dão resposta clara (409), sem reativar', async () => {
    const c = await agente('POST', '/api/integracao/clientes', { nome_completo: 'Joana Inativa', whatsapp: '41977776666' });
    expect(c.statusCode, c.body).toBe(201);
    const id = c.json().cliente.id;
    await pool.query('UPDATE clientes SET ativo = false WHERE id = $1', [id]);
    const busca = (await agente('GET', '/api/integracao/clientes?whatsapp=41977776666')).json();
    expect(busca).toMatchObject({ encontrado: true, ativo: false, cliente: { id, ativo: false } });
    expect(busca.aviso).toMatch(/INATIVO.*supervisor/);
    const cad = await agente('POST', '/api/integracao/clientes', { nome_completo: 'Joana', whatsapp: '41977776666' });
    expect(cad.statusCode).toBe(409);
    expect(cad.json().erro).toMatch(/Joana Inativa/);
    const orc = await agente('POST', '/api/integracao/orcamentos', { cliente_id: id });
    expect(orc.statusCode).toBe(409);
    expect(orc.json()).toMatchObject({ sucesso: false, cliente_inativo: true });
    const { rows } = await pool.query('SELECT ativo FROM clientes WHERE id = $1', [id]);
    expect(rows[0].ativo).toBe(false);
  });

  it('PDF de rascunho sai sem congelar', async () => {
    const r = await agente('GET', `/api/integracao/orcamentos/${orcId}/pdf?rascunho=true&mostrar_medidas=false`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    expect(r.headers['x-orcamento-status']).toBe('RASCUNHO');
  });

  it('notificar supervisor: agente recebe só o aviso neutro; nota privada leva margem e semáforo', async () => {
    const r = await agente('POST', '/api/integracao/notificacoes-supervisor', {
      orcamento_codigo: codigo, motivo_acionamento: 'CONFERENCIA_PROPOSTA_PRONTA', cliente_nome: 'Maria Cliente',
      resumo_itens_medidas: '2 persianas e 1 cortina', detalhe_alerta_ou_duvida: 'Pronto para conferência',
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(JSON.stringify(r.json().para_agente)).not.toMatch(SIGILO);
    expect(r.json().nota_privada).toMatch(/Semáforo: (VERDE|AMARELO|VERMELHO)/);
    expect(r.json().nota_privada).toContain(`APROVAR ${codigo.split('-').pop()}`);
    expect(r.json().orcamento.controle_interno.margem_liquida_pct).toBeGreaterThan(0);
    const { rows } = await pool.query('SELECT texto FROM chat_mensagens WHERE autor_id = $1', [roboId]);
    expect(rows[0].texto).toContain(codigo);
    expect(rows[0].texto).not.toMatch(/margem/i);
  });

  it('agente não libera nem envia (403)', async () => {
    expect((await agente('POST', `/api/integracao/orcamentos/${codigo}/enviar`, {})).statusCode).toBe(403);
    expect((await agente('PATCH', `/api/integracao/orcamentos/${codigo}/condicoes`, { desconto_pix_pct: 7 })).statusCode).toBe(403);
    expect((await controle('POST', `/api/integracao/orcamentos/${orcId}/itens`, { tipo_item: 'servico', ambiente: 'X' })).statusCode).toBe(403);
  });

  it('DESC acima de 7% fica pendente; enviar sem liberação = 409; com liberação congela', async () => {
    const numero = codigo.split('-').pop()!;
    const b = await controle('PATCH', `/api/integracao/orcamentos/${numero}/condicoes`, { desconto_pix_pct: 10 });
    expect(b.statusCode, b.body).toBe(200);
    expect(b.json().controle_interno.precisa_liberacao_admin).toBe(true);
    const lidoAgente = (await agente('GET', `/api/integracao/orcamentos/${orcId}`)).json();
    expect(lidoAgente.supervisao.codigos).toContain('LIBERACAO_PENDENTE');
    expect(JSON.stringify(lidoAgente.supervisao)).not.toMatch(SIGILO);
    const sem = await controle('POST', `/api/integracao/orcamentos/${numero}/enviar`, {});
    expect(sem.statusCode).toBe(409);
    expect(sem.json().exige_liberacao).toBe(true);
    const ok = await controle('POST', `/api/integracao/orcamentos/${numero}/enviar`, { liberacao_administrador: true });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ status: 'ENVIADO', controle_interno: { liberado: true } });
    expect(ok.json().resumo_financeiro.desconto_pix_pct).toBe(10);
    // Repetir o APROVAR não quebra.
    expect((await controle('POST', `/api/integracao/orcamentos/${numero}/enviar`, {})).json().ja_enviado).toBe(true);
    const { rows } = await pool.query("SELECT usuario_id FROM orcamento_auditoria WHERE acao = 'LIBERACAO_MARGEM' AND orcamento_id = $1", [orcId]);
    expect(rows[0].usuario_id).toBe(adminId);
  });

  it('congelado: editar dá 409; nova versão abre v2 em rascunho', async () => {
    const r = await agente('PATCH', `/api/integracao/orcamentos/${orcId}/itens/${persiana1}`, { largura_m: 1.5, motivo_alteracao: 'teste' });
    expect(r.statusCode).toBe(409);
    expect((await agente('DELETE', `/api/integracao/orcamentos/${orcId}/itens/${persiana1}`, { motivo_remocao: 'teste' })).statusCode).toBe(409);
    const v2 = await agente('POST', `/api/integracao/orcamentos/${orcId}/nova-versao`, { motivo_nova_versao: 'Presidente pediu revisão' });
    expect(v2.statusCode, v2.body).toBe(201);
    expect(v2.json()).toMatchObject({ versao: 2, status: 'RASCUNHO', orcamento_codigo: codigo });
    // Leitura pelo código cai na versão mais nova.
    const a = await controle('GET', `/api/integracao/orcamentos/${codigo}`);
    expect(a.json()).toMatchObject({ versao: 2, editavel: true });
    expect(a.json().controle_interno).toBeDefined();
  });
});

describe('modelos prontos', () => {
  it('lista só modelos aprovados (sem título interno) e calcula pelo modelo', async () => {
    const post = (url: string, body: object) => app.inject({ method: 'POST', url, headers: { cookie: adminCookie }, payload: body });
    const mc = await post('/api/catalogo/modelos-cortina', { nome: 'Wave Linho', titulo: 'INTERNO-X', confeccao: 'WAVE', tecidoSku: 'TEC-001', trilhoSku: 'TRI-002', acessorios: [], maoObraSku: 'MDO-001' });
    expect(mc.statusCode, mc.body).toBe(201);
    const mp = await post('/api/catalogo/modelos-persiana', { nome: 'Rolô Solar', sku: 'PER-001', acionamento: 'MANUAL', ladoComando: 'ESQUERDO', possuiBando: false, extras: [] });
    expect(mp.statusCode, mp.body).toBe(201);
    const lista = await agente('GET', '/api/integracao/catalogo?tipo=modelo_cortina');
    expect(lista.body).not.toContain('INTERNO-X');
    const modeloId = lista.json().itens[0].modelo_id;
    const lp = (await agente('GET', '/api/integracao/catalogo?tipo=modelo_persiana')).json();
    const cli = (await agente('POST', '/api/integracao/clientes', { nome_completo: 'João Modelo', whatsapp: '41988887777' })).json().cliente.id;
    const orc = (await agente('POST', '/api/integracao/orcamentos', { cliente_id: cli })).json().orcamento_id;
    const c = await agente('POST', `/api/integracao/orcamentos/${orc}/itens`, { tipo_item: 'cortina', ambiente: 'Sala', largura_m: 3, altura_m: 2.6, modelo_id: modeloId });
    expect(c.statusCode, c.body).toBe(201);
    const p = await agente('POST', `/api/integracao/orcamentos/${orc}/itens`, { tipo_item: 'persiana', ambiente: 'Quarto', largura_m: 1.2, altura_m: 1.5, modelo_id: lp.itens[0].modelo_id });
    expect(p.statusCode, p.body).toBe(201);
    const { rows } = await pool.query('SELECT entrada_calculo AS e FROM orcamento_itens_compostos WHERE orcamento_id = $1 ORDER BY ordem', [orc]);
    expect(rows[0].e.modelo).toMatchObject({ id: modeloId, nome: 'Wave Linho' });
    expect(JSON.stringify(rows[0].e)).not.toContain('INTERNO-X');
    expect(rows[1].e).toMatchObject({ sku: 'PER-001', ladoComando: 'ESQUERDO', modelo: { id: lp.itens[0].modelo_id } });
    // Edição mantém o modelo e muda só a medida.
    const ed = await agente('PATCH', `/api/integracao/orcamentos/${orc}/itens/${c.json().item_id}`, { largura_m: 3.5, motivo_alteracao: 'Medida conferida' });
    expect(ed.statusCode, ed.body).toBe(200);
    const { rows: r2 } = await pool.query('SELECT entrada_calculo AS e FROM orcamento_itens_compostos WHERE id = $1', [c.json().item_id]);
    expect(r2[0].e).toMatchObject({ larguraTrilho: '3.5', modelo: { id: modeloId } });
  });
});
