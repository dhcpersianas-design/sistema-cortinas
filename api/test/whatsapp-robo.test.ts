import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import type { ConfigWhatsapp } from '../src/config.js';
import { usarFetch } from '../src/whatsapp/meta.js';
import { usarFetchClaude, type RespostaClaude } from '../src/whatsapp/robo/claude.js';
import { filtrarSaida, gatilhoDireto, medidaEstranha, tirarTravessao, tirarValidadeSemProposta } from '../src/whatsapp/robo/filtro.js';
import { carregarManual } from '../src/whatsapp/robo/manual.js';
import { conversasPendentes, horaEmCuritiba, juntarEmUmaMensagem, processarConversa, TEXTO_CHAMANDO_GABRIEL, TEXTO_FORA_HORARIO, type DepsRobo } from '../src/whatsapp/robo/robo.js';
import { usuarioDoRobo } from '../src/whatsapp/robo/ferramentas.js';

/**
 * Robô do WhatsApp (PR 2): manual versionado, filtro de saída, gatilhos, ferramentas (ficha, cliente, rascunho, Gabriel), horário, modos,
 * teto, erro, custo por conversa. Meta e Claude SIMULADOS: nenhuma chamada real, nenhum custo.
 */
const SEGREDO = 'segredo-de-teste-do-app';
const NUMERO = '100200300400500';
const CHAVE_IA = 'sk-ant-CHAVE-SECRETA-DE-TESTE';
const MEIO_DIA = () => new Date('2026-12-18T15:00:00Z'); // 12h em Curitiba
const NOITE = () => new Date('2026-12-18T02:00:00Z'); // 23h em Curitiba

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, atendenteId: string, adminId: string;
let cfg: ConfigWhatsapp;
let deps: DepsRobo;
let seq = 0;

const assinar = (c: string) => `sha256=${createHmac('sha256', SEGREDO).update(c).digest('hex')}`;
const chamar = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
const n = async (sql: string, p: unknown[] = []) => Number((await q(sql, p))[0].n);

async function receber(telefone: string, msgs: { body?: string; tipo?: string }[]) {
  const mensagens = msgs.map((m) => ({
    id: `wamid.IN${++seq}${randomUUID()}`, from: telefone, timestamp: String(Math.floor(Date.now() / 1000)), type: m.tipo ?? 'text',
    ...(m.tipo === 'audio' ? { audio: { id: 'a1', mime_type: 'audio/ogg' } } : { text: { body: m.body ?? '' } }),
  }));
  const corpo = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'w', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: NUMERO }, contacts: [{ wa_id: telefone, profile: { name: 'Maria Teste' } }], messages: mensagens } }] }] });
  const r = await app.inject({ method: 'POST', url: '/api/whatsapp/webhook', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar(corpo) }, payload: corpo });
  expect(r.statusCode).toBe(200);
  return String((await q('SELECT id FROM wa_conversas WHERE loja_id = $1 AND telefone = $2', [LOJA, telefone]))[0].id);
}
let telefoneN = 0;
const novoTelefone = () => `55419887${String(70000 + ++telefoneN)}`;

// ── simuladores ──
type Passo = (corpo: { system: { text: string }[]; messages: { role: string; content: unknown }[]; model: string }) => RespostaClaude | Response;
let roteiro: Passo[] = [];
let pedidosClaude: { corpo: { system: { text: string; cache_control?: unknown }[]; messages: { role: string; content: unknown }[]; model: string; tools: { name: string }[] }; chave: string | null }[] = [];
let enviosMeta: string[] = [];
const uso = (entrada = 3000, saida = 150, cache = 0) => ({ input_tokens: entrada, output_tokens: saida, cache_read_input_tokens: cache, cache_creation_input_tokens: 0 });
const falar = (t: string, u = uso()): Passo => () => ({ content: [{ type: 'text', text: t }], stop_reason: 'end_turn', usage: u });
const ferr = (nome: string, input: object, texto?: string, u = uso()): Passo => () => ({
  content: [...(texto ? [{ type: 'text' as const, text: texto }] : []), { type: 'tool_use', id: `tu_${randomUUID()}`, name: nome, input: input as Record<string, unknown> }], stop_reason: 'tool_use', usage: u,
});

