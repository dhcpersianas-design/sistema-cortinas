import { sql } from 'drizzle-orm';
import { d } from '@sistema/motor-calculo';
import type { Banco } from '../db/conexao.js';
import type { ConfigWhatsapp } from '../config.js';
import type { Exec } from '../financeiro/servico.js';
import { normalizarTelefone } from '../cadastros/validacao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { excluirClienteComHistorico, excluirOrcamento, vinculosDoCliente } from '../orcamentos/exclusao.js';
import { publicarAvisoSistema } from '../chat/avisos-sistema.js';
import { baixarMidiaMeta, enviarDocumentoMeta, enviarTextoMeta, ErroMeta } from './meta.js';

/**
 * Atendimento WhatsApp com IA, BASE (Gabriel, 18/12/2026, PR 1 de 4): recebe e envia pela API oficial da Meta, guarda tudo por empresa,
 * controla pausa geral/por conversa e o teto de gasto da IA. O robô (Claude) entra no PR 2: aqui só existem as peças que ele vai usar.
 *  - Tudo por empresa (loja_id). O webhook só atende o número da DHC (phone_number_id) e grava só na empresa configurada.
 *  - A Meta reenvia eventos: a mensagem é única por (empresa, wamid).
 *  - Janela de 24h: texto livre só até 24h depois da última mensagem do cliente; depois só template (PR 4).
 *  - Pausada = recebe e grava, mas o ROBÔ não responde. Gabriel responde pelo sistema: a conversa pausa sozinha por 12 h.
 *  - Teto: só a IA conta (Meta aparece separada). 80% avisa uma vez no mês; 100% liga a pausa geral e só volta com o teto aumentado.
 *  - O log (wa_acoes_robo) nunca guarda token nem o texto das mensagens.
 */
export class ErroWa extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Fora da janela de 24h: só mensagem modelo (template) aprovado pela Meta resolve (fora desta frente). Quem pega isso retém e avisa, sem marcar erro. */
export class ErroWaForaDaJanela extends ErroWa {}

async function linhas<T>(db: Exec, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}

export const LOJA_DHC = '00000000-0000-0000-0000-000000000001';
export const MODOS = ['TESTE', 'SOMBRA', 'AUTOMATICO'] as const;
export const HORAS_PAUSA_HUMANO = 12;
export const JANELA_HORAS = 24;

const MES_SQL = sql`to_char(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')`;

// ───────────────────────── configuração ─────────────────────────

export const MODOS_PROPOSTA = ['DESLIGADO', 'TESTE', 'SOMBRA', 'AUTOMATICO'] as const;

export interface ConfigPainel {
  modo: (typeof MODOS)[number]; pausaGeral: boolean; pausaMotivo: string | null; pausaEm: string | null;
  horaInicio: number; horaFim: number; tetoMensalBrl: string; cambioUsdBrl: string; modeloIa: string;
  precoEntradaUsd: string; precoSaidaUsd: string; precoCacheUsd: string; manualVersao: string | null;
  /** Robô monta orçamento e envia PDF sozinho (19/12/2026): fase 1 só roda em conversa de teste, qualquer que seja o modo aqui. */
  modoPropostaRobo: (typeof MODOS_PROPOSTA)[number];
}

export async function lerConfigPainel(db: Exec, lojaId: string): Promise<ConfigPainel> {
  // Empresa original (DHC): já nasce com os domínios do site cadastrados (links do robô, migração 0096). Outras empresas cadastram os seus.
  const dhc = lojaId === LOJA_DHC;
  await db.execute(sql`INSERT INTO wa_config (loja_id, links_dominio_oficial, links_dominio_teste)
    VALUES (${lojaId}, ${dhc ? 'dhcpersianas.com.br' : null}, ${dhc ? 'rascunho.dhcpersianas.com.br' : null}) ON CONFLICT (loja_id) DO NOTHING`);
  const [c] = await linhas<ConfigPainel>(db, sql`
    SELECT modo, pausa_geral AS "pausaGeral", pausa_motivo AS "pausaMotivo", pausa_em AS "pausaEm", hora_inicio AS "horaInicio", hora_fim AS "horaFim",
           teto_mensal_brl::text AS "tetoMensalBrl", cambio_usd_brl::text AS "cambioUsdBrl", modelo_ia AS "modeloIa",
           preco_entrada_usd::text AS "precoEntradaUsd", preco_saida_usd::text AS "precoSaidaUsd", preco_cache_usd::text AS "precoCacheUsd",
           manual_versao AS "manualVersao", modo_proposta_robo AS "modoPropostaRobo"
      FROM wa_config WHERE loja_id = ${lojaId}`);
  return c!;
}

export type AlteracaoConfig = Partial<{
  modo: (typeof MODOS)[number]; horaInicio: number; horaFim: number; tetoMensalBrl: string; cambioUsdBrl: string; modeloIa: string;
  precoEntradaUsd: string; precoSaidaUsd: string; precoCacheUsd: string; modoPropostaRobo: (typeof MODOS_PROPOSTA)[number];
}>;

export async function salvarConfigPainel(db: Banco, lojaId: string, usuarioId: string, a: AlteracaoConfig): Promise<ConfigPainel> {
  const atual = await lerConfigPainel(db, lojaId);
  const inicio = a.horaInicio ?? atual.horaInicio, fim = a.horaFim ?? atual.horaFim;
  if (inicio >= fim) throw new ErroWa('O horário de atendimento normal precisa começar antes de terminar.');
  const novoTeto = a.tetoMensalBrl ?? atual.tetoMensalBrl;
  const tetoMudou = d(novoTeto).cmp(d(atual.tetoMensalBrl)) !== 0;
  await db.execute(sql`UPDATE wa_config SET
      modo = ${a.modo ?? atual.modo}, hora_inicio = ${inicio}, hora_fim = ${fim}, teto_mensal_brl = ${novoTeto},
      cambio_usd_brl = ${a.cambioUsdBrl ?? atual.cambioUsdBrl}, modelo_ia = ${a.modeloIa ?? atual.modeloIa},
      preco_entrada_usd = ${a.precoEntradaUsd ?? atual.precoEntradaUsd}, preco_saida_usd = ${a.precoSaidaUsd ?? atual.precoSaidaUsd},
      preco_cache_usd = ${a.precoCacheUsd ?? atual.precoCacheUsd}, modo_proposta_robo = ${a.modoPropostaRobo ?? atual.modoPropostaRobo},
      -- mudou o teto: os avisos do mês são recalculados (80% e 100% valem de novo para o valor novo)
      alerta80_mes = CASE WHEN ${tetoMudou} THEN NULL ELSE alerta80_mes END,
      teto_estourado_mes = CASE WHEN ${tetoMudou} THEN NULL ELSE teto_estourado_mes END,
      atualizado_em = NOW(), atualizado_por = ${usuarioId}
    WHERE loja_id = ${lojaId}`);
  await registrarAcao(db, { lojaId, tipo: 'CONFIG_ALTERADA', usuarioId, detalhe: { ...a } });
  return lerConfigPainel(db, lojaId);
}

