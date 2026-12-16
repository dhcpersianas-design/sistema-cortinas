import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import { publicarAvisoSistema } from '../src/chat/avisos-sistema.js';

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
  // 16/12/2026: só dois cargos. adm/adm2 = Presidente; fun/fun2 = Funcionário (só conversas diretas).
  for (const [k, perfil] of [['adm', 'ADMIN'], ['adm2', 'ADMIN'], ['fun', 'MASTER_VENDAS'], ['fun2', 'MASTER_VENDAS']] as const) {
    id[k] = await criarUsuario(pool, { email: `${k}@loja.com`, perfil });
  }
  app = await appTeste();
  for (const k of Object.keys(id)) c[k] = await entrar(app, `${k}@loja.com`);
});
afterAll(async () => { await app.close(); await pool.end(); });

const nomesCanais = async (k: string) => ((await ch(k, 'GET', '/api/chat/conversas')).json().canais as { id: string }[]).map((x) => x.id);
const TODOS = ['geral', 'avisos', 'vendas', 'financeiro', 'agenda', 'social'];

describe('chat interno: canais só do Presidente', () => {
  it('Presidente vê todos os canais; Funcionário não vê nenhum (nem nome nem contador)', async () => {
    expect(await nomesCanais('adm')).toEqual(TODOS);
    expect(await nomesCanais('adm2')).toEqual(TODOS);
    expect(await nomesCanais('fun')).toEqual([]);
    const j = (await ch('fun', 'GET', '/api/chat/conversas')).json();
    expect(JSON.stringify(j)).not.toMatch(/Financeiro|Avisos da Administração/);
    // "Sistema" (avisos automáticos, só leitura) aparece para todos como conversa direta; fora ele, só as pessoas da empresa.
    expect(j.pessoas.map((p: { usuarioId: string }) => p.usuarioId).filter((x: string) => x !== '00000000-0000-0000-0000-000000000000').sort()).toEqual([id.adm, id.adm2, id.fun2].sort());
  });
  it('canal é recusado ao Funcionário no servidor (ler, postar, leitura, digitando, busca, arquivo, preferência)', async () => {
    for (const canal of TODOS) {
      expect((await ch('fun', 'GET', `/api/chat/mensagens?conversa=${canal}`)).statusCode).toBe(403);
      expect((await enviar('fun', canal, 'oi')).statusCode).toBe(403);
    }
    expect((await ch('fun', 'POST', '/api/chat/leituras', { conversa: 'financeiro' })).statusCode).toBe(403);
    expect((await ch('fun', 'POST', '/api/chat/digitando', { conversa: 'geral' })).statusCode).toBe(403);
    expect((await ch('fun', 'GET', '/api/chat/busca?q=oi&conversa=vendas')).statusCode).toBe(403);
    expect((await ch('fun', 'POST', '/api/chat/conversas/preferencia', { conversa: 'agenda', fixada: true })).statusCode).toBe(403);
  });
  it('sem login nada abre', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/chat/conversas' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/chat/eventos' })).statusCode).toBe(401);
  });
  it('Presidente posta em todos os canais, inclusive Avisos; Funcionário não lê o que foi postado', async () => {
    expect((await enviar('adm', 'avisos', 'Reunião amanhã')).statusCode).toBe(201);
    expect((await enviar('adm2', 'vendas', 'Como estão os prazos?')).statusCode).toBe(201);
    expect((await ch('adm2', 'GET', '/api/chat/mensagens?conversa=avisos')).json().mensagens.map((m: { texto: string }) => m.texto)).toContain('Reunião amanhã');
    expect((await ch('fun', 'GET', '/api/chat/busca?q=Reuni')).json().mensagens).toHaveLength(0);
    expect((await ch('fun', 'GET', '/api/chat/busca?q=prazos')).json().mensagens).toHaveLength(0);
  });
});

