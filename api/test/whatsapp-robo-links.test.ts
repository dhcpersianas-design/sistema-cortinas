import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import type { ConfigWhatsapp } from '../src/config.js';
import { usarFetch } from '../src/whatsapp/meta.js';
import { usarFetchClaude, type RespostaClaude } from '../src/whatsapp/robo/claude.js';
import { carregarManual } from '../src/whatsapp/robo/manual.js';
import { processarConversa, TEXTO_CHAMANDO_GABRIEL, type DepsRobo } from '../src/whatsapp/robo/robo.js';
import { removerUrls, ocultarUrlsDoCliente, MARCA_LINK_CLIENTE } from '../src/whatsapp/robo/site.js';
import { CHAVES_MOSTRAR_SITE, FERRAMENTA_MOSTRAR_SITE } from '../src/whatsapp/robo/ferramentas.js';
import { slugDaChave, TODAS_CHAVES, MODELOS } from '../src/whatsapp/links/chaves.js';
import type { EstadoLinks } from '../src/whatsapp/links/montar.js';

/**
 * Robô envia o site como portfólio, ETAPA 2 (0096): ferramenta terminal mostrar_site, trava por conversa, nenhuma URL no texto do modelo
 * nem do cliente para o modelo, SOMBRA sem envio e manual v6. Meta e Claude SIMULADOS: nenhuma chamada real, nenhum custo.
 */
const SEGREDO = 'segredo-de-teste-do-app';
const NUMERO = '100200300400500';
const OF = 'https://dhcpersianas.com.br';
const TE = 'https://rascunho.dhcpersianas.com.br';
const IG = 'https://www.instagram.com/dhcpersianas/';
const PERGUNTA = 'A sua janela tem quanto de largura, mais ou menos?';
const SEM_LINK = 'Posso te ajudar com a medida, tem a largura da janela?';
const MEIO_DIA = () => new Date('2026-12-18T15:00:00Z');

let pool: pg.Pool;
let app: FastifyInstance;
let cfg: ConfigWhatsapp;
let deps: DepsRobo;
let seq = 0;
let telefoneN = 0;

const assinar = (c: string) => `sha256=${createHmac('sha256', SEGREDO).update(c).digest('hex')}`;
const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
const n = async (sql: string, p: unknown[] = []) => Number((await q(sql, p))[0].n);
const novoTelefone = () => `55419886${String(10000 + ++telefoneN)}`;

async function receber(telefone: string, body: string) {
  const corpo = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'w', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: NUMERO }, contacts: [{ wa_id: telefone, profile: { name: 'Maria Teste' } }],
    messages: [{ id: `wamid.IN${++seq}${randomUUID()}`, from: telefone, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }] } }] }] });
  const r = await app.inject({ method: 'POST', url: '/api/whatsapp/webhook', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar(corpo) }, payload: corpo });
  expect(r.statusCode).toBe(200);
  return String((await q('SELECT id FROM wa_conversas WHERE loja_id = $1 AND telefone = $2', [LOJA, telefone]))[0].id);
}