// ───────────────────────── ambiente da conversa ─────────────────────────

export type AmbienteConversa = 'TESTE' | 'REAL';

/**
 * Ambiente da conversa (Gabriel, 19/12/2026): TESTE só se o número que recebeu a mensagem (wa_conversas.numero_meta_id, gravado pelo webhook)
 * existe e está em WHATSAPP_NUMEROS_TESTE. Qualquer outra coisa (nulo, vazio, número desconhecido, lista vazia) = REAL.
 * Nada aqui olha o texto do cliente nem a resposta do modelo.
 */
export function ambienteDaConversa(numeroMetaId: string | null | undefined, cfg: Pick<ConfigWhatsapp, 'numerosTeste'>): AmbienteConversa {
  if (typeof numeroMetaId !== 'string' || !numeroMetaId) return 'REAL';
  return (cfg.numerosTeste ?? []).includes(numeroMetaId) ? 'TESTE' : 'REAL';
}

/** Lê o número gravado da conversa (da empresa) e devolve o ambiente. Conversa que não existe = REAL. */
export async function ambienteDaConversaId(db: Exec, cfg: Pick<ConfigWhatsapp, 'numerosTeste'>, lojaId: string, conversaId: string): Promise<AmbienteConversa> {
  const [c] = await linhas<{ numero: string | null }>(db, sql`SELECT numero_meta_id AS numero FROM wa_conversas WHERE id = ${conversaId} AND loja_id = ${lojaId}`);
  return ambienteDaConversa(c?.numero, cfg);
}

// ───────────────────────── log ─────────────────────────

export async function registrarAcao(
  db: Exec,
  a: { lojaId: string; tipo: string; conversaId?: string | null; clienteId?: string | null; usuarioId?: string | null; detalhe?: Record<string, unknown> },
): Promise<void> {
  await db.execute(sql`INSERT INTO wa_acoes_robo (loja_id, conversa_id, cliente_id, tipo, detalhe, usuario_id)
    VALUES (${a.lojaId}, ${a.conversaId ?? null}, ${a.clienteId ?? null}, ${a.tipo.slice(0, 40)}, ${JSON.stringify(a.detalhe ?? {})}::jsonb, ${a.usuarioId ?? null})`);
}

export type Acao = { id: string; tipo: string; detalhe: Record<string, unknown>; conversaId: string | null; clienteId: string | null; cliente: string | null; telefone: string | null; usuario: string | null; criadoEm: string };

export async function listarLog(db: Exec, lojaId: string, f: { conversaId?: string; clienteId?: string; antes?: string; limite?: number } = {}): Promise<Acao[]> {
  return linhas<Acao>(db, sql`
    SELECT a.id, a.tipo, a.detalhe, a.conversa_id AS "conversaId", a.cliente_id AS "clienteId", cl.nome_completo AS cliente, c.telefone,
           u.nome AS usuario, a.criado_em AS "criadoEm"
      FROM wa_acoes_robo a
      LEFT JOIN wa_conversas c ON c.id = a.conversa_id
      LEFT JOIN clientes cl ON cl.id = a.cliente_id
      LEFT JOIN usuarios u ON u.id = a.usuario_id
     WHERE a.loja_id = ${lojaId}
       ${f.conversaId ? sql`AND a.conversa_id = ${f.conversaId}` : sql``}
       ${f.clienteId ? sql`AND a.cliente_id = ${f.clienteId}` : sql``}
       ${f.antes ? sql`AND a.criado_em < ${f.antes}::timestamptz` : sql``}
     ORDER BY a.criado_em DESC, a.id LIMIT ${Math.min(f.limite ?? 100, 300)}`);
}

// ───────────────────────── pausa ─────────────────────────

export async function pausarGeral(db: Banco, lojaId: string, motivo: string, usuarioId: string | null): Promise<void> {
  await lerConfigPainel(db, lojaId);
  await db.execute(sql`UPDATE wa_config SET pausa_geral = TRUE, pausa_motivo = ${motivo.slice(0, 300)}, pausa_em = NOW() WHERE loja_id = ${lojaId}`);
  await registrarAcao(db, { lojaId, tipo: 'PAUSA_GERAL', usuarioId, detalhe: { motivo } });
}

export async function retomarGeral(db: Banco, lojaId: string, usuarioId: string): Promise<void> {
  const uso = await resumoUso(db, lojaId);
  if (uso.tetoEstourado) throw new ErroWa('O teto de gasto do mês foi atingido. Aumente o teto em Controles para liberar o robô.', 409);
  await lerConfigPainel(db, lojaId);
  await db.execute(sql`UPDATE wa_config SET pausa_geral = FALSE, pausa_motivo = NULL, pausa_em = NULL WHERE loja_id = ${lojaId}`);
  await registrarAcao(db, { lojaId, tipo: 'PAUSA_GERAL_DESLIGADA', usuarioId });
}

export async function pausarConversa(db: Banco, lojaId: string, conversaId: string, usuarioId: string | null, motivo: string, horas: number | null = null): Promise<void> {
  const r = await linhas<{ id: string; clienteId: string | null }>(db, sql`
    UPDATE wa_conversas SET status = 'PAUSADA', pausa_motivo = ${motivo.slice(0, 300)},
           pausada_ate = ${horas ? sql`NOW() + make_interval(hours => ${horas})` : sql`NULL`}
     WHERE id = ${conversaId} AND loja_id = ${lojaId} RETURNING id, cliente_id AS "clienteId"`);
  if (!r[0]) throw new ErroWa('Conversa não encontrada.', 404);
  await registrarAcao(db, { lojaId, conversaId, clienteId: r[0].clienteId, tipo: 'PAUSA_CONVERSA', usuarioId, detalhe: { motivo, horas } });
}

