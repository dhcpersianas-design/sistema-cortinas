import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar, LOJA } from './ajuda.js';
import type { ConfigWhatsapp } from '../src/config.js';
import { usarFetch } from '../src/whatsapp/meta.js';
import { executarFerramenta, FERRAMENTAS, ferramentasDaConversa, usuarioDoRobo, type ContextoFerramentas } from '../src/whatsapp/robo/ferramentas.js';
import { lerNoEscopo } from '../src/integracao/servico.js';
import {
  buscarModeloRobo, conferirDados, dentroDosLimitesRobo, enviarPropostaRobo, incluirItemRobo, tabelaCodigosRobo,
} from '../src/whatsapp/robo/proposta.js';

/**
 * Robô monta orçamento e envia PDF sozinho, fase 1, PR B (Gabriel, 19/12/2026): montagem (um item por vão a
 * partir de um modelo liberado), as 3 conferências (dados, dinheiro, documento), congelamento da versão e
 * envio do PDF pela Meta. Meta e geração de PDF SIMULADAS aqui (sucesso e falha); nenhum custo real.
 */
const NUMERO_TESTE = 'NUM-TESTE-1';

// Falha simulada na 3ª conferência (documento): intercepta montarProposta só para o orçamento marcado.
const falhaPdf = vi.hoisted(() => ({ orcamentoId: null as string | null }));
vi.mock('../src/orcamentos/proposta.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/orcamentos/proposta.js')>();
  return {
    ...real,
    montarProposta: vi.fn((db: unknown, id: string, detalhar: boolean) => {
      if (id === falhaPdf.orcamentoId) throw new Error('Falha simulada ao montar a proposta (teste).');
      return (real.montarProposta as (...a: unknown[]) => unknown)(db, id, detalhar);
    }),
  };
});

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, atendenteId: string;
let cfg: ConfigWhatsapp;
let modeloPersianaId: string;

const tela = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;

let enviosMedia = 0, enviosMensagem = 0;
let respostaMensagem: { status: number; corpo: unknown } = { status: 200, corpo: { messages: [{ id: '' }] } };
function simularMeta() {
  enviosMedia = 0; enviosMensagem = 0;
  respostaMensagem = { status: 200, corpo: { messages: [{ id: `wamid.DOC${randomUUID()}` }] } };
  usarFetch((async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/media')) { enviosMedia++; return new Response(JSON.stringify({ id: `media-${enviosMedia}` }), { status: 200 }); }
    enviosMensagem++;
    return new Response(JSON.stringify(respostaMensagem.corpo), { status: respostaMensagem.status });
  }) as typeof fetch);
}

/** Cria cliente + orçamento RASCUNHO vazio em nome do atendente (robô), como no fluxo real. */
async function novoOrcamentoVazio(): Promise<string> {
  const cliente = (await tela(atendente(), 'POST', '/api/clientes', { nomeCompleto: 'Cliente Robô Teste', telefoneWhatsapp: `41 9${Math.floor(1e7 + Math.random() * 8e7)}` })).json().cliente.id;
  const id = randomUUID();
  const r = await tela(atendente(), 'PUT', `/api/orcamentos/${id}`, { clienteId: cliente, titulo: 'Atendimento pelo robô', itens: [] });
  expect(r.statusCode, r.body).toBe(200);
  return id;
}

let atendenteCookie: string;
const atendente = () => atendenteCookie;

async function novaConversaTeste(opts: { janelaAberta?: boolean } = {}): Promise<string> {
  const { janelaAberta = true } = opts;
  const telefone = `5541988${Math.floor(10000 + Math.random() * 89999)}`;
  const [row] = await q(
    `INSERT INTO wa_conversas (loja_id, telefone, numero_meta_id, ultima_msg_cliente_em)
     VALUES ($1, $2, $3, ${janelaAberta ? 'NOW()' : "NOW() - INTERVAL '48 hours'"}) RETURNING id`,
    [LOJA, telefone, NUMERO_TESTE],
  );
  return row.id as string;
}

