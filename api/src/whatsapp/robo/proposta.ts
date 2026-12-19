import { sql } from 'drizzle-orm';
import type { Banco } from '../../db/conexao.js';
import type { ConfigWhatsapp } from '../../config.js';
import type { UsuarioSessao } from '../../auth/sessao.js';
import { congelarParaRobo, ErroOrcamento, lerCabecalho, situacaoLiberacao } from '../../orcamentos/servico.js';
import { montarProposta } from '../../orcamentos/proposta.js';
import { gerarPdfDaLoja } from '../../orcamentos/config-pdf.js';
import { nomeArquivoSeguro, nomeDoPdf } from '../../orcamentos/nome-arquivo.js';
import { contexto, gravarItens, itensDoDocumento, novoId, type Documento } from '../../integracao/servico.js';
import { argsAdicionar, montarItem, validar } from '../../integracao/itens.js';
import { ambienteDaConversaId, enviarDocumento, ErroWa, ErroWaForaDaJanela, lerConfigPainel, registrarAcao } from '../servico.js';
import { aplicarHandoff } from './robo.js';
import { usuarioDoRobo } from './ferramentas.js';

/**
 * Robô monta orçamento e envia PDF sozinho, fase 1, PR B (Gabriel, 19/12/2026): um item por vão a partir
 * de um modelo liberado para o robô, 3 conferências automáticas (dados, dinheiro, documento), congela a
 * versão e envia o PDF pela Meta. Regra de ouro: nada aqui escreve preço, medida calculada nem total — a
 * IA só manda código/medida/cor/acionamento; quem calcula é sempre o motor, pelo MESMO caminho da tela
 * (montarItem + salvarDocumento/congelarParaRobo). Idempotente por (orçamento, versão): uma linha em
 * wa_propostas_robo por tentativa; nunca marca ENVIADA sem o id da mensagem (e sem id de verdade da Meta,
 * que enviarDocumento garante). Fase 1: só roda em conversa de TESTE, mesmo com o modo ligado.
 */

async function linhas<T>(db: Banco, q: ReturnType<typeof sql>): Promise<T[]> { return (await db.execute(q)).rows as T[]; }

export interface ResultadoConferencia { ok: boolean; motivo?: string; detalhes?: Record<string, unknown> }

// ------------------------------------------------------------- modelo por código do robô

export type TipoModeloRobo = 'CORTINA' | 'PERSIANA';
export interface ModeloRoboAchado {
  tipo: TipoModeloRobo; id: string; nome: string; codigoRobo: string;
  largMinM: string | null; largMaxM: string | null; altMinM: string | null; altMaxM: string | null;
  areaMaxM2: string | null; motorizavel: boolean;
}

/** Modelo pronto liberado para o robô por código (cortina ou persiana; nulo se não achar ou não estiver liberado). */
export async function buscarModeloRobo(db: Banco, lojaId: string, codigoRobo: string): Promise<ModeloRoboAchado | null> {
  const codigo = codigoRobo.trim().toUpperCase();
  if (!codigo) return null;
  const [cortina] = await linhas<ModeloRoboAchado>(db, sql`
    SELECT 'CORTINA'::text AS tipo, id, nome, codigo_robo AS "codigoRobo",
           larg_min_robo_m AS "largMinM", larg_max_robo_m AS "largMaxM", alt_min_robo_m AS "altMinM", alt_max_robo_m AS "altMaxM",
           NULL::numeric AS "areaMaxM2", FALSE AS motorizavel
      FROM modelos_cortina WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' AND liberado_robo AND UPPER(codigo_robo) = ${codigo}`);
  if (cortina) return cortina;
  const [persiana] = await linhas<ModeloRoboAchado>(db, sql`
    SELECT 'PERSIANA'::text AS tipo, id, nome, codigo_robo AS "codigoRobo",
           larg_min_robo_m AS "largMinM", larg_max_robo_m AS "largMaxM", alt_min_robo_m AS "altMinM", alt_max_robo_m AS "altMaxM",
           area_max_robo_m2 AS "areaMaxM2", motorizavel
      FROM modelos_persiana WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' AND liberado_robo AND UPPER(codigo_robo) = ${codigo}`);
  return persiana ?? null;
}