export async function retomarConversa(db: Banco, lojaId: string, conversaId: string, usuarioId: string): Promise<void> {
  const r = await linhas<{ clienteId: string | null }>(db, sql`
    UPDATE wa_conversas SET status = 'ROBO', pausa_motivo = NULL, pausada_ate = NULL
     WHERE id = ${conversaId} AND loja_id = ${lojaId} RETURNING cliente_id AS "clienteId"`);
  if (!r[0]) throw new ErroWa('Conversa não encontrada.', 404);
  await registrarAcao(db, { lojaId, conversaId, clienteId: r[0].clienteId, tipo: 'PAUSA_CONVERSA_DESLIGADA', usuarioId });
}

/**
 * Zera uma conversa para testar de novo, como se o número fosse um cliente novo chegando agora (Gabriel, 19/12/2026).
 * Só no modo TESTE. Apaga: mensagens, sugestões, ficha coletada, contagem de medida estranha, motivo de chamada,
 * vínculo com o cliente e o rascunho do robô (e o cliente, se foi o próprio robô que o criou e nada mais depende dele).
 * Fica: uma linha "CONVERSA_RESETADA" no log (sem vínculo com a conversa) e o gasto de IA/Meta.
 */
export async function resetarConversaTeste(db: Banco, lojaId: string, conversaId: string, u: UsuarioSessao): Promise<{ mensagensApagadas: number; rascunhosApagados: number; clienteApagado: boolean; clienteMantido: boolean }> {
  const cfg = await lerConfigPainel(db, lojaId);
  if (cfg.modo !== 'TESTE') throw new ErroWa('Só dá para resetar a conversa no modo Teste (número de teste).', 409);
  const [c] = await linhas<{ clienteId: string | null }>(db, sql`SELECT cliente_id AS "clienteId" FROM wa_conversas WHERE id = ${conversaId} AND loja_id = ${lojaId}`);
  if (!c) throw new ErroWa('Conversa não encontrada.', 404);

  // 1) Rascunho e cliente criados pelo robô nesta conversa.
  const rascunhos = (await linhas<{ id: string }>(db, sql`SELECT DISTINCT detalhe->>'orcamentoId' AS id FROM wa_acoes_robo WHERE conversa_id = ${conversaId} AND tipo = 'RASCUNHO_CRIADO' AND detalhe ? 'orcamentoId'`)).map((r) => r.id).filter(Boolean);
  const criados = new Set((await linhas<{ id: string }>(db, sql`SELECT DISTINCT cliente_id AS id FROM wa_acoes_robo WHERE conversa_id = ${conversaId} AND tipo = 'CLIENTE_CRIADO' AND cliente_id IS NOT NULL`)).map((r) => r.id));
  const gruposRobo = rascunhos.length
    ? (await linhas<{ g: string }>(db, sql`SELECT DISTINCT grupo_id AS g FROM orcamentos WHERE loja_id = ${lojaId} AND id IN (${sql.join(rascunhos.map((x) => sql`${x}::uuid`), sql`, `)})`)).map((r) => r.g)
    : [];

  let clienteApagado = false;
  let clienteMantido = false;
  let rascunhosApagados = 0;
  if (c.clienteId && criados.has(c.clienteId)) {
    // Cliente que o robô cadastrou: some junto, desde que só tenha o rascunho do robô (nada de pedido, medição, reunião, financeiro).
    const v = await vinculosDoCliente(db, c.clienteId);
    const grupos = (await linhas<{ g: string }>(db, sql`SELECT DISTINCT grupo_id AS g FROM orcamentos WHERE cliente_id = ${c.clienteId}`)).map((r) => r.g);
    const outros = grupos.filter((g) => !gruposRobo.includes(g)).length;
    if (!outros && !v.pedidos && !v.medicoes && !v.reunioes && !v.financeiro_aberto && !v.financeiro_pago && !v.combustivel) {
      rascunhosApagados = grupos.length;
      await excluirClienteComHistorico(db, u, c.clienteId);
      clienteApagado = true;
    } else clienteMantido = true;
  }
  if (!clienteApagado) {
    for (const id of rascunhos) {
      try { await excluirOrcamento(db, u, id, undefined, ''); rascunhosApagados += 1; } catch { /* já sumiu, tem itens ou virou outra coisa: fica */ }
    }
  }

  // 2) Memória do robô e da conversa.
  return db.transaction(async (tx) => {
    const apagadas = await linhas<{ id: string }>(tx, sql`DELETE FROM wa_mensagens WHERE conversa_id = ${conversaId} AND loja_id = ${lojaId} RETURNING id`);
    await tx.execute(sql`DELETE FROM wa_sugestoes WHERE conversa_id = ${conversaId}`);
    await tx.execute(sql`DELETE FROM wa_links_envios WHERE conversa_id = ${conversaId} AND loja_id = ${lojaId}`); // links enviados: a conversa recomeça limpa (0096)
    // Zera o contador de chamadas da conversa (limite por hora/dia), mas mantém o gasto no mês: o registro só perde o vínculo com a conversa.
    await tx.execute(sql`UPDATE wa_uso SET conversa_id = NULL WHERE conversa_id = ${conversaId} AND loja_id = ${lojaId}`);
    await tx.execute(sql`DELETE FROM wa_acoes_robo WHERE conversa_id = ${conversaId} AND loja_id = ${lojaId}`);
    await tx.execute(sql`UPDATE wa_conversas SET status = 'ROBO', pausa_motivo = NULL, pausada_ate = NULL, nao_lidas = 0, cliente_id = NULL,
      ultima_msg_cliente_em = NULL, ultima_msg_em = NULL, manual_versao = NULL WHERE id = ${conversaId} AND loja_id = ${lojaId}`);
    const r = { mensagensApagadas: apagadas.length, rascunhosApagados, clienteApagado, clienteMantido };
    await registrarAcao(tx, { lojaId, tipo: 'CONVERSA_RESETADA', usuarioId: u.id, detalhe: { conversaId, ...r } });
    return r;
  });
}

/** O robô (PR 2) só responde se este retorno for verdadeiro: pausa geral desligada, conversa em ROBO (ou pausa vencida). */
export async function roboPodeResponder(db: Exec, lojaId: string, conversaId: string): Promise<{ pode: boolean; motivo?: string }> {
  const cfg = await lerConfigPainel(db, lojaId);
  if (cfg.pausaGeral) return { pode: false, motivo: 'Pausa geral ligada.' };
  const [c] = await linhas<{ status: string; vencida: boolean }>(db, sql`
    SELECT status, (pausada_ate IS NOT NULL AND pausada_ate <= NOW()) AS vencida FROM wa_conversas WHERE id = ${conversaId} AND loja_id = ${lojaId}`);
  if (!c) return { pode: false, motivo: 'Conversa não encontrada.' };
  if (c.status === 'ROBO' || (c.status === 'PAUSADA' && c.vencida)) return { pode: true };
  return { pode: false, motivo: c.status === 'PAUSADA' ? 'Conversa pausada.' : 'Conversa com o Gabriel.' };
}