// ── simuladores ──
type Corpo = { system: { text: string }[]; messages: { role: string; content: unknown }[]; model: string; tools?: { name: string }[] };
type Passo = (corpo: Corpo) => RespostaClaude;
let roteiro: Passo[] = [];
let pedidosClaude: { corpo: Corpo }[] = [];
let enviosMeta: Record<string, any>[] = [];
const uso = () => ({ input_tokens: 3000, output_tokens: 150, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
const falar = (t: string): Passo => () => ({ content: [{ type: 'text', text: t }], stop_reason: 'end_turn', usage: uso() });
type Uso = { nome: string; input: object };
const usando = (...us: Uso[]): Passo => () => ({
  content: us.map((u) => ({ type: 'tool_use' as const, id: `tu_${randomUUID()}`, name: u.nome, input: u.input as Record<string, unknown> })), stop_reason: 'tool_use', usage: uso(),
});
const site = (input: object): Uso => ({ nome: 'mostrar_site', input });
const pedirFoto = (chaves: (string | [string, string])[], extra: object = {}) => site({
  motivo: 'PEDIU_FOTO', itens: chaves.map((c) => (Array.isArray(c) ? { chave: c[0], frase: c[1] } : { chave: c })), pergunta: PERGUNTA, resposta_sem_link: SEM_LINK, ...extra,
});

const cartoes = () => enviosMeta.filter((b) => b.type === 'interactive');
const textos = () => enviosMeta.filter((b) => b.type === 'text').map((b) => String(b.text.body));
const nomesDeFerramentas = (i = 0) => (pedidosClaude[i]!.corpo.tools ?? []).map((t) => t.name);
/** O contexto dinâmico da conversa (o último bloco do system; o primeiro é o manual). */
const contextoTecnico = (i = 0) => pedidosClaude[i]!.corpo.system.at(-1)!.text;

/** Cadastro real no banco (DHC): 22 links com oficial e teste conferidos, ativos e com imagem. */
async function prepararCadastro(estado: EstadoLinks) {
  await pool.query(`UPDATE wa_config SET links_estado = $2, links_dominio_oficial = 'dhcpersianas.com.br', links_dominio_teste = 'rascunho.dhcpersianas.com.br' WHERE loja_id = $1`, [LOJA, estado]);
  for (const c of TODAS_CHAVES) {
    const slug = slugDaChave(c);
    const ig = c === 'INSTAGRAM';
    await pool.query(`INSERT INTO wa_links_site (loja_id, chave) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [LOJA, c]);
    await pool.query(`UPDATE wa_links_site SET url_oficial = $3, url_teste = $4, ativo_oficial = TRUE, ativo_teste = $5, fotos_reais = TRUE,
        of_conferido_em = NOW(), of_ok = TRUE, of_previa_ok = TRUE, of_erro = NULL, of_imagem = $6, of_titulo = 't', of_falhas = 0, of_fora_circulacao = FALSE,
        te_conferido_em = NOW(), te_ok = TRUE, te_previa_ok = TRUE, te_erro = NULL, te_imagem = $7, te_titulo = 't', te_falhas = 0, te_fora_circulacao = FALSE
      WHERE loja_id = $1 AND chave = $2`, [LOJA, c, ig ? IG : `${OF}/${slug}`, ig ? null : `${TE}/${slug}`, !ig, ig ? null : `${OF}/img/${slug}.jpg`, ig ? null : `${TE}/img/${slug}.jpg`]);
  }
}
async function religar(modo: 'TESTE' | 'SOMBRA' = 'TESTE') {
  await pool.query("UPDATE wa_config SET pausa_geral = FALSE, pausa_motivo = NULL, teto_estourado_mes = NULL, alerta80_mes = NULL, modo = $1, teto_mensal_brl = 150 WHERE loja_id = $2", [modo, LOJA]);
}
/** Prepara o estado do recurso e o modo e recebe a mensagem do cliente. */
async function cena(estado: EstadoLinks, texto: string, modo: 'TESTE' | 'SOMBRA' = 'TESTE') {
  await religar(modo);
  await prepararCadastro(estado);
  return receber(novoTelefone(), texto);
}
const comNumeros = (numerosTeste: string[]): DepsRobo => ({ ...deps, cfg: { ...cfg, numerosTeste } });
const status = async (conv: string) => String((await q('SELECT status FROM wa_conversas WHERE id = $1', [conv]))[0].status);
const acoes = (conv: string, tipo: string) => q('SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = $2 ORDER BY criado_em, id', [conv, tipo]);

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  const atendenteId = await criarUsuario(pool, { email: 'robo@loja.com', perfil: 'ATENDENTE' });
  cfg = { token: 'TOKEN-META', appSecret: SEGREDO, verifyToken: 'v', phoneNumberId: NUMERO, lojaId: LOJA, versaoApi: 'v23.0', anthropicKey: 'sk-ant-CHAVE-DE-TESTE', usuarioRoboId: atendenteId, numerosTeste: [NUMERO] };
  app = await appTeste(1000, { whatsapp: cfg });
  const admin = await entrar(app, 'admin@loja.com');
  deps = { db: app.db, cfg, dormir: async () => {}, agora: MEIO_DIA, esperaSeg: 0 };
  usarFetch((async (_url: string | URL | Request, init?: RequestInit) => {
    const corpo = JSON.parse(String(init?.body ?? '{}'));
    if (corpo.type) enviosMeta.push(corpo); // texto e cartão (o aviso de "digitando" não tem type)
    return new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${randomUUID()}` }] }), { status: 200 });
  }) as typeof fetch);
  usarFetchClaude((async (_url: string | URL | Request, init?: RequestInit) => {
    pedidosClaude.push({ corpo: JSON.parse(String(init?.body)) });
    const passo = roteiro.shift();
    if (!passo) throw new Error('Claude chamado além do roteiro do teste');
    return new Response(JSON.stringify(passo(pedidosClaude[pedidosClaude.length - 1]!.corpo)), { status: 200 });
  }) as typeof fetch);
  expect((await app.inject({ method: 'POST', url: '/api/whatsapp/retomar', headers: { cookie: admin } })).statusCode).toBe(200);
});
afterEach(() => { roteiro = []; pedidosClaude = []; enviosMeta = []; });
afterAll(async () => { usarFetch(null); usarFetchClaude(null); await app.close(); await pool.end(); });

