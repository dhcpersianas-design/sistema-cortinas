import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

/** Chat interno (09/12/2026): usuários de teste, nunca dados reais. */
let pool: pg.Pool;
let app: FastifyInstance;
const c: Record<string, string> = {};
const id: Record<string, string> = {};
const ch = (k: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: c[k]! }, ...(payload ? { payload } : {}) });
const enviar = (k: string, conversa: string, texto: string, extra: object = {}) => ch(k, 'POST', '/api/chat/mensagens', { conversa, texto, ...extra });
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]).toString('base64');

beforeAll(async () => {
  pool = await bancoLimpo();
  for (const [k, perfil] of [['adm', 'ADMIN'], ['ger', 'GERENTE'], ['ven', 'VENDEDOR'], ['fin', 'FINANCEIRO'], ['aux', 'AUXILIAR'], ['age', 'AGENDA']] as const) {
    id[k] = await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  app = await appTeste();
  for (const k of Object.keys(id)) c[k] = await entrar(app, `${k}@loja.com`);
});
afterAll(async () => { await app.close(); await pool.end(); });

const nomesCanais = async (k: string) => ((await ch(k, 'GET', '/api/chat/conversas')).json().canais as { id: string }[]).map((x) => x.id);

describe('chat interno: canais por perfil', () => {
  it('cada perfil vê só os canais liberados; Admin e Gerente veem todos', async () => {
    expect(await nomesCanais('adm')).toEqual(['geral', 'avisos', 'vendas', 'financeiro', 'agenda', 'social']);
    expect(await nomesCanais('ger')).toEqual(['geral', 'avisos', 'vendas', 'financeiro', 'agenda', 'social']);
    expect(await nomesCanais('ven')).toEqual(['geral', 'avisos', 'vendas', 'agenda']);
    expect(await nomesCanais('fin')).toEqual(['geral', 'avisos', 'financeiro']);
    expect(await nomesCanais('age')).toEqual(['geral', 'avisos', 'agenda']);
  });
  it('canal sem acesso é recusado no servidor (ler, postar, marcar leitura, digitando)', async () => {
    expect((await ch('ven', 'GET', '/api/chat/mensagens?conversa=financeiro')).statusCode).toBe(403);
    expect((await enviar('ven', 'financeiro', 'oi')).statusCode).toBe(403);
    expect((await ch('ven', 'POST', '/api/chat/leituras', { conversa: 'financeiro' })).statusCode).toBe(403);
    expect((await ch('fin', 'POST', '/api/chat/digitando', { conversa: 'vendas' })).statusCode).toBe(403);
    expect((await ch('fin', 'GET', '/api/chat/busca?q=oi&conversa=vendas')).statusCode).toBe(403);
  });
  it('sem login nada abre', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/chat/conversas' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/chat/eventos' })).statusCode).toBe(401);
  });
  it('só Administrador e Gerente postam em Avisos; os demais leem', async () => {
    expect((await enviar('ger', 'avisos', 'aviso do gerente')).statusCode).toBe(201);
    expect((await enviar('ven', 'avisos', 'aviso')).statusCode).toBe(403);
    expect((await enviar('adm', 'avisos', 'Reunião amanhã')).statusCode).toBe(201);
    const j = (await ch('fin', 'GET', '/api/chat/mensagens?conversa=avisos')).json();
    expect(j.mensagens.map((m: { texto: string }) => m.texto)).toContain('Reunião amanhã');
  });
  it('Gerente Geral conversa nos canais e também cadastra cliente (09/12/2026)', async () => {
    expect((await enviar('ger', 'vendas', 'Como estão os prazos?')).statusCode).toBe(201);
    expect((await ch('ger', 'POST', '/api/clientes', { nomeCompleto: 'Cliente X', telefoneWhatsapp: '11 98765-4321' })).statusCode).toBe(201);
  });
});