beforeAll(async () => {
  pool = await bancoLimpo();
  const gabriellyId = await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  atendenteId = await criarUsuario(pool, { email: 'robo@loja.com', perfil: 'ATENDENTE' });
  cfg = { lojaId: LOJA, versaoApi: 'v23.0', token: 'TOKEN-META', phoneNumberId: 'NUMERO-TESTE', usuarioRoboId: atendenteId, numerosTeste: [NUMERO_TESTE] };
  app = await appTeste(1000, { whatsapp: cfg });
  admin = await entrar(app, 'presidente@loja.com');
  atendenteCookie = await entrar(app, 'robo@loja.com');
  const tokenGabrielly = (await tela(admin, 'POST', '/api/api-tokens', { usuarioId: gabriellyId, nome: 'teste' })).json().token as string;
  const api = (m: 'PATCH', url: string, p?: object) => app.inject({ method: m, url, headers: { 'x-forwarded-proto': 'https', authorization: `Bearer ${tokenGabrielly}` }, ...(p ? { payload: p } : {}) });

  // Modelo pronto de persiana liberado para o robô (Gabrielly completa pela API, Presidente libera pela tela).
  const p = await tela(admin, 'POST', '/api/catalogo/modelos-persiana', { nome: 'Rolô Solar manual (robô)', sku: 'PER-001', acionamento: 'MANUAL', ladoComando: 'ESQUERDO', possuiBando: false, extras: [] });
  modeloPersianaId = p.json().id;
  const pat = await api('PATCH', `/api/v1/modelos-robo/PERSIANA/${modeloPersianaId}`, { codigoRobo: 'ROLO-ROBO', larguraMinM: '0.5', larguraMaxM: '2.5', alturaMinM: '0.5', alturaMaxM: '2.5', areaMaxM2: '4' });
  expect(pat.statusCode, pat.body).toBe(200);
  const lib = await tela(admin, 'PATCH', `/api/modelos-robo/PERSIANA/${modeloPersianaId}/liberar`, { liberar: true });
  expect(lib.statusCode, lib.body).toBe(200);

  await pool.query(`INSERT INTO wa_config (loja_id, modo_proposta_robo) VALUES ($1, 'TESTE')`, [LOJA]);
  simularMeta();
});
afterEach(() => simularMeta());
afterAll(async () => { usarFetch(null); await app.close(); await pool.end(); });

describe('buscarModeloRobo / dentroDosLimitesRobo', () => {
  it('não acha código inexistente ou não liberado', async () => {
    expect(await buscarModeloRobo(app.db, LOJA, 'NAO-EXISTE')).toBeNull();
  });
  it('acha o modelo liberado pelo código (sem diferenciar maiúsculas)', async () => {
    const m = await buscarModeloRobo(app.db, LOJA, 'rolo-robo');
    expect(m).toMatchObject({ tipo: 'PERSIANA', id: modeloPersianaId, motorizavel: false });
  });
  it('fora dos limites de venda do robô recusa', async () => {
    const m = await buscarModeloRobo(app.db, LOJA, 'ROLO-ROBO');
    expect(dentroDosLimitesRobo(m!, 3.0, 1.0).ok).toBe(false);
    expect(dentroDosLimitesRobo(m!, 1.0, 1.0).ok).toBe(true);
  });
});