/**
 * Tabela dos modelos liberados para o robô (Gabriel, 19/12/2026, PR C): vai no prompt como bloco cacheado
 * à parte (claude.ts), separado do manual, porque muda quando o Presidente libera/retira um modelo. Vazia
 * (nenhum modelo liberado) significa que o robô ainda não monta orçamento sozinho nesta empresa.
 */
export async function tabelaCodigosRobo(db: Banco, lojaId: string): Promise<string> {
  const linhasTabela = await linhas<{ tipo: TipoModeloRobo; codigoRobo: string; nome: string; largMinM: string | null; largMaxM: string | null; altMinM: string | null; altMaxM: string | null; areaMaxM2: string | null; motorizavel: boolean }>(db, sql`
    SELECT 'CORTINA'::text AS tipo, codigo_robo AS "codigoRobo", nome, larg_min_robo_m AS "largMinM", larg_max_robo_m AS "largMaxM",
           alt_min_robo_m AS "altMinM", alt_max_robo_m AS "altMaxM", NULL::numeric AS "areaMaxM2", FALSE AS motorizavel
      FROM modelos_cortina WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' AND liberado_robo
    UNION ALL
    SELECT 'PERSIANA'::text AS tipo, codigo_robo AS "codigoRobo", nome, larg_min_robo_m AS "largMinM", larg_max_robo_m AS "largMaxM",
           alt_min_robo_m AS "altMinM", alt_max_robo_m AS "altMaxM", area_max_robo_m2 AS "areaMaxM2", motorizavel
      FROM modelos_persiana WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' AND liberado_robo
    ORDER BY 1, 2`);
  if (!linhasTabela.length) return '';
  const limite = (m: typeof linhasTabela[number]) => {
    const partes: string[] = [];
    if (m.largMinM != null || m.largMaxM != null) partes.push(`larg. ${m.largMinM ?? '0'}–${m.largMaxM ?? '∞'} m`);
    if (m.altMinM != null || m.altMaxM != null) partes.push(`alt. ${m.altMinM ?? '0'}–${m.altMaxM ?? '∞'} m`);
    if (m.areaMaxM2 != null) partes.push(`área até ${m.areaMaxM2} m²`);
    if (m.motorizavel) partes.push('motorizável');
    return partes.join(', ') || 'sem limite cadastrado';
  };
  const linhasTxt = linhasTabela.map((m) => `| ${m.codigoRobo} | ${m.tipo === 'CORTINA' ? 'Cortina' : 'Persiana'} | ${m.nome} | ${limite(m)} |`);
  return [
    '# Modelos prontos liberados para o robô montar sozinho',
    'Use incluir_item_orcamento SOMENTE com um código desta tabela. Fora dela, ou fora dos limites de largura/altura/área aqui descritos, não monte: continue a coleta normalmente e, se insistir, chame internamente (FORA_DO_MANUAL).',
    '| Código | Tipo | Modelo | Limites de venda pelo robô |',
    '| --- | --- | --- | --- |',
    ...linhasTxt,
  ].join('\n');
}

/** Dentro dos limites de VENDA do robô (mais apertados que o máximo do produto no catálogo): fora disso, chama o Gabriel. */
export function dentroDosLimitesRobo(m: ModeloRoboAchado, larguraM: number, alturaM: number): ResultadoConferencia {
  const n = (v: string | null) => (v == null ? null : Number(v));
  const largMin = n(m.largMinM), largMax = n(m.largMaxM), altMin = n(m.altMinM), altMax = n(m.altMaxM), areaMax = n(m.areaMaxM2);
  if (largMin != null && larguraM < largMin) return { ok: false, motivo: `Largura ${larguraM} m é menor que o mínimo que o robô vende (${largMin} m) no modelo ${m.nome}.` };
  if (largMax != null && larguraM > largMax) return { ok: false, motivo: `Largura ${larguraM} m passa do máximo que o robô vende (${largMax} m) no modelo ${m.nome}.` };
  if (altMin != null && alturaM < altMin) return { ok: false, motivo: `Altura ${alturaM} m é menor que o mínimo que o robô vende (${altMin} m) no modelo ${m.nome}.` };
  if (altMax != null && alturaM > altMax) return { ok: false, motivo: `Altura ${alturaM} m passa do máximo que o robô vende (${altMax} m) no modelo ${m.nome}.` };
  if (areaMax != null && larguraM * alturaM > areaMax) return { ok: false, motivo: `Área ${(larguraM * alturaM).toFixed(2)} m² passa do máximo que o robô vende (${areaMax} m²) no modelo ${m.nome}.` };
  return { ok: true };
}