// ───────────────────────── uso e teto ─────────────────────────

export interface ResumoUso {
  mes: string; iaBrl: string; metaBrl: string; tetoBrl: string; percentual: number; alertaEm80: boolean; tetoEstourado: boolean;
  chamadasIa: number; conversasNoMes: number; custoPorConversaBrl: string | null;
}

export async function resumoUso(db: Exec, lojaId: string): Promise<ResumoUso> {
  const cfg = await lerConfigPainel(db, lojaId);
  const [u] = await linhas<{ mes: string; ia: string; meta: string; chamadas: string; conversas: string }>(db, sql`
    SELECT ${MES_SQL} AS mes,
           COALESCE(SUM(custo_brl) FILTER (WHERE tipo = 'IA'), 0)::text AS ia,
           COALESCE(SUM(custo_brl) FILTER (WHERE tipo = 'META'), 0)::text AS meta,
           COUNT(*) FILTER (WHERE tipo = 'IA')::text AS chamadas,
           COUNT(DISTINCT conversa_id) FILTER (WHERE tipo = 'IA')::text AS conversas
      FROM wa_uso WHERE loja_id = ${lojaId} AND mes = ${MES_SQL}`);
  const ia = d(u!.ia), teto = d(cfg.tetoMensalBrl);
  const pct = teto.gt(0) ? ia.div(teto).times(100).toNumber() : 0;
  const conversas = Number(u!.conversas);
  return {
    mes: u!.mes, iaBrl: ia.toFixed(2), metaBrl: d(u!.meta).toFixed(2), tetoBrl: teto.toFixed(2), percentual: Math.round(pct * 10) / 10,
    alertaEm80: pct >= 80, tetoEstourado: pct >= 100, chamadasIa: Number(u!.chamadas), conversasNoMes: conversas,
    custoPorConversaBrl: conversas > 0 ? ia.div(conversas).toFixed(2) : null,
  };
}

/**
 * Registra uma chamada da IA (o robô do PR 2 chama a cada resposta do Claude). Custo = tokens x tabela de preço da config x câmbio.
 * `tokensEntrada` = só o que NÃO veio do cache; `tokensCache` = lidos do cache (preço próprio). Depois confere o teto.
 */
export async function registrarUsoIA(
  db: Banco,
  a: { lojaId: string; conversaId?: string | null; mensagemId?: string | null; tokensEntrada: number; tokensSaida: number; tokensCache?: number; modelo?: string },
): Promise<{ custoBrl: string; resumo: ResumoUso }> {
  const cfg = await lerConfigPainel(db, a.lojaId);
  const cache = a.tokensCache ?? 0;
  const usd = d(a.tokensEntrada).times(cfg.precoEntradaUsd).plus(d(a.tokensSaida).times(cfg.precoSaidaUsd)).plus(d(cache).times(cfg.precoCacheUsd)).div(1_000_000);
  const custo = usd.times(cfg.cambioUsdBrl);
  await db.execute(sql`INSERT INTO wa_uso (loja_id, conversa_id, mensagem_id, tipo, modelo, tokens_entrada, tokens_saida, tokens_cache, custo_brl, mes)
    VALUES (${a.lojaId}, ${a.conversaId ?? null}, ${a.mensagemId ?? null}, 'IA', ${a.modelo ?? cfg.modeloIa}, ${a.tokensEntrada}, ${a.tokensSaida}, ${cache}, ${custo.toFixed(4)}, ${MES_SQL})`);
  return { custoBrl: custo.toFixed(4), resumo: await verificarTeto(db, a.lojaId) };
}

/** Custo da Meta (template fora da janela, PR 4). Aparece separado e não entra no teto da IA. */
export async function registrarUsoMeta(db: Banco, a: { lojaId: string; conversaId?: string | null; mensagemId?: string | null; custoBrl: string }): Promise<void> {
  await db.execute(sql`INSERT INTO wa_uso (loja_id, conversa_id, mensagem_id, tipo, custo_brl, mes)
    VALUES (${a.lojaId}, ${a.conversaId ?? null}, ${a.mensagemId ?? null}, 'META', ${a.custoBrl}, ${MES_SQL})`);
}

async function avisar(db: Banco, lojaId: string, texto: string) {
  try { await publicarAvisoSistema(db, { lojaId, setor: 'ATENDIMENTO_IA', texto }); } catch { /* o aviso nunca derruba o fluxo; o log do robô já guardou o fato */ }
}
const brl = (v: string) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** 80% avisa (uma vez por mês e por valor de teto); 100% liga a pausa geral e avisa. Os UPDATEs condicionais evitam aviso duplicado. */
export async function verificarTeto(db: Banco, lojaId: string): Promise<ResumoUso> {
  const r = await resumoUso(db, lojaId);
  if (r.tetoEstourado) {
    const f = await linhas<{ loja_id: string }>(db, sql`UPDATE wa_config SET teto_estourado_mes = ${r.mes}, alerta80_mes = ${r.mes},
        pausa_geral = TRUE, pausa_motivo = 'Teto de gasto da IA atingido', pausa_em = NOW()
      WHERE loja_id = ${lojaId} AND teto_estourado_mes IS DISTINCT FROM ${r.mes} RETURNING loja_id`);
    if (f[0]) {
      await registrarAcao(db, { lojaId, tipo: 'TETO_100', detalhe: { mes: r.mes, gastoBrl: r.iaBrl, tetoBrl: r.tetoBrl } });
      await avisar(db, lojaId, `O robô do WhatsApp foi PAUSADO: o gasto de IA do mês chegou a ${brl(r.iaBrl)} (teto ${brl(r.tetoBrl)}). Para liberar, aumente o teto em Atendimento IA > Controles.`);
    }
  } else if (r.alertaEm80) {
    const f = await linhas<{ loja_id: string }>(db, sql`UPDATE wa_config SET alerta80_mes = ${r.mes}
      WHERE loja_id = ${lojaId} AND alerta80_mes IS DISTINCT FROM ${r.mes} RETURNING loja_id`);
    if (f[0]) {
      await registrarAcao(db, { lojaId, tipo: 'TETO_80', detalhe: { mes: r.mes, gastoBrl: r.iaBrl, tetoBrl: r.tetoBrl } });
      await avisar(db, lojaId, `Atenção: o gasto de IA do WhatsApp chegou a ${r.percentual.toFixed(0)}% do teto do mês (${brl(r.iaBrl)} de ${brl(r.tetoBrl)}). Aos 100% o robô pausa sozinho.`);
    }
  }
  return resumoUso(db, lojaId);
}