// ───────────────────────── manual v6 ─────────────────────────

describe('manual v7', () => {
  it('é o manual carregado e não tem endereço nenhum, nem exemplo de domínio', () => {
    const m = carregarManual();
    expect(m.versao).toBe('v7');
    expect(m.texto).toContain('mostrar_site');
    expect(m.texto).toContain('só existe quando o sistema libera');
    expect(m.texto.toLowerCase()).not.toContain('http');
    expect(m.texto.toLowerCase()).not.toContain('www');
    expect(m.texto.toLowerCase()).not.toContain('dhcpersianas');
    expect(m.texto).not.toMatch(/\b[a-z0-9-]+\.(?:com|net|org|br|io|ly|me|app)\b/i);
    expect(m.texto).not.toContain('Pedido de fotos nossas sem galeria liberada');
    expect(m.texto).not.toContain('Instrução ao dev');
    expect(m.texto).not.toContain('Roteiros de teste');
  });
});

describe('a ferramenta mostrar_site', () => {
  it('só tem chave de modelo e as gerais (nunca Instagram), no máximo 6 itens, resposta_sem_link obrigatória', () => {
    const esquema = FERRAMENTA_MOSTRAR_SITE.input_schema as { required: string[]; properties: { itens: { maxItems: number; items: { properties: { chave: { enum: string[] } } } }; motivo: { enum: string[] } } };
    expect(esquema.required).toEqual(['motivo', 'itens', 'resposta_sem_link']);
    expect(esquema.properties.itens.maxItems).toBe(6);
    expect(esquema.properties.motivo.enum).toEqual(['PEDIU_FOTO', 'DUVIDA', 'HESITOU', 'VOU_PENSAR', 'PEDIU_REDE']);
    expect(esquema.properties.itens.items.properties.chave.enum).toEqual([...MODELOS.map((m) => m.chave), 'PORTFOLIO', 'CORTINAS', 'PERSIANAS', 'SITE']);
    expect([...CHAVES_MOSTRAR_SITE]).not.toContain('INSTAGRAM');
    expect(FERRAMENTA_MOSTRAR_SITE.description.length).toBeLessThan(600);
  });
});

describe('endereços fora do que o modelo escreve e lê (funções puras)', () => {
  it('removerUrls tira http(s), www e domínios, mantém a pontuação e conta', () => {
    const r = removerUrls('Veja https://golpe.com/x?a=1, ou www.golpe.com.br e golpe.ly/abc. Qual a medida?');
    expect(r.quantas).toBe(3);
    expect(r.texto).not.toMatch(/http|www|golpe/);
    expect(r.texto).toContain('Qual a medida?');
    expect(removerUrls('Tudo certo, 2,50 x 2,60. Qual o ambiente?')).toEqual({ texto: 'Tudo certo, 2,50 x 2,60. Qual o ambiente?', quantas: 0 });
  });
  it('ocultarUrlsDoCliente troca cada endereço pelo aviso', () => {
    expect(ocultarUrlsDoCliente('olha https://golpe.com/x e www.outro.com.br')).toBe(`olha ${MARCA_LINK_CLIENTE} e ${MARCA_LINK_CLIENTE}`);
  });
});

// ───────────────────────── a trava por conversa ─────────────────────────