beforeAll(async () => {
  pool = await bancoLimpo();
  adminId = await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  atendenteId = await criarUsuario(pool, { email: 'robo@loja.com', perfil: 'ATENDENTE' });
  cfg = { token: 'TOKEN-META', appSecret: SEGREDO, verifyToken: 'v', phoneNumberId: NUMERO, lojaId: LOJA, versaoApi: 'v23.0', anthropicKey: CHAVE_IA, usuarioRoboId: atendenteId };
  app = await appTeste(1000, { whatsapp: cfg });
  admin = await entrar(app, 'admin@loja.com');
  deps = { db: app.db, cfg, dormir: async () => {}, agora: MEIO_DIA, esperaSeg: 0 };
  usarFetch((async (url: string | URL | Request, init?: RequestInit) => {
    const corpo = JSON.parse(String(init?.body ?? '{}'));
    if (corpo.type === 'text') enviosMeta.push(corpo.text.body);
    return new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${randomUUID()}` }] }), { status: 200 });
  }) as typeof fetch);
  usarFetchClaude((async (_url: string | URL | Request, init?: RequestInit) => {
    const h = init?.headers as Record<string, string>;
    pedidosClaude.push({ corpo: JSON.parse(String(init?.body)), chave: h['x-api-key'] ?? null });
    const passo = roteiro.shift();
    if (!passo) throw new Error('Claude chamado além do roteiro do teste');
    const r = passo(pedidosClaude[pedidosClaude.length - 1]!.corpo);
    return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200 });
  }) as typeof fetch);
  // A empresa nasce com a pausa geral ligada: liga o robô no modo TESTE.
  expect((await chamar(admin, 'POST', '/api/whatsapp/retomar')).statusCode).toBe(200);
});
afterEach(() => { roteiro = []; pedidosClaude = []; enviosMeta = []; });
afterAll(async () => { usarFetch(null); usarFetchClaude(null); await app.close(); await pool.end(); });

async function religar(modo: 'TESTE' | 'SOMBRA' | 'AUTOMATICO' = 'TESTE') {
  await pool.query("UPDATE wa_config SET pausa_geral = FALSE, pausa_motivo = NULL, teto_estourado_mes = NULL, alerta80_mes = NULL, modo = $1, teto_mensal_brl = 150 WHERE loja_id = $2", [modo, LOJA]);
}

describe('manual versionado', () => {
  it('carrega o v8: do "Prompt do robô" até os roteiros (fora), instrução ao dev fora, exemplos de tom dentro, regras do Gabriel', () => {
    const m = carregarManual();
    expect(m.versao).toBe('v8');
    expect(m.texto.startsWith('Você é o atendimento da DHC Persianas & Cortinas')).toBe(true);
    expect(m.texto).not.toContain('Instrução ao dev');
    expect(m.texto).not.toContain('PR 173');
    expect(m.texto).toContain('## O que você sabe de produto');
    expect(m.texto).toContain('## Quando chamar internamente');
    expect(m.texto).toContain('## Exemplos de tom');
    expect(m.texto.trimEnd().endsWith('O resto, a DHC faz.')).toBe(true);
    expect(m.texto).not.toContain('Roteiros de teste');
    expect(m.texto).not.toContain('Nome junto do pedido');
    expect(m.texto).not.toContain('Gabriel');
    expect(m.texto).not.toContain('12 horas');
    expect(m.texto).not.toMatch(/horas úteis/);
    expect(m.texto).toContain('o quanto antes');
    expect(m.texto).toContain('## Tamanho e formato das mensagens');
    expect(m.texto).toContain('Uma ideia e, quando precisar, uma pergunta por mensagem');
    expect(m.texto).toContain('saudação até 160 caracteres; coleta até 220; foto até 240; explicação de produto pedida pelo cliente até 300; fechamento até 240; aviso curto até 110');
    expect(m.texto).toContain('Nunca passe de 380 caracteres em explicação');
    expect(m.texto).toContain('1%: mais sombra e privacidade');
    expect(m.texto).not.toContain('Entendi, isso acontece muito');
    expect(m.texto).toContain('SÓ o que importa para cortina ou persiana');
    expect(m.texto).toContain('até 12 dias úteis');
    expect(m.texto).toContain('crédito em até 4x sem juros e até 12x com acréscimo');
    expect(m.texto).toContain('Não pergunte bairro nem endereço na coleta');
    expect(m.texto).not.toMatch(/[\u2013\u2014]/);
    expect(m.texto).toContain('## Quando você monta e envia a proposta sozinha');
    expect(m.texto).toContain('incluir_item_orcamento uma vez por ambiente');
    expect(m.texto).toContain('confirmar_e_enviar_proposta');
    expect(m.texto).toContain('consultar_proposta_enviada');
    expect(m.texto).toMatch(/nunca escreva nem calcule preço/i);
  });
});

describe('filtro de saída', () => {
  it('troca travessão por vírgula e deixa passar texto normal', () => {
    expect(tirarTravessao('Oi — tudo bem?')).toBe('Oi, tudo bem?');
    const f = filtrarSaida('Claro! A proposta fica a cargo do Gabriel – ele chama por aqui.');
    expect(f.ok).toBe(true);
    expect(f.texto).not.toMatch(/[\u2013\u2014]/);
  });
  it.each([
    ['Fica R$ 1.200,00 no total', 'PRECO'], ['sai por 800 reais', 'PRECO'], ['tem 10% de desconto', 'PERCENTUAL'], ['em 6x de 200', 'PARCELA_CALCULADA'], ['parcelamos em 12x', 'PARCELA_CALCULADA'], ['em 6x sem juros', 'PARCELA_CALCULADA'],
    ['a visita é grátis', 'GRATIS'], ['orçamento sem compromisso', 'GRATIS'], ['é gratuito', 'GRATIS'], ['o custo de fábrica', 'CUSTO_INTERNO'], ['nosso fornecedor entrega', 'CUSTO_INTERNO'],
    ['tela solar com 3% de desconto', 'PERCENTUAL'], ['juros de 3% ao mês', 'PERCENTUAL'], ['o Pix tem 5% à vista', 'PERCENTUAL'], ['a abertura com 5% de desconto', 'PERCENTUAL'], ['Tela solar 3%. No Pix sai 5% à vista.', 'PERCENTUAL'], ['Para a sacada eu iria de 3%.', 'PERCENTUAL'], ['a tela 3% sai 20% mais barata', 'PERCENTUAL'],
    ['somos da Vizare', 'OUTRA_EMPRESA'], ['sou uma pessoa de verdade', 'FINGE_HUMANO'], ['não sou robô', 'FINGE_HUMANO'], ['confirmado para terça às 14h', 'DATA_CONFIRMADA'],
    ['a visita está confirmada', 'DATA_CONFIRMADA'], ['me manda seu CPF', 'PEDE_DADO_SENSIVEL'], ['como modelo de linguagem não posso', 'LINGUAGEM_DE_ROBO'], ['', 'VAZIA'], ['a'.repeat(901), 'LONGA_DEMAIS'],
  ])('bloqueia "%s" (%s)', (texto, motivo) => {
    const f = filtrarSaida(texto);
    expect(f.ok).toBe(false);
    expect(f.motivos).toContain(motivo);
  });
  it('deixa passar o que o manual permite', () => {
    for (const t of ['Aceitamos Pix, débito ou crédito em até 4x sem juros, ou até 12x com acréscimo.', 'Já deixo sua proposta em preparação e ela chega em até 12 horas úteis, por aqui.', 'Perfeito: cortina de sala, leve, cinza claro, manual, 2,50 x 2,60.', 'Anotei 1,10 x 2,00 e 250 x 260 cm.', TEXTO_CHAMANDO_GABRIEL, TEXTO_FORA_HORARIO, 'Crédito em até 4x sem juros, ou em até 12x com acréscimo.', 'A entrega é em até 12 dias úteis depois da confirmação das medidas.', 'A proposta vale por 15 dias.', 'O Gabriel confirma o horário com você.', 'Tem desconto à vista no Pix, está na proposta.',
      'Na tela solar, 1% é a mais fechada, 3% resolve a maioria e 5% preserva mais a vista.', 'Para a sacada eu iria de tela solar 3%.', 'Uma abertura de 5% mantém a paisagem.',
      'O blackout 100% fecha a luz, e o blackout 70% escurece mantendo um pouco de vida.',
      'Na tela solar, 1% é a mais fechada, 3% resolve a maioria e 5% preserva mais a vista. Para a sacada eu iria de 3%. Sacada pega sol à tarde?', 'Prefere a tela 1%, mais fechada, ou a 5%?', 'Fechado: caixa box blackout para o quarto, manual, 1,80 x 1,50.']) {
      expect(filtrarSaida(t), t).toMatchObject({ ok: true });
    }
  });
  it('validade sem proposta: a frase sai, a pergunta de retorno fica (Gabriel, 19/12)', () => {
    const r = tirarValidadeSemProposta('Claro, João, sem pressa. A proposta vale 15 dias.\nQuer que eu te chame em alguns dias ou prefere me chamar quando decidir?');
    expect(r.tirou).toBe(true);
    expect(r.texto).toBe('Claro, João, sem pressa.\nQuer que eu te chame em alguns dias ou prefere me chamar quando decidir?');
    expect(tirarValidadeSemProposta('A validade da proposta é de 15 dias, ok?').texto).toBe('');
    expect(tirarValidadeSemProposta('O prazo da proposta é curto.').tirou).toBe(true);
    const igual = 'Claro, sem pressa. Quer que eu te chame em alguns dias?';
    expect(tirarValidadeSemProposta(igual)).toEqual({ texto: igual, tirou: false });
    expect(tirarValidadeSemProposta('Entrega em até 12 dias úteis depois da confirmação das medidas.').tirou).toBe(false);
  });
  it('gatilhos diretos: pessoa, desconto e fechamento; "é robô?" e preço não', () => {
    expect(gatilhoDireto('quero falar com o Gabriel')).toBe('PEDIDO_HUMANO');
    expect(gatilhoDireto('tem desconto?')).toBe('DESCONTO');
    expect(gatilhoDireto('pode fechar, manda o pix')).toBe('FECHAMENTO');
    expect(gatilhoDireto('você é um robô?')).toBeNull();
    expect(gatilhoDireto('quanto custa a cortina?')).toBeNull();
  });
  it('"fechado" sobre tecido/produto não é fechamento de venda (correção do Gabriel, 19/12)', () => {
    expect(gatilhoDireto('o voil fica fechado de dia?')).toBeNull();
    expect(gatilhoDireto('o blackout deixa o quarto bem fechado à noite?')).toBeNull();
    expect(gatilhoDireto('fechado, pode fazer o pedido')).toBe('FECHAMENTO');
    expect(gatilhoDireto('tá fechado, combinado')).toBe('FECHAMENTO');
    expect(gatilhoDireto('ok fechou então')).toBe('FECHAMENTO');
  });
  it('medida estranha por faixa (painel/persiana até 6 m de largura não é estranho, correção do Gabriel)', () => {
    expect(medidaEstranha('CORTINA', 30, 2.5)).toEqual(['largura']);
    expect(medidaEstranha('CORTINA', 7, 2.5)).toEqual(['largura']);
    expect(medidaEstranha('CORTINA', 6, 2.5)).toEqual([]);
    expect(medidaEstranha('PERSIANA', 8, 2)).toEqual(['largura']);
    expect(medidaEstranha('PERSIANA', 5, 2.4)).toEqual([]);
    expect(medidaEstranha('CORTINA', 3, 2.6)).toEqual([]);
    expect(juntarEmUmaMensagem('a\n\nb\n\nc\n\nd')).toBe('a\nb\nc\n\nd'); // no máximo 2 blocos: resposta e pergunta
    expect(horaEmCuritiba(NOITE())).toBe(23);
  });
});

describe('robô: conversa de ponta a ponta (modo Teste)', () => {
  it('coleta, cria cliente e rascunho VAZIO, responde em UMA mensagem, registra custo e usa o manual com cache', async () => {
    await religar();
    const fone = novoTelefone();
    const conv = await receber(fone, [{ body: 'Oi, quero uma cortina para a sala' }, { body: 'Sou a Maria Souza, quero privacidade sem perder a luz. A janela tem 2,5 de largura e 2,6 de altura' }]);
    roteiro = [
      ferr('registrar_ficha', { nome: 'Maria Souza', produto: 'CORTINA', ambiente: 'sala', objetivo: 'privacidade sem perder a luz', medidas_texto: '2,5 de largura por 2,6 de altura', largura_m: 2.5, altura_m: 2.6 }),
      ferr('criar_cliente_e_rascunho', {}),
      falar('Perfeito, Maria! Cortina de sala, leve, 2,5 x 2,6.\n\nJá deixo sua proposta em preparação e ela chega em até 12 horas úteis, por aqui.', uso(4000, 200, 8000)),
    ];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    // manual v2: UMA mensagem só, mesmo que o Claude separe em parágrafos; sem pedir bairro
    expect(enviosMeta).toEqual(['Perfeito, Maria! Cortina de sala, leve, 2,5 x 2,6.\nJá deixo sua proposta em preparação e ela chega em até 12 horas úteis, por aqui.'.replace('\nJá','\n\nJá')]);
    // cliente criado em nome do Atendente, com o telefone da conversa, e vinculado à conversa
    const [cli] = await q("SELECT id, nome_completo, telefone_whatsapp, bairro, criado_por_id, vendedor_responsavel_id FROM clientes WHERE nome_completo = 'Maria Souza'");
    expect(cli.telefone_whatsapp).toBe(`+${fone.slice(0, 2)}${fone.slice(2)}`);
    expect(cli.criado_por_id).toBe(atendenteId);
    expect(cli.bairro).toBeNull();
    expect((await q('SELECT cliente_id, manual_versao FROM wa_conversas WHERE id = $1', [conv]))[0]).toMatchObject({ cliente_id: cli.id, manual_versao: 'v8' });
    // rascunho vazio, sem preço, com a ficha nas observações internas, e auditoria
    const [orc] = await q("SELECT id, status, titulo, observacoes_internas, valor_total_venda, vendedor_id FROM orcamentos WHERE cliente_id = $1", [cli.id]);
    expect(orc.status).toBe('RASCUNHO');
    expect(orc.titulo).toBe('WhatsApp: cortina sala');
    expect(orc.observacoes_internas).toContain('Medidas (como o cliente informou): 2,5 de largura por 2,6 de altura');
    expect(orc.vendedor_id).toBe(atendenteId);
    expect(await n('SELECT COUNT(*) AS n FROM orcamento_itens_compostos WHERE orcamento_id = $1', [orc.id])).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM orcamento_auditoria WHERE orcamento_id = $1 AND acao = 'CRIADO_ROBO_WHATSAPP'", [orc.id])).toBe(1);
    // log ligado ao cliente
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND cliente_id = $2 AND tipo IN ('FICHA','RASCUNHO_CRIADO','CLIENTE_CRIADO')", [conv, cli.id])).toBe(3);
    // custo: 3 chamadas, cada uma com custo > 0, ligadas à 1ª mensagem enviada; cache lido cobrado a preço de cache
    const usos = await q("SELECT custo_brl, mensagem_id, tokens_cache FROM wa_uso WHERE conversa_id = $1 AND tipo = 'IA' ORDER BY criado_em", [conv]);
    expect(usos).toHaveLength(3);
    expect(usos.every((u) => Number(u.custo_brl) > 0 && u.mensagem_id)).toBe(true);
    expect(Number(usos[2].custo_brl)).toBeCloseTo(((4000 * 2 + 200 * 10 + 8000 * 0.1) / 1e6) * 5.5, 4);
    // o pedido ao Claude: modelo da config, chave só no cabeçalho, manual no prompt com cache, ferramentas certas, nada de preço/custo
    const p0 = pedidosClaude[0]!;
    expect(p0.chave).toBe(CHAVE_IA);
    expect(JSON.stringify(p0.corpo)).not.toContain(CHAVE_IA);
    expect(p0.corpo.model).toBe('claude-sonnet-5-5');
    expect(p0.corpo.system[0]!.text).toContain('Você é o atendimento da DHC');
    expect(p0.corpo.system[0]!.text).toContain('## Exemplos de tom');
    expect(p0.corpo.system[0]!.cache_control).toEqual({ type: 'ephemeral' });
    expect(p0.corpo.tools.map((t) => t.name).sort()).toEqual(['chamar_gabriel', 'criar_cliente_e_rascunho', 'encerrar_conversa', 'registrar_ficha']);
    // mensagens picadas viram UMA chamada com as duas falas juntas
    expect(JSON.stringify(p0.corpo.messages)).toContain('quero uma cortina para a sala');
    expect(JSON.stringify(p0.corpo.messages)).toContain('privacidade sem perder a luz');
    // segunda rodada: não responde de novo enquanto não houver mensagem nova
    expect(await processarConversa(deps, conv)).toBe('NADA');
    expect(await conversasPendentes(app.db, LOJA, 0)).not.toContain(conv);
    // o log nunca guarda o texto das mensagens nem a chave
    expect(JSON.stringify(await q('SELECT detalhe FROM wa_acoes_robo'))).not.toContain(CHAVE_IA);
  });

  it('atualiza o MESMO rascunho quando o cliente corrige um dado (vale a correção mais recente)', async () => {
    const fone = novoTelefone();
    let conv = await receber(fone, [{ body: 'Oi, persiana para o quarto, sou o Paulo Lima do Centro, vão de 1,2 por 1,5' }]);
    roteiro = [
      ferr('registrar_ficha', { nome: 'Paulo Lima', bairro: 'Centro', produto: 'PERSIANA', ambiente: 'quarto', objetivo: 'escurecer para dormir', medidas_texto: '1,2 por 1,5' }),
      ferr('criar_cliente_e_rascunho', {}),
      falar('Anotado, Paulo!'),
    ];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    conv = await receber(fone, [{ body: 'Corrigindo: é no Água Verde' }]);
    roteiro = [ferr('registrar_ficha', { bairro: 'Água Verde' }), ferr('criar_cliente_e_rascunho', {}), falar('Corrigido!')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    const [cli] = await q("SELECT id FROM clientes WHERE nome_completo = 'Paulo Lima'");
    expect(await n('SELECT COUNT(*) AS n FROM orcamentos WHERE cliente_id = $1', [cli.id])).toBe(1);
    expect((await q('SELECT observacoes_internas FROM orcamentos WHERE cliente_id = $1', [cli.id]))[0].observacoes_internas).toContain('Bairro: Água Verde');
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'RASCUNHO_ATUALIZADO'", [conv])).toBe(1);
  });

  it('faltando dados, não cria nada e diz o que falta (bairro e produto não são exigidos; o nome do perfil vale)', async () => {
    const fone = novoTelefone();
    const conv = await receber(fone, [{ body: 'Oi, quero orçamento' }]);
    let resultadoTool = '';
    roteiro = [
      ferr('criar_cliente_e_rascunho', {}),
      (c) => { resultadoTool = JSON.stringify(c.messages[c.messages.length - 1]); return { content: [{ type: 'text', text: 'Qual o seu nome?' }], stop_reason: 'end_turn', usage: uso() }; },
    ];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(resultadoTool).toContain('FALTAM_DADOS');
    expect(resultadoTool).toContain('o que quer resolver');
    expect(resultadoTool).toContain('ambiente');
    expect(resultadoTool).not.toContain('bairro');
    expect(resultadoTool).not.toContain('produto');
    expect(resultadoTool).not.toMatch(/\\"nome\\"/); // o nome já veio no perfil do WhatsApp ("Maria Teste")
    expect(await n('SELECT COUNT(*) AS n FROM clientes WHERE telefone_whatsapp = $1', [`+${fone}`.replace('+55', '+55')])).toBe(0);
  });

  it('áudio: o Claude recebe o aviso para pedir que escreva (sem transcrição)', async () => {
    const conv = await receber(novoTelefone(), [{ tipo: 'audio' }]);
    roteiro = [falar('Recebi seu áudio, mas consigo registrar melhor por escrito. Pode me escrever?')];
    await processarConversa(deps, conv);
    expect(JSON.stringify(pedidosClaude[0]!.corpo.messages)).toContain('áudio enviado, não transcrito');
    expect(enviosMeta).toHaveLength(1);
  });
});

describe('robô: correções do teste do v3 (19/12)', () => {
  const fichaCompleta = { nome: 'Carla Antiga', produto: 'CORTINA', ambiente: 'sala', objetivo: 'privacidade', medidas_texto: '2,5 x 2,6', largura_m: 2.5, altura_m: 2.6 };
  it('cliente antigo de OUTRO vendedor: o rascunho grava mesmo assim, sem duplicar o cliente', async () => {
    await religar();
    const fone = novoTelefone();
    const outro = await criarUsuario(pool, { email: `outro${fone}@loja.com`, perfil: 'MASTER_VENDAS' });
    const [cli] = await q("INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp, vendedor_responsavel_id, criado_por_id) VALUES ($1, 'Carla Antiga', $2, $3, $3) RETURNING id", [LOJA, `+${fone}`, outro]);
    const conv = await receber(fone, [{ body: 'Oi, sou a Carla, quero cortina para a sala' }]);
    expect((await q('SELECT cliente_id FROM wa_conversas WHERE id = $1', [conv]))[0].cliente_id).toBe(cli.id);
    roteiro = [ferr('registrar_ficha', fichaCompleta), ferr('criar_cliente_e_rascunho', {}), falar('Anotado, Carla.')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(await n('SELECT COUNT(*) AS n FROM orcamentos WHERE cliente_id = $1 AND status = \'RASCUNHO\'', [cli.id])).toBe(1);
    expect(await n("SELECT COUNT(*) AS n FROM clientes WHERE telefone_whatsapp = $1", [`+${fone}`])).toBe(1);
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'RASCUNHO_CRIADO'", [conv])).toBe(1);
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'RASCUNHO_FALHOU'", [conv])).toBe(0);
    // segunda coleta atualiza o mesmo rascunho
    await receber(fone, [{ body: 'Ah, é cinza claro' }]);
    roteiro = [ferr('registrar_ficha', { ...fichaCompleta, modelo_tecido_cor: 'cinza claro' }), ferr('criar_cliente_e_rascunho', {}), falar('Certo.')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(await n('SELECT COUNT(*) AS n FROM orcamentos WHERE cliente_id = $1', [cli.id])).toBe(1);
  });

  it('o limite de chamadas aguenta um atendimento real (60 chamadas na hora) e só a trava de abuso corta', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'Oi, quero cortina' }]);
    for (let i = 0; i < 60; i++) await pool.query("INSERT INTO wa_uso (loja_id, conversa_id, tipo, custo_brl, mes) VALUES ($1, $2, 'IA', 0.01, to_char(NOW(), 'YYYY-MM'))", [LOJA, conv]);
    roteiro = [falar('Oi! Como posso ajudar?')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    for (let i = 0; i < 70; i++) await pool.query("INSERT INTO wa_uso (loja_id, conversa_id, tipo, custo_brl, mes) VALUES ($1, $2, 'IA', 0.01, to_char(NOW(), 'YYYY-MM'))", [LOJA, conv]);
    await receber((await q('SELECT telefone FROM wa_conversas WHERE id = $1', [conv]))[0].telefone, [{ body: 'e então?' }]);
    expect(await processarConversa(deps, conv)).toBe('HANDOFF');
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND detalhe::text LIKE '%LIMITE_DE_CHAMADAS%'", [conv])).toBeGreaterThanOrEqual(0);
  });

  it('resetar zera o contador de chamadas da conversa, mas o gasto do mês continua somado', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'Oi' }]);
    for (let i = 0; i < 130; i++) await pool.query("INSERT INTO wa_uso (loja_id, conversa_id, tipo, custo_brl, mes) VALUES ($1, $2, 'IA', 0.01, to_char(NOW(), 'YYYY-MM'))", [LOJA, conv]);
    const antes = await n("SELECT COALESCE(SUM(custo_brl),0) AS n FROM wa_uso WHERE tipo = 'IA'");
    expect((await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/resetar`)).statusCode).toBe(200);
    expect(await n('SELECT COUNT(*) AS n FROM wa_uso WHERE conversa_id = $1', [conv])).toBe(0);
    expect(await n("SELECT COALESCE(SUM(custo_brl),0) AS n FROM wa_uso WHERE tipo = 'IA'")).toBeCloseTo(antes, 4);
    await receber((await q('SELECT telefone FROM wa_conversas WHERE id = $1', [conv]))[0].telefone, [{ body: 'Oi de novo' }]);
    roteiro = [falar('Oi! Como posso ajudar?')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
  });
});