describe('incluirItemRobo: mesmo caminho da tela, sem cálculo pela IA', () => {
  it('código que não corresponde a modelo liberado é recusado', async () => {
    const orcId = await novoOrcamentoVazio();
    const u = (await usuarioDoRobo({ db: app.db, cfg, lojaId: LOJA }))!;
    const doc = await lerNoEscopo(app.db, u, orcId);
    const r = await incluirItemRobo(app.db, u, doc, 'CODIGO-INEXISTENTE', { ambiente: 'Sala', larguraM: 1, alturaM: 1 });
    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(/não corresponde/);
  });

  it('fora dos limites de venda do robô é recusado antes de montar o item', async () => {
    const orcId = await novoOrcamentoVazio();
    const u = (await usuarioDoRobo({ db: app.db, cfg, lojaId: LOJA }))!;
    const doc = await lerNoEscopo(app.db, u, orcId);
    const r = await incluirItemRobo(app.db, u, doc, 'ROLO-ROBO', { ambiente: 'Sala', larguraM: 3, alturaM: 1 });
    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(/máximo que o robô vende/);
  });

  it('inclui o item pelo modelo pronto (motor calcula, robô só manda código/medida)', async () => {
    const orcId = await novoOrcamentoVazio();
    const u = (await usuarioDoRobo({ db: app.db, cfg, lojaId: LOJA }))!;
    const doc = await lerNoEscopo(app.db, u, orcId);
    const r = await incluirItemRobo(app.db, u, doc, 'ROLO-ROBO', { ambiente: 'Sala', larguraM: 1.2, alturaM: 1.2 });
    expect(r.ok, r.motivo).toBe(true);
    expect(r.itemId).toBeTruthy();
    const dados = await conferirDados(app.db, orcId);
    expect(dados.ok, dados.motivo).toBe(true);
  });

  it('incluir de novo o mesmo ambiente (sem distinguir maiúscula) TROCA o item, não duplica', async () => {
    const orcId = await novoOrcamentoVazio();
    const u = (await usuarioDoRobo({ db: app.db, cfg, lojaId: LOJA }))!;
    const doc1 = await lerNoEscopo(app.db, u, orcId);
    const r1 = await incluirItemRobo(app.db, u, doc1, 'ROLO-ROBO', { ambiente: 'Sala', larguraM: 1.2, alturaM: 1.2 });
    expect(r1.ok, r1.motivo).toBe(true);

    const doc2 = await lerNoEscopo(app.db, u, orcId);
    const r2 = await incluirItemRobo(app.db, u, doc2, 'ROLO-ROBO', { ambiente: 'sala', larguraM: 1.5, alturaM: 1.5 });
    expect(r2.ok, r2.motivo).toBe(true);
    expect(r2.itemId).toBe(r1.itemId); // mesmo id: trocou, não duplicou

    const itens = await q('SELECT ambiente FROM orcamento_itens_compostos WHERE orcamento_id = $1', [orcId]);
    expect(itens).toHaveLength(1);
    const [acao] = await q(`SELECT acao FROM orcamento_auditoria WHERE orcamento_id = $1 ORDER BY criado_em DESC LIMIT 1`, [orcId]);
    expect(acao.acao).toBe('ITEM_EDITADO_ROBO');
  });
});

describe('ferramentasDaConversa: as novas ferramentas só aparecem com modelo liberado, e enviar só com a coleta completa', () => {
  it('sem catálogo, só as ferramentas de sempre', () => {
    const nomes = ferramentasDaConversa(false, '', false).map((f) => f.name);
    expect(nomes).toEqual(FERRAMENTAS.map((f) => f.name));
  });
  it('com catálogo mas sem item ainda, incluir e consultar entram, mas NUNCA confirmar_e_enviar_proposta (Gabriel, 19/12/2026)', () => {
    const nomes = ferramentasDaConversa(true, '# tabela', false).map((f) => f.name);
    expect(nomes).toEqual([...FERRAMENTAS.map((f) => f.name), 'mostrar_site', 'incluir_item_orcamento', 'consultar_proposta_enviada']);
  });
  it('com catálogo e coleta completa (pelo menos um item), as 3 novas entram', () => {
    const nomes = ferramentasDaConversa(true, '# tabela', true).map((f) => f.name);
    expect(nomes).toEqual([...FERRAMENTAS.map((f) => f.name), 'mostrar_site', 'incluir_item_orcamento', 'confirmar_e_enviar_proposta', 'consultar_proposta_enviada']);
  });
});