// ───────────────────────── conversas ─────────────────────────

export type ConversaLista = {
  id: string; telefone: string; nomePerfil: string | null; clienteId: string | null; cliente: string | null; status: string; pausadaAte: string | null; pausaMotivo: string | null;
  naoLidas: number; ultimaMsgEm: string | null; ultimaMsgClienteEm: string | null; janelaAberta: boolean; previa: string | null; previaDirecao: string | null; semResposta: boolean;
};

const SELECT_CONVERSA = sql`
  SELECT c.id, c.telefone, c.nome_perfil AS "nomePerfil", c.cliente_id AS "clienteId", cl.nome_completo AS cliente,
         CASE WHEN c.status = 'PAUSADA' AND c.pausada_ate IS NOT NULL AND c.pausada_ate <= NOW() THEN 'ROBO' ELSE c.status END AS status,
         c.pausada_ate AS "pausadaAte", c.pausa_motivo AS "pausaMotivo", c.nao_lidas AS "naoLidas", c.ultima_msg_em AS "ultimaMsgEm",
         c.ultima_msg_cliente_em AS "ultimaMsgClienteEm",
         (c.ultima_msg_cliente_em IS NOT NULL AND c.ultima_msg_cliente_em > NOW() - make_interval(hours => ${JANELA_HORAS})) AS "janelaAberta",
         m.previa, m.direcao AS "previaDirecao",
         (m.direcao = 'ENTRADA') AS "semResposta"
    FROM wa_conversas c
    LEFT JOIN clientes cl ON cl.id = c.cliente_id
    LEFT JOIN LATERAL (SELECT COALESCE(left(texto, 90), '[' || tipo || ']') AS previa, direcao FROM wa_mensagens WHERE conversa_id = c.id ORDER BY criado_em DESC LIMIT 1) m ON TRUE`;

export async function listarConversas(db: Exec, lojaId: string, f: { status?: string; busca?: string } = {}): Promise<ConversaLista[]> {
  const busca = f.busca?.trim() ? `%${f.busca.trim().replace(/[%_\\]/g, '\\$&')}%` : null;
  const todas = await linhas<ConversaLista>(db, sql`${SELECT_CONVERSA}
    WHERE c.loja_id = ${lojaId} ${busca ? sql`AND (c.telefone LIKE ${busca} OR c.nome_perfil ILIKE ${busca} OR cl.nome_completo ILIKE ${busca})` : sql``}
    ORDER BY c.ultima_msg_em DESC NULLS LAST LIMIT 300`);
  return f.status ? todas.filter((c) => c.status === f.status) : todas;
}

export type MensagemWa = {
  id: string; direcao: 'ENTRADA' | 'SAIDA'; origem: string; tipo: string; texto: string | null; midiaTipo: string | null; midiaStatus: string | null; temMidia: boolean;
  statusEntrega: string; erro: string | null; usuario: string | null; criadoEm: string;
  /** Cartão do link do site (0.0.151): endereço enviado e a chave do modelo. Nulos nas demais mensagens. */
  linkUrl?: string | null; linkChave?: string | null;
};

export async function lerConversa(db: Exec, lojaId: string, id: string) {
  const [conversa] = await linhas<ConversaLista>(db, sql`${SELECT_CONVERSA} WHERE c.id = ${id} AND c.loja_id = ${lojaId}`);
  if (!conversa) return null;
  const mensagens = await linhas<MensagemWa>(db, sql`
    SELECT * FROM (
      SELECT m.id, m.direcao, m.origem, m.tipo, m.texto, m.midia_tipo AS "midiaTipo", m.midia_status AS "midiaStatus", (m.midia_dados IS NOT NULL) AS "temMidia",
             m.status_entrega AS "statusEntrega", m.erro, u.nome AS usuario, m.criado_em AS "criadoEm",
             m.link_url AS "linkUrl", m.link_chave AS "linkChave"
        FROM wa_mensagens m LEFT JOIN usuarios u ON u.id = m.usuario_id
       WHERE m.conversa_id = ${id} AND m.loja_id = ${lojaId} ORDER BY m.criado_em DESC, m.id LIMIT 300) t
    ORDER BY t."criadoEm", t.id`);
  const acoes = await listarLog(db, lojaId, { conversaId: id, limite: 100 });
  return { conversa, mensagens, acoes };
}

export async function marcarComoLida(db: Exec, lojaId: string, id: string): Promise<void> {
  await db.execute(sql`UPDATE wa_conversas SET nao_lidas = 0 WHERE id = ${id} AND loja_id = ${lojaId} AND nao_lidas <> 0`);
}

export async function lerMidia(db: Exec, lojaId: string, mensagemId: string): Promise<{ dados: Buffer; tipo: string } | null> {
  const [m] = await linhas<{ dados: Buffer; tipo: string }>(db, sql`
    SELECT midia_dados AS dados, midia_tipo AS tipo FROM wa_mensagens WHERE id = ${mensagemId} AND loja_id = ${lojaId} AND midia_dados IS NOT NULL`);
  return m ?? null;
}

// ───────────────────────── recebimento (webhook) ─────────────────────────

/** Acha o cliente do ERP pelo telefone do WhatsApp (formato do cadastro: +55DDDNÚMERO). Aceita o número antigo sem o 9. */
export async function acharClientePorTelefone(db: Exec, lojaId: string, waId: string): Promise<string | null> {
  const n = normalizarTelefone(waId);
  if (!n) return null;
  const candidatos = [n];
  if (n.length === 13 && n[6] !== '9') candidatos.push(`${n.slice(0, 5)}9${n.slice(5)}`); // cadastro sem o 9, WhatsApp manda sem o 9: tenta com o 9
  if (n.length === 14 && n[5] === '9') candidatos.push(`${n.slice(0, 5)}${n.slice(6)}`); // WhatsApp manda com o 9, cadastro é antigo sem o 9 (correção do Gabriel, 19/12)
  for (const t of candidatos) {
    const [c] = await linhas<{ id: string }>(db, sql`SELECT id FROM clientes WHERE loja_id = ${lojaId} AND telefone_whatsapp = ${t} LIMIT 1`);
    if (c) return c.id;
  }
  return null;
}