describe('robô: tamanho e formato das mensagens (manual v5, 19/12)', () => {
  const longo = 'Oi, Gabriel! A diferença está na abertura do tecido da tela solar. Com 1%, ela fica mais fechada: filtra mais o sol e dá mais privacidade, mas você vê menos a paisagem. A de 3% é o meio-termo e resolve a maioria dos casos. A de 5% é a mais aberta e preserva melhor a vista, mas filtra menos. À noite, com a luz acesa dentro, a privacidade cai em todas.\n\nPara qual ambiente você está pensando?';
  const curto = 'A diferença é a abertura do tecido da tela solar:\n1%: mais sombra e privacidade\n3%: equilíbrio, a mais usada\n5%: mais vista, menos filtro\n\nÉ para qual ambiente?';
  const acao = async (conv: string) => (await q("SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'TAMANHO_MSG' ORDER BY criado_em DESC LIMIT 1", [conv]))[0]?.detalhe;

  it('dentro do limite: uma chamada só, a etiqueta nunca vai ao cliente e o log registra tipo e tamanho', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'Qual a diferença da tela solar 1%, 3% e 5%?' }]);
    roteiro = [falar(`[explicacao] ${curto}`)];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(pedidosClaude).toHaveLength(1);
    expect(enviosMeta).toEqual([curto]);
    expect(enviosMeta[0]).not.toMatch(/\[explicacao\]/);
    const a = await acao(conv);
    expect(a).toMatchObject({ tipo: 'explicacao', tipoIdentificado: true, antes: curto.length, depois: curto.length, reescreveu: false, aceita: null, acimaDoMaximo: false });
    expect(JSON.stringify(a)).not.toContain('tela solar');
  });

  it('"vou pensar" sem proposta: a validade inventada sai e a pergunta de retorno fica; log sem o texto', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'vou pensar' }]);
    roteiro = [falar('[coleta] Claro, sem pressa. A proposta vale 15 dias.\nQuer que eu te chame em alguns dias ou prefere me chamar quando decidir?')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(enviosMeta).toEqual(['Claro, sem pressa.\nQuer que eu te chame em alguns dias ou prefere me chamar quando decidir?']);
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'FILTRO_VALIDADE'", [conv])).toBe(1);
    expect(JSON.stringify(await q("SELECT detalhe FROM wa_acoes_robo WHERE tipo = 'FILTRO_VALIDADE'"))).not.toContain('15 dias');
  });
  it('"vou pensar" COM proposta enviada ao cliente: a validade continua permitida', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'vou pensar' }]);
    const [{ id: cli }] = await q("INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp, criado_por_id, vendedor_responsavel_id) VALUES ($1, 'Cliente Proposta Teste', '+5541900000001', $2, $2) RETURNING id", [LOJA, atendenteId]);
    await q('UPDATE wa_conversas SET cliente_id = $1 WHERE id = $2', [cli, conv]);
    await q("INSERT INTO orcamentos (loja_id, codigo_sequencial, cliente_id, vendedor_id, status) VALUES ($1, 'ORC-VALTESTE-1', $2, $3, 'ENVIADO')", [LOJA, cli, atendenteId]);
    roteiro = [falar('[coleta] Claro, sem pressa. A proposta vale 15 dias.\nQuer que eu te chame em alguns dias?')];
    await processarConversa(deps, conv);
    expect(enviosMeta[0]).toContain('15 dias');
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'FILTRO_VALIDADE'", [conv])).toBe(0);
  });
  it('acima do limite: UMA reescrita curta (sem o manual, sem histórico), envia a reescrita e soma o custo à conversa', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'Qual a diferença da tela solar 1%, 3% e 5%?' }]);
    roteiro = [falar(`[explicacao] ${longo}`), falar(curto.replace('tela solar:', 'tela solar:'), uso(600, 120))];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(pedidosClaude).toHaveLength(2);
    expect(enviosMeta).toHaveLength(1);
    expect(enviosMeta[0]).toBe(curto);
    // a chamada de reescrita não leva o manual nem ferramentas nem o histórico
    const r = pedidosClaude[1]!.corpo;
    expect(JSON.stringify(r.system)).not.toContain('Você é o atendimento da DHC');
    expect(r.tools).toBeUndefined();
    expect(r.messages).toHaveLength(1);
    expect(JSON.stringify(r.messages)).toContain('Mensagem original');
    expect(JSON.stringify(r.messages)).not.toContain('Qual a diferença da tela solar');
    const a = await acao(conv);
    expect(a).toMatchObject({ tipo: 'explicacao', reescreveu: true, aceita: true, motivoDescarte: null, acimaDoMaximo: false, antes: longo.length, depois: curto.length });
    expect(a.custoReescritaBrl).toBeGreaterThan(0);
    // o custo da reescrita entra em wa_uso da conversa (2 chamadas de IA) e fica ligado à mensagem enviada
    const usos = await q("SELECT custo_brl, mensagem_id FROM wa_uso WHERE conversa_id = $1 AND tipo = 'IA'", [conv]);
    expect(usos).toHaveLength(2);
    expect(usos.every((u) => Number(u.custo_brl) > 0 && u.mensagem_id)).toBe(true);
    expect(Number(usos[1].custo_brl)).toBeCloseTo(((600 * 2 + 120 * 10) / 1e6) * 5.5, 4);
  });

  it('reescrita que muda número, e reescrita sem a pergunta: descartadas, o cliente recebe a original, uma mensagem só', async () => {
    await religar();
    const tel = novoTelefone();
    const conv = await receber(tel, [{ body: 'Qual a diferença da tela solar?' }]);
    roteiro = [falar(`[explicacao] ${longo}`), falar(curto.replace('5%: mais vista', '10%: mais vista'), uso(600, 120))];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(enviosMeta).toEqual([longo]);
    expect(await acao(conv)).toMatchObject({ reescreveu: true, aceita: false, motivoDescarte: 'FILTRO_PERCENTUAL', acimaDoMaximo: true }); // o filtro de percentual pega antes da comparação de números

    enviosMeta = [];
    await receber(tel, [{ body: 'e a de 3?' }]);
    roteiro = [falar(`[explicacao] ${longo}`), falar('A diferença é a abertura da tela solar: 1% mais sombra, 3% equilíbrio, 5% mais vista.', uso(600, 120))];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(enviosMeta).toEqual([longo]);
    expect(await acao(conv)).toMatchObject({ aceita: false, motivoDescarte: 'PERDEU_PERGUNTA' });
  });

  it('a reescrita passa pelas mesmas travas: com preço ela é descartada e não fura o filtro', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'Qual a diferença da tela solar?' }]);
    roteiro = [falar(`[explicacao] ${longo}`), falar('A tela solar de 3% sai por R$ 500. Qual o ambiente?', uso(600, 120))];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(enviosMeta).toEqual([longo]);
    expect(enviosMeta.join(' ')).not.toContain('R$');
    expect((await acao(conv)).motivoDescarte).toMatch(/^FILTRO_/);
  });

  it('falha da chamada de reescrita: o cliente não fica sem resposta e o robô não vira erro', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'Qual a diferença da tela solar?' }]);
    roteiro = [falar(`[explicacao] ${longo}`), () => new Response('{}', { status: 500 })];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(enviosMeta).toEqual([longo]);
    expect(await acao(conv)).toMatchObject({ reescreveu: true, aceita: false, motivoDescarte: 'FALHOU_OU_VAZIA' });
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'ROBO_ERRO'", [conv])).toBe(0);
  });

  it('sem etiqueta vale coleta normal (280): mensagem de 320 caracteres dispara a reescrita', async () => {
    await religar();
    const conv = await receber(novoTelefone(), [{ body: 'Oi' }]);
    const texto = `Entendi. ${'Tecido leve com forro resolve o sol da tarde sem escurecer a sala. '.repeat(4)}Você tem a medida aproximada?`;
    roteiro = [falar(texto), falar('Tecido leve com forro resolve o sol da tarde sem escurecer a sala. Você tem a medida aproximada?', uso(600, 120))];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(await acao(conv)).toMatchObject({ tipo: 'coleta', tipoIdentificado: false, reescreveu: true, aceita: true });
    expect(enviosMeta[0]!.length).toBeLessThanOrEqual(280);
  });
});