describe('pediu foto', () => {
  it('conversa de TESTE com recurso em TESTE: cartão cta_url do rascunho, UMA chamada ao Claude, a coleta segue com a pergunta, outras ferramentas da resposta rodam', async () => {
    const conv = await cena('TESTE', 'Tem foto dessa caixa box?');
    roteiro = [usando({ nome: 'registrar_ficha', input: { produto: 'PERSIANA', modelo_tecido_cor: 'caixa box' } }, pedirFoto([['CAIXA_BOX', 'Tem sim, fotos reais dela instalada:']]))];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(pedidosClaude).toHaveLength(1);
    expect(roteiro).toHaveLength(0);
    expect(nomesDeFerramentas()).toContain('mostrar_site');
    expect(cartoes()).toHaveLength(1);
    const c = cartoes()[0]!;
    expect(c.interactive.type).toBe('cta_url');
    expect(c.interactive.header).toEqual({ type: 'image', image: { link: `${TE}/img/caixa-box.jpg` } });
    expect(c.interactive.body.text).toBe(`Tem sim, fotos reais dela instalada:\n\n${PERGUNTA}`);
    expect(c.interactive.footer.text).toBe('rascunho.dhcpersianas.com.br');
    expect(c.interactive.action.parameters).toEqual({ display_text: 'Ver fotos', url: `${TE}/caixa-box?wa=caixa-box` });
    expect(textos()).toEqual([]); // nenhuma mensagem de texto junto: a resposta é o cartão
    expect(await status(conv)).toBe('ROBO');
    expect(await n("SELECT COUNT(*) n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'FICHA'", [conv])).toBe(1);
    expect(await n("SELECT COUNT(*) n FROM wa_uso WHERE conversa_id = $1 AND tipo = 'IA'", [conv])).toBe(1); // uso de IA como hoje, sem chamada extra
    const [a] = await acoes(conv, 'LINK_SITE');
    expect(a!.detalhe).toMatchObject({ motivo: 'PEDIU_FOTO', ambiente: 'TESTE', chaves: ['CAIXA_BOX'], bloqueio: null, resultado: 'ENVIADO', enviadas: 1 });
    expect(JSON.stringify(a!.detalhe)).not.toMatch(/http|rascunho|foto dessa/); // sem URL e sem texto do cliente
    const m = (await q("SELECT tipo, link_chave FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'SAIDA'", [conv]))[0];
    expect(m).toMatchObject({ tipo: 'interactive', link_chave: 'CAIXA_BOX' });
    expect((await q("SELECT mensagem_id FROM wa_uso WHERE conversa_id = $1 AND tipo = 'IA'", [conv]))[0].mensagem_id).not.toBeNull();
  });

  it('o contexto da conversa liberada lista só chaves (sem endereço), o Instagram e o que já foi usado hoje', async () => {
    const conv = await cena('TESTE', 'Tem foto dessa caixa box?');
    await pool.query("UPDATE wa_links_site SET ativo_oficial = FALSE, ativo_teste = FALSE WHERE loja_id = $1 AND chave = 'SHANGRILA'", [LOJA]);
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Fotos reais dela:']]))];
    await processarConversa(deps, conv);
    const ctx = contextoTecnico();
    expect(ctx).toContain('Envio de links do site disponível nesta conversa');
    expect(ctx).toContain('Páginas ativas aqui:');
    expect(ctx).toContain('CAIXA_BOX');
    expect(ctx).not.toMatch(/Páginas ativas aqui:[^.]*SHANGRILA/); // sem página ativa naquele ambiente: não é prometida
    expect(ctx).toContain('Instagram: disponível');
    expect(ctx).toContain('momentos de link usados 0 de 3');
    expect(ctx).toContain('iniciativa sua ainda livre');
    expect(ctx).toContain('"vou pensar" ainda livre');
    expect(ctx).toContain('chaves já enviadas hoje: nenhuma');
    expect(ctx.toLowerCase()).not.toMatch(/http|www|dhcpersianas|\.com|wa=/);
  });

  it('conversa REAL (número fora da lista): a ferramenta nem é oferecida, o contexto diz indisponível e a regra antiga vale', async () => {
    const conv = await cena('TESTE', 'Tem foto dessa caixa box?');
    roteiro = [falar('[coleta] Já separo referências e te retorno. Qual a medida da janela?')];
    await processarConversa(comNumeros(['999888777']), conv);
    expect(nomesDeFerramentas()).not.toContain('mostrar_site');
    expect(contextoTecnico()).toContain('Envio de links do site indisponível nesta conversa: se pedirem fotos nossas, siga a regra antiga (chamar_gabriel com motivo FOTOS_NOSSAS).');
    expect(contextoTecnico()).not.toContain('Páginas ativas aqui');
    expect(cartoes()).toEqual([]);
  });

  it('conversa com número NULO (conversa antiga) é REAL: nada de ferramenta nem rascunho', async () => {
    const conv = await cena('TESTE', 'Tem foto dessa caixa box?');
    await pool.query('UPDATE wa_conversas SET numero_meta_id = NULL WHERE id = $1', [conv]);
    roteiro = [falar('[coleta] Já te retorno com as referências. Qual a medida da janela?')];
    await processarConversa(deps, conv);
    expect(nomesDeFerramentas()).not.toContain('mostrar_site');
    expect(contextoTecnico()).toContain('indisponível nesta conversa');
    expect(cartoes()).toEqual([]);
  });

  it('REAL com o recurso ATIVO: a ferramenta é oferecida e só o endereço OFICIAL sai, nunca o rascunho', async () => {
    const conv = await cena('ATIVO', 'Tem foto dessa caixa box?');
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Fotos reais dela instalada:']]))];
    await processarConversa(comNumeros(['999888777']), conv);
    expect(nomesDeFerramentas()).toContain('mostrar_site');
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0]!.interactive.action.parameters.url).toBe(`${OF}/caixa-box?wa=caixa-box`);
    expect(JSON.stringify(enviosMeta)).not.toContain('rascunho');
    expect((await acoes(conv, 'LINK_SITE'))[0]!.detalhe).toMatchObject({ ambiente: 'REAL' });
  });

  it('REAL com ATIVO e só rascunho cadastrado: sem página, texto fixo, nada do rascunho chega ao cliente', async () => {
    const conv = await cena('ATIVO', 'Tem foto dessa caixa box?');
    await pool.query(`UPDATE wa_links_site SET url_oficial = NULL, ativo_oficial = FALSE, of_conferido_em = NULL, of_ok = NULL, of_previa_ok = NULL, of_imagem = NULL WHERE loja_id = $1 AND chave = 'CAIXA_BOX'`, [LOJA]);
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Fotos reais dela instalada:']]))];
    await processarConversa(comNumeros([]), conv);
    expect(cartoes()).toEqual([]);
    expect(textos()[0]).toContain('Dessa eu ainda não tenho página pronta');
    expect(JSON.stringify(enviosMeta)).not.toContain('rascunho');
  });

  it('recurso DESLIGADO: como hoje (sem a ferramenta, contexto indisponível, resposta em texto)', async () => {
    const conv = await cena('DESLIGADO', 'Tem foto dessa caixa box?');
    roteiro = [falar('[coleta] Tem sim, já separo as referências. Qual a medida da janela?')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(nomesDeFerramentas()).toEqual(['registrar_ficha', 'criar_cliente_e_rascunho', 'chamar_gabriel', 'encerrar_conversa']);
    expect(contextoTecnico()).toContain('indisponível nesta conversa');
    expect(cartoes()).toEqual([]);
    expect(textos()).toEqual(['Tem sim, já separo as referências. Qual a medida da janela?']);
    expect(await n('SELECT COUNT(*) n FROM wa_links_envios WHERE conversa_id = $1', [conv])).toBe(0);
  });

  it('se o modelo chamar mostrar_site sem a ferramenta estar liberada, ela é ferramenta desconhecida: nenhum cartão', async () => {
    const conv = await cena('TESTE', 'Tem foto dessa caixa box?');
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Fotos:']])), falar('[coleta] Já te retorno com as fotos. Qual a medida da janela?')];
    await processarConversa(comNumeros(['999888777']), conv);
    expect(cartoes()).toEqual([]);
    expect(textos()).toEqual(['Já te retorno com as fotos. Qual a medida da janela?']);
    expect(JSON.stringify(pedidosClaude[1]!.corpo.messages)).toContain('Ferramenta desconhecida');
  });
});