type MsgMeta = {
  id?: string; from?: string; timestamp?: string; type?: string;
  text?: { body?: string }; image?: { id?: string; mime_type?: string; caption?: string }; document?: { id?: string; mime_type?: string; caption?: string; filename?: string };
  audio?: { id?: string; mime_type?: string }; video?: { id?: string; mime_type?: string; caption?: string }; sticker?: { id?: string; mime_type?: string };
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
  button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }; reaction?: { emoji?: string };
};
type StatusMeta = { id?: string; status?: string; timestamp?: string; errors?: { title?: string; message?: string; code?: number }[]; pricing?: { billable?: boolean; category?: string } };
export type PayloadMeta = {
  object?: string;
  entry?: { changes?: { field?: string; value?: { metadata?: { phone_number_id?: string }; contacts?: { wa_id?: string; profile?: { name?: string } }[]; messages?: MsgMeta[]; statuses?: StatusMeta[] } }[] }[];
};

const TIPOS_MIDIA = ['image', 'document', 'audio', 'video', 'sticker'] as const;

function lerMensagem(m: MsgMeta): { tipo: string; texto: string | null; midiaId: string | null; midiaTipo: string | null } {
  const tipo = (m.type ?? 'unsupported').slice(0, 20);
  if (tipo === 'text') return { tipo, texto: (m.text?.body ?? '').slice(0, 4096), midiaId: null, midiaTipo: null };
  if ((TIPOS_MIDIA as readonly string[]).includes(tipo)) {
    const x = (m as Record<string, { id?: string; mime_type?: string; caption?: string } | undefined>)[tipo];
    return { tipo, texto: x?.caption?.slice(0, 1024) ?? null, midiaId: x?.id ?? null, midiaTipo: x?.mime_type ?? null };
  }
  if (tipo === 'location') return { tipo, texto: [m.location?.name, m.location?.address, m.location ? `${m.location.latitude}, ${m.location.longitude}` : null].filter(Boolean).join(' - ').slice(0, 500) || null, midiaId: null, midiaTipo: null };
  if (tipo === 'button') return { tipo, texto: m.button?.text?.slice(0, 200) ?? null, midiaId: null, midiaTipo: null };
  if (tipo === 'interactive') return { tipo, texto: (m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null)?.slice(0, 200) ?? null, midiaId: null, midiaTipo: null };
  if (tipo === 'reaction') return { tipo, texto: m.reaction?.emoji?.slice(0, 20) ?? null, midiaId: null, midiaTipo: null };
  return { tipo, texto: null, midiaId: null, midiaTipo: null };
}

export interface ResultadoWebhook { recebidas: number; duplicadas: number; ignoradas: number; statuses: number }

/**
 * Processa o corpo (já com a assinatura conferida). Só o número da empresa configurada; o resto é ignorado sem erro (a Meta não pode ficar reenviando).
 * Falha de banco SOBE como erro (500): a Meta reenvia e a deduplicação por wamid protege.
 */
export async function processarWebhook(db: Banco, cfg: ConfigWhatsapp, p: PayloadMeta): Promise<ResultadoWebhook> {
  const r: ResultadoWebhook = { recebidas: 0, duplicadas: 0, ignoradas: 0, statuses: 0 };
  if (p.object !== 'whatsapp_business_account') return r;
  const baixar: { mensagemId: string; midiaId: string }[] = [];
  for (const e of p.entry ?? []) for (const ch of e.changes ?? []) {
    if (ch.field !== 'messages' || !ch.value) continue;
    const v = ch.value;
    if (!cfg.phoneNumberId || v.metadata?.phone_number_id !== cfg.phoneNumberId) { r.ignoradas += (v.messages?.length ?? 0) + (v.statuses?.length ?? 0); continue; }
    const numeroMeta = (v.metadata?.phone_number_id ?? '').slice(0, 40) || null;
    const nomes = new Map((v.contacts ?? []).map((c) => [c.wa_id ?? '', c.profile?.name ?? null] as const));
    for (const m of v.messages ?? []) {
      const waId = (m.from ?? '').replace(/\D/g, '');
      if (!m.id || waId.length < 10 || waId.length > 20) { r.ignoradas++; continue; }
      const lida = lerMensagem(m);
      const quando = Number(m.timestamp) > 0 ? new Date(Number(m.timestamp) * 1000) : new Date();
      const res = await db.transaction(async (tx) => {
        const clienteId = await acharClientePorTelefone(tx, cfg.lojaId, waId);
        const [c] = await linhas<{ id: string; clienteId: string | null }>(tx, sql`
          INSERT INTO wa_conversas (loja_id, telefone, nome_perfil, cliente_id, numero_meta_id) VALUES (${cfg.lojaId}, ${waId}, ${nomes.get(waId)?.slice(0, 120) ?? null}, ${clienteId}, ${numeroMeta})
          ON CONFLICT (loja_id, telefone) DO UPDATE SET nome_perfil = COALESCE(EXCLUDED.nome_perfil, wa_conversas.nome_perfil),
                 cliente_id = COALESCE(wa_conversas.cliente_id, EXCLUDED.cliente_id),
                 numero_meta_id = EXCLUDED.numero_meta_id -- o número que recebeu ESTA mensagem decide o ambiente (teste ou real)
          RETURNING id, cliente_id AS "clienteId"`);
        const [ins] = await linhas<{ id: string }>(tx, sql`
          INSERT INTO wa_mensagens (loja_id, conversa_id, wamid, direcao, origem, tipo, texto, midia_id, midia_tipo, midia_status, status_entrega, momento_meta)
          VALUES (${cfg.lojaId}, ${c!.id}, ${(m.id as string).slice(0, 200)}, 'ENTRADA', 'CLIENTE', ${lida.tipo}, ${lida.texto}, ${lida.midiaId}, ${lida.midiaTipo?.slice(0, 80) ?? null},
                  ${lida.midiaId ? 'PENDENTE' : null}, 'RECEBIDA', ${quando.toISOString()})
          ON CONFLICT (loja_id, wamid) WHERE wamid IS NOT NULL DO NOTHING RETURNING id`);
        if (!ins) return { duplicada: true as const };
        await tx.execute(sql`UPDATE wa_conversas SET ultima_msg_cliente_em = GREATEST(COALESCE(ultima_msg_cliente_em, ${quando.toISOString()}::timestamptz), ${quando.toISOString()}::timestamptz),
            ultima_msg_em = NOW(), nao_lidas = nao_lidas + 1 WHERE id = ${c!.id}`);
        await registrarAcao(tx, { lojaId: cfg.lojaId, conversaId: c!.id, clienteId: c!.clienteId, tipo: 'MSG_RECEBIDA', detalhe: { tipo: lida.tipo } });
        return { duplicada: false as const, mensagemId: ins.id };
      });
      if (res.duplicada) { r.duplicadas++; continue; }
      r.recebidas++;
      if (lida.midiaId) baixar.push({ mensagemId: res.mensagemId, midiaId: lida.midiaId });
    }
    for (const s of v.statuses ?? []) {
      if (!s.id || !s.status) continue;
      r.statuses++;
      await aplicarStatus(db, cfg.lojaId, s);
    }
  }
  // Depois de responder 200 à Meta: baixa as mídias (foto/áudio/PDF) sem atrasar o webhook. Falha vira status FALHOU, nunca erro.
  if (baixar.length) setImmediate(() => { void Promise.all(baixar.map((b) => baixarEGuardar(db, cfg, b.mensagemId, b.midiaId))); });
  return r;
}