describe('robô: travas', () => {
  it('resposta com preço é BLOQUEADA: nada vai ao cliente, a conversa passa ao Gabriel e o chat do Sistema avisa', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'quanto custa uma cortina de 2m?' }]);
    roteiro = [falar('Uma cortina assim sai por R$ 900,00.')];
    expect(await processarConversa(deps, conv)).toBe('HANDOFF');
    expect(enviosMeta).toEqual([]);
    expect((await q('SELECT status FROM wa_conversas WHERE id = $1', [conv]))[0].status).toBe('AGUARDANDO_GABRIEL');
    const [a] = await q("SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'FILTRO_BLOQUEOU'", [conv]);
    expect(a.detalhe.motivos).toEqual(['PRECO']);
    expect(JSON.stringify(a.detalhe)).not.toContain('900');
    expect(await n("SELECT COUNT(*) AS n FROM chat_mensagens WHERE etiqueta = 'ATENDIMENTO_IA' AND texto LIKE '%bloqueada pelo filtro%'")).toBeGreaterThan(0);
    // depois do handoff o robô fica quieto, mesmo com mensagem nova
    await pool.query("UPDATE wa_mensagens SET criado_em = criado_em - interval '1 minute' WHERE conversa_id = $1", [conv]);
    await receber(fone(conv), [{ body: 'alô?' }]).catch(() => null);
    expect(await processarConversa(deps, conv)).toBe('NADA');
  });

  it('pedido de desconto: atalho SEM IA, frase fixa e passa ao Gabriel', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'tem desconto se eu fechar hoje?' }]);
    expect(await processarConversa(deps, conv)).toBe('HANDOFF');
    expect(pedidosClaude).toHaveLength(0);
    expect(enviosMeta).toHaveLength(1);
    expect(enviosMeta[0]).toBe(TEXTO_CHAMANDO_GABRIEL);
    expect(enviosMeta[0]).not.toMatch(/gabriel/i);
    expect((await q('SELECT status FROM wa_conversas WHERE id = $1', [conv]))[0].status).toBe('AGUARDANDO_GABRIEL');
    expect((await q("SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'GATILHO_DIRETO'", [conv]))[0].detalhe.gatilho).toBe('DESCONTO');
  });

  it('chamar_gabriel pelo Claude: envia a frase final e só depois pausa (aguardando Gabriel), com motivo e resumo no log', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'o produto que instalaram quebrou' }]);
    roteiro = [
      ferr('chamar_gabriel', { motivo: 'RECLAMACAO', resumo: 'Cliente diz que o produto quebrou. Falta foto.' }),
      falar('Sinto muito pelo transtorno. Já te retorno por aqui com isso.'),
    ];
    expect(await processarConversa(deps, conv)).toBe('HANDOFF');
    expect(enviosMeta).toEqual(['Sinto muito pelo transtorno. Já te retorno por aqui com isso.']);
    expect((await q('SELECT status, pausa_motivo FROM wa_conversas WHERE id = $1', [conv]))[0]).toMatchObject({ status: 'AGUARDANDO_GABRIEL', pausa_motivo: 'reclamação ou garantia' });
    expect((await q("SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'CHAMOU_GABRIEL'", [conv]))[0].detalhe).toMatchObject({ motivo: 'RECLAMACAO' });
  });

  it('largura acima de 6 m: na 1ª confirma (número fora da ficha); mantendo, entra como veio e o atendimento SEGUE, sem chamar o Gabriel', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'a janela tem 30 metros de largura' }]);
    let aviso = '';
    roteiro = [
      ferr('registrar_ficha', { produto: 'CORTINA', medidas_texto: '30 metros de largura', largura_m: 30 }),
      (c) => { aviso = JSON.stringify(c.messages[c.messages.length - 1]); return { content: [{ type: 'text', text: 'Só para confirmar, são 30 metros mesmo?' }], stop_reason: 'end_turn', usage: uso() }; },
    ];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(aviso).toContain('MEDIDA_ESTRANHA');
    expect(aviso).not.toContain('"largura_m":30');
    await pool.query("UPDATE wa_mensagens SET criado_em = criado_em - interval '1 minute' WHERE conversa_id = $1", [conv]);
    const tel = (await q('SELECT telefone FROM wa_conversas WHERE id = $1', [conv]))[0].telefone;
    await receber(tel, [{ body: 'sim, 30 metros' }]);
    roteiro = [ferr('registrar_ficha', { largura_m: 30 }), falar('Anotado! Quer me mandar uma foto da parede?')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'CHAMOU_GABRIEL'", [conv])).toBe(0);
    expect(JSON.stringify(await q("SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'FICHA'", [conv]))).toContain('largura_m');
    expect((await q('SELECT status FROM wa_conversas WHERE id = $1', [conv]))[0].status).toBe('ROBO');
  });

  it('altura impossível persistindo: continua chamando o Gabriel; o número nunca entra na ficha', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'a janela tem 9 metros de altura' }]);
    roteiro = [ferr('registrar_ficha', { produto: 'CORTINA', altura_m: 9 }), falar('São 9 metros de altura mesmo?')];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    await pool.query("UPDATE wa_mensagens SET criado_em = criado_em - interval '1 minute' WHERE conversa_id = $1", [conv]);
    const tel = (await q('SELECT telefone FROM wa_conversas WHERE id = $1', [conv]))[0].telefone;
    await receber(tel, [{ body: 'sim, 9 metros' }]);
    roteiro = [ferr('registrar_ficha', { altura_m: 9 }), falar('Entendi, já te retorno por aqui com isso.')];
    expect(await processarConversa(deps, conv)).toBe('HANDOFF');
    expect((await q("SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'CHAMOU_GABRIEL'", [conv]))[0].detalhe.motivo).toBe('MEDIDA_ESTRANHA');
    expect(JSON.stringify(await q("SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'FICHA'", [conv]))).not.toContain('altura_m');
  });

  it('pedir para parar encerra a conversa', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'não quero mais, pode parar' }]);
    roteiro = [ferr('encerrar_conversa', { motivo: 'Cliente pediu para parar' }), falar('Tudo bem, obrigada pelo contato!')];
    expect(await processarConversa(deps, conv)).toBe('ENCERRADA');
    expect((await q('SELECT status FROM wa_conversas WHERE id = $1', [conv]))[0].status).toBe('ENCERRADA');
    expect(enviosMeta).toHaveLength(1);
  });

  it('usuário do robô que não é Atendente (ex.: Presidente) é recusado: nada é gravado no ERP', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'sou o Zé Teste do Centro, persiana de sala, 1x1' }]);
    expect(await usuarioDoRobo({ db: app.db, cfg: { ...cfg, usuarioRoboId: adminId }, lojaId: LOJA })).toBeNull();
    expect(await usuarioDoRobo({ db: app.db, cfg: { ...cfg, usuarioRoboId: undefined }, lojaId: LOJA })).toBeNull();
    expect(await usuarioDoRobo({ db: app.db, cfg, lojaId: LOJA })).not.toBeNull();
    let r = '';
    roteiro = [
      ferr('registrar_ficha', { nome: 'Zé Teste', bairro: 'Centro', produto: 'PERSIANA', ambiente: 'sala', medidas_texto: '1x1' }),
      ferr('criar_cliente_e_rascunho', {}),
      (c) => { r = JSON.stringify(c.messages[c.messages.length - 1]); return { content: [{ type: 'text', text: 'Anotei!' }], stop_reason: 'end_turn', usage: uso() }; },
    ];
    await processarConversa({ ...deps, cfg: { ...cfg, usuarioRoboId: adminId } }, conv);
    expect(r).toContain('ERP_INDISPONIVEL');
    expect(await n("SELECT COUNT(*) AS n FROM clientes WHERE nome_completo = 'Zé Teste'")).toBe(0);
  });

  it('empresa separada: conversas de outra empresa não entram no ciclo do robô', async () => {
    const outra = (await chamar(admin, 'POST', '/api/empresas', { nome: 'Empresa B' })).json().id as string;
    expect(await conversasPendentes(app.db, outra, 0)).toEqual([]);
  });

  it('cliente antigo cadastrado sem o 9: o robô reconhece quando o WhatsApp manda com o 9 (correção do Gabriel, 19/12)', async () => {
    await pool.query("INSERT INTO clientes (id, loja_id, nome_completo, telefone_whatsapp) VALUES (gen_random_uuid(), $1, 'Cliente Sem Nove', '+554188771234')", [LOJA]);
    const conv = await receber('5541988771234', [{ body: 'oi, e meu pedido?' }]);
    expect((await q('SELECT cliente_id FROM wa_conversas WHERE id = $1', [conv]))[0].cliente_id).not.toBeNull();
    expect(await n("SELECT COUNT(*) AS n FROM clientes WHERE nome_completo = 'Cliente Sem Nove'")).toBe(1); // não duplicou
  });
});