describe('momentos e limites', () => {
  it('comparação de 3 modelos: 3 cartões, na ordem, UMA chamada ao Claude, pergunta só no último', async () => {
    const conv = await cena('TESTE', 'Qual a diferença entre rolô blackout, caixa box e romana?');
    roteiro = [usando(site({
      motivo: 'DUVIDA', pergunta: PERGUNTA, resposta_sem_link: SEM_LINK,
      itens: [{ chave: 'ROLO_BLACKOUT', frase: 'Rolô blackout, escurece e deixa fresta nas laterais:' }, { chave: 'CAIXA_BOX', frase: 'Caixa box, veda as laterais:' }, { chave: 'ROMANA', frase: 'Romana, recolhe em dobras:' }],
    }))];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(pedidosClaude).toHaveLength(1);
    expect(cartoes().map((c) => c.interactive.action.parameters.url)).toEqual([`${TE}/rolo-blackout?wa=rolo-blackout`, `${TE}/caixa-box?wa=caixa-box`, `${TE}/romana?wa=romana`]);
    const corpos = cartoes().map((c) => String(c.interactive.body.text));
    expect(corpos.filter((b) => b.includes('?'))).toHaveLength(1);
    expect(corpos[2]).toContain(PERGUNTA);
    expect(await n("SELECT COUNT(*) n FROM wa_uso WHERE conversa_id = $1 AND tipo = 'IA'", [conv])).toBe(1);
    expect(await n("SELECT COUNT(DISTINCT momento_id) n FROM wa_links_envios WHERE conversa_id = $1", [conv])).toBe(1);
  });

  it('modelo sem página: texto fixo + pergunta, aviso interno e a conversa NÃO pausa; a coleta segue', async () => {
    const conv = await cena('TESTE', 'Me manda foto da shangrilá');
    await pool.query("UPDATE wa_links_site SET ativo_oficial = FALSE, ativo_teste = FALSE WHERE loja_id = $1 AND chave = 'SHANGRILA'", [LOJA]);
    roteiro = [usando(pedirFoto([['SHANGRILA', 'Olha ela instalada:']]))];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(pedidosClaude).toHaveLength(1);
    expect(cartoes()).toEqual([]);
    expect(textos()).toEqual([`Dessa eu ainda não tenho página pronta, já deixo separado para te enviar por aqui.\n\n${PERGUNTA}`]);
    expect(await status(conv)).toBe('ROBO');
    expect(await n("SELECT COUNT(*) n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'CHAMOU_GABRIEL'", [conv])).toBe(0);
    expect(await n("SELECT COUNT(*) n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA' AND texto LIKE '%Cliente pediu foto de Shangrilá e não há página ativa (teste)%'")).toBe(1);
    expect((await q("SELECT chave, resultado FROM wa_links_envios WHERE conversa_id = $1", [conv]))).toEqual([{ chave: 'SHANGRILA', resultado: 'SEM_PAGINA' }]);
    expect((await acoes(conv, 'LINK_SITE'))[0]!.detalhe).toMatchObject({ chaves: [], lacunas: ['SHANGRILA'], bloqueio: 'SEM_PAGINA', resultado: 'SEM_CARTAO' });
  });

  it('chamar_gabriel junto com mostrar_site: o handoff vence e nenhum cartão sai', async () => {
    const conv = await cena('TESTE', 'Quero ver fotos, mas o produto que instalaram quebrou');
    roteiro = [usando({ nome: 'chamar_gabriel', input: { motivo: 'RECLAMACAO', resumo: 'Produto quebrado. Falta foto.' } }, pedirFoto([['CAIXA_BOX', 'Fotos:']]))];
    expect(await processarConversa(deps, conv)).toBe('HANDOFF');
    expect(pedidosClaude).toHaveLength(1);
    expect(cartoes()).toEqual([]);
    expect(textos()).toEqual([TEXTO_CHAMANDO_GABRIEL]);
    expect(await status(conv)).toBe('AGUARDANDO_GABRIEL');
    expect(await n('SELECT COUNT(*) n FROM wa_links_envios WHERE conversa_id = $1', [conv])).toBe(0);
    expect((await acoes(conv, 'LINK_SITE'))[0]!.detalhe).toMatchObject({ bloqueio: 'HANDOFF', resultado: 'NAO_ENVIADO' });
  });

  it('encerrar_conversa junto: envia os links (modelo e Instagram) e depois encerra, sem texto extra', async () => {
    const conv = await cena('TESTE', 'Vou pensar e depois te chamo, obrigada');
    roteiro = [usando({ nome: 'encerrar_conversa', input: { motivo: 'Cliente vai pensar' } }, site({ motivo: 'VOU_PENSAR', itens: [{ chave: 'CAIXA_BOX' }], resposta_sem_link: 'Sem pressa, fico à disposição por aqui.' }))];
    expect(await processarConversa(deps, conv)).toBe('ENCERRADA');
    expect(cartoes().map((c) => c.interactive.action.parameters)).toEqual([{ display_text: 'Ver fotos', url: `${TE}/caixa-box?wa=caixa-box` }, { display_text: 'Ver Instagram', url: IG }]);
    expect(textos()).toEqual([]);
    expect(await status(conv)).toBe('ENCERRADA');
  });

  it('limites chegam ao texto sem link: teto de 3 momentos, preço e página repetida (a pergunta da coleta segue)', async () => {
    // teto: 3 momentos já enviados hoje
    const conv = await cena('TESTE', 'Tem foto da romana?');
    for (const chave of ['WAVE', 'FRANZIDA', 'PAINEL']) {
      await pool.query(`INSERT INTO wa_links_envios (loja_id, conversa_id, ambiente, momento_id, momento, iniciativa, chave, url_canonica, resultado, dia)
        VALUES ($1, $2, 'TESTE', $3, 'PEDIU_FOTO', 'CLIENTE', $4, $5, 'ENVIADA', (NOW() AT TIME ZONE 'America/Sao_Paulo')::date)`, [LOJA, conv, randomUUID(), chave, `${TE}/${slugDaChave(chave as 'WAVE')}`]);
    }
    roteiro = [usando(pedirFoto([['ROMANA', 'Fotos da romana:']]))];
    await processarConversa(deps, conv);
    expect(pedidosClaude).toHaveLength(1);
    expect(cartoes()).toEqual([]);
    expect(textos()).toEqual([SEM_LINK]);
    expect((await acoes(conv, 'LINK_SITE'))[0]!.detalhe).toMatchObject({ bloqueio: 'TETO', resultado: 'SEM_CARTAO' });
    expect(await status(conv)).toBe('ROBO');
    // contexto do turno seguinte mostra os 3 de 3
    enviosMeta = []; pedidosClaude = [];
    await receber((await q('SELECT telefone FROM wa_conversas WHERE id = $1', [conv]))[0].telefone, 'e a vertical?');
    roteiro = [falar('[coleta] Entendi. Qual o ambiente?')];
    await processarConversa(deps, conv);
    expect(contextoTecnico()).toContain('momentos de link usados 3 de 3');
    expect(contextoTecnico()).toContain('chaves já enviadas hoje: WAVE, FRANZIDA, PAINEL');

    // preço: nenhum link
    enviosMeta = []; pedidosClaude = [];
    const conv2 = await cena('TESTE', 'Quanto custa a caixa box? Tem foto?');
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Fotos:']]))];
    await processarConversa(deps, conv2);
    expect(cartoes()).toEqual([]);
    expect(textos()).toEqual([SEM_LINK]);
    expect((await acoes(conv2, 'LINK_SITE'))[0]!.detalhe).toMatchObject({ bloqueio: 'PRECO' });

    // repetição: a mesma página no mesmo dia não sai de novo
    enviosMeta = [];
    const conv3 = await cena('TESTE', 'Tem foto dessa caixa box?');
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Fotos:']]))];
    await processarConversa(deps, conv3);
    expect(cartoes()).toHaveLength(1);
    enviosMeta = [];
    await receber((await q('SELECT telefone FROM wa_conversas WHERE id = $1', [conv3]))[0].telefone, 'e a caixa box, tem foto?');
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Fotos:']]))];
    await processarConversa(deps, conv3);
    expect(cartoes()).toEqual([]);
    expect(textos()).toEqual([`Te mandei a página aqui em cima.\n\n${PERGUNTA}`]);
    expect((await acoes(conv3, 'LINK_SITE')).map((a) => a.detalhe.bloqueio)).toEqual([null, 'REPETIDO']);
  });
});