// ------------------------------------------------------------- montagem (um item por vão)

export interface EntradaItemRobo {
  ambiente: string; larguraM: number; alturaM: number; cor?: string;
  acionamento?: 'MANUAL' | 'MOTORIZADO';
  /** Só persiana (Gabriel, 19/12/2026): vão exato (dentro/fora) ou peça final/não sabe (usa a medida como veio, sem folga). */
  tipoMedida?: 'MEDIDA_FINAL' | 'VAO_BRUTO_DENTRO' | 'VAO_BRUTO_FORA';
  ladoComando?: 'DIREITO' | 'ESQUERDO';
}

/**
 * Inclui UM item no rascunho a partir de um código do robô (um vão/ambiente). Mesmo caminho da tela e
 * da API da Gabrielly (montarItem + gravarItens/salvarDocumento): o robô nunca calcula nada sozinho.
 */
export async function incluirItemRobo(db: Banco, u: UsuarioSessao, doc: Documento, codigoRobo: string, e: EntradaItemRobo): Promise<ResultadoConferencia & { itemId?: string }> {
  const modelo = await buscarModeloRobo(db, doc.c.lojaId, codigoRobo);
  if (!modelo) return { ok: false, motivo: `Código "${codigoRobo}" não corresponde a um modelo liberado para o robô.` };
  const limite = dentroDosLimitesRobo(modelo, e.larguraM, e.alturaM);
  if (!limite.ok) return limite;
  const { ctx, produtos } = await contexto(db, doc.c.lojaId);
  const itensAtuais = itensDoDocumento(doc);
  const existente = itensAtuais.find((i) => i.ambiente.trim().toLowerCase() === e.ambiente.trim().toLowerCase());
  const itemId = existente?.id ?? novoId();
  const bruto = {
    tipo_item: modelo.tipo.toLowerCase(), ambiente: e.ambiente, modelo_id: modelo.id, largura_m: e.larguraM, altura_m: e.alturaM,
    cor: e.cor, acionamento: e.acionamento?.toLowerCase(),
    ...(modelo.tipo === 'PERSIANA' ? {
      dados_persiana: {
        tipo_medida: e.tipoMedida === 'VAO_BRUTO_DENTRO' ? 'vao bruto dentro' : e.tipoMedida === 'VAO_BRUTO_FORA' ? 'vao bruto fora' : 'medida final',
        lado_comando: e.ladoComando?.toLowerCase(),
      },
    } : {}),
  };
  try {
    const pedido = validar(argsAdicionar, bruto);
    const item = await montarItem(ctx, itemId, pedido, existente);
    const itens = existente ? itensAtuais.map((i) => (i.id === itemId ? item : i)) : [...itensAtuais, item];
    await gravarItens(db, u, doc, itens, produtos, {
      acao: existente ? 'ITEM_EDITADO_ROBO' : 'ITEM_INCLUIDO_ROBO',
      descricao: existente
        ? `${e.ambiente}: item trocado pelo robô (modelo ${modelo.nome}, código ${modelo.codigoRobo}).`
        : `${e.ambiente}: item incluído pelo robô (modelo ${modelo.nome}, código ${modelo.codigoRobo}).`,
      detalhes: { codigoRobo, itemId, editado: !!existente },
    });
    return { ok: true, itemId };
  } catch (err) {
    return { ok: false, motivo: err instanceof Error ? err.message : 'Falha ao montar o item.' };
  }
}

// ------------------------------------------------------------- as 3 conferências