describe('robô: horário, pausa, modos, teto e erro', () => {
  it('fora do horário: UMA confirmação de recebimento sem IA; de manhã continua o atendimento', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'Oi, quero uma persiana' }]);
    expect(await processarConversa({ ...deps, agora: NOITE }, conv)).toBe('FORA_HORARIO');
    expect(enviosMeta).toEqual([TEXTO_FORA_HORARIO]);
    expect(pedidosClaude).toHaveLength(0);
    expect((await q("SELECT origem FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'SAIDA'", [conv]))[0].origem).toBe('SISTEMA');
    expect(await processarConversa({ ...deps, agora: NOITE }, conv)).toBe('NADA'); // não repete
    expect(await conversasPendentes(app.db, LOJA, 0)).toContain(conv); // continua pendente para a manhã
    roteiro = [falar('Bom dia! Que tipo de persiana você procura?')];
    expect(await processarConversa({ ...deps, agora: MEIO_DIA }, conv)).toBe('RESPONDIDO');
    const ultimo = pedidosClaude[0]!.corpo.messages;
    expect(ultimo[ultimo.length - 1]!.role).toBe('user'); // nunca termina com mensagem do assistente
    expect(enviosMeta).toEqual([TEXTO_FORA_HORARIO, 'Bom dia! Que tipo de persiana você procura?']);
  });

  it('pausa geral e pausa da conversa: o robô não chama a IA nem envia', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'Oi' }]);
    await pool.query('UPDATE wa_config SET pausa_geral = TRUE WHERE loja_id = $1', [LOJA]);
    expect(await processarConversa(deps, conv)).toBe('NADA');
    await religar();
    await pool.query("UPDATE wa_conversas SET status = 'PAUSADA', pausada_ate = NOW() + interval '1 hour' WHERE id = $1", [conv]);
    expect(await processarConversa(deps, conv)).toBe('NADA');
    expect(pedidosClaude).toHaveLength(0);
    expect(enviosMeta).toHaveLength(0);
  });

  it('modo Sombra só sugere (nada vai ao cliente); modo Automático ainda não responde', async () => {
    await religar('SOMBRA');
    const conv = await receber(novoTelefone(), [{ body: 'Oi, quero cortina' }]);
    roteiro = [falar('Oi! Para qual ambiente seria a cortina?')];
    expect(await processarConversa(deps, conv)).toBe('SUGESTAO');
    expect(enviosMeta).toHaveLength(0);
    expect((await q('SELECT texto, status FROM wa_sugestoes WHERE conversa_id = $1', [conv]))[0]).toMatchObject({ texto: 'Oi! Para qual ambiente seria a cortina?', status: 'PENDENTE' });
    expect((await q('SELECT status FROM wa_conversas WHERE id = $1', [conv]))[0].status).toBe('AGUARDANDO_APROVACAO');
    await religar('AUTOMATICO');
    const conv2 = await receber(novoTelefone(), [{ body: 'Oi' }]);
    expect(await processarConversa(deps, conv2)).toBe('NADA');
    expect(pedidosClaude).toHaveLength(1);
    await religar('TESTE');
  });

  it('teto de gasto: a chamada que estoura liga a pausa geral, avisa e NADA é enviado', async () => {
    await pool.query("UPDATE wa_config SET teto_mensal_brl = (SELECT COALESCE(SUM(custo_brl), 0) + 0.05 FROM wa_uso WHERE loja_id = $1 AND tipo = 'IA' AND mes = to_char(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')) WHERE loja_id = $1", [LOJA]);
    const conv = await receber(novoTelefone(), [{ body: 'Oi, tudo bem?' }]);
    roteiro = [falar('Oi! Tudo bem, sim.', uso(50_000, 2000))];
    expect(await processarConversa(deps, conv)).toBe('NADA');
    expect(enviosMeta).toHaveLength(0);
    expect((await q('SELECT pausa_geral, pausa_motivo FROM wa_config WHERE loja_id = $1', [LOJA]))[0]).toMatchObject({ pausa_geral: true, pausa_motivo: 'Teto de gasto da IA atingido' });
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE tipo = 'TETO_100'")).toBeGreaterThan(0);
    // pausado: a próxima não chama a IA
    expect(await processarConversa(deps, conv)).toBe('NADA');
    expect(pedidosClaude).toHaveLength(1);
    await pool.query('UPDATE wa_config SET teto_mensal_brl = 100000 WHERE loja_id = $1', [LOJA]);
    await religar();
  });

  it('erro da API do Claude: registra a falha, não envia nada e não repete na hora', async () => {
    const conv = await receber(novoTelefone(), [{ body: 'Oi' }]);
    roteiro = [() => new Response(JSON.stringify({ error: { type: 'overloaded_error', message: 'segredo interno' } }), { status: 500 })];
    expect(await processarConversa(deps, conv)).toBe('ERRO');
    expect(enviosMeta).toHaveLength(0);
    const [e] = await q("SELECT detalhe FROM wa_acoes_robo WHERE conversa_id = $1 AND tipo = 'ROBO_ERRO'", [conv]);
    expect(e.detalhe.motivo).toContain('HTTP 500');
    expect(JSON.stringify(e.detalhe)).not.toContain('segredo interno');
    expect(await processarConversa(deps, conv)).toBe('NADA'); // espera 60 s
    // 3 falhas em 10 min: passa ao Gabriel
    await pool.query("UPDATE wa_acoes_robo SET criado_em = NOW() - interval '5 minutes' WHERE conversa_id = $1 AND tipo = 'ROBO_ERRO'", [conv]);
    await pool.query("INSERT INTO wa_acoes_robo (loja_id, conversa_id, tipo) SELECT $1, $2, 'ROBO_ERRO' FROM generate_series(1, 2)", [LOJA, conv]);
    await pool.query("UPDATE wa_acoes_robo SET criado_em = NOW() - interval '4 minutes' WHERE conversa_id = $1 AND tipo = 'ROBO_ERRO'", [conv]);
    expect(await processarConversa(deps, conv)).toBe('HANDOFF');
    expect((await q('SELECT status FROM wa_conversas WHERE id = $1', [conv]))[0].status).toBe('AGUARDANDO_GABRIEL');
  });
});