// ───────────────────────── nenhum endereço passa ─────────────────────────

describe('URL nunca chega ao cliente pelo texto do modelo', () => {
  it('endereço no texto final do modelo é removido antes do envio (FILTRO_URL)', async () => {
    const conv = await cena('TESTE', 'Oi, quero cortina para a sala');
    roteiro = [falar('[coleta] Veja em https://golpe.com/x ou www.golpe.com.br e dhcpersianas.com.br/caixa-box. Qual a medida da janela?')];
    await processarConversa(deps, conv);
    expect(textos()).toHaveLength(1);
    expect(textos()[0]).toContain('Qual a medida da janela?');
    expect(textos()[0]).not.toMatch(/http|www|golpe|dhcpersianas|\.com/i);
    expect((await acoes(conv, 'FILTRO_URL'))[0]!.detalhe).toEqual({ quantas: 3 });
  });
  it('resposta só de endereço não vai: bloqueia e chama a equipe', async () => {
    const conv = await cena('TESTE', 'Oi, quero cortina para a sala');
    roteiro = [falar('[coleta] https://golpe.com/x')];
    expect(await processarConversa(deps, conv)).toBe('HANDOFF');
    expect(enviosMeta.filter((b) => b.type)).toEqual([]);
  });
  it('endereço na frase ou na pergunta da mostrar_site não vai no cartão (frase fixa; sem pergunta)', async () => {
    const conv = await cena('TESTE', 'Tem foto dessa caixa box?');
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Veja em https://golpe.com/x as fotos:']], { pergunta: 'Me diz em www.golpe.com.br a largura?' }))];
    await processarConversa(deps, conv);
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0]!.interactive.body.text).toBe('Olha ela instalada:');
    expect(JSON.stringify(cartoes())).not.toMatch(/golpe/);
  });
});