describe('chat interno: mensagens', () => {
  it('mostra o NOME do autor e o perfil, nunca o login; guarda data e hora', async () => {
    const r = (await enviar('ven', 'vendas', 'Bom dia, time')).json().mensagem;
    expect(r.autor).toBe('ven');
    expect(r.perfil).toBe('VENDEDOR');
    expect(new Date(r.em).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(JSON.stringify(r)).not.toContain('ven@');
    expect(JSON.stringify(r)).not.toContain('@loja.com');
  });
  it('bloqueia texto com "senha:"', async () => {
    for (const t of ['senha: 1234', 'minha SENHA : abc', 'senha=xyz']) {
      const r = await enviar('ven', 'geral', t);
      expect(r.statusCode).toBe(422);
      expect(r.json().erro).toContain('senhas');
    }
    expect((await enviar('ven', 'geral', 'a senha do wifi mudou')).statusCode).toBe(201);
  });
  it('menção, resposta em thread, resolvida e não lidas', async () => {
    const base = (await enviar('ven', 'vendas', 'Pedido do cliente Silva travado @aux')).json().mensagem;
    const conv = (await ch('aux', 'GET', '/api/chat/conversas')).json().canais.find((x: any) => x.id === 'vendas');
    expect(conv.naoLidas).toBeGreaterThan(0);
    expect(conv.mencoes).toBe(1);
    const r1 = (await enviar('aux', 'vendas', 'Já vi, resolvo hoje', { respostaA: base.id })).json().mensagem;
    expect(r1.respostaA.id).toBe(base.id);
    // Responder a uma resposta continua no mesmo thread (da mensagem original).
    const r2 = (await enviar('ven', 'vendas', 'Obrigado', { respostaA: r1.id })).json().mensagem;
    expect(r2.respostaA.id).toBe(base.id);
    const t = (await ch('aux', 'GET', `/api/chat/mensagens?conversa=vendas&raiz=${base.id}`)).json().mensagens;
    expect(t.map((m: any) => m.id)).toEqual([base.id, r1.id, r2.id]);
    expect(t[0].respostas).toBe(2);
    const res = (await ch('aux', 'POST', `/api/chat/mensagens/${base.id}/resolver`, { resolvida: true })).json().mensagem;
    expect(res.resolvida.por).toBe('aux');
    expect((await ch('aux', 'POST', `/api/chat/mensagens/${base.id}/resolver`, { resolvida: false })).json().mensagem.resolvida).toBeNull();
    await ch('aux', 'POST', '/api/chat/leituras', { conversa: 'vendas' });
    expect((await ch('aux', 'GET', '/api/chat/conversas')).json().canais.find((x: any) => x.id === 'vendas').naoLidas).toBe(0);
    // Quem não vê o canal não consegue resolver/ler a mensagem.
    expect((await ch('fin', 'POST', `/api/chat/mensagens/${base.id}/resolver`, { resolvida: true })).statusCode).toBe(404);
    expect((await ch('fin', 'GET', `/api/chat/mensagem/${base.id}`)).statusCode).toBe(404);
  });
  it('conversa direta: só os dois leem; terceiros não', async () => {
    const m = (await enviar('ven', `d:${id.fin}`, 'Posso falar com você?')).json().mensagem;
    expect(m.conversa).toBe(`d:${id.fin}`);
    const doFin = (await ch('fin', 'GET', `/api/chat/mensagens?conversa=d:${id.ven}`)).json().mensagens;
    expect(doFin).toHaveLength(1);
    expect(doFin[0].conversa).toBe(`d:${id.ven}`);
    expect((await ch('fin', 'GET', '/api/chat/conversas')).json().pessoas.find((p: any) => p.usuarioId === id.ven).naoLidas).toBe(1);
    // Um terceiro (inclusive o Admin e o Gerente) não vê essa conversa nem pelo id do outro.
    for (const k of ['adm', 'ger', 'aux']) {
      expect((await ch(k, 'GET', `/api/chat/mensagens?conversa=d:${id.ven}`)).json().mensagens.every((x: any) => x.texto !== 'Posso falar com você?')).toBe(true);
      expect((await ch(k, 'GET', `/api/chat/busca?q=falar com`)).json().mensagens).toHaveLength(0);
    }
    expect((await enviar('ven', `d:${id.ven}`, 'sozinho')).statusCode).toBe(403);
    expect((await enviar('ven', 'd:00000000-0000-0000-0000-00000000dead', 'x')).statusCode).toBe(403);
    expect((await ch('ven', 'GET', `/api/chat/busca?q=falar com`)).json().mensagens).toHaveLength(1);
  });
  it('foto anexa só JPEG, é servida a quem vê a conversa e a outros não', async () => {
    expect((await enviar('age', 'agenda', '', { anexo: { dados: Buffer.from('<svg/>').toString('base64') } })).statusCode).toBe(400);
    const m = (await enviar('age', 'agenda', 'Medição feita', { anexo: { dados: JPEG } })).json().mensagem;
    expect(m.anexo).toBe(true);
    const ok = await ch('ven', 'GET', `/api/chat/anexos/${m.id}`);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toBe('image/jpeg');
    expect((await ch('fin', 'GET', `/api/chat/anexos/${m.id}`)).statusCode).toBe(404);
  });
  it('busca por palavra, canal e data', async () => {
    const todos = (await ch('ven', 'GET', '/api/chat/busca?q=prazos')).json().mensagens;
    expect(todos.map((m: any) => m.conversa)).toEqual(['vendas']);
    expect((await ch('ven', 'GET', '/api/chat/busca?q=prazos&conversa=agenda')).json().mensagens).toHaveLength(0);
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    expect((await ch('ven', 'GET', `/api/chat/busca?q=prazos&de=${hoje}&ate=${hoje}`)).json().mensagens).toHaveLength(1);
    expect((await ch('ven', 'GET', '/api/chat/busca?q=prazos&ate=2020-01-01')).json().mensagens).toHaveLength(0);
    // Quem não vê o canal Vendas não acha a mensagem.
    expect((await ch('fin', 'GET', '/api/chat/busca?q=prazos')).json().mensagens).toHaveLength(0);
  });
  it('foto de perfil: só JPEG pequeno; aparece para colegas', async () => {
    expect((await ch('ven', 'PUT', '/api/chat/foto', { dados: Buffer.from('nao e foto').toString('base64') })).statusCode).toBe(400);
    expect((await ch('ven', 'PUT', '/api/chat/foto', { dados: JPEG })).statusCode).toBe(200);
    expect((await ch('fin', 'GET', `/api/chat/fotos/${id.ven}`)).statusCode).toBe(200);
    expect((await ch('fin', 'GET', '/api/chat/conversas')).json().pessoas.find((p: any) => p.usuarioId === id.ven).fotoV).toBeTypeOf('number');
    expect((await ch('ven', 'DELETE', '/api/chat/foto')).statusCode).toBe(200);
    expect((await ch('fin', 'GET', `/api/chat/fotos/${id.ven}`)).statusCode).toBe(404);
  });
  it('o log de auditoria registra o envio sem o conteúdo', async () => {
    const { rows } = await pool.query("SELECT acao, detalhes FROM auditoria_log WHERE tipo = 'CHAT'");
    expect(rows.some((r) => r.acao === 'Mensagem enviada no canal Vendas')).toBe(true);
    expect(rows.some((r) => r.acao === 'Mensagem direta enviada no chat')).toBe(true);
    const tudo = JSON.stringify(rows);
    expect(tudo).not.toContain('Posso falar');
    expect(tudo).not.toContain('Bom dia, time');
  });
});

describe('chat interno: tempo real (SSE)', () => {
  it('entrega a mensagem na hora só a quem pode ver, e mostra "digitando"', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const porta = (app.server.address() as { port: number }).port;
    const abrir = async (k: string) => {
      const ac = new AbortController();
      const r = await fetch(`http://127.0.0.1:${porta}/api/chat/eventos`, { headers: { cookie: c[k]! }, signal: ac.signal });
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toContain('text/event-stream');
      const leitor = r.body!.getReader();
      let texto = '';
      const ler = (async () => { try { for (;;) { const { value, done } = await leitor.read(); if (done) break; texto += new TextDecoder().decode(value); } } catch { /* fechado */ } })();
      return { ac, ler, texto: () => texto };
    };
    const adm = await abrir('adm');
    const fin = await abrir('fin');
    await new Promise((r) => setTimeout(r, 150));
    await enviar('ven', 'vendas', 'Mensagem ao vivo');
    await ch('ven', 'POST', '/api/chat/digitando', { conversa: 'vendas' });
    await enviar('ven', `d:${id.adm}`, 'Só para o Gabriel');
    await new Promise((r) => setTimeout(r, 300));
    expect(adm.texto()).toContain('event: msg');
    expect(adm.texto()).toContain('event: digitando');
    expect(adm.texto()).toContain(`"conversa":"d:${id.ven}"`); // direta, do ponto de vista do Admin
    expect(fin.texto()).not.toContain('event: msg'); // Financeiro não vê Vendas nem a conversa direta
    expect(fin.texto()).not.toContain('"conversa":"vendas"');
    adm.ac.abort(); fin.ac.abort();
    await Promise.all([adm.ler, fin.ler]);
  });
});