describe('chat interno: mensagens', () => {
  it('mostra o NOME do autor e o perfil, nunca o login; guarda data e hora', async () => {
    const r = (await enviar('adm', 'vendas', 'Bom dia, time')).json().mensagem;
    expect(r.autor).toBe('adm');
    expect(r.perfil).toBe('ADMIN');
    expect(r.sistema).toBe(false);
    expect(r.etiqueta).toBeNull();
    expect(new Date(r.em).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(JSON.stringify(r)).not.toContain('@loja.com');
  });
  it('bloqueia texto com "senha:"', async () => {
    for (const t of ['senha: 1234', 'minha SENHA : abc', 'senha=xyz']) {
      const r = await enviar('adm', 'geral', t);
      expect(r.statusCode).toBe(422);
      expect(r.json().erro).toContain('senhas');
    }
    expect((await enviar('adm', 'geral', 'a senha do wifi mudou')).statusCode).toBe(201);
  });
  it('menção, resposta em thread, resolvida e não lidas', async () => {
    const base = (await enviar('adm', 'vendas', 'Pedido do cliente Silva travado @adm2')).json().mensagem;
    const conv = (await ch('adm2', 'GET', '/api/chat/conversas')).json().canais.find((x: any) => x.id === 'vendas');
    expect(conv.naoLidas).toBeGreaterThan(0);
    expect(conv.mencoes).toBe(1);
    const r1 = (await enviar('adm2', 'vendas', 'Já vi, resolvo hoje', { respostaA: base.id })).json().mensagem;
    expect(r1.respostaA.id).toBe(base.id);
    // Responder a uma resposta continua no mesmo thread (da mensagem original).
    const r2 = (await enviar('adm', 'vendas', 'Obrigado', { respostaA: r1.id })).json().mensagem;
    expect(r2.respostaA.id).toBe(base.id);
    const t = (await ch('adm2', 'GET', `/api/chat/mensagens?conversa=vendas&raiz=${base.id}`)).json().mensagens;
    expect(t.map((m: any) => m.id)).toEqual([base.id, r1.id, r2.id]);
    expect(t[0].respostas).toBe(2);
    const res = (await ch('adm2', 'POST', `/api/chat/mensagens/${base.id}/resolver`, { resolvida: true })).json().mensagem;
    expect(res.resolvida.por).toBe('adm2');
    expect((await ch('adm2', 'POST', `/api/chat/mensagens/${base.id}/resolver`, { resolvida: false })).json().mensagem.resolvida).toBeNull();
    await ch('adm2', 'POST', '/api/chat/leituras', { conversa: 'vendas' });
    expect((await ch('adm2', 'GET', '/api/chat/conversas')).json().canais.find((x: any) => x.id === 'vendas').naoLidas).toBe(0);
    // Funcionário não consegue resolver nem ler a mensagem do canal.
    expect((await ch('fun', 'POST', `/api/chat/mensagens/${base.id}/resolver`, { resolvida: true })).statusCode).toBe(404);
    expect((await ch('fun', 'GET', `/api/chat/mensagem/${base.id}`)).statusCode).toBe(404);
  });
  it('conversa direta: só os dois leem; terceiros (inclusive o Presidente) não', async () => {
    const m = (await enviar('fun', `d:${id.fun2}`, 'Posso falar com você?')).json().mensagem;
    expect(m.conversa).toBe(`d:${id.fun2}`);
    const doOutro = (await ch('fun2', 'GET', `/api/chat/mensagens?conversa=d:${id.fun}`)).json().mensagens;
    expect(doOutro).toHaveLength(1);
    expect(doOutro[0].conversa).toBe(`d:${id.fun}`);
    expect((await ch('fun2', 'GET', '/api/chat/conversas')).json().pessoas.find((p: any) => p.usuarioId === id.fun).naoLidas).toBe(1);
    for (const k of ['adm', 'adm2']) {
      expect((await ch(k, 'GET', `/api/chat/mensagens?conversa=d:${id.fun}`)).json().mensagens.every((x: any) => x.texto !== 'Posso falar com você?')).toBe(true);
      expect((await ch(k, 'GET', `/api/chat/busca?q=falar com`)).json().mensagens).toHaveLength(0);
    }
    // Funcionário também conversa direto com o Presidente.
    expect((await enviar('fun', `d:${id.adm}`, 'Chefe, uma dúvida')).statusCode).toBe(201);
    expect((await ch('adm', 'GET', '/api/chat/conversas')).json().pessoas.find((p: any) => p.usuarioId === id.fun).naoLidas).toBe(1);
    expect((await enviar('fun', `d:${id.fun}`, 'sozinho')).statusCode).toBe(403);
    expect((await enviar('fun', 'd:00000000-0000-0000-0000-00000000dead', 'x')).statusCode).toBe(403);
    expect((await ch('fun', 'GET', `/api/chat/busca?q=falar com`)).json().mensagens).toHaveLength(1);
  });
  it('foto anexa só JPEG, é servida a quem vê a conversa e a outros não', async () => {
    expect((await enviar('fun', `d:${id.fun2}`, '', { anexo: { dados: Buffer.from('<svg/>').toString('base64') } })).statusCode).toBe(400);
    const m = (await enviar('fun', `d:${id.fun2}`, 'Medição feita', { anexo: { dados: JPEG } })).json().mensagem;
    expect(m.anexo).toBe(true);
    const ok = await ch('fun2', 'GET', `/api/chat/anexos/${m.id}`);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toBe('image/jpeg');
    expect((await ch('adm2', 'GET', `/api/chat/anexos/${m.id}`)).statusCode).toBe(404);
  });
  it('busca por palavra, canal e data', async () => {
    const todos = (await ch('adm', 'GET', '/api/chat/busca?q=prazos')).json().mensagens;
    expect(todos.map((m: any) => m.conversa)).toEqual(['vendas']);
    expect((await ch('adm', 'GET', '/api/chat/busca?q=prazos&conversa=agenda')).json().mensagens).toHaveLength(0);
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    expect((await ch('adm', 'GET', `/api/chat/busca?q=prazos&de=${hoje}&ate=${hoje}`)).json().mensagens).toHaveLength(1);
    expect((await ch('adm', 'GET', '/api/chat/busca?q=prazos&ate=2020-01-01')).json().mensagens).toHaveLength(0);
  });
  it('foto de perfil: só JPEG pequeno; aparece para colegas', async () => {
    expect((await ch('fun', 'PUT', '/api/chat/foto', { dados: Buffer.from('nao e foto').toString('base64') })).statusCode).toBe(400);
    expect((await ch('fun', 'PUT', '/api/chat/foto', { dados: JPEG })).statusCode).toBe(200);
    expect((await ch('fun2', 'GET', `/api/chat/fotos/${id.fun}`)).statusCode).toBe(200);
    expect((await ch('fun2', 'GET', '/api/chat/conversas')).json().pessoas.find((p: any) => p.usuarioId === id.fun).fotoV).toBeTypeOf('number');
    expect((await ch('fun', 'DELETE', '/api/chat/foto')).statusCode).toBe(200);
    expect((await ch('fun2', 'GET', `/api/chat/fotos/${id.fun}`)).statusCode).toBe(404);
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
  it('entrega na hora só a quem pode ver, e mostra "digitando"', async () => {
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
    const fun2 = await abrir('fun2');
    await new Promise((r) => setTimeout(r, 150));
    await enviar('adm2', 'vendas', 'Mensagem ao vivo');
    await ch('adm2', 'POST', '/api/chat/digitando', { conversa: 'vendas' });
    await enviar('adm2', `d:${id.adm}`, 'Só para o Gabriel');
    await new Promise((r) => setTimeout(r, 300));
    expect(adm.texto()).toContain('event: msg');
    expect(adm.texto()).toContain('event: digitando');
    expect(adm.texto()).toContain(`"conversa":"d:${id.adm2}"`); // direta, do ponto de vista do outro Presidente
    expect(fun2.texto()).not.toContain('event: msg'); // Funcionário não vê canal nem conversa alheia
    expect(fun2.texto()).not.toContain('"conversa":"vendas"');
    // Aviso do sistema também não chega ao Funcionário.
    await publicarAvisoSistema(app.db, { lojaId: LOJA, setor: 'FINANCEIRO', texto: 'Conta vence em 2 dias' });
    await new Promise((r) => setTimeout(r, 300));
    expect(adm.texto()).toContain('"conversa":"financeiro"');
    expect(fun2.texto()).not.toContain('"conversa":"financeiro"');
    expect(fun2.texto()).not.toContain('"conversa":"geral"');
    adm.ac.abort(); fun2.ac.abort();
    await Promise.all([adm.ler, fun2.ler]);
  });
});

describe('chat interno: avisos do sistema, etiqueta e ícones', () => {
  it('aviso do sistema vai para #Financeiro e #Geral, remetente Sistema e etiqueta FINANCEIRO colorida', async () => {
    const ids = await publicarAvisoSistema(app.db, { lojaId: LOJA, setor: 'FINANCEIRO', texto: 'Aluguel vence em 18/12/2026 — R$ 1.500,00' });
    expect(ids).toHaveLength(2);
    for (const canal of ['financeiro', 'geral']) {
      const m = (await ch('adm', 'GET', `/api/chat/mensagens?conversa=${canal}`)).json().mensagens.find((x: any) => x.texto.startsWith('Aluguel'));
      expect(m).toBeTruthy();
      expect(m.autor).toBe('Sistema');
      expect(m.sistema).toBe(true);
      expect(m.minha).toBe(false);
      expect(m.etiqueta).toMatchObject({ setor: 'FINANCEIRO', nome: 'FINANCEIRO' });
      expect(m.etiqueta.cor).toMatch(/^#[0-9a-f]{6}$/i);
    }
    // não lidas para o Presidente; marcar como resolvida funciona; Presidente pode apagar
    const fin = (await ch('adm', 'GET', '/api/chat/conversas')).json().canais.find((x: any) => x.id === 'financeiro');
    expect(fin.naoLidas).toBeGreaterThan(0);
    expect(fin.ultima.autor).toBe('Sistema');
    expect((await ch('adm', 'POST', `/api/chat/mensagens/${ids[0]}/resolver`, { resolvida: true })).json().mensagem.resolvida.por).toBe('adm');
    expect((await ch('adm', 'DELETE', `/api/chat/mensagens/${ids[1]}`)).statusCode).toBe(200);
  });
  it('Funcionário não vê o aviso em lista, busca, abrir nem não lidas', async () => {
    const ids = await publicarAvisoSistema(app.db, { lojaId: LOJA, setor: 'FINANCEIRO', texto: 'Cartão Nubank fatura 16/12 R$ 900,00' });
    expect((await ch('fun', 'GET', '/api/chat/busca?q=Nubank')).json().mensagens).toHaveLength(0);
    expect((await ch('fun', 'GET', `/api/chat/mensagem/${ids[0]}`)).statusCode).toBe(404);
    expect((await ch('fun', 'GET', '/api/chat/mensagens?conversa=financeiro')).statusCode).toBe(403);
    expect(JSON.stringify((await ch('fun', 'GET', '/api/chat/conversas')).json())).not.toContain('Nubank');
  });
  it('aviso de uma empresa nunca aparece em outra', async () => {
    const { rows } = await pool.query("INSERT INTO lojas (nome, codigo_numeracao) VALUES ('Empresa B', '000099') RETURNING id");
    const lojaB = rows[0].id as string;
    await pool.query(
      `INSERT INTO usuarios (loja_id, nome, email, senha_hash, perfil, ativo, login) VALUES ($1, 'admb', 'admb@b.com', (SELECT senha_hash FROM usuarios WHERE email = 'adm@loja.com'), 'ADMIN', true, 'admb@')`, [lojaB]);
    const cb = await entrar(app, 'admb@b.com');
    await publicarAvisoSistema(app.db, { lojaId: LOJA, setor: 'FINANCEIRO', texto: 'Aviso só da empresa A' });
    await publicarAvisoSistema(app.db, { lojaId: lojaB, setor: 'FINANCEIRO', texto: 'Aviso só da empresa B' });
    const dosB = (await app.inject({ method: 'GET', url: '/api/chat/busca?q=Aviso', headers: { cookie: cb } })).json().mensagens.map((m: any) => m.texto);
    expect(dosB).toEqual(['Aviso só da empresa B', 'Aviso só da empresa B']);
    const dosA = (await ch('adm', 'GET', '/api/chat/busca?q=Aviso')).json().mensagens.map((m: any) => m.texto);
    expect(dosA).not.toContain('Aviso só da empresa B');
    expect(dosA.filter((t: string) => t === 'Aviso só da empresa A')).toHaveLength(2);
    // ícone trocado em uma empresa não muda na outra
    await app.inject({ method: 'POST', url: '/api/chat/canais/icone', headers: { cookie: cb }, payload: { canal: 'vendas', icone: 'carrinho' } });
    const iconeA = (await ch('adm', 'GET', '/api/chat/conversas')).json().canais.find((x: any) => x.id === 'vendas').icone;
    expect(iconeA).toBe('etiqueta');
  });
  it('ícone padrão por tipo de canal, troca só pelo Presidente e volta ao padrão', async () => {
    const icone = async (canal: string) => (await ch('adm', 'GET', '/api/chat/conversas')).json().canais.find((x: any) => x.id === canal).icone;
    expect(await icone('financeiro')).toBe('banco');
    expect(await icone('agenda')).toBe('calendario');
    expect(await icone('social')).toBe('camera');
    expect(await icone('vendas')).toBe('etiqueta');
    expect(await icone('avisos')).toBe('megafone');
    expect(await icone('geral')).toBe('pessoas');
    expect((await ch('fun', 'POST', '/api/chat/canais/icone', { canal: 'geral', icone: 'estrela' })).statusCode).toBe(403);
    expect((await ch('adm', 'POST', '/api/chat/canais/icone', { canal: 'geral', icone: 'inexistente' })).statusCode).toBe(400);
    expect((await ch('adm', 'POST', '/api/chat/canais/icone', { canal: 'nao-existe', icone: 'estrela' })).statusCode).toBe(400);
    expect((await ch('adm', 'POST', '/api/chat/canais/icone', { canal: 'geral', icone: 'estrela' })).statusCode).toBe(200);
    expect(await icone('geral')).toBe('estrela');
    expect((await ch('adm2', 'GET', '/api/chat/conversas')).json().canais.find((x: any) => x.id === 'geral').icone).toBe('estrela'); // vale para a empresa
    expect((await ch('adm', 'POST', '/api/chat/canais/icone', { canal: 'geral' })).statusCode).toBe(200);
    expect(await icone('geral')).toBe('pessoas');
  });
});

describe('chat interno: apagar, fixar e ocultar', () => {
  it('cada pessoa apaga só as suas mensagens; o texto some de verdade', async () => {
    const m = (await enviar('adm', 'vendas', 'texto que vai sumir')).json().mensagem;
    expect((await ch('adm2', 'DELETE', `/api/chat/mensagens/${m.id}`)).statusCode).toBe(200); // Presidente apaga qualquer uma do canal
    const m2 = (await enviar('fun', `d:${id.fun2}`, 'texto direto')).json().mensagem;
    expect((await ch('adm', 'DELETE', `/api/chat/mensagens/${m2.id}`)).statusCode).toBe(404); // conversa alheia
    expect((await ch('fun', 'DELETE', `/api/chat/mensagens/${m.id}`)).statusCode).toBe(404); // sem acesso ao canal
    const r = await ch('fun', 'DELETE', `/api/chat/mensagens/${m2.id}`);
    expect(r.statusCode).toBe(200);
    expect(r.json().mensagem.apagada.por).toBeTruthy();
    expect(r.json().mensagem.texto).toBe('');
    const { rows } = await pool.query('SELECT texto FROM chat_mensagens WHERE id = $1', [m.id]);
    expect(rows[0].texto).toBe('');
    expect((await ch('adm', 'GET', '/api/chat/busca?q=sumir')).json().mensagens).toHaveLength(0);
  });
  it('apagar registra no log sem o conteúdo', async () => {
    const m = (await enviar('adm', 'geral', 'segredo do log')).json().mensagem;
    await ch('adm', 'DELETE', `/api/chat/mensagens/${m.id}`);
    const { rows } = await pool.query("SELECT acao, detalhes FROM auditoria_log WHERE tipo = 'CHAT' AND acao LIKE '%apagada%'");
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('segredo do log');
  });
  it('fixar sobe a conversa só para quem fixou; ocultar some até chegar mensagem nova', async () => {
    const lista = async (k: string) => (await ch(k, 'GET', '/api/chat/conversas')).json() as { canais: any[]; pessoas: any[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await ch('adm', 'POST', '/api/chat/conversas/preferencia', { conversa: 'agenda', fixada: true })).statusCode).toBe(200);
    expect((await lista('adm')).canais.find((x) => x.id === 'agenda').fixadaEm).toBeTruthy();
    expect((await lista('adm2')).canais.find((x) => x.id === 'agenda').fixadaEm).toBeNull();
    await enviar('adm', 'geral', 'ultima do geral');
    await ch('adm2', 'POST', '/api/chat/conversas/preferencia', { conversa: 'geral', oculta: true });
    expect((await lista('adm2')).canais.find((x) => x.id === 'geral').oculta).toBe(true);
    expect((await lista('adm')).canais.find((x) => x.id === 'geral').oculta).toBe(false);
    await enviar('adm', 'geral', 'mensagem nova');
    expect((await lista('adm2')).canais.find((x) => x.id === 'geral').oculta).toBe(false);
    // pessoa sem conversa também pode ser ocultada
    await ch('fun', 'POST', '/api/chat/conversas/preferencia', { conversa: `d:${id.adm2}`, oculta: true });
    expect((await lista('fun')).pessoas.find((x) => x.usuarioId === id.adm2).oculta).toBe(true);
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
  let dir: string; // conversa direta fun -> fun2
  beforeAll(async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    pasta = mkdtempSync(join(tmpdir(), 'chat-'));
    process.env.CHAT_PASTA = pasta;
    dir = `d:${id.fun2}`;
  });

  it('aceita PNG e PDF pelo conteúdo e entrega a mensagem com o arquivo', async () => {
    const r = await sobe('fun', PNG, `conversa=${dir}&nome=medida.png`);
    expect(r.statusCode).toBe(201);
    expect(r.json().arquivo).toMatchObject({ tipo: 'image/png', categoria: 'imagem', nome: 'medida.png', tamanho: PNG.length });
    const m = await enviar('fun', dir, 'olha', { arquivoId: r.json().arquivo.id });
    expect(m.statusCode).toBe(201);
    expect(m.json().mensagem.arquivo).toMatchObject({ id: r.json().arquivo.id, categoria: 'imagem' });
    const p = await sobe('fun', PDF, `conversa=${dir}&nome=Proposta final.PDF`);
    expect(p.json().arquivo).toMatchObject({ tipo: 'application/pdf', categoria: 'pdf', nome: 'Proposta final.pdf' });
    expect((await enviar('fun', dir, '', { arquivoId: p.json().arquivo.id })).statusCode).toBe(201);
    const lista = (await ch('fun2', 'GET', '/api/chat/conversas')).json().pessoas.find((x: { usuarioId: string }) => x.usuarioId === id.fun);
    expect(lista.ultima.texto).toBe('📄 Proposta final.pdf');
  });

  it('o tipo vale pelo conteúdo: .exe, texto e arquivo disfarçado são recusados; áudio só com audio=1', async () => {
    expect((await sobe('fun', Buffer.from('MZ'.padEnd(40, 'x')), `conversa=${dir}&nome=foto.jpg`)).statusCode).toBe(400);
    expect((await sobe('fun', Buffer.from('apenas texto, nada de pdf aqui'), `conversa=${dir}&nome=a.pdf`)).statusCode).toBe(400);
    expect((await sobe('fun', WEBM, `conversa=${dir}&nome=video.webm`)).statusCode).toBe(400);
    expect((await sobe('fun', PNG, `conversa=${dir}&audio=1`)).statusCode).toBe(400);
    const a = await sobe('fun', WEBM, `conversa=${dir}&audio=1&duracao=7300`);
    expect(a.statusCode).toBe(201);
    expect(a.json().arquivo).toMatchObject({ tipo: 'audio/webm', categoria: 'audio', duracaoMs: 7300, nome: 'Mensagem de voz' });
  });

  it('recusa arquivo grande demais e canal sem acesso', async () => {
    const grande = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024 + 10, 4)]);
    expect((await sobe('fun', grande, `conversa=${dir}&nome=g.png`)).statusCode).toBe(413);
    expect((await sobe('fun', PNG, 'conversa=financeiro&nome=x.png')).statusCode).toBe(403);
    expect((await sobe('fun', PNG, 'conversa=avisos&nome=x.png')).statusCode).toBe(403);
  });

  it('baixa só quem vê a conversa, com tipo certo, Range para áudio e anexo apagado some do disco', async () => {
    const a = (await sobe('fun', WEBM, `conversa=${dir}&audio=1&duracao=1000`)).json().arquivo;
    expect((await baixa('adm', a.id)).statusCode).toBe(404);
    expect((await baixa('fun', a.id)).statusCode).toBe(200);
    const m = (await enviar('fun', dir, '', { arquivoId: a.id })).json().mensagem;
    const ok = await baixa('fun2', a.id);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toBe('audio/webm');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.rawPayload.length).toBe(WEBM.length);
    const parte = await baixa('fun2', a.id, { range: 'bytes=0-9' });
    expect(parte.statusCode).toBe(206);
    expect(parte.headers['content-range']).toBe(`bytes 0-9/${WEBM.length}`);
    expect(parte.rawPayload.length).toBe(10);
    expect((await baixa('adm', a.id)).statusCode).toBe(404);
    const d = await ch('fun', 'DELETE', `/api/chat/mensagens/${m.id}`);
    expect(d.statusCode).toBe(200);
    expect(d.json().mensagem.arquivo).toBeNull();
    expect((await baixa('fun2', a.id)).statusCode).toBe(404);
    const { readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    expect(readdirSync(join(pasta, '00000000-0000-0000-0000-000000000001'))).not.toContain(a.id);
  });

  it('arquivo de outra pessoa ou de outra conversa não pode ser anexado à mensagem', async () => {
    const a = (await sobe('fun', PNG, `conversa=${dir}&nome=a.png`)).json().arquivo;
    expect((await enviar('fun2', `d:${id.fun}`, 'meu', { arquivoId: a.id })).statusCode).toBe(400);
    expect((await enviar('fun', `d:${id.adm}`, 'outra conversa', { arquivoId: a.id })).statusCode).toBe(400);
    expect((await enviar('fun', dir, 'ok', { arquivoId: a.id })).statusCode).toBe(201);
    expect((await enviar('fun', dir, 'de novo', { arquivoId: a.id })).statusCode).toBe(400);
  });

  it('funcionário novo NÃO vê nada de antes da criação: lista, mensagens, busca, mensagem direta e URL do arquivo', async () => {
    id.novo = '';
    const antes = (await sobe('adm', PNG, 'conversa=geral&nome=antes.png')).json().arquivo;
    const msgAntes = (await enviar('adm', 'geral', 'segredo-anterior', { arquivoId: antes.id })).json().mensagem;
    await new Promise((r) => setTimeout(r, 30));
    id.novo = await criarUsuario(pool, { email: 'novo@loja.com', perfil: 'MASTER_VENDAS' });
    c.novo = await entrar(app, 'novo@loja.com');
    expect((await ch('novo', 'GET', `/api/chat/mensagem/${msgAntes.id}`)).statusCode).toBe(404);
    expect((await ch('novo', 'GET', '/api/chat/busca?q=segredo')).json().mensagens).toHaveLength(0);
    expect((await baixa('novo', antes.id)).statusCode).toBe(404);
    expect((await ch('novo', 'DELETE', `/api/chat/mensagens/${msgAntes.id}`)).statusCode).toBe(404);
    // conversa direta antiga entre os outros dois nunca aparece; a nova começa vazia
    const comNovo = `d:${id.fun}`;
    expect((await ch('novo', 'GET', `/api/chat/mensagens?conversa=${comNovo}`)).json().mensagens).toHaveLength(0);
    const depois = (await sobe('fun', PNG, `conversa=d:${id.novo}&nome=depois.png`)).json().arquivo;
    const msgDepois = (await enviar('fun', `d:${id.novo}`, 'bem-vindo', { arquivoId: depois.id })).json().mensagem;
    const novas = (await ch('novo', 'GET', `/api/chat/mensagens?conversa=${comNovo}`)).json().mensagens as { id: string }[];
    expect(novas.map((m) => m.id)).toEqual([msgDepois.id]);
    expect((await baixa('novo', depois.id)).statusCode).toBe(200);
    expect((await baixa('adm', antes.id)).statusCode).toBe(200);
  });
});