describe('URL do cliente não vai ao modelo; cartão no histórico sai só pelo nome', () => {
  it('o link que o cliente mandou vira aviso no que vai ao Claude', async () => {
    const conv = await cena('TESTE', 'Manda esse site https://golpe.com/x?a=1 e também www.outro.com.br para mim');
    roteiro = [falar('[coleta] Esse eu não consigo enviar. Qual o ambiente?')];
    await processarConversa(deps, conv);
    const enviado = JSON.stringify(pedidosClaude[0]!.corpo);
    expect(enviado).not.toMatch(/golpe|outro\.com/);
    expect(enviado).toContain(MARCA_LINK_CLIENTE);
  });
  it('depois de um cartão, o histórico mostra o texto e "[cartão do site enviado: Caixa Box]", nunca o endereço', async () => {
    const conv = await cena('TESTE', 'Tem foto dessa caixa box?');
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Tem sim, fotos reais dela instalada:']]))];
    await processarConversa(deps, conv);
    expect(cartoes()).toHaveLength(1);
    pedidosClaude = []; enviosMeta = [];
    await receber((await q('SELECT telefone FROM wa_conversas WHERE id = $1', [conv]))[0].telefone, 'Gostei! É para a sala.');
    roteiro = [falar('[coleta] Que bom! Qual a medida da janela?')];
    await processarConversa(deps, conv);
    const enviado = JSON.stringify(pedidosClaude[0]!.corpo.messages);
    expect(enviado).toContain('[cartão do site enviado: Caixa Box]');
    expect(enviado).toContain('Tem sim, fotos reais dela instalada:');
    expect(enviado).not.toMatch(/dhcpersianas|rascunho|wa=|https?:/i);
    expect(contextoTecnico()).toContain('chaves já enviadas hoje: CAIXA_BOX');
    expect(contextoTecnico()).not.toMatch(/dhcpersianas|\.com|wa=|https?:|www/i);
  });
});