describe('tabelaCodigosRobo: bloco cacheado dos modelos liberados (claude.ts)', () => {
  it('lista o modelo liberado, com tipo e limites; some se ninguém estiver liberado', async () => {
    const txt = await tabelaCodigosRobo(app.db, LOJA);
    expect(txt).toContain('ROLO-ROBO');
    expect(txt).toContain('Persiana');
    expect(txt).toContain('0.5');
    await pool.query('UPDATE modelos_persiana SET liberado_robo = FALSE WHERE id = $1', [modeloPersianaId]);
    try {
      expect(await tabelaCodigosRobo(app.db, LOJA)).toBe('');
    } finally {
      await pool.query('UPDATE modelos_persiana SET liberado_robo = TRUE WHERE id = $1', [modeloPersianaId]);
    }
  });
});

describe('executarFerramenta: incluir_item_orcamento / confirmar_e_enviar_proposta / consultar_proposta_enviada (PR C)', () => {
  async function conversaComRascunho(): Promise<{ conversaId: string; orcamentoId: string; ctx: ContextoFerramentas }> {
    const conversaId = await novaConversaTeste();
    const orcamentoId = await novoOrcamentoVazio();
    await pool.query(`INSERT INTO wa_acoes_robo (loja_id, conversa_id, tipo, detalhe) VALUES ($1, $2, 'RASCUNHO_CRIADO', $3)`, [LOJA, conversaId, JSON.stringify({ orcamentoId })]);
    const ctx: ContextoFerramentas = { db: app.db, cfg, lojaId: LOJA, conversaId, telefone: '5541988010203', nomePerfil: 'Cliente Robô', clienteId: null, handoff: null, encerrar: null };
    return { conversaId, orcamentoId, ctx };
  }

  it('código fora da tabela não inclui nada (a IA nunca inventa código)', async () => {
    const { ctx } = await conversaComRascunho();
    const r = await executarFerramenta(ctx, 'incluir_item_orcamento', { codigo_robo: 'NAO-EXISTE', ambiente: 'Sala', largura_m: 1.2, altura_m: 1.2 }, 'v8');
    expect(r.erro).toBe(true);
    expect(JSON.parse(r.texto).instrucao).toMatch(/não corresponde/);
  });

  it('sem rascunho ainda, pede para criar antes', async () => {
    const conversaId = await novaConversaTeste();
    const ctx: ContextoFerramentas = { db: app.db, cfg, lojaId: LOJA, conversaId, telefone: '5541988010204', nomePerfil: 'Cliente Robô', clienteId: null, handoff: null, encerrar: null };
    const r = await executarFerramenta(ctx, 'incluir_item_orcamento', { codigo_robo: 'ROLO-ROBO', ambiente: 'Sala', largura_m: 1.2, altura_m: 1.2 }, 'v8');
    expect(r.erro).toBe(true);
    expect(JSON.parse(r.texto).codigo).toBe('RASCUNHO_AUSENTE');
  });

  it('inclui o item, confirma e envia a proposta pelo PDF; consultar depois nunca mostra preço nem total', async () => {
    const { orcamentoId, ctx } = await conversaComRascunho();
    const incl = await executarFerramenta(ctx, 'incluir_item_orcamento', { codigo_robo: 'ROLO-ROBO', ambiente: 'Sala', largura_m: 1.2, altura_m: 1.2 }, 'v8');
    expect(incl.erro, incl.texto).toBe(false);

    const env = await executarFerramenta(ctx, 'confirmar_e_enviar_proposta', {}, 'v8');
    expect(env.erro, env.texto).toBe(false);
    const envCorpo = JSON.parse(env.texto);
    expect(envCorpo.instrucao).not.toMatch(/R\$/);
    const [orc] = await q('SELECT status FROM orcamentos WHERE id = $1', [orcamentoId]);
    expect(orc.status).toBe('ENVIADO');

    const cons = await executarFerramenta(ctx, 'consultar_proposta_enviada', {}, 'v8');
    expect(cons.erro).toBe(false);
    const consCorpo = JSON.parse(cons.texto);
    expect(consCorpo.ok).toBe(true);
    expect(consCorpo.itens).toEqual([{ ambiente: 'Sala', tipo: 'PERSIANA' }]);
    expect(Object.keys(consCorpo.itens[0])).toEqual(['ambiente', 'tipo']); // nunca medida, área, preço ou total
    expect(JSON.stringify(consCorpo)).not.toMatch(/\d[.,]\d\d|R\$/); // nenhum valor numérico com casas decimais (medida/preço)
  });
});

