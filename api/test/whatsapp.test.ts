import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { usarFetch } from '../src/whatsapp/meta.js';
import { registrarUsoIA, roboPodeResponder } from '../src/whatsapp/servico.js';

/**
 * WhatsApp com IA, base (0.0.136): assinatura do webhook, deduplicação por wamid, só o número da empresa, vínculo com o cliente,
 * janela de 24h, envio (Meta simulada), pausa geral e por conversa, pausa de 12 h quando o Gabriel responde, teto 80%/100%,
 * log, mídia, permissões e isolamento entre empresas. Nenhuma chamada real à Meta.
 */
const SEGREDO = 'segredo-de-teste-do-app';
const VERIFY = 'verificacao-de-teste';
const NUMERO = '100200300400500';
const TOKEN = 'TOKEN-SECRETO-DE-TESTE-123';
const CLIENTE = '5541999887766';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, func: string, adminB: string, lojaB: string;

const assinar = (corpo: string, segredo = SEGREDO) => `sha256=${createHmac('sha256', segredo).update(corpo).digest('hex')}`;
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

function evento(msgs: object[], opcoes: { numero?: string; statuses?: object[]; nome?: string } = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { display_phone_number: '554133334444', phone_number_id: opcoes.numero ?? NUMERO },
      contacts: [{ wa_id: CLIENTE, profile: { name: opcoes.nome ?? 'Maria Teste' } }], messages: msgs, ...(opcoes.statuses ? { statuses: opcoes.statuses } : {}),
    } }] }],
  };
}
const texto = (id: string, body: string, from = CLIENTE) => ({ id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } });

async function webhook(payload: object, opc: { assinatura?: string | null; segredo?: string } = {}) {
  const corpo = JSON.stringify(payload);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opc.assinatura !== null) headers['x-hub-signature-256'] = opc.assinatura ?? assinar(corpo, opc.segredo);
  return app.inject({ method: 'POST', url: '/api/whatsapp/webhook', headers, payload: corpo });
}
const n = async (sql: string, p: unknown[] = []) => Number((await pool.query(sql, p)).rows[0].n);

type Chamada = { url: string; init?: RequestInit };
let chamadas: Chamada[] = [];
let respostaMeta: () => Response = () => new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${randomUUID()}` }] }), { status: 200 });
const simular = () => usarFetch((async (url: string | URL | Request, init?: RequestInit) => {
  chamadas.push({ url: String(url), init });
  return respostaMeta();
}) as typeof fetch);

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'func@loja.com', perfil: 'MASTER_VENDAS' });
  app = await appTeste(1000, { whatsapp: { token: TOKEN, appSecret: SEGREDO, verifyToken: VERIFY, phoneNumberId: NUMERO, lojaId: LOJA, versaoApi: 'v23.0' } });
  admin = await entrar(app, 'admin@loja.com');
  func = await entrar(app, 'func@loja.com');
  lojaB = (await chamar(admin, 'POST', '/api/empresas', { nome: 'Empresa B' })).json().id;
  adminB = await entrar(app, 'admin@loja.com');
  await chamar(adminB, 'POST', '/api/auth/empresa', { lojaId: lojaB });
  simular();
});
afterEach(() => { chamadas = []; respostaMeta = () => new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${randomUUID()}` }] }), { status: 200 }); });
afterAll(async () => { usarFetch(null); await app.close(); await pool.end(); });

describe('migração 0094', () => {
  it('cria as tabelas wa_* e a empresa nasce com a pausa geral LIGADA e modo TESTE', async () => {
    for (const t of ['wa_config', 'wa_conversas', 'wa_mensagens', 'wa_acoes_robo', 'wa_sugestoes', 'wa_uso']) expect(await n('SELECT COUNT(*) n FROM information_schema.tables WHERE table_name = $1', [t])).toBe(1);
    const r = (await chamar(admin, 'GET', '/api/whatsapp/painel')).json();
    expect(r.config).toMatchObject({ modo: 'TESTE', pausaGeral: true, tetoMensalBrl: '150.00', modeloIa: 'claude-sonnet-5-5', horaInicio: 7, horaFim: 22 });
    expect(r.servidor).toMatchObject({ token: true, appSecret: true, verifyToken: true, phoneNumberId: true });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(JSON.stringify(r)).not.toContain(SEGREDO);
  });
});

