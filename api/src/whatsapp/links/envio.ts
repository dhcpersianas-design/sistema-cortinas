import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Banco } from '../../db/conexao.js';
import type { ConfigWhatsapp } from '../../config.js';
import { publicarAvisoSistema } from '../../chat/avisos-sistema.js';
import { enviarCartaoLinkMeta, ErroMeta, mostrarDigitandoMeta } from '../meta.js';
import { ambienteDaConversaId, ErroWa, JANELA_HORAS, registrarAcao, roboPodeResponder, type AmbienteConversa } from '../servico.js';
import { nomeDaChave, type ChaveLink } from './chaves.js';
import { imagemPadraoLoja, lerConfigLinks, lerHistoricoDia, lerLinks, garantirLinks } from './cadastro.js';
import { montarEnvio, type DecisaoLink, type MensagemLink, type SaidaMontagem } from './montar.js';

/**
 * Envio dos links do site em CARTÃO (Gabriel, 19/12/2026): mensagem interativa cta_url da Meta, com a imagem da prévia no cabeçalho.
 * Mesmas travas de enviarTexto (pausa geral, conversa liberada, janela de 24 h). Cada envio vai para wa_links_envios (log sem dado pessoal).
 * Falhou no meio de uma sequência: para, não reenvia, registra e (na 2ª falha do dia na conversa) avisa por dentro, sem pausar o atendimento.
 */
const dormirPadrao = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const DIA_HOJE = sql`(NOW() AT TIME ZONE 'America/Sao_Paulo')::date`;

export const LIMITES_CARTAO = { corpo: 1024, rodape: 60, botao: 20 } as const;

export interface CartaoEnvio { lojaId: string; conversaId: string; chave: ChaveLink; url: string; imagem: string; corpo: string; rodape: string; botao: string; origem: 'ROBO' }

const httpsValido = (u: string) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };

/** Envia UM cartão de link. Grava wa_mensagens (tipo 'interactive', texto = corpo, link_url, link_chave). Lança ErroWa se não puder ou se a Meta recusar. */
export async function enviarCartaoLink(db: Banco, cfg: ConfigWhatsapp, a: CartaoEnvio): Promise<{ mensagemId: string; wamid: string }> {
  const corpo = a.corpo.trim();
  if (!corpo) throw new ErroWa('Cartão sem texto.');
  if (corpo.length > LIMITES_CARTAO.corpo) throw new ErroWa(`O texto do cartão passa de ${LIMITES_CARTAO.corpo} caracteres.`);
  if (!a.rodape.trim() || a.rodape.length > LIMITES_CARTAO.rodape) throw new ErroWa(`O rodapé do cartão precisa ter de 1 a ${LIMITES_CARTAO.rodape} caracteres.`);
  if (!a.botao.trim() || a.botao.length > LIMITES_CARTAO.botao) throw new ErroWa(`O botão do cartão precisa ter de 1 a ${LIMITES_CARTAO.botao} caracteres.`);
  if (!httpsValido(a.url) || !httpsValido(a.imagem)) throw new ErroWa('O link e a imagem do cartão precisam ser https.');
  if (!cfg.token || !cfg.phoneNumberId) throw new ErroWa('O WhatsApp ainda não foi configurado no servidor (variáveis do Easypanel).', 503);
  const [c] = (await db.execute(sql`
    SELECT telefone, cliente_id AS "clienteId",
           (ultima_msg_cliente_em IS NOT NULL AND ultima_msg_cliente_em > NOW() - make_interval(hours => ${JANELA_HORAS})) AS janela
      FROM wa_conversas WHERE id = ${a.conversaId} AND loja_id = ${a.lojaId}`)).rows as { telefone: string; clienteId: string | null; janela: boolean }[];
  if (!c) throw new ErroWa('Conversa não encontrada.', 404);
  const p = await roboPodeResponder(db, a.lojaId, a.conversaId);
  if (!p.pode) throw new ErroWa(`O robô não pode responder agora: ${p.motivo}`, 409);
  if (!c.janela) throw new ErroWa('Passaram mais de 24 horas desde a última mensagem do cliente: o link só pode seguir em mensagem modelo aprovada pela Meta.', 409);

  const [reg] = (await db.execute(sql`
    INSERT INTO wa_mensagens (loja_id, conversa_id, direcao, origem, tipo, texto, status_entrega, link_url, link_chave)
    VALUES (${a.lojaId}, ${a.conversaId}, 'SAIDA', ${a.origem}, 'interactive', ${corpo}, 'ENVIANDO', ${a.url}, ${a.chave}) RETURNING id`)).rows as { id: string }[];
  let wamid: string;
  try {
    wamid = await enviarCartaoLinkMeta(cfg, c.telefone, { imagem: a.imagem, corpo, rodape: a.rodape, botao: a.botao, url: a.url });
  } catch (e) {
    const msg = e instanceof ErroMeta ? e.message : 'Falha no envio.';
    await db.execute(sql`UPDATE wa_mensagens SET status_entrega = 'FALHOU', erro = ${msg.slice(0, 300)} WHERE id = ${reg!.id}`);
    await registrarAcao(db, { lojaId: a.lojaId, conversaId: a.conversaId, clienteId: c.clienteId, tipo: 'ENVIO_FALHOU', detalhe: { motivo: msg, tipo: 'cartao_link' } });
    throw new ErroWa(msg, e instanceof ErroMeta ? e.status : 502);
  }
  await db.execute(sql`UPDATE wa_mensagens SET wamid = ${wamid}, status_entrega = CASE WHEN status_entrega = 'ENVIANDO' THEN 'ENVIADA' ELSE status_entrega END WHERE id = ${reg!.id}`);
  await db.execute(sql`UPDATE wa_conversas SET ultima_msg_em = NOW(), nao_lidas = 0 WHERE id = ${a.conversaId}`);
  await registrarAcao(db, { lojaId: a.lojaId, conversaId: a.conversaId, clienteId: c.clienteId, tipo: 'MSG_ENVIADA', detalhe: { origem: a.origem, tipo: 'cartao_link', chave: a.chave } });
  return { mensagemId: reg!.id, wamid };
}