describe('enviarPropostaRobo: 3 conferências, idempotência e retentativa', () => {
  async function orcamentoPronto(larguraM = 1.2, alturaM = 1.2) {
    const orcId = await novoOrcamentoVazio();
    const u = (await usuarioDoRobo({ db: app.db, cfg, lojaId: LOJA }))!;
    const doc = await lerNoEscopo(app.db, u, orcId);
    const r = await incluirItemRobo(app.db, u, doc, 'ROLO-ROBO', { ambiente: 'Sala', larguraM, alturaM });
    expect(r.ok, r.motivo).toBe(true);
    return { orcId, u };
  }

  it('fluxo completo: confere, congela e envia o PDF pela Meta; 2ª chamada é idempotente (não manda de novo)', async () => {
    const { orcId, u } = await orcamentoPronto();
    const conversaId = await novaConversaTeste();

    const r1 = await enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId });
    expect(r1.estado).toBe('ENVIADA');
    expect(enviosMedia).toBe(1);
    expect(enviosMensagem).toBe(1);

    const [prop] = await q('SELECT estado, mensagem_id AS "mensagemId" FROM wa_propostas_robo WHERE orcamento_id = $1', [orcId]);
    expect(prop.estado).toBe('ENVIADA');
    expect(prop.mensagemId).toBeTruthy();
    const [orc] = await q('SELECT status, congelado_em AS "congeladoEm" FROM orcamentos WHERE id = $1', [orcId]);
    expect(orc.status).toBe('ENVIADO');
    expect(orc.congeladoEm).toBeTruthy();

    // Idempotência: mesma versão, chamando de novo não manda outra mensagem pela Meta.
    const r2 = await enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId });
    expect(r2.estado).toBe('ENVIADA');
    expect(enviosMedia).toBe(1);
    expect(enviosMensagem).toBe(1);
  });

  it('margem fora do verde reprova sem chamar a Meta', async () => {
    const { orcId, u } = await orcamentoPronto();
    const conversaId = await novaConversaTeste();
    await pool.query("UPDATE orcamentos SET semaforo = 'VERMELHO' WHERE id = $1", [orcId]);

    const r = await enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId });
    expect(r.estado).toBe('REPROVADA');
    expect(r.motivo).toMatch(/[Mm]argem/);
    expect(enviosMedia).toBe(0);
    expect(enviosMensagem).toBe(0);
    const [conv] = await q('SELECT status FROM wa_conversas WHERE id = $1', [conversaId]);
    expect(conv.status).toBe('AGUARDANDO_GABRIEL');
  });

  it('modelo que deixou de estar liberado reprova na conferência de dados', async () => {
    const { orcId, u } = await orcamentoPronto();
    const conversaId = await novaConversaTeste();
    await pool.query("UPDATE modelos_persiana SET liberado_robo = FALSE WHERE id = $1", [modeloPersianaId]);
    try {
      const r = await enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId });
      expect(r.estado).toBe('REPROVADA');
      expect(enviosMensagem).toBe(0);
    } finally {
      await pool.query("UPDATE modelos_persiana SET liberado_robo = TRUE WHERE id = $1", [modeloPersianaId]);
    }
  });

  it('falha simulada ao gerar o PDF retém (não reprova) e avisa o Gabriel', async () => {
    const { orcId, u } = await orcamentoPronto();
    const conversaId = await novaConversaTeste();
    falhaPdf.orcamentoId = orcId;
    try {
      const r = await enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId });
      expect(r.estado).toBe('RETIDA');
      expect(r.motivo).toMatch(/Falha simulada/);
      expect(enviosMedia).toBe(0);
      // já congelou (a conferência de documento é a última etapa, depois de dados/dinheiro/congelamento)
      const [orc] = await q('SELECT status FROM orcamentos WHERE id = $1', [orcId]);
      expect(orc.status).toBe('ENVIADO');
      const [conv] = await q('SELECT status FROM wa_conversas WHERE id = $1', [conversaId]);
      expect(conv.status).toBe('AGUARDANDO_GABRIEL');
    } finally {
      falhaPdf.orcamentoId = null;
    }
  });

  it('falha simulada da Meta gera ERRO com retentativa crescente, e retomada depois resume sem refazer as conferências', async () => {
    const { orcId, u } = await orcamentoPronto();
    const conversaId = await novaConversaTeste();
    respostaMensagem = { status: 500, corpo: { error: { message: 'erro simulado da Meta' } } };

    const r1 = await enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId });
    expect(r1.estado).toBe('ERRO');
    let [prop] = await q('SELECT tentativas, proxima_tentativa_em AS "proximaTentativaEm" FROM wa_propostas_robo WHERE orcamento_id = $1', [orcId]);
    expect(prop.tentativas).toBe(1);
    expect(prop.proximaTentativaEm).toBeTruthy();
    const [orcDepoisErro] = await q('SELECT status, semaforo FROM orcamentos WHERE id = $1', [orcId]);
    expect(orcDepoisErro.status).toBe('ENVIADO'); // já tinha congelado antes de tentar enviar

    // Muda a margem para vermelho DEPOIS de congelado: a retomada não deve voltar a conferir dinheiro.
    await pool.query("UPDATE orcamentos SET semaforo = 'VERMELHO' WHERE id = $1", [orcId]);
    respostaMensagem = { status: 200, corpo: { messages: [{ id: `wamid.DOC${randomUUID()}` }] } };
    const r2 = await enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId });
    expect(r2.estado).toBe('ENVIADA');
    [prop] = await q('SELECT estado FROM wa_propostas_robo WHERE orcamento_id = $1', [orcId]);
    expect(prop.estado).toBe('ENVIADA');
  });

  it('fora da janela de 24h retém sem marcar falha de envio', async () => {
    const { orcId, u } = await orcamentoPronto();
    const conversaId = await novaConversaTeste({ janelaAberta: false });
    const r = await enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId });
    expect(r.estado).toBe('FORA_DA_JANELA');
    expect(enviosMedia).toBe(0);
    const [prop] = await q('SELECT estado FROM wa_propostas_robo WHERE orcamento_id = $1', [orcId]);
    expect(prop.estado).toBe('FORA_DA_JANELA');
  });

  it('conversa REAL bloqueia mesmo com o modo ligado (fase 1 só em número de teste)', async () => {
    const { orcId, u } = await orcamentoPronto();
    const [row] = await q('INSERT INTO wa_conversas (loja_id, telefone, numero_meta_id, ultima_msg_cliente_em) VALUES ($1, $2, $3, NOW()) RETURNING id', [LOJA, '5541900000000', 'NUMERO-REAL']);
    await expect(enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId: row.id, orcamentoId: orcId })).rejects.toThrow(/conversa real/);
  });

  it('modo DESLIGADO bloqueia', async () => {
    const { orcId, u } = await orcamentoPronto();
    const conversaId = await novaConversaTeste();
    await pool.query("UPDATE wa_config SET modo_proposta_robo = 'DESLIGADO' WHERE loja_id = $1", [LOJA]);
    try {
      await expect(enviarPropostaRobo(app.db, cfg, u, { lojaId: LOJA, conversaId, orcamentoId: orcId })).rejects.toThrow(/desligada/);
    } finally {
      await pool.query("UPDATE wa_config SET modo_proposta_robo = 'TESTE' WHERE loja_id = $1", [LOJA]);
    }
  });
});