describe('webhook: verificação e assinatura', () => {
  it('GET com o token certo devolve o desafio; errado ou sem modo é recusado', async () => {
    const ok = await app.inject({ method: 'GET', url: `/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345` });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('12345');
    expect((await app.inject({ method: 'GET', url: '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/whatsapp/webhook?hub.verify_token=${VERIFY}&hub.challenge=1` })).statusCode).toBe(403);
  });

  it('POST sem assinatura, com assinatura errada ou de outro segredo é recusado e NADA é gravado', async () => {
    const p = evento([texto('wamid.A1', 'oi')]);
    expect((await webhook(p, { assinatura: null })).statusCode).toBe(401);
    expect((await webhook(p, { assinatura: 'sha256=abc' })).statusCode).toBe(401);
    expect((await webhook(p, { segredo: 'outro-segredo' })).statusCode).toBe(401);
    expect((await webhook(p, { assinatura: assinar(JSON.stringify(p) + ' ') })).statusCode).toBe(401);
    expect(await n('SELECT COUNT(*) n FROM wa_mensagens')).toBe(0);
  });

  it('sem os segredos configurados o webhook responde 503', async () => {
    const solto = await appTeste(1000, { whatsapp: { lojaId: LOJA, versaoApi: 'v23.0' } });
    const r = await solto.inject({ method: 'POST', url: '/api/whatsapp/webhook', headers: { 'content-type': 'application/json' }, payload: '{}' });
    expect(r.statusCode).toBe(503);
    expect((await solto.inject({ method: 'GET', url: '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1' })).statusCode).toBe(503);
    await solto.close();
  });
});

describe('webhook: recebimento', () => {
  it('grava a conversa e a mensagem; reenvio da Meta (mesmo wamid) não duplica', async () => {
    const p = evento([texto('wamid.B1', 'Quero orçar uma cortina')]);
    const r1 = await webhook(p);
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toMatchObject({ recebidas: 1, duplicadas: 0 });
    const r2 = await webhook(p);
    expect(r2.json()).toMatchObject({ recebidas: 0, duplicadas: 1 });
    expect(await n("SELECT COUNT(*) n FROM wa_mensagens WHERE wamid = 'wamid.B1'")).toBe(1);
    const c = (await pool.query('SELECT * FROM wa_conversas')).rows;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ loja_id: LOJA, telefone: CLIENTE, nome_perfil: 'Maria Teste', status: 'ROBO', nao_lidas: 1 });
    expect(await n("SELECT COUNT(*) n FROM wa_acoes_robo WHERE tipo = 'MSG_RECEBIDA'")).toBe(1);
  });

  it('evento de OUTRO número (phone_number_id) é ignorado sem erro', async () => {
    const antes = await n('SELECT COUNT(*) n FROM wa_mensagens');
    const r = await webhook(evento([texto('wamid.B2', 'oi', '5511988887777')], { numero: '999' }));
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ recebidas: 0, ignoradas: 1 });
    expect(await n('SELECT COUNT(*) n FROM wa_mensagens')).toBe(antes);
  });

  it('liga ao cliente do ERP pelo telefone, só da empresa do número; o cadastro novo depois também vincula na próxima mensagem', async () => {
    const cli = (await pool.query(`INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp) VALUES ($1, 'Maria da Silva', '+5541988776655') RETURNING id`, [LOJA])).rows[0].id;
    await pool.query(`INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp) VALUES ($1, 'Maria Outra Empresa', '+5541977665544')`, [lojaB]);
    // número antigo da Meta sem o 9 (55 41 88776655) acha o cadastro com 9
    await webhook(evento([texto('wamid.C1', 'oi', '554188776655')]));
    expect((await pool.query("SELECT cliente_id FROM wa_conversas WHERE telefone = '554188776655'")).rows[0].cliente_id).toBe(cli);
    // cliente que só existe na OUTRA empresa não é ligado
    await webhook(evento([texto('wamid.C2', 'oi', '5541977665544')]));
    expect((await pool.query("SELECT cliente_id FROM wa_conversas WHERE telefone = '5541977665544'")).rows[0].cliente_id).toBeNull();
  });

  it('foto: guarda a mensagem e baixa a mídia da Meta (2 passos, com token)', async () => {
    respostaMeta = () => new Response(JSON.stringify({ url: 'https://lookaside.fbsbx.com/arquivo', mime_type: 'image/jpeg', file_size: 4 }), { status: 200 });
    const alvo = { n: 0 };
    usarFetch((async (url: string | URL | Request, init?: RequestInit) => {
      chamadas.push({ url: String(url), init });
      alvo.n++;
      return alvo.n === 1 ? respostaMeta() : new Response(Buffer.from([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }) as typeof fetch);
    const r = await webhook(evento([{ id: 'wamid.D1', from: CLIENTE, timestamp: String(Math.floor(Date.now() / 1000)), type: 'image', image: { id: 'MID1', mime_type: 'image/jpeg', caption: 'Minha sala' } }]));
    expect(r.json().recebidas).toBe(1);
    await new Promise((res) => setTimeout(res, 300));
    const m = (await pool.query("SELECT texto, midia_status, midia_dados FROM wa_mensagens WHERE wamid = 'wamid.D1'")).rows[0];
    expect(m).toMatchObject({ texto: 'Minha sala', midia_status: 'BAIXADA' });
    expect(Buffer.from(m.midia_dados)).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(chamadas[0]!.url).toContain('/v23.0/MID1');
    expect((chamadas[0]!.init!.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    simular();
    const id = (await pool.query("SELECT id FROM wa_mensagens WHERE wamid = 'wamid.D1'")).rows[0].id;
    const dl = await chamar(admin, 'GET', `/api/whatsapp/mensagens/${id}/midia`);
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toBe('image/jpeg');
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect((await chamar(adminB, 'GET', `/api/whatsapp/mensagens/${id}/midia`)).statusCode).toBe(404);
  });
});

describe('painel: permissão e isolamento', () => {
  it('só o Presidente; Funcionário e quem não entrou não passam', async () => {
    for (const url of ['/api/whatsapp/painel', '/api/whatsapp/conversas', '/api/whatsapp/log']) {
      expect((await chamar(func, 'GET', url)).statusCode, url).toBe(403);
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(401);
    }
    expect((await chamar(func, 'POST', '/api/whatsapp/pausar', {})).statusCode).toBe(403);
    expect((await chamar(func, 'PUT', '/api/whatsapp/config', { modo: 'SOMBRA' })).statusCode).toBe(403);
  });

  it('outra empresa não vê conversas, mensagens nem log da DHC e começa com painel próprio', async () => {
    const id = (await pool.query('SELECT id FROM wa_conversas LIMIT 1')).rows[0].id;
    expect((await chamar(admin, 'GET', `/api/whatsapp/conversas/${id}`)).statusCode).toBe(200);
    expect((await chamar(adminB, 'GET', `/api/whatsapp/conversas/${id}`)).statusCode).toBe(404);
    expect((await chamar(adminB, 'POST', `/api/whatsapp/conversas/${id}/mensagens`, { texto: 'oi' })).statusCode).toBe(404);
    expect((await chamar(adminB, 'GET', '/api/whatsapp/conversas')).json().conversas).toHaveLength(0);
    expect((await chamar(adminB, 'GET', '/api/whatsapp/log')).json().acoes).toHaveLength(0);
    expect((await chamar(adminB, 'GET', '/api/whatsapp/painel')).json().servidor.lojaConfigurada).toBe(false);
  });

  it('lista conversas com prévia e filtro, e abrir a conversa zera as não lidas', async () => {
    const l = (await chamar(admin, 'GET', '/api/whatsapp/conversas')).json().conversas as { id: string; naoLidas: number; previa: string; janelaAberta: boolean; semResposta: boolean }[];
    const c = l.find((x) => x.previa === 'Quero orçar uma cortina') ?? l[0]!;
    expect(c.janelaAberta).toBe(true);
    expect(c.semResposta).toBe(true);
    const det = (await chamar(admin, 'GET', `/api/whatsapp/conversas/${c.id}`)).json();
    expect(det.mensagens.length).toBeGreaterThan(0);
    expect(det.acoes.length).toBeGreaterThan(0);
    expect((await pool.query('SELECT nao_lidas FROM wa_conversas WHERE id = $1', [c.id])).rows[0].nao_lidas).toBe(0);
    expect((await chamar(admin, 'GET', '/api/whatsapp/conversas?busca=Maria')).json().conversas.length).toBeGreaterThan(0);
    expect((await chamar(admin, 'GET', '/api/whatsapp/conversas?status=ENCERRADA')).json().conversas).toHaveLength(0);
  });
});

describe('envio, janela de 24h e pausas', () => {
  let conv: string;
  beforeAll(async () => { conv = (await pool.query('SELECT id FROM wa_conversas WHERE telefone = $1', [CLIENTE])).rows[0].id; });

  it('Gabriel responde pelo painel: vai para a Meta com o token, guarda o wamid, e a conversa pausa por 12 h', async () => {
    const r = await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/mensagens`, { texto: '  Olá Maria, tudo bem?  ' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ direcao: 'SAIDA', origem: 'HUMANO', texto: 'Olá Maria, tudo bem?', statusEntrega: 'ENVIADA' });
    expect(chamadas).toHaveLength(1);
    const c = chamadas[0]!;
    expect(c.url).toBe(`https://graph.facebook.com/v23.0/${NUMERO}/messages`);
    expect((c.init!.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(c.init!.body))).toMatchObject({ messaging_product: 'whatsapp', to: CLIENTE, type: 'text', text: { body: 'Olá Maria, tudo bem?' } });
    const cv = (await pool.query('SELECT status, pausada_ate FROM wa_conversas WHERE id = $1', [conv])).rows[0];
    expect(cv.status).toBe('PAUSADA');
    const horas = (new Date(cv.pausada_ate).getTime() - Date.now()) / 3_600_000;
    expect(horas).toBeGreaterThan(11.9);
    expect(horas).toBeLessThan(12.1);
    expect(await n("SELECT COUNT(*) n FROM wa_acoes_robo WHERE tipo = 'MSG_ENVIADA'")).toBe(1);
  });

  it('status da Meta (entregue, lida) sobem na ordem e nunca voltam; falha vai para o log', async () => {
    const wamid = (await pool.query("SELECT wamid FROM wa_mensagens WHERE direcao = 'SAIDA'")).rows[0].wamid;
    const st = (status: string, extra: object = {}) => webhook(evento([], { statuses: [{ id: wamid, status, timestamp: '1', ...extra }] }));
    await st('read');
    expect((await pool.query('SELECT status_entrega FROM wa_mensagens WHERE wamid = $1', [wamid])).rows[0].status_entrega).toBe('LIDA');
    await st('delivered');
    expect((await pool.query('SELECT status_entrega FROM wa_mensagens WHERE wamid = $1', [wamid])).rows[0].status_entrega).toBe('LIDA');
    await st('failed', { errors: [{ code: 131047, title: 'Fora da janela' }] });
    expect((await pool.query('SELECT status_entrega FROM wa_mensagens WHERE wamid = $1', [wamid])).rows[0].status_entrega).toBe('LIDA');
  });

  it('falha da Meta: mensagem fica FALHOU, erro vai ao log e a resposta nunca mostra o token', async () => {
    respostaMeta = () => new Response(JSON.stringify({ error: { message: 'Parâmetro inválido', code: 100 } }), { status: 400 });
    const r = await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/mensagens`, { texto: 'teste de falha' });
    expect(r.statusCode).toBe(502);
    expect(r.body).toContain('Parâmetro inválido');
    expect(r.body).not.toContain(TOKEN);
    expect((await pool.query("SELECT status_entrega, erro FROM wa_mensagens WHERE texto = 'teste de falha'")).rows[0]).toMatchObject({ status_entrega: 'FALHOU' });
    expect(await n("SELECT COUNT(*) n FROM wa_acoes_robo WHERE tipo = 'ENVIO_FALHOU'")).toBe(1);
    const log = JSON.stringify((await chamar(admin, 'GET', '/api/whatsapp/log')).json());
    expect(log).not.toContain(TOKEN);
    expect(log).not.toContain('teste de falha');
  });

  it('fora da janela de 24h não envia texto livre (nada vai à Meta)', async () => {
    await pool.query("UPDATE wa_conversas SET ultima_msg_cliente_em = NOW() - interval '25 hours' WHERE id = $1", [conv]);
    const r = await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/mensagens`, { texto: 'tarde demais' });
    expect(r.statusCode).toBe(409);
    expect(r.json().erro).toContain('24 horas');
    expect(chamadas).toHaveLength(0);
    await pool.query("UPDATE wa_conversas SET ultima_msg_cliente_em = NOW() WHERE id = $1", [conv]);
    expect((await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/mensagens`, { texto: '   ' })).statusCode).toBe(400);
  });

  it('o robô só responde com pausa geral desligada E conversa liberada', async () => {
    expect(await roboPodeResponder(app.db, LOJA, conv)).toMatchObject({ pode: false, motivo: 'Pausa geral ligada.' });
    expect((await chamar(admin, 'POST', '/api/whatsapp/retomar')).json().config.pausaGeral).toBe(false);
    expect(await roboPodeResponder(app.db, LOJA, conv)).toMatchObject({ pode: false, motivo: 'Conversa pausada.' }); // o Gabriel respondeu: 12 h
    await pool.query("UPDATE wa_conversas SET pausada_ate = NOW() - interval '1 minute' WHERE id = $1", [conv]);
    expect((await roboPodeResponder(app.db, LOJA, conv)).pode).toBe(true); // pausa de 12 h vencida
    await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/pausar`);
    expect((await roboPodeResponder(app.db, LOJA, conv)).pode).toBe(false);
    const lista = (await chamar(admin, 'GET', '/api/whatsapp/conversas?status=PAUSADA')).json().conversas;
    expect(lista.some((c: { id: string }) => c.id === conv)).toBe(true);
    await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/retomar`);
    expect((await roboPodeResponder(app.db, LOJA, conv)).pode).toBe(true);
    await chamar(admin, 'POST', '/api/whatsapp/pausar', { motivo: 'teste' });
    expect(await roboPodeResponder(app.db, LOJA, conv)).toMatchObject({ pode: false });
    for (const t of ['PAUSA_GERAL', 'PAUSA_GERAL_DESLIGADA', 'PAUSA_CONVERSA', 'PAUSA_CONVERSA_DESLIGADA']) expect(await n('SELECT COUNT(*) n FROM wa_acoes_robo WHERE tipo = $1', [t]), t).toBeGreaterThan(0);
  });

  it('resetar conversa (só modo Teste): apaga mensagens, volta a ROBO, mantém o log', async () => {
    await pool.query("UPDATE wa_conversas SET status = 'AGUARDANDO_GABRIEL', pausa_motivo = 'x' WHERE id = $1", [conv]);
    expect((await pool.query('SELECT COUNT(*)::int n FROM wa_mensagens WHERE conversa_id = $1', [conv])).rows[0].n).toBeGreaterThan(0);
    await chamar(admin, 'PUT', '/api/whatsapp/config', { modo: 'SOMBRA' });
    expect((await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/resetar`)).statusCode).toBe(409);
    expect((await pool.query('SELECT COUNT(*)::int n FROM wa_mensagens WHERE conversa_id = $1', [conv])).rows[0].n).toBeGreaterThan(0);
    await chamar(admin, 'PUT', '/api/whatsapp/config', { modo: 'TESTE' });
    expect((await chamar(func, 'POST', `/api/whatsapp/conversas/${conv}/resetar`)).statusCode).toBe(403);
    const r = await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/resetar`);
    expect(r.statusCode).toBe(200);
    expect(r.json().conversa).toMatchObject({ status: 'ROBO', pausaMotivo: null });
    expect(r.json().mensagens).toHaveLength(0);
    expect(await n("SELECT COUNT(*) n FROM wa_acoes_robo WHERE tipo = 'CONVERSA_RESETADA'")).toBe(1);
    await pool.query('UPDATE wa_conversas SET ultima_msg_cliente_em = NOW() WHERE id = $1', [conv]); // devolve a janela aos testes seguintes
  });

  it('envio do ROBÔ é barrado pela pausa geral e conversa pausada (sem chamar a Meta)', async () => {
    const { enviarTexto } = await import('../src/whatsapp/servico.js');
    await expect(enviarTexto(app.db, app.config.whatsapp!, { lojaId: LOJA, conversaId: conv, texto: 'oi', origem: 'ROBO' })).rejects.toMatchObject({ status: 409 });
    expect(chamadas).toHaveLength(0);
    await chamar(admin, 'POST', '/api/whatsapp/retomar');
    const ok = await enviarTexto(app.db, app.config.whatsapp!, { lojaId: LOJA, conversaId: conv, texto: 'Olá! Sou a assistente virtual da DHC.', origem: 'ROBO' });
    expect(ok.origem).toBe('ROBO');
    expect(chamadas).toHaveLength(1);
    await chamar(admin, 'POST', '/api/whatsapp/pausar', {});
  });
});

describe('controles e teto de gasto da IA', () => {
  it('valida e salva os controles; modelo é trocável por configuração', async () => {
    expect((await chamar(admin, 'PUT', '/api/whatsapp/config', { modo: 'ROBO' })).statusCode).toBe(400);
    expect((await chamar(admin, 'PUT', '/api/whatsapp/config', { modeloIa: 'gpt-4' })).statusCode).toBe(400);
    expect((await chamar(admin, 'PUT', '/api/whatsapp/config', { horaInicio: 22, horaFim: 7 })).statusCode).toBe(400);
    const r = await chamar(admin, 'PUT', '/api/whatsapp/config', { modo: 'SOMBRA', modeloIa: 'claude-haiku-5-5', tetoMensalBrl: '10,00', horaInicio: 8, horaFim: 20 });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().config).toMatchObject({ modo: 'SOMBRA', modeloIa: 'claude-haiku-5-5', tetoMensalBrl: '10.00', horaInicio: 8, horaFim: 20 });
    await chamar(admin, 'PUT', '/api/whatsapp/config', { modeloIa: 'claude-sonnet-5-5', modo: 'TESTE' });
  });

  it('custo = tokens x tabela x câmbio; 80% avisa uma vez; 100% pausa o robô, avisa e só libera com o teto maior', async () => {
    const avisos = () => n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA' AND loja_id = $1", [LOJA]);
    await chamar(admin, 'POST', '/api/whatsapp/retomar');
    // 700 mil tokens de entrada = US$ 1,40 x 5,5 = R$ 7,70 (77% do teto de R$ 10)
    const a = await registrarUsoIA(app.db, { lojaId: LOJA, tokensEntrada: 700_000, tokensSaida: 0 });
    expect(a.custoBrl).toBe('7.7000');
    expect(a.resumo).toMatchObject({ iaBrl: '7.70', percentual: 77, alertaEm80: false, tetoEstourado: false });
    expect(await avisos()).toBe(0);
    // + 50 mil de entrada, 10 mil de saída e 100 mil de cache: US$ 0,10 + 0,10 + 0,01 = 0,21 x 5,5 = R$ 1,155
    const b = await registrarUsoIA(app.db, { lojaId: LOJA, tokensEntrada: 50_000, tokensSaida: 10_000, tokensCache: 100_000 });
    expect(b.custoBrl).toBe('1.1550');
    expect(b.resumo.alertaEm80).toBe(true);
    expect(b.resumo.tetoEstourado).toBe(false);
    expect(await avisos()).toBe(1);
    await registrarUsoIA(app.db, { lojaId: LOJA, tokensEntrada: 1000, tokensSaida: 0 });
    expect(await avisos()).toBe(1); // 80% só avisa uma vez
    expect((await chamar(admin, 'GET', '/api/whatsapp/painel')).json().config.pausaGeral).toBe(false);
    // estoura
    const c = await registrarUsoIA(app.db, { lojaId: LOJA, tokensEntrada: 300_000, tokensSaida: 0 });
    expect(c.resumo.tetoEstourado).toBe(true);
    const painel = (await chamar(admin, 'GET', '/api/whatsapp/painel')).json();
    expect(painel.config).toMatchObject({ pausaGeral: true, pausaMotivo: 'Teto de gasto da IA atingido' });
    expect(await avisos()).toBe(2);
    await registrarUsoIA(app.db, { lojaId: LOJA, tokensEntrada: 1000, tokensSaida: 0 });
    expect(await avisos()).toBe(2); // 100% também só avisa uma vez
    expect(await n("SELECT COUNT(*) n FROM wa_acoes_robo WHERE tipo IN ('TETO_80', 'TETO_100')")).toBe(2);
    // não volta sozinho nem por clique enquanto o teto não subir
    const volta = await chamar(admin, 'POST', '/api/whatsapp/retomar');
    expect(volta.statusCode).toBe(409);
    expect(volta.json().erro).toContain('teto');
    await chamar(admin, 'PUT', '/api/whatsapp/config', { tetoMensalBrl: '50' });
    expect((await chamar(admin, 'POST', '/api/whatsapp/retomar')).statusCode).toBe(200);
    const fim = (await chamar(admin, 'GET', '/api/whatsapp/painel')).json();
    expect(fim.uso).toMatchObject({ tetoEstourado: false, chamadasIa: 5 });
    expect(fim.uso.custoPorConversaBrl).toBeNull(); // chamadas de teste sem conversa
  });

  it('gasto da Meta aparece separado e não conta no teto da IA', async () => {
    const { registrarUsoMeta, resumoUso } = await import('../src/whatsapp/servico.js');
    const antes = await resumoUso(app.db, LOJA);
    await registrarUsoMeta(app.db, { lojaId: LOJA, custoBrl: '0.35' });
    const depois = await resumoUso(app.db, LOJA);
    expect(depois.metaBrl).toBe((Number(antes.metaBrl) + 0.35).toFixed(2));
    expect(depois.iaBrl).toBe(antes.iaBrl);
  });

  it('o teto de uma empresa não conta o gasto da outra', async () => {
    const b = (await chamar(adminB, 'GET', '/api/whatsapp/painel')).json();
    expect(b.uso.iaBrl).toBe('0.00');
    expect(b.config.pausaGeral).toBe(true);
  });
});