/** 1ª conferência: dados. Reconfere (não repete a validação de montagem) se cada item ainda vem de um modelo liberado, e o nome do cliente. */
export async function conferirDados(db: Banco, orcamentoId: string): Promise<ResultadoConferencia> {
  const c = await lerCabecalho(db, orcamentoId);
  if (!c) return { ok: false, motivo: 'Orçamento não encontrado.' };
  const itens = await linhas<{ ambiente: string; tipo: string; modeloId: string | null }>(db, sql`
    SELECT ambiente, tipo_item::text AS tipo, entrada_calculo->'modelo'->>'id' AS "modeloId"
      FROM orcamento_itens_compostos WHERE orcamento_id = ${orcamentoId} ORDER BY ordem`);
  if (!itens.length) return { ok: false, motivo: 'O orçamento ainda não tem item.' };
  for (const i of itens) {
    const tabela = i.tipo === 'CORTINA' ? 'modelos_cortina' : i.tipo === 'PERSIANA' ? 'modelos_persiana' : null;
    if (!tabela || !i.modeloId) return { ok: false, motivo: `${i.ambiente}: item não veio de um modelo pronto liberado para o robô.` };
    const [m] = await linhas<{ liberado: boolean }>(db, sql`SELECT liberado_robo AS liberado FROM ${sql.raw(tabela)} WHERE id = ${i.modeloId}`);
    if (!m?.liberado) return { ok: false, motivo: `${i.ambiente}: o modelo não está (mais) liberado para o robô.` };
  }
  const nomeCompleto = c.clienteNome.trim().split(/\s+/).filter(Boolean).length >= 2;
  return { ok: true, detalhes: { itens: itens.length, nomeCompleto } };
}

/** 2ª conferência: dinheiro. A margem precisa estar VERDE, sem liberação de desconto/PIX pendente (o robô nunca pede nem aplica liberação). */
export async function conferirDinheiro(db: Banco, orcamentoId: string): Promise<ResultadoConferencia> {
  const c = await lerCabecalho(db, orcamentoId);
  if (!c) return { ok: false, motivo: 'Orçamento não encontrado.' };
  const semaforo = c.semaforo ?? 'VERDE';
  if (semaforo !== 'VERDE') return { ok: false, motivo: `Margem ${semaforo === 'VERMELHO' ? 'vermelha' : 'amarela'}: precisa da aprovação do Gabriel.` };
  if (situacaoLiberacao(c).pendente) return { ok: false, motivo: 'Desconto ou PIX acima do limite: precisa da aprovação do Gabriel.' };
  return { ok: true, detalhes: { semaforo } };
}

/** 3ª conferência: documento. Gera o PDF de verdade (mesmo gerador da tela); falha aqui RETÉM, não reprova. */
async function gerarDocumentoRobo(db: Banco, lojaId: string, orcamentoId: string): Promise<{ pdf: Buffer; nomeArquivo: string }> {
  const dados = await montarProposta(db, orcamentoId, false);
  if (!dados) throw new Error('Orçamento não encontrado ao montar a proposta.');
  const pdf = await gerarPdfDaLoja(db, lojaId, dados);
  const nomeArquivo = `${nomeArquivoSeguro(await nomeDoPdf(db, orcamentoId))}.pdf`;
  return { pdf, nomeArquivo };
}

const legendaProposta = (codigo: string, versao: number) =>
  `Segue a proposta ${codigo}${versao > 1 ? ` (versão ${versao})` : ''}, para a sua conferência. Qualquer dúvida, é só responder por aqui!`;

// ------------------------------------------------------------- controle (idempotência e retentativas)

export const ESTADOS_PROPOSTA = ['MONTANDO', 'REPROVADA', 'RETIDA', 'ENVIANDO', 'ENVIADA', 'ERRO', 'FORA_DA_JANELA'] as const;
export type EstadoProposta = (typeof ESTADOS_PROPOSTA)[number];

interface RegistroProposta { id: string; estado: EstadoProposta; tentativas: number; motivo: string | null; mensagemId: string | null; versao: number }

async function buscarRegistro(db: Banco, orcamentoId: string, versao: number): Promise<RegistroProposta | null> {
  const [r] = await linhas<RegistroProposta>(db, sql`
    SELECT id, estado, tentativas, motivo, mensagem_id AS "mensagemId", versao FROM wa_propostas_robo
     WHERE orcamento_id = ${orcamentoId} AND versao = ${versao}`);
  return r ?? null;
}

async function criarRegistro(db: Banco, a: { lojaId: string; conversaId: string; orcamentoId: string; versao: number }): Promise<RegistroProposta> {
  const [r] = await linhas<RegistroProposta>(db, sql`
    INSERT INTO wa_propostas_robo (loja_id, conversa_id, orcamento_id, versao) VALUES (${a.lojaId}, ${a.conversaId}, ${a.orcamentoId}, ${a.versao})
      ON CONFLICT (orcamento_id, versao) DO UPDATE SET atualizado_em = wa_propostas_robo.atualizado_em
    RETURNING id, estado, tentativas, motivo, mensagem_id AS "mensagemId", versao`);
  return r!;
}