const TIPOS_MIDIA_OK = /^(image\/(jpeg|png|webp|gif)|audio\/(ogg|mpeg|mp4|aac|amr)|video\/mp4|application\/pdf)$/;

export async function baixarEGuardar(db: Banco, cfg: ConfigWhatsapp, mensagemId: string, midiaId: string): Promise<void> {
  try {
    const x = await baixarMidiaMeta(cfg, midiaId);
    if (!x || !TIPOS_MIDIA_OK.test(x.tipo)) {
      await db.execute(sql`UPDATE wa_mensagens SET midia_status = 'IGNORADA' WHERE id = ${mensagemId}`);
      return;
    }
    await db.execute(sql`UPDATE wa_mensagens SET midia_dados = ${x.dados}, midia_tipo = ${x.tipo}, midia_status = 'BAIXADA' WHERE id = ${mensagemId}`);
  } catch (e) {
    try {
      await db.execute(sql`UPDATE wa_mensagens SET midia_status = 'FALHOU', erro = ${(e instanceof ErroMeta ? e.message : 'Falha ao baixar a mídia.').slice(0, 300)} WHERE id = ${mensagemId}`);
    } catch { /* banco indisponível: o próximo evento da Meta não repete a mídia, mas a mensagem já está guardada */ }
  }
}

async function aplicarStatus(db: Banco, lojaId: string, s: StatusMeta) {
  const novo = ({ sent: 'ENVIADA', delivered: 'ENTREGUE', read: 'LIDA', failed: 'FALHOU' } as Record<string, string>)[s.status!];
  if (!novo) return;
  const erro = s.status === 'failed' ? (s.errors?.[0] ? `${s.errors[0].title ?? s.errors[0].message ?? 'Falha'}${s.errors[0].code ? ` (código ${s.errors[0].code})` : ''}`.slice(0, 300) : 'Falha informada pela Meta') : null;
  const ordem = sql`ARRAY['RECEBIDA','ENVIANDO','ENVIADA','ENTREGUE','LIDA']`;
  const [m] = await linhas<{ id: string; conversaId: string }>(db, sql`
    UPDATE wa_mensagens SET status_entrega = ${novo}, erro = COALESCE(${erro}, erro)
     WHERE loja_id = ${lojaId} AND wamid = ${s.id} AND direcao = 'SAIDA'
       AND ${novo === 'FALHOU'
        ? sql`status_entrega IN ('ENVIANDO', 'ENVIADA')`
        : sql`status_entrega <> 'FALHOU' AND array_position(${ordem}, status_entrega) < array_position(${ordem}, ${novo})`}
    RETURNING id, conversa_id AS "conversaId"`);
  if (m && novo === 'FALHOU') await registrarAcao(db, { lojaId, conversaId: m.conversaId, tipo: 'ENVIO_FALHOU', detalhe: { motivo: erro } });
  // Cobrança informada pela Meta: só registra no log (o valor em R$ vem da tabela da Meta, conferida na fatura).
  if (m && s.pricing?.billable) await registrarAcao(db, { lojaId, conversaId: m.conversaId, tipo: 'META_COBRANCA', detalhe: { categoria: s.pricing.category ?? null } });
}

// ───────────────────────── envio ─────────────────────────

export const CAMPOS_TEXTO_MAX = 4096;

/**
 * Envia texto livre. `origem` HUMANO = Gabriel pelo painel (vale mesmo com o robô pausado; pausa a conversa por 12 h).
 * ROBO = o robô do PR 2: só sai com pausa geral desligada e conversa liberada. As travas de CONTEÚDO do robô (filtro de saída) ficam no PR 2.
 * Fora da janela de 24h NÃO envia (template só no PR 4, com aprovação).
 */