describe('chat interno: apagar, fixar e ocultar', () => {
  it('cada pessoa apaga só as suas mensagens; o texto some de verdade', async () => {
    const m = (await enviar('ven', 'vendas', 'texto que vai sumir')).json().mensagem;
    expect((await ch('aux', 'DELETE', `/api/chat/mensagens/${m.id}`)).statusCode).toBe(403); // de outra pessoa
    expect((await ch('fin', 'DELETE', `/api/chat/mensagens/${m.id}`)).statusCode).toBe(404); // sem acesso ao canal
    const r = await ch('ven', 'DELETE', `/api/chat/mensagens/${m.id}`);
    expect(r.statusCode).toBe(200);
    expect(r.json().mensagem.apagada.por).toBeTruthy();
    expect(r.json().mensagem.texto).toBe('');
    const { rows } = await pool.query('SELECT texto FROM chat_mensagens WHERE id = $1', [m.id]);
    expect(rows[0].texto).toBe('');
    expect((await ch('ven', 'GET', '/api/chat/busca?q=sumir')).json().mensagens).toHaveLength(0);
  });
  it('o Administrador apaga qualquer mensagem do canal, mas não de conversa direta alheia', async () => {
    const m = (await enviar('aux', 'vendas', 'mensagem da auxiliar')).json().mensagem;
    expect((await ch('adm', 'DELETE', `/api/chat/mensagens/${m.id}`)).statusCode).toBe(200);
    const d = (await enviar('ven', `d:${id.aux}`, 'só entre os dois')).json().mensagem;
    expect((await ch('adm', 'DELETE', `/api/chat/mensagens/${d.id}`)).statusCode).toBe(404);
  });
  it('apagar registra no log sem o conteúdo', async () => {
    const m = (await enviar('ven', 'geral', 'segredo do log')).json().mensagem;
    await ch('ven', 'DELETE', `/api/chat/mensagens/${m.id}`);
    const { rows } = await pool.query("SELECT acao, detalhes FROM auditoria_log WHERE tipo = 'CHAT' AND acao LIKE '%apagada%'");
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('segredo do log');
  });
  it('fixar sobe a conversa só para quem fixou; ocultar some até chegar mensagem nova', async () => {
    const lista = async (k: string) => (await ch(k, 'GET', '/api/chat/conversas')).json() as { canais: any[]; pessoas: any[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await ch('ven', 'POST', '/api/chat/conversas/preferencia', { conversa: 'agenda', fixada: true })).statusCode).toBe(200);
    expect((await lista('ven')).canais.find((x) => x.id === 'agenda').fixadaEm).toBeTruthy();
    expect((await lista('aux')).canais.find((x) => x.id === 'agenda').fixadaEm).toBeNull();
    expect((await ch('fin', 'POST', '/api/chat/conversas/preferencia', { conversa: 'agenda', fixada: true })).statusCode).toBe(403);
    await enviar('ven', 'geral', 'ultima do geral');
    await ch('aux', 'POST', '/api/chat/conversas/preferencia', { conversa: 'geral', oculta: true });
    expect((await lista('aux')).canais.find((x) => x.id === 'geral').oculta).toBe(true);
    expect((await lista('ven')).canais.find((x) => x.id === 'geral').oculta).toBe(false);
    await enviar('ven', 'geral', 'mensagem nova');
    expect((await lista('aux')).canais.find((x) => x.id === 'geral').oculta).toBe(false);
    // pessoa sem conversa também pode ser ocultada
    await ch('aux', 'POST', '/api/chat/conversas/preferencia', { conversa: `d:${id.age}`, oculta: true });
    expect((await lista('aux')).pessoas.find((x) => x.usuarioId === id.age).oculta).toBe(true);
  });
});