type CampoConferencia = 'conferencia_dados' | 'conferencia_dinheiro' | 'conferencia_documento';
async function atualizarConferencia(db: Banco, id: string, campo: CampoConferencia, r: ResultadoConferencia) {
  await db.execute(sql`UPDATE wa_propostas_robo SET ${sql.raw(campo)} = ${JSON.stringify(r)}::jsonb, atualizado_em = NOW() WHERE id = ${id}`);
}

/** Retentativa crescente: 1, 5, 15 e depois sempre 60 minutos. */
const BACKOFF_MIN = [1, 5, 15, 60];
const backoffMin = (tentativas: number) => BACKOFF_MIN[Math.min(tentativas, BACKOFF_MIN.length - 1)]!;

async function marcar(db: Banco, id: string, estado: EstadoProposta, motivo: string | null, extra: { mensagemId?: string; tentativas?: number; aguardar?: boolean } = {}) {
  await db.execute(sql`UPDATE wa_propostas_robo SET estado = ${estado}, motivo = ${motivo},
      mensagem_id = COALESCE(${extra.mensagemId ?? null}, mensagem_id),
      tentativas = COALESCE(${extra.tentativas ?? null}::int, tentativas),
      proxima_tentativa_em = ${extra.aguardar ? sql`NOW() + make_interval(mins => ${backoffMin(extra.tentativas ?? 0)})` : sql`NULL`},
      atualizado_em = NOW() WHERE id = ${id}`);
}

async function avisarGabriel(db: Banco, cfg: ConfigWhatsapp | undefined, a: { lojaId: string; conversaId: string; clienteId: string | null; clienteTelefone: string }, motivo: string) {
  if (!cfg) return;
  const [conv] = await linhas<{ nomePerfil: string | null; telefone: string }>(db, sql`SELECT nome_perfil AS "nomePerfil", telefone FROM wa_conversas WHERE id = ${a.conversaId}`);
  try {
    await aplicarHandoff({ db, cfg }, a.conversaId, { clienteId: a.clienteId, nomePerfil: conv?.nomePerfil ?? null, telefone: conv?.telefone ?? a.clienteTelefone }, { motivo: 'PROPOSTA_ROBO', resumo: motivo.slice(0, 600) });
  } catch { /* o aviso nunca derruba o fluxo; a linha de wa_propostas_robo já guarda o motivo */ }
}

export interface ResultadoEnvioRobo { estado: EstadoProposta; motivo: string | null }

/**
 * Monta (se faltar), confere (dados, dinheiro, documento), congela a versão e manda o PDF pela Meta.
 * Idempotente: chamar de novo para a MESMA versão não manda duas vezes (ENVIADA é um no-op) e retoma
 * do ponto certo (RASCUNHO roda as 3 conferências; já congelada só re-tenta gerar o PDF e enviar).
 * Fase 1 (Gabriel, 19/12/2026): só roda em conversa de TESTE, mesmo com o modo ligado.
 */