export async function enviarTexto(
  db: Banco, cfg: ConfigWhatsapp,
  a: { lojaId: string; conversaId: string; texto: string; origem: 'HUMANO' | 'ROBO' | 'SISTEMA'; usuarioId?: string | null },
): Promise<MensagemWa> {
  const texto = a.texto.trim();
  if (!texto) throw new ErroWa('Escreva a mensagem.');
  if (texto.length > CAMPOS_TEXTO_MAX) throw new ErroWa(`A mensagem passa de ${CAMPOS_TEXTO_MAX} caracteres.`);
  if (!cfg.token || !cfg.phoneNumberId) throw new ErroWa('O WhatsApp ainda não foi configurado no servidor (variáveis do Easypanel).', 503);
  const [c] = await linhas<{ telefone: string; clienteId: string | null; janela: boolean }>(db, sql`
    SELECT telefone, cliente_id AS "clienteId",
           (ultima_msg_cliente_em IS NOT NULL AND ultima_msg_cliente_em > NOW() - make_interval(hours => ${JANELA_HORAS})) AS janela
      FROM wa_conversas WHERE id = ${a.conversaId} AND loja_id = ${a.lojaId}`);
  if (!c) throw new ErroWa('Conversa não encontrada.', 404);
  if (a.origem !== 'HUMANO') {
    const p = await roboPodeResponder(db, a.lojaId, a.conversaId);
    if (!p.pode) throw new ErroWa(`O robô não pode responder agora: ${p.motivo}`, 409);
  }
  if (!c.janela) throw new ErroWa('Passaram mais de 24 horas desde a última mensagem do cliente: a Meta só permite mensagem modelo (template) agora. Esse envio chega em uma próxima etapa.', 409);

  const [reg] = await linhas<{ id: string }>(db, sql`
    INSERT INTO wa_mensagens (loja_id, conversa_id, direcao, origem, tipo, texto, status_entrega, usuario_id)
    VALUES (${a.lojaId}, ${a.conversaId}, 'SAIDA', ${a.origem}, 'text', ${texto}, 'ENVIANDO', ${a.usuarioId ?? null}) RETURNING id`);
  try {
    const wamid = await enviarTextoMeta(cfg, c.telefone, texto);
    await db.execute(sql`UPDATE wa_mensagens SET wamid = ${wamid}, status_entrega = CASE WHEN status_entrega = 'ENVIANDO' THEN 'ENVIADA' ELSE status_entrega END WHERE id = ${reg!.id}`);
  } catch (e) {
    const msg = e instanceof ErroMeta ? e.message : 'Falha no envio.';
    await db.execute(sql`UPDATE wa_mensagens SET status_entrega = 'FALHOU', erro = ${msg.slice(0, 300)} WHERE id = ${reg!.id}`);
    await registrarAcao(db, { lojaId: a.lojaId, conversaId: a.conversaId, clienteId: c.clienteId, tipo: 'ENVIO_FALHOU', usuarioId: a.usuarioId, detalhe: { motivo: msg } });
    throw new ErroWa(msg, e instanceof ErroMeta ? e.status : 502);
  }
  await db.execute(sql`UPDATE wa_conversas SET ultima_msg_em = NOW(), nao_lidas = 0 WHERE id = ${a.conversaId}`);
  await registrarAcao(db, { lojaId: a.lojaId, conversaId: a.conversaId, clienteId: c.clienteId, tipo: 'MSG_ENVIADA', usuarioId: a.usuarioId, detalhe: { origem: a.origem } });
  if (a.origem === 'HUMANO') await pausarConversa(db, a.lojaId, a.conversaId, a.usuarioId ?? null, 'O Gabriel respondeu pelo sistema', HORAS_PAUSA_HUMANO);
  const completa = await lerConversa(db, a.lojaId, a.conversaId);
  return completa!.mensagens.find((m) => m.id === reg!.id)!;
}

/** A conversa ainda está na janela de 24h (texto livre e documento valem; fora dela só mensagem modelo). */
export async function janelaAberta(db: Exec, lojaId: string, conversaId: string): Promise<boolean> {
  const [c] = await linhas<{ janela: boolean }>(db, sql`
    SELECT (ultima_msg_cliente_em IS NOT NULL AND ultima_msg_cliente_em > NOW() - make_interval(hours => ${JANELA_HORAS})) AS janela
      FROM wa_conversas WHERE id = ${conversaId} AND loja_id = ${lojaId}`);
  return Boolean(c?.janela);
}

/**
 * Envia um DOCUMENTO (PDF). `origem` ROBO = robô monta orçamento sozinho (19/12/2026): a trava de CONTEÚDO
 * é a conferência de 3 passos de quem chama (dados, dinheiro, documento), não este envio. Fora da janela
 * de 24h lança ErroWaForaDaJanela (retém e avisa, sem marcar FALHOU nem gastar uma tentativa de envio).
 */
export async function enviarDocumento(
  db: Banco, cfg: ConfigWhatsapp,
  a: { lojaId: string; conversaId: string; origem: 'ROBO' | 'HUMANO'; usuarioId?: string | null; pdf: Buffer; nomeArquivo: string; legenda?: string },
): Promise<MensagemWa> {
  if (!cfg.token || !cfg.phoneNumberId) throw new ErroWa('O WhatsApp ainda não foi configurado no servidor (variáveis do Easypanel).', 503);
  const [c] = await linhas<{ telefone: string; clienteId: string | null }>(db, sql`
    SELECT telefone, cliente_id AS "clienteId" FROM wa_conversas WHERE id = ${a.conversaId} AND loja_id = ${a.lojaId}`);
  if (!c) throw new ErroWa('Conversa não encontrada.', 404);
  if (!(await janelaAberta(db, a.lojaId, a.conversaId))) {
    throw new ErroWaForaDaJanela('Passaram mais de 24 horas desde a última mensagem do cliente: a Meta só permite mensagem modelo (template) agora.');
  }
  const [reg] = await linhas<{ id: string }>(db, sql`
    INSERT INTO wa_mensagens (loja_id, conversa_id, direcao, origem, tipo, texto, status_entrega, usuario_id)
    VALUES (${a.lojaId}, ${a.conversaId}, 'SAIDA', ${a.origem}, 'document', ${a.legenda ?? null}, 'ENVIANDO', ${a.usuarioId ?? null}) RETURNING id`);
  try {
    const wamid = await enviarDocumentoMeta(cfg, c.telefone, a.pdf, a.nomeArquivo, a.legenda);
    await db.execute(sql`UPDATE wa_mensagens SET wamid = ${wamid}, status_entrega = CASE WHEN status_entrega = 'ENVIANDO' THEN 'ENVIADA' ELSE status_entrega END WHERE id = ${reg!.id}`);
  } catch (e) {
    const msg = e instanceof ErroMeta ? e.message : 'Falha no envio.';
    await db.execute(sql`UPDATE wa_mensagens SET status_entrega = 'FALHOU', erro = ${msg.slice(0, 300)} WHERE id = ${reg!.id}`);
    await registrarAcao(db, { lojaId: a.lojaId, conversaId: a.conversaId, clienteId: c.clienteId, tipo: 'ENVIO_FALHOU', usuarioId: a.usuarioId, detalhe: { motivo: msg } });
    throw new ErroWa(msg, e instanceof ErroMeta ? e.status : 502);
  }
  await db.execute(sql`UPDATE wa_conversas SET ultima_msg_em = NOW(), nao_lidas = 0 WHERE id = ${a.conversaId}`);
  await registrarAcao(db, { lojaId: a.lojaId, conversaId: a.conversaId, clienteId: c.clienteId, tipo: 'MSG_ENVIADA', usuarioId: a.usuarioId, detalhe: { origem: a.origem, tipo: 'document' } });
  const completa = await lerConversa(db, a.lojaId, a.conversaId);
  return completa!.mensagens.find((m) => m.id === reg!.id)!;
}