export interface ResultadoSequencia { momentoId: string; enviadas: number; falhou: boolean; naoEnviadas: number; mensagemIds: string[]; lacunasRegistradas: number }

async function avisar(db: Banco, lojaId: string, texto: string) {
  try { await publicarAvisoSistema(db, { lojaId, setor: 'ATENDIMENTO_IA', texto }); } catch { /* o aviso nunca derruba o atendimento */ }
}

const rotulo = (a: AmbienteConversa) => (a === 'TESTE' ? 'teste' : 'real');

/**
 * Envia os cartões da montagem, na ordem, com a mesma espera de "digitando" do robô, e registra em wa_links_envios
 * (um momento_id por sequência; uma linha por chave de cada cartão). As lacunas viram linhas SEM_PAGINA e aviso interno
 * (no máximo 1 por chave, ambiente e dia, por empresa) sem pausar a conversa.
 */
export async function enviarSequenciaLinks(
  db: Banco, cfg: ConfigWhatsapp,
  a: { lojaId: string; conversaId: string; ambiente: AmbienteConversa; montagem: SaidaMontagem; wamidEntrada?: string | null; dormir?: (ms: number) => Promise<void> },
): Promise<ResultadoSequencia> {
  const { montagem: m, lojaId, conversaId, ambiente } = a;
  const dormir = a.dormir ?? dormirPadrao;
  const momentoId = randomUUID();
  const base = { momentoId, momento: m.momento, iniciativa: m.iniciativa };
  const r: ResultadoSequencia = { momentoId, enviadas: 0, falhou: false, naoEnviadas: 0, mensagemIds: [], lacunasRegistradas: 0 };

  const registrar = (chave: string | null, urlCanonica: string | null, mensagemId: string | null, resultado: 'ENVIADA' | 'FALHOU' | 'SEM_PAGINA', erro: string | null) =>
    db.execute(sql`INSERT INTO wa_links_envios (loja_id, conversa_id, ambiente, momento_id, momento, iniciativa, chave, url_canonica, mensagem_id, resultado, erro, dia)
      VALUES (${lojaId}, ${conversaId}, ${ambiente}, ${base.momentoId}, ${base.momento}, ${base.iniciativa}, ${chave}, ${urlCanonica}, ${mensagemId}, ${resultado}, ${erro?.slice(0, 300) ?? null}, ${DIA_HOJE})`);

  for (const chave of m.lacunas) {
    const { rows } = await db.execute(sql`SELECT 1 FROM wa_links_envios WHERE loja_id = ${lojaId} AND chave = ${chave} AND ambiente = ${ambiente} AND resultado = 'SEM_PAGINA' AND dia = ${DIA_HOJE} LIMIT 1`);
    await registrar(chave, null, null, 'SEM_PAGINA', null);
    r.lacunasRegistradas++;
    if (!rows.length) await avisar(db, lojaId, `Cliente pediu foto de ${nomeDaChave(chave)} e não há página ativa (${rotulo(ambiente)}). A conversa seguiu.`);
  }

  for (let i = 0; i < m.mensagens.length; i++) {
    const c: MensagemLink = m.mensagens[i]!;
    void mostrarDigitandoMeta(cfg, a.wamidEntrada ?? '');
    await dormir(Math.min(9000, Math.max(1200, Math.round((c.corpo.length / 3.5) * 1000))));
    try {
      const env = await enviarCartaoLink(db, cfg, { lojaId, conversaId, chave: c.chaves[0]!, url: c.url, imagem: c.imagem, corpo: c.corpo, rodape: c.rodape, botao: c.botao, origem: 'ROBO' });
      r.enviadas++;
      r.mensagemIds.push(env.mensagemId);
      for (const k of c.chaves) await registrar(k, c.urlCanonica, env.mensagemId, 'ENVIADA', null);
    } catch (e) {
      const erro = e instanceof ErroWa ? e.message : 'Falha no envio.';
      r.falhou = true;
      r.naoEnviadas = m.mensagens.length - i - 1;
      for (const k of c.chaves) await registrar(k, c.urlCanonica, null, 'FALHOU', erro);
      await registrarAcao(db, { lojaId, conversaId, tipo: 'LINK_FALHOU', detalhe: { momento: m.momento, chaves: c.chaves, naoEnviadas: r.naoEnviadas } });
      const [f] = (await db.execute(sql`SELECT COUNT(DISTINCT (momento_id::text || coalesce(url_canonica, '')))::int AS n FROM wa_links_envios
        WHERE conversa_id = ${conversaId} AND loja_id = ${lojaId} AND resultado = 'FALHOU' AND dia = ${DIA_HOJE}`)).rows as { n: number }[];
      if (f && f.n === 2) {
        const [conv] = (await db.execute(sql`SELECT telefone, nome_perfil AS nome FROM wa_conversas WHERE id = ${conversaId}`)).rows as { telefone: string; nome: string | null }[];
        const quem = conv ? (conv.nome ? `${conv.nome} (${conv.telefone})` : conv.telefone) : 'uma conversa';
        await avisar(db, lojaId, `O link do site falhou ao enviar pela 2ª vez hoje na conversa de ${quem} (${rotulo(ambiente)}). Motivo: ${erro}. A conversa seguiu.`);
      }
      break; // não reenvia a sequência
    }
  }
  return r;
}