export async function enviarPropostaRobo(
  db: Banco, cfg: ConfigWhatsapp | undefined, u: UsuarioSessao, a: { lojaId: string; conversaId: string; orcamentoId: string },
): Promise<ResultadoEnvioRobo> {
  const config = await lerConfigPainel(db, a.lojaId);
  if (config.modoPropostaRobo === 'DESLIGADO') throw new ErroWa('A proposta automática do robô está desligada (Controles do Atendimento IA).', 409);
  if ((await ambienteDaConversaId(db, cfg ?? { numerosTeste: [] }, a.lojaId, a.conversaId)) !== 'TESTE') {
    throw new ErroWa('Esta é uma conversa real: nesta fase, o robô só monta e envia a proposta sozinho no número de teste.', 409);
  }
  const cab = await lerCabecalho(db, a.orcamentoId);
  if (!cab) throw new ErroOrcamento('Orçamento não encontrado.', 404);

  let reg = await buscarRegistro(db, a.orcamentoId, cab.versao);
  if (reg?.estado === 'ENVIADA') return { estado: reg.estado, motivo: reg.motivo };
  if (reg?.estado === 'ENVIANDO') throw new ErroWa('Esta proposta já está sendo enviada.', 409);
  reg ??= await criarRegistro(db, { lojaId: a.lojaId, conversaId: a.conversaId, orcamentoId: a.orcamentoId, versao: cab.versao });

  const avisar = (motivo: string) => avisarGabriel(db, cfg, { lojaId: a.lojaId, conversaId: a.conversaId, clienteId: cab.clienteId, clienteTelefone: cab.clienteTelefone }, motivo);
  const logar = (tipo: string, motivo: string) => registrarAcao(db, { lojaId: a.lojaId, conversaId: a.conversaId, clienteId: cab.clienteId, tipo, detalhe: { motivo, orcamentoId: a.orcamentoId, versao: cab.versao } });

  if (cab.status === 'RASCUNHO' && !cab.congeladoEm) {
    const dados = await conferirDados(db, a.orcamentoId);
    await atualizarConferencia(db, reg.id, 'conferencia_dados', dados);
    if (!dados.ok) { await marcar(db, reg.id, 'REPROVADA', dados.motivo!); await logar('PROPOSTA_ROBO_REPROVADA', dados.motivo!); await avisar(dados.motivo!); return { estado: 'REPROVADA', motivo: dados.motivo! }; }

    const dinheiro = await conferirDinheiro(db, a.orcamentoId);
    await atualizarConferencia(db, reg.id, 'conferencia_dinheiro', dinheiro);
    if (!dinheiro.ok) { await marcar(db, reg.id, 'REPROVADA', dinheiro.motivo!); await logar('PROPOSTA_ROBO_REPROVADA', dinheiro.motivo!); await avisar(dinheiro.motivo!); return { estado: 'REPROVADA', motivo: dinheiro.motivo! }; }

    try { await congelarParaRobo(db, u, a.orcamentoId); }
    catch (e) {
      const m = e instanceof Error ? e.message : 'Falha ao congelar a versão.';
      await marcar(db, reg.id, 'REPROVADA', m); await logar('PROPOSTA_ROBO_REPROVADA', m); await avisar(m);
      return { estado: 'REPROVADA', motivo: m };
    }
  }

  let pdf: Buffer, nomeArquivo: string;
  try { ({ pdf, nomeArquivo } = await gerarDocumentoRobo(db, a.lojaId, a.orcamentoId)); }
  catch (e) {
    const m = e instanceof Error ? e.message : 'Falha ao gerar o PDF.';
    await atualizarConferencia(db, reg.id, 'conferencia_documento', { ok: false, motivo: m });
    await marcar(db, reg.id, 'RETIDA', m); await logar('PROPOSTA_ROBO_RETIDA', m); await avisar(m);
    return { estado: 'RETIDA', motivo: m };
  }
  await atualizarConferencia(db, reg.id, 'conferencia_documento', { ok: true });

  if (!cfg) {
    const m = 'WhatsApp não configurado no servidor.';
    await marcar(db, reg.id, 'RETIDA', m); await logar('PROPOSTA_ROBO_RETIDA', m);
    return { estado: 'RETIDA', motivo: m };
  }

  await marcar(db, reg.id, 'ENVIANDO', null);
  try {
    const msg = await enviarDocumento(db, cfg, {
      lojaId: a.lojaId, conversaId: a.conversaId, origem: 'ROBO', pdf, nomeArquivo, legenda: legendaProposta(cab.codigo, cab.versao),
    });
    await marcar(db, reg.id, 'ENVIADA', null, { mensagemId: msg.id });
    return { estado: 'ENVIADA', motivo: null };
  } catch (e) {
    if (e instanceof ErroWaForaDaJanela) {
      await marcar(db, reg.id, 'FORA_DA_JANELA', e.message); await logar('PROPOSTA_ROBO_RETIDA', e.message);
      return { estado: 'FORA_DA_JANELA', motivo: e.message };
    }
    const m = e instanceof Error ? e.message : 'Falha no envio.';
    const tentativas = reg.tentativas + 1;
    await marcar(db, reg.id, 'ERRO', m, { tentativas, aguardar: true });
    await logar('PROPOSTA_ROBO_ERRO', m);
    return { estado: 'ERRO', motivo: m };
  }
}

/** Propostas em ERRO cuja hora de tentar de novo já chegou (para o job periódico). */
export async function propostasParaReenviar(db: Banco, limite = 20): Promise<{ id: string; lojaId: string; conversaId: string; orcamentoId: string }[]> {
  return linhas(db, sql`
    SELECT id, loja_id AS "lojaId", conversa_id AS "conversaId", orcamento_id AS "orcamentoId"
      FROM wa_propostas_robo WHERE estado = 'ERRO' AND proxima_tentativa_em IS NOT NULL AND proxima_tentativa_em <= NOW()
     ORDER BY proxima_tentativa_em LIMIT ${limite}`);
}