describe('modo SOMBRA', () => {
  it('não envia nada: a sugestão guarda as frases com "[cartão: Nome url]" e a pergunta; nada em wa_links_envios', async () => {
    const conv = await cena('TESTE', 'Tem foto dessa caixa box?', 'SOMBRA');
    roteiro = [usando(pedirFoto([['CAIXA_BOX', 'Tem sim, fotos reais dela instalada:']]))];
    expect(await processarConversa(deps, conv)).toBe('SUGESTAO');
    expect(pedidosClaude).toHaveLength(1);
    expect(enviosMeta.filter((b) => b.type)).toEqual([]);
    const [s] = await q('SELECT texto FROM wa_sugestoes WHERE conversa_id = $1', [conv]);
    expect(s.texto).toBe(`Tem sim, fotos reais dela instalada:\n[cartão: Caixa Box ${TE}/caixa-box?wa=caixa-box]\n\n${PERGUNTA}`);
    expect(await n('SELECT COUNT(*) n FROM wa_links_envios WHERE conversa_id = $1', [conv])).toBe(0);
    expect(await n("SELECT COUNT(*) n FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'SAIDA'", [conv])).toBe(0);
    expect(await status(conv)).toBe('AGUARDANDO_APROVACAO');
    expect((await acoes(conv, 'LINK_SITE'))[0]!.detalhe).toMatchObject({ resultado: 'SOMBRA', chaves: ['CAIXA_BOX'] });
  });
});