/** Arquivos e áudios (11/12/2026): PDF/JPG/PNG validados pelo conteúdo, ficam em disco; funcionário novo não vê o passado. */
describe('chat interno: arquivos, áudios e histórico de funcionário novo', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
  const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(40, 2)]);
  const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(40, 3)]);
  const sobe = (k: string, corpo: Buffer, query: string) => app.inject({
    method: 'POST', url: `/api/chat/arquivos?${query}`, headers: { cookie: c[k]!, 'content-type': 'application/octet-stream' }, payload: corpo,
  });
  const baixa = (k: string, arqId: string, extra: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url: `/api/chat/arquivos/${arqId}`, headers: { cookie: c[k]!, ...extra } });
  let pasta: string;
  beforeAll(async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    pasta = mkdtempSync(join(tmpdir(), 'chat-'));
    process.env.CHAT_PASTA = pasta;
  });

  it('aceita PNG e PDF pelo conteúdo e entrega a mensagem com o arquivo', async () => {
    const r = await sobe('ven', PNG, 'conversa=vendas&nome=medida.png');
    expect(r.statusCode).toBe(201);
    expect(r.json().arquivo).toMatchObject({ tipo: 'image/png', categoria: 'imagem', nome: 'medida.png', tamanho: PNG.length });
    const m = await enviar('ven', 'vendas', 'olha', { arquivoId: r.json().arquivo.id });
    expect(m.statusCode).toBe(201);
    expect(m.json().mensagem.arquivo).toMatchObject({ id: r.json().arquivo.id, categoria: 'imagem' });
    const p = await sobe('ven', PDF, 'conversa=vendas&nome=Proposta final.PDF');
    expect(p.json().arquivo).toMatchObject({ tipo: 'application/pdf', categoria: 'pdf', nome: 'Proposta final.pdf' });
    const m2 = await enviar('ven', 'vendas', '', { arquivoId: p.json().arquivo.id });
    expect(m2.statusCode).toBe(201);
    const lista = (await ch('ger', 'GET', '/api/chat/conversas')).json().canais.find((x: { id: string }) => x.id === 'vendas');
    expect(lista.ultima.texto).toBe('📄 Proposta final.pdf');
  });

  it('o tipo vale pelo conteúdo: .exe, texto e arquivo disfarçado são recusados; áudio só com audio=1', async () => {
    expect((await sobe('ven', Buffer.from('MZ'.padEnd(40, 'x')), 'conversa=vendas&nome=foto.jpg')).statusCode).toBe(400);
    expect((await sobe('ven', Buffer.from('apenas texto, nada de pdf aqui'), 'conversa=vendas&nome=a.pdf')).statusCode).toBe(400);
    expect((await sobe('ven', WEBM, 'conversa=vendas&nome=video.webm')).statusCode).toBe(400);
    expect((await sobe('ven', PNG, 'conversa=vendas&audio=1')).statusCode).toBe(400);
    const a = await sobe('ven', WEBM, 'conversa=vendas&audio=1&duracao=7300');
    expect(a.statusCode).toBe(201);
    expect(a.json().arquivo).toMatchObject({ tipo: 'audio/webm', categoria: 'audio', duracaoMs: 7300, nome: 'Mensagem de voz' });
  });

  it('recusa arquivo grande demais e canal sem acesso', async () => {
    const grande = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024 + 10, 4)]);
    expect((await sobe('ven', grande, 'conversa=vendas&nome=g.png')).statusCode).toBe(413);
    expect((await sobe('ven', PNG, 'conversa=financeiro&nome=x.png')).statusCode).toBe(403);
    expect((await sobe('ven', PNG, 'conversa=avisos&nome=x.png')).statusCode).toBe(403);
  });

  it('baixa só quem vê a conversa, com tipo certo, Range para áudio e anexo apagado some do disco', async () => {
    const a = (await sobe('ven', WEBM, 'conversa=vendas&audio=1&duracao=1000')).json().arquivo;
    expect((await baixa('fin', a.id)).statusCode).toBe(404);
    expect((await baixa('ven', a.id)).statusCode).toBe(200);
    const m = (await enviar('ven', 'vendas', '', { arquivoId: a.id })).json().mensagem;
    const ok = await baixa('ger', a.id);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toBe('audio/webm');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.rawPayload.length).toBe(WEBM.length);
    const parte = await baixa('ger', a.id, { range: 'bytes=0-9' });
    expect(parte.statusCode).toBe(206);
    expect(parte.headers['content-range']).toBe(`bytes 0-9/${WEBM.length}`);
    expect(parte.rawPayload.length).toBe(10);
    expect((await baixa('fin', a.id)).statusCode).toBe(404);
    const d = await ch('ven', 'DELETE', `/api/chat/mensagens/${m.id}`);
    expect(d.statusCode).toBe(200);
    expect(d.json().mensagem.arquivo).toBeNull();
    expect((await baixa('ger', a.id)).statusCode).toBe(404);
    const { readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    expect(readdirSync(join(pasta, '00000000-0000-0000-0000-000000000001'))).not.toContain(a.id);
  });

  it('arquivo de outra pessoa ou de outra conversa não pode ser anexado à mensagem', async () => {
    const a = (await sobe('ven', PNG, 'conversa=vendas&nome=a.png')).json().arquivo;
    expect((await enviar('aux', 'vendas', 'meu', { arquivoId: a.id })).statusCode).toBe(400);
    expect((await enviar('ven', 'geral', 'outro canal', { arquivoId: a.id })).statusCode).toBe(400);
    expect((await enviar('ven', 'vendas', 'ok', { arquivoId: a.id })).statusCode).toBe(201);
    expect((await enviar('ven', 'vendas', 'de novo', { arquivoId: a.id })).statusCode).toBe(400);
  });

  it('funcionário novo NÃO vê nada de antes da criação: lista, mensagens, busca, mensagem direta e URL do arquivo', async () => {
    const antes = (await sobe('ven', PNG, 'conversa=geral&nome=antes.png')).json().arquivo;
    const msgAntes = (await enviar('ven', 'geral', 'segredo-anterior', { arquivoId: antes.id })).json().mensagem;
    await new Promise((r) => setTimeout(r, 30));
    id.novo = await criarUsuario(pool, { email: 'novo@loja.com', perfil: 'VENDEDOR' });
    c.novo = await entrar(app, 'novo@loja.com');
    const msgs = (await ch('novo', 'GET', '/api/chat/mensagens?conversa=geral')).json().mensagens as { texto: string }[];
    expect(msgs).toHaveLength(0);
    expect((await ch('novo', 'GET', '/api/chat/mensagens?conversa=vendas')).json().mensagens).toHaveLength(0);
    expect((await ch('novo', 'GET', `/api/chat/mensagem/${msgAntes.id}`)).statusCode).toBe(404);
    expect((await ch('novo', 'GET', '/api/chat/busca?q=segredo')).json().mensagens).toHaveLength(0);
    expect((await baixa('novo', antes.id)).statusCode).toBe(404);
    expect((await ch('novo', 'DELETE', `/api/chat/mensagens/${msgAntes.id}`)).statusCode).toBe(404);
    const geral = (await ch('novo', 'GET', '/api/chat/conversas')).json().canais.find((x: { id: string }) => x.id === 'geral');
    expect(geral.ultima).toBeNull();
    expect(geral.naoLidas).toBe(0);
    const depois = (await sobe('ven', PNG, 'conversa=geral&nome=depois.png')).json().arquivo;
    const msgDepois = (await enviar('ven', 'geral', 'bem-vindo', { arquivoId: depois.id })).json().mensagem;
    const novas = (await ch('novo', 'GET', '/api/chat/mensagens?conversa=geral')).json().mensagens as { id: string }[];
    expect(novas.map((m) => m.id)).toEqual([msgDepois.id]);
    expect((await baixa('novo', depois.id)).statusCode).toBe(200);
    expect((await baixa('ven', antes.id)).statusCode).toBe(200);
  });
});