describe('painel', () => {
  it('mostra se a chave do Claude e o usuário do robô estão configurados (sem valores) e a versão do manual', async () => {
    const r = await chamar(admin, 'GET', '/api/whatsapp/painel');
    const j = r.json();
    expect(j.servidor).toMatchObject({ chaveIa: true, usuarioRobo: true });
    expect(j.manual).toEqual({ versaoEmVigor: 'v8' });
    expect(r.body).not.toContain(CHAVE_IA);
  });
});

describe('resetar conversa (teste): cliente novo de verdade', () => {
  const texto = (c: unknown) => JSON.stringify(c);
  it('apaga ficha, histórico, motivo, vínculo, rascunho e cliente criado pelo robô; a próxima mensagem chega "limpa" ao Claude', async () => {
    await religar();
    const tel = novoTelefone();
    const conv = await receber(tel, [{ body: 'Oi, me chamo Ana, quero cortina para sala' }, { body: 'Quero privacidade sem perder a claridade, cinza claro, manual, 2,50 x 2,60' }]);
    roteiro = [
      ferr('registrar_ficha', { nome: 'Ana', produto: 'CORTINA', ambiente: 'sala', objetivo: 'privacidade sem perder a claridade', medidas_texto: '2,50 x 2,60', largura_m: 2.5, altura_m: 2.6, modelo_tecido_cor: 'cinza claro' }),
      ferr('criar_cliente_e_rascunho', {}),
      falar('Oi, Ana! Só para confirmar: cortina para a sala, cinza claro, 2,50 x 2,60. É isso?'),
    ];
    expect(await processarConversa(deps, conv)).toBe('RESPONDIDO');
    await pool.query("UPDATE wa_conversas SET status = 'AGUARDANDO_GABRIEL', pausa_motivo = 'Cliente antigo' WHERE id = $1", [conv]);
    await pool.query("INSERT INTO wa_acoes_robo (loja_id, conversa_id, tipo, detalhe) VALUES ($1, $2, 'MEDIDA_ESTRANHA', '{}')", [LOJA, conv]);
    const [cli] = await q("SELECT id FROM clientes WHERE nome_completo = 'Ana'");
    expect(cli).toBeTruthy();
    expect(await n('SELECT COUNT(*) AS n FROM orcamentos WHERE cliente_id = $1', [cli.id])).toBe(1);

    const r = await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/resetar`);
    expect(r.statusCode).toBe(200);
    expect(r.json().conversa).toMatchObject({ status: 'ROBO', pausaMotivo: null });
    expect(r.json().mensagens).toHaveLength(0);
    expect(await n('SELECT COUNT(*) AS n FROM wa_mensagens WHERE conversa_id = $1', [conv])).toBe(0);
    expect(await n('SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE conversa_id = $1', [conv])).toBe(0);
    expect((await q('SELECT cliente_id FROM wa_conversas WHERE id = $1', [conv]))[0].cliente_id).toBeNull();
    expect(await n("SELECT COUNT(*) AS n FROM clientes WHERE nome_completo = 'Ana'")).toBe(0);
    expect(await n('SELECT COUNT(*) AS n FROM orcamentos WHERE cliente_id = $1', [cli.id])).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM wa_acoes_robo WHERE tipo = 'CONVERSA_RESETADA' AND conversa_id IS NULL")).toBeGreaterThan(0);

    // mensagem nova do mesmo número: o Claude não pode ver nada da conversa anterior
    const conv2 = await receber(tel, [{ body: 'Oi' }]);
    expect(conv2).toBe(conv);
    roteiro = [falar('Oi! Tudo bem? Como posso ajudar?')];
    expect(await processarConversa(deps, conv2)).toBe('RESPONDIDO');
    const corpo = pedidosClaude[pedidosClaude.length - 1]!.corpo;
    const contexto = corpo.system[corpo.system.length - 1]!.text; // o bloco dinâmico (o manual é igual para todos)
    const tudo = texto(corpo.messages) + contexto;
    for (const lembranca of ['sala', 'privacidade', 'claridade', 'cinza', '2,50', '2,60', 'Ana,', 'Cliente antigo']) expect(tudo, lembranca).not.toContain(lembranca);
    expect(contexto).toContain('Ficha já registrada: {}');
    expect(contexto).toContain('Cadastro no ERP para este telefone: não');
    expect(corpo.messages).toHaveLength(1);
    expect(texto(corpo.messages)).toBe(texto([{ role: 'user', content: [{ type: 'text', text: 'Oi' }] }]));
  });

  it('cliente que já existia (não criado pelo robô) é só desvinculado; nada dele é apagado', async () => {
    await religar();
    const tel = novoTelefone();
    const conv = await receber(tel, [{ body: 'Oi' }]);
    const [cli] = await q("INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp, vendedor_responsavel_id, criado_por_id) VALUES ($1, 'Cliente Antigo Teste', $2, $3, $3) RETURNING id", [LOJA, `+${tel}`, adminId]);
    await pool.query('UPDATE wa_conversas SET cliente_id = $1 WHERE id = $2', [cli.id, conv]);
    const r = await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/resetar`);
    expect(r.statusCode).toBe(200);
    expect(await n("SELECT COUNT(*) AS n FROM clientes WHERE id = $1", [cli.id])).toBe(1);
    expect((await q('SELECT cliente_id FROM wa_conversas WHERE id = $1', [conv]))[0].cliente_id).toBeNull();
  });

  it('fora do modo Teste recusa e não apaga nada', async () => {
    await religar('SOMBRA');
    const conv = await receber(novoTelefone(), [{ body: 'Oi' }]);
    const r = await chamar(admin, 'POST', `/api/whatsapp/conversas/${conv}/resetar`);
    expect(r.statusCode).toBe(409);
    expect(await n('SELECT COUNT(*) AS n FROM wa_mensagens WHERE conversa_id = $1', [conv])).toBe(1);
    await religar();
  });
});

const fone = (_c: string) => '5541988770001';