/**
 * Do pedido do robô até o cliente: lê estado, ambiente (SÓ pelo número gravado da conversa), cadastro e histórico do dia, monta e envia.
 * O robô (etapa 2) chama esta função quando a IA usa a ferramenta `mostrar_site`. Devolve a montagem para ele saber se há texto sem link a enviar.
 */
export async function processarDecisaoLinks(
  db: Banco, cfg: ConfigWhatsapp,
  a: { lojaId: string; conversaId: string; decisao: DecisaoLink; textoCliente: string; wamidEntrada?: string | null; dormir?: (ms: number) => Promise<void> },
): Promise<{ ambiente: AmbienteConversa; montagem: SaidaMontagem; envio: ResultadoSequencia | null }> {
  const { lojaId, conversaId } = a;
  const ambiente = await ambienteDaConversaId(db, cfg, lojaId, conversaId);
  await garantirLinks(db, lojaId);
  const conf = await lerConfigLinks(db, lojaId);
  const montagem = montarEnvio({
    decisao: a.decisao, ambiente, estado: conf.estado, cadastro: await lerLinks(db, lojaId), historicoDia: await lerHistoricoDia(db, lojaId, conversaId), textoCliente: a.textoCliente,
    imagemPadrao: await imagemPadraoLoja(db, cfg, lojaId),
  });
  if (montagem.bloqueio) await registrarAcao(db, { lojaId, conversaId, tipo: 'LINK_BLOQUEADO', detalhe: { motivo: montagem.bloqueio, momento: montagem.momento, ambiente } });
  if (montagem.perguntaReprovada) await registrarAcao(db, { lojaId, conversaId, tipo: 'LINK_PERGUNTA_REPROVADA', detalhe: { momento: montagem.momento } });
  if (montagem.frasesTrocadas) await registrarAcao(db, { lojaId, conversaId, tipo: 'LINK_FRASE_TROCADA', detalhe: { quantas: montagem.frasesTrocadas } });
  if (!montagem.mensagens.length && !montagem.lacunas.length) return { ambiente, montagem, envio: null };
  const envio = await enviarSequenciaLinks(db, cfg, { lojaId, conversaId, ambiente, montagem, wamidEntrada: a.wamidEntrada, dormir: a.dormir });
  return { ambiente, montagem, envio };
}