/** Roda uma rodada de retentativas. Devolve quantas tentou (não quantas enviou: erro de novo já reagenda sozinho). */
export async function reenviarPropostasPendentes(db: Banco, cfg: ConfigWhatsapp): Promise<number> {
  const pendentes = await propostasParaReenviar(db);
  let tentadas = 0;
  for (const p of pendentes) {
    const u = await usuarioDoRobo({ db, cfg, lojaId: p.lojaId });
    if (!u) continue; // sem usuário do robô: não dá para gravar/auditar; tenta nas próximas rodadas
    tentadas++;
    try { await enviarPropostaRobo(db, cfg, u, { lojaId: p.lojaId, conversaId: p.conversaId, orcamentoId: p.orcamentoId }); } catch { /* já registrado dentro da função */ }
  }
  return tentadas;
}

/** Job periódico (mesmo padrão dos outros agendadores do sistema): reenvia propostas em erro com a hora já vencida. */
export function agendarReenvioPropostasRobo(opts: { db: Banco; cfg: ConfigWhatsapp; log: { info: (m: string) => void; error: (m: unknown) => void } }, cadaMs = 60_000): () => void {
  let rodando = false;
  const rodar = () => {
    if (rodando) return;
    rodando = true;
    reenviarPropostasPendentes(opts.db, opts.cfg).then((n) => { if (n) opts.log.info(`Propostas do robô: ${n} reenvio(s) tentado(s).`); })
      .catch((e) => opts.log.error(e)).finally(() => { rodando = false; });
  };
  const t = setInterval(rodar, cadaMs);
  t.unref();
  return () => clearInterval(t);
}

// ───────────────────────── tela "Propostas do robô" + resumo diário (PR C) ─────────────────────────

export interface PropostaRoboLinha {
  id: string; estado: EstadoProposta; motivo: string | null; tentativas: number; criadoEm: Date; atualizadoEm: Date;
  conversaId: string; telefone: string; nomePerfil: string | null;
  orcamentoId: string; codigo: string; versao: number; clienteNome: string;
}

/** Lista as propostas do robô mais recentes (para a tela e para a API da Gabrielly, só leitura). */
export async function listarPropostasRobo(db: Banco, lojaId: string, limite = 100): Promise<PropostaRoboLinha[]> {
  return linhas<PropostaRoboLinha>(db, sql`
    SELECT p.id, p.estado, p.motivo, p.tentativas, p.criado_em AS "criadoEm", p.atualizado_em AS "atualizadoEm",
           p.conversa_id AS "conversaId", c.telefone, c.nome_perfil AS "nomePerfil",
           p.orcamento_id AS "orcamentoId", o.codigo_sequencial AS codigo, p.versao, cl.nome_completo AS "clienteNome"
      FROM wa_propostas_robo p
      JOIN wa_conversas c ON c.id = p.conversa_id
      JOIN orcamentos o ON o.id = p.orcamento_id
      JOIN clientes cl ON cl.id = o.cliente_id
     WHERE p.loja_id = ${lojaId}
     ORDER BY p.criado_em DESC LIMIT ${limite}`);
}

export interface ResumoDiaPropostasRobo { dia: string; total: number; enviadas: number; reprovadas: number; retidas: number; erros: number }

/** Resumo diário (últimos `dias`): quantas propostas o robô tentou e como terminaram cada dia. */
export async function resumoDiarioPropostasRobo(db: Banco, lojaId: string, dias = 14): Promise<ResumoDiaPropostasRobo[]> {
  return linhas<ResumoDiaPropostasRobo>(db, sql`
    SELECT to_char(date_trunc('day', criado_em AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM-DD') AS dia,
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE estado = 'ENVIADA')::int AS enviadas,
           COUNT(*) FILTER (WHERE estado = 'REPROVADA')::int AS reprovadas,
           COUNT(*) FILTER (WHERE estado = 'RETIDA')::int AS retidas,
           COUNT(*) FILTER (WHERE estado = 'ERRO')::int AS erros
      FROM wa_propostas_robo WHERE loja_id = ${lojaId} AND criado_em > NOW() - make_interval(days => ${dias})
     GROUP BY 1 ORDER BY 1 DESC`);
}
