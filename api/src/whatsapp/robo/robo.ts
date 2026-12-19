import { sql } from 'drizzle-orm';
import type { Banco } from '../../db/conexao.js';
import type { ConfigWhatsapp } from '../../config.js';
import { publicarAvisoSistema } from '../../chat/avisos-sistema.js';
import { mostrarDigitandoMeta } from '../meta.js';
import {
  enviarTexto, lerConfigPainel, registrarAcao, registrarUsoIA, resumoUso, roboPodeResponder, verificarTeto, type ConfigPainel,
} from '../servico.js';
import { chamarClaude, type BlocoEntrada, type MensagemClaude } from './claude.js';
import { executarFerramenta, ferramentasDaConversa, lerDecisaoSite, lerFicha, contarFotos, ROTULO_MOTIVO, temItemNoRascunho, type ContextoFerramentas, type MotivoHandoff } from './ferramentas.js';
import { filtrarSaida, gatilhoDireto, tirarValidadeSemProposta } from './filtro.js';
import { carregarManual } from './manual.js';
import { aplicarTamanho, montarPedidoReescrita, normalizarEspacos, SISTEMA_REESCRITA, type Reescritor } from './tamanho.js';
import { contextoLinks, descreverCartao, montarSemEnviar, ocultarUrlsDoCliente, removerUrls, sugestaoComCartoes } from './site.js';
import { processarDecisaoLinks } from '../links/envio.js';
import type { DecisaoLink } from '../links/montar.js';
import { tabelaCodigosRobo } from './proposta.js';

/**
 * Robô de atendimento do WhatsApp (PR 2 de 4, Gabriel, 18/12/2026).
 *  - Só responde no modo TESTE (envia) e SOMBRA (só guarda a sugestão). AUTOMÁTICO fica para o PR 4: aqui não responde.
 *  - Só com pausa geral desligada e a conversa liberada (roboPodeResponder). Teto de gasto conferido a cada chamada.
 *  - Junta mensagens picadas (espera de silêncio), uma conversa por vez, no máximo RODADAS_MAX rodadas de ferramenta por resposta.
 *  - Toda resposta passa pelo filtro de saída (filtro.ts) antes de ir à Meta; se reprovar, não envia e chama o Gabriel.
 *  - Fora do horário: uma única confirmação de recebimento, sem IA.
 *  - Manual v2 (18/12/2026): UMA mensagem por resposta (nada de blocos picados), sem citar nome da equipe e sem pedir bairro.
 */
export const ESPERA_SILENCIO_SEG = 8;
export const RODADAS_MAX = 6;
// Trava contra laço e abuso, não contra cliente normal: um atendimento real (fotos, ficha, rascunho) gasta várias chamadas por resposta
// (até RODADAS_MAX). O gasto total fica protegido pelo teto mensal em R$ (verificarTeto). Gabriel, 19/12/2026: o limite antigo (20/80) cortou cliente no meio.
export const CHAMADAS_POR_HORA = 120;
export const CHAMADAS_POR_DIA = 400;
const HISTORICO = 40;
const MAX_FOTOS_NA_CHAMADA = 3;
const MAX_BYTES_FOTO = 4 * 1024 * 1024;

export const TEXTO_FORA_HORARIO = 'Oi! Sou a assistente virtual da DHC. Recebi sua mensagem e continuo com você pela manhã, por aqui. Se quiser adiantar, mande seu nome e uma foto da janela.';
/** Manual v2, seção 9: frase natural, sem citar nome de ninguém da equipe. */
export const TEXTO_CHAMANDO_GABRIEL = 'Já te retorno por aqui com isso.';
export const TEXTO_ENCERRAMENTO = 'Tudo bem, obrigada pelo contato! Se precisar, é só chamar por aqui.';

export interface DepsRobo {
  db: Banco; cfg: ConfigWhatsapp;
  dormir?: (ms: number) => Promise<void>;
  /** Hora atual (testes). */
  agora?: () => Date;
  esperaSeg?: number;
}
export type ResultadoRobo = 'RESPONDIDO' | 'SUGESTAO' | 'FORA_HORARIO' | 'HANDOFF' | 'ENCERRADA' | 'ERRO' | 'NADA';

const emProcesso = new Set<string>();
const dormirPadrao = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function linhas<T>(db: Banco, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}

/** Hora cheia (0 a 23) em Curitiba. */
export function horaEmCuritiba(d: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(d)) % 24;
}
const dataHoraBr = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(d);

// ───────────────────────── ciclo ─────────────────────────

/** Conversas com mensagem do cliente ainda sem resposta (humana ou do robô) e já em silêncio. O resto (pausa, modo, horário) é conferido em processarConversa. */
export async function conversasPendentes(db: Banco, lojaId: string, esperaSeg = ESPERA_SILENCIO_SEG): Promise<string[]> {
  const r = await linhas<{ id: string }>(db, sql`
    SELECT c.id FROM wa_conversas c
     WHERE c.loja_id = ${lojaId} AND (c.status = 'ROBO' OR (c.status = 'PAUSADA' AND c.pausada_ate IS NOT NULL AND c.pausada_ate <= NOW()))
       AND EXISTS (SELECT 1 FROM wa_mensagens m WHERE m.conversa_id = c.id AND m.direcao = 'ENTRADA'
             AND m.criado_em > COALESCE((SELECT MAX(criado_em) FROM wa_mensagens s WHERE s.conversa_id = c.id AND s.direcao = 'SAIDA' AND s.origem IN ('ROBO', 'HUMANO')), 'epoch'::timestamptz))
       AND (SELECT MAX(criado_em) FROM wa_mensagens m WHERE m.conversa_id = c.id AND m.direcao = 'ENTRADA') < NOW() - make_interval(secs => ${esperaSeg})
     ORDER BY c.ultima_msg_em LIMIT 20`);
  return r.map((x) => x.id);
}

export async function tickRobo(deps: DepsRobo): Promise<ResultadoRobo[]> {
  const ids = await conversasPendentes(deps.db, deps.cfg.lojaId, deps.esperaSeg);
  return Promise.all(ids.map((id) => processarConversa(deps, id)));
}

export function agendarRobo(deps: DepsRobo & { log: { info: (m: string) => void; error: (m: string) => void } }, cadaMs = 3000): () => void {
  if (!deps.cfg.anthropicKey || !deps.cfg.token) { deps.log.info('Robô do WhatsApp desligado (faltam WHATSAPP_TOKEN ou ANTHROPIC_API_KEY).'); return () => {}; }
  let rodando = false;
  const t = setInterval(() => {
    if (rodando) return;
    rodando = true;
    tickRobo(deps).catch((e) => deps.log.error(`Robô do WhatsApp: ${e instanceof Error ? e.message : 'erro'}`)).finally(() => { rodando = false; });
  }, cadaMs);
  t.unref();
  deps.log.info('Robô do WhatsApp ligado (vigia as conversas a cada 3 s).');
  return () => clearInterval(t);
}

// ───────────────────────── uma conversa ─────────────────────────

type Pendente = { id: string; tipo: string; texto: string | null; wamid: string | null; midiaStatus: string | null; criadoEm: Date };

export async function processarConversa(deps: DepsRobo, conversaId: string): Promise<ResultadoRobo> {
  if (emProcesso.has(conversaId)) return 'NADA';
  emProcesso.add(conversaId);
  try { return await processar(deps, conversaId); } finally { emProcesso.delete(conversaId); }
}

async function processar(deps: DepsRobo, conversaId: string): Promise<ResultadoRobo> {
  const { db, cfg } = deps;
  const lojaId = cfg.lojaId;
  const dormir = deps.dormir ?? dormirPadrao;
  const agora = deps.agora ?? (() => new Date());
  if (!cfg.anthropicKey || !cfg.token) return 'NADA';

  const painel = await lerConfigPainel(db, lojaId);
  if (painel.modo === 'AUTOMATICO') return 'NADA'; // liberado só no PR 4
  if (!(await roboPodeResponder(db, lojaId, conversaId)).pode) return 'NADA';

  const [conv] = await linhas<{ telefone: string; clienteId: string | null; nomePerfil: string | null; janela: boolean }>(db, sql`
    SELECT telefone, cliente_id AS "clienteId", nome_perfil AS "nomePerfil",
           (ultima_msg_cliente_em IS NOT NULL AND ultima_msg_cliente_em > NOW() - interval '24 hours') AS janela
      FROM wa_conversas WHERE id = ${conversaId} AND loja_id = ${lojaId}`);
  if (!conv || !conv.janela) return 'NADA';

  const pendentes = await linhas<Pendente>(db, sql`
    SELECT id, tipo, texto, wamid, midia_status AS "midiaStatus", criado_em AS "criadoEm" FROM wa_mensagens
     WHERE conversa_id = ${conversaId} AND direcao = 'ENTRADA'
       AND criado_em > COALESCE((SELECT MAX(criado_em) FROM wa_mensagens s WHERE s.conversa_id = ${conversaId} AND s.direcao = 'SAIDA' AND s.origem IN ('ROBO', 'HUMANO')), 'epoch'::timestamptz)
     ORDER BY criado_em, id`);
  if (!pendentes.length) return 'NADA';
  const ultima = pendentes[pendentes.length - 1]!;
  const idadeMs = Date.now() - new Date(ultima.criadoEm).getTime();
  if (idadeMs < (deps.esperaSeg ?? ESPERA_SILENCIO_SEG) * 1000) return 'NADA';
  // Foto ainda baixando: espera um pouco para o robô enxergar (no máximo 45 s).
  if (pendentes.some((p) => p.midiaStatus === 'PENDENTE' && Date.now() - new Date(p.criadoEm).getTime() < 45_000)) return 'NADA';

  // Falha técnica recente: espera 60 s; 3 em 10 min chama o Gabriel.
  const [err] = await linhas<{ n: number; recente: boolean }>(db, sql`SELECT COUNT(*)::int AS n, COALESCE(bool_or(criado_em > NOW() - interval '60 seconds'), false) AS recente
    FROM wa_acoes_robo WHERE conversa_id = ${conversaId} AND tipo = 'ROBO_ERRO' AND criado_em > NOW() - interval '10 minutes'`);
  if (err!.n >= 3) { await aplicarHandoff(deps, conversaId, conv, { motivo: 'FALHA_TECNICA', resumo: 'O robô falhou 3 vezes seguidas nesta conversa. Assumir.' }); return 'HANDOFF'; }
  if (err!.recente) return 'NADA';

  const ctxBase = { db, cfg, lojaId, conversaId, telefone: conv.telefone, nomePerfil: conv.nomePerfil };

  // Horário: fora dele só confirma o recebimento, uma vez, e sem gastar IA.
  const hora = horaEmCuritiba(agora());
  if (hora < painel.horaInicio || hora >= painel.horaFim) {
    const [ja] = await linhas<{ n: number }>(db, sql`SELECT COUNT(*)::int AS n FROM wa_acoes_robo WHERE conversa_id = ${conversaId} AND tipo = 'FORA_HORARIO' AND criado_em > NOW() - interval '12 hours'`);
    if (ja!.n > 0) return 'NADA';
    await enviarFixa(deps, conversaId, conv.clienteId, TEXTO_FORA_HORARIO, 'SISTEMA', ultima.wamid);
    await registrarAcao(db, { lojaId, conversaId, clienteId: conv.clienteId, tipo: 'FORA_HORARIO' });
    return 'FORA_HORARIO';
  }

  // Atalhos sem IA: pediu uma pessoa, desconto ou fechamento (Manual, seção 8).
  const gatilho = gatilhoDireto(pendentes.map((p) => p.texto ?? '').join(' \n '));
  if (gatilho) {
    await registrarAcao(db, { lojaId, conversaId, clienteId: conv.clienteId, tipo: 'GATILHO_DIRETO', detalhe: { gatilho } });
    const motivo: MotivoHandoff = gatilho === 'PEDIDO_HUMANO' ? 'PEDIDO_HUMANO' : gatilho === 'DESCONTO' ? 'DESCONTO' : 'FECHAMENTO';
    if (painel.modo === 'TESTE') await enviarFixa(deps, conversaId, conv.clienteId, TEXTO_CHAMANDO_GABRIEL, 'ROBO', ultima.wamid);
    await aplicarHandoff(deps, conversaId, conv, { motivo, resumo: `Gatilho automático (${ROTULO_MOTIVO[motivo]}). Ler a conversa.` });
    return 'HANDOFF';
  }

  // Limites de segurança por conversa (evita laço e gasto).
  const [lim] = await linhas<{ hora: number; dia: number }>(db, sql`SELECT
      COUNT(*) FILTER (WHERE criado_em > NOW() - interval '1 hour')::int AS hora, COUNT(*) FILTER (WHERE criado_em > NOW() - interval '24 hours')::int AS dia
    FROM wa_uso WHERE conversa_id = ${conversaId} AND tipo = 'IA'`);
  if (lim!.hora >= CHAMADAS_POR_HORA || lim!.dia >= CHAMADAS_POR_DIA) {
    await aplicarHandoff(deps, conversaId, conv, { motivo: 'LIMITE_DE_CHAMADAS', resumo: 'A conversa passou do limite de chamadas da IA. Assumir.' });
    return 'HANDOFF';
  }
  if ((await resumoUso(db, lojaId)).tetoEstourado) { await verificarTeto(db, lojaId); return 'NADA'; }

  const manual = carregarManual();
  const ctx: ContextoFerramentas = { ...ctxBase, clienteId: conv.clienteId, handoff: null, encerrar: null };
  const inicio = new Date();
  void mostrarDigitandoMeta(cfg, ultima.wamid ?? '');

  try {
    const { mensagens, ficha } = await montarMensagens(deps, conversaId, pendentes);
    const links = await contextoLinks(db, cfg, lojaId, conversaId); // o ambiente vem SÓ do número gravado da conversa
    // Robô monta e envia a proposta sozinho (PR C, 19/12/2026): só com modo ligado e ainda assim só no número de TESTE (fase 1).
    const catalogoRobo = painel.modoPropostaRobo !== 'DESLIGADO' && links.ambiente === 'TESTE' ? await tabelaCodigosRobo(db, lojaId) : '';
    const podeEnviarProposta = catalogoRobo ? await temItemNoRascunho(db, conversaId) : false;
    const sistemaContexto = contextoDinamico(painel, conv, ficha, await contarFotos(db, conversaId), agora(), links.linha, !!catalogoRobo);
    const ferramentas = ferramentasDaConversa(links.ativo, catalogoRobo, podeEnviarProposta);
    let texto = '';
    let fechou = false;
    let decisaoSite: DecisaoLink | null = null; // mostrar_site é TERMINAL: sem nova chamada ao modelo depois dela
    for (let rodada = 0; rodada < RODADAS_MAX; rodada++) {
      const resp = await chamarClaude(cfg.anthropicKey, { modelo: painel.modeloIa, sistema: manual.texto, tabela: catalogoRobo || undefined, contexto: sistemaContexto, ferramentas, mensagens }, dormir);
      const u = resp.usage;
      const uso = await registrarUsoIA(db, {
        lojaId, conversaId, modelo: painel.modeloIa,
        tokensEntrada: (u.input_tokens ?? 0) + Math.round((u.cache_creation_input_tokens ?? 0) * 1.25), tokensSaida: u.output_tokens ?? 0, tokensCache: u.cache_read_input_tokens ?? 0,
      });
      if (uso.resumo.tetoEstourado) return 'NADA'; // verificarTeto já ligou a pausa geral e avisou o Gabriel
      const usos = resp.content.filter((b): b is Extract<typeof b, { type: 'tool_use' }> => b.type === 'tool_use');
      texto = resp.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n').trim();
      if (!usos.length || resp.stop_reason !== 'tool_use') { fechou = true; break; }
      mensagens.push({ role: 'assistant', content: resp.content as BlocoEntrada[] });
      const resultados: BlocoEntrada[] = [];
      for (const t of usos) {
        if (t.name === 'mostrar_site' && links.ativo) {
          const d = lerDecisaoSite(t.input ?? {});
          await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'FERRAMENTA_mostrar_site', detalhe: { ok: !!d } });
          if (d) { decisaoSite = d; resultados.push({ type: 'tool_result', tool_use_id: t.id, content: JSON.stringify({ ok: true }) }); }
          else resultados.push({ type: 'tool_result', tool_use_id: t.id, content: JSON.stringify({ ok: false, erro: 'Informe o motivo, os itens e a resposta_sem_link.' }), is_error: true });
          continue;
        }
        const r = await executarFerramenta(ctx, t.name, t.input ?? {}, manual.versao);
        await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: `FERRAMENTA_${t.name}`.slice(0, 40), detalhe: { ok: !r.erro } });
        resultados.push({ type: 'tool_result', tool_use_id: t.id, content: r.texto, ...(r.erro ? { is_error: true } : {}) });
      }
      if (decisaoSite) { fechou = true; break; } // terminal: as outras ferramentas da mesma resposta já rodaram; o link sai pelo código
      mensagens.push({ role: 'user', content: resultados });
    }
    if (!fechou && !texto) { ctx.handoff ??= { motivo: 'FALHA_TECNICA', resumo: 'O robô não conseguiu fechar uma resposta.' }; }
    await db.execute(sql`UPDATE wa_conversas SET manual_versao = ${manual.versao} WHERE id = ${conversaId}`);

    // Site como portfólio (Gabriel, 19/12/2026). Chamar a equipe na mesma resposta vence: nenhum link sai.
    let linksEnviados = false;
    let sugestaoPronta: string | null = null;
    if (decisaoSite) {
      const d: DecisaoLink = decisaoSite;
      const textoCliente = pendentes.map((p) => p.texto ?? '').join(' \n ');
      const sombra = painel.modo === 'SOMBRA';
      const base = { motivo: d.motivo, ambiente: links.ambiente };
      if (ctx.handoff) {
        await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'LINK_SITE', detalhe: { ...base, chaves: [], bloqueio: 'HANDOFF', resultado: 'NAO_ENVIADO' } });
      } else if (sombra) {
        const { montagem } = await montarSemEnviar(db, cfg, { lojaId, conversaId, decisao: d, textoCliente });
        const chaves = montagem.mensagens.flatMap((m) => m.chaves);
        await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'LINK_SITE', detalhe: { ...base, chaves, lacunas: montagem.lacunas, bloqueio: montagem.bloqueio ?? null, resultado: 'SOMBRA' } });
        if (montagem.mensagens.length) sugestaoPronta = sugestaoComCartoes(montagem);
        else texto = montagem.textoSemLink ?? texto;
      } else {
        const r = await processarDecisaoLinks(db, cfg, { lojaId, conversaId, decisao: d, textoCliente, wamidEntrada: ultima.wamid, dormir });
        const chaves = r.montagem.mensagens.flatMap((m) => m.chaves);
        const enviadas = r.envio?.enviadas ?? 0;
        const resultadoLink = !r.montagem.mensagens.length ? 'SEM_CARTAO' : r.envio?.falhou ? (enviadas ? 'PARCIAL' : 'FALHOU') : 'ENVIADO';
        await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'LINK_SITE', detalhe: {
          ...base, chaves, lacunas: r.montagem.lacunas, bloqueio: r.montagem.bloqueio ?? null, resultado: resultadoLink, enviadas,
        } });
        linksEnviados = enviadas > 0;
        const primeiraMsgLink = r.envio?.mensagemIds[0] ?? null;
        // Sem cartão (limite, repetido, preço, sem página): o texto fixo do código; senão a resposta_sem_link do modelo, pelo mesmo caminho normal.
        if (linksEnviados) {
          texto = ''; // a mensagem do cliente foi respondida pelos cartões (pergunta incluída): o texto do modelo não vai junto
          if (primeiraMsgLink) await db.execute(sql`UPDATE wa_uso SET mensagem_id = ${primeiraMsgLink} WHERE conversa_id = ${conversaId} AND tipo = 'IA' AND mensagem_id IS NULL AND criado_em >= ${inicio.toISOString()}::timestamptz`);
        } else texto = r.montagem.textoSemLink ?? (r.envio?.falhou ? (d.resposta_sem_link ?? '') : texto);
      }
    }
    if (ctx.encerrar && !texto && !linksEnviados) texto = TEXTO_ENCERRAMENTO;
    if (ctx.handoff && !texto) texto = TEXTO_CHAMANDO_GABRIEL;

    // Envio (ou sugestão): UMA mensagem só (manual v2 seção 2; v3 "Como você fala"), com filtro de saída.
    let resultado: ResultadoRobo = linksEnviados ? 'RESPONDIDO' : 'NADA';
    if (sugestaoPronta) {
      await db.execute(sql`INSERT INTO wa_sugestoes (loja_id, conversa_id, texto) VALUES (${lojaId}, ${conversaId}, ${sugestaoPronta})`);
      await db.execute(sql`UPDATE wa_conversas SET status = 'AGUARDANDO_APROVACAO' WHERE id = ${conversaId} AND status IN ('ROBO', 'PAUSADA')`);
      await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'SUGESTAO_CRIADA' });
      resultado = 'SUGESTAO';
    }
    if (!sugestaoPronta && texto) {
      // Nenhum endereço do modelo chega ao cliente: URL e domínio saem do texto antes do tamanho e do filtro (FILTRO_URL).
      const semUrl = removerUrls(texto);
      if (semUrl.quantas) {
        await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'FILTRO_URL', detalhe: { quantas: semUrl.quantas } });
        texto = semUrl.texto;
        if (!texto && !ctx.handoff) ctx.handoff = { motivo: 'FILTRO_DE_SAIDA', resumo: 'A resposta do robô era só um endereço e foi bloqueada. Responder ao cliente.' };
      }
    }
    if (!sugestaoPronta && texto) {
      // Tamanho e formato (manual v5): etiqueta do tipo sai daqui, limite por tipo, no máximo UMA reescrita curta, sempre antes do filtro de saída.
      const reescrever: Reescritor = async ({ original, limite }) => {
        const r = await chamarClaude(cfg.anthropicKey ?? '', {
          modelo: painel.modeloIa, sistema: SISTEMA_REESCRITA, ferramentas: [], semCache: true, maxTokens: 300,
          mensagens: [{ role: 'user', content: [{ type: 'text', text: montarPedidoReescrita(original, limite) }] }],
        }, dormir);
        const u = r.usage;
        const custo = await registrarUsoIA(db, {
          lojaId, conversaId, modelo: painel.modeloIa,
          tokensEntrada: (u.input_tokens ?? 0) + Math.round((u.cache_creation_input_tokens ?? 0) * 1.25), tokensSaida: u.output_tokens ?? 0, tokensCache: u.cache_read_input_tokens ?? 0,
        });
        const nova = r.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n').trim().replace(/^["“]|["”]$/g, '').trim();
        return { texto: nova, custoBrl: Number(custo.custoBrl) };
      };
      // Validade só existe com proposta de verdade (orçamento enviado, não rascunho) para este cliente; sem ela a frase sai antes de tudo.
      if (!(await temPropostaEnviada(db, lojaId, ctx.clienteId))) {
        const sv = tirarValidadeSemProposta(texto);
        if (sv.tirou) {
          await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'FILTRO_VALIDADE', detalhe: { motivo: 'SEM_PROPOSTA', restou: !!sv.texto } });
          texto = sv.texto;
        }
      }
      const tam = await aplicarTamanho(texto, reescrever);
      await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'TAMANHO_MSG', detalhe: {
        tipo: tam.tipo, tipoIdentificado: tam.tipoIdentificado, antes: tam.antes, depois: tam.depois, reescreveu: tam.reescreveu, aceita: tam.aceita,
        motivoDescarte: tam.motivoDescarte, motivoReescrita: tam.motivoReescrita, acimaDoMaximo: tam.acimaDoMaximo, acimaDoTeto: tam.acimaDoTeto, custoReescritaBrl: tam.custoBrl,
      } });
      const blocos = [removerUrls(tam.texto).texto]; // a reescrita também nunca deixa endereço passar
      const filtrados = blocos.map((b) => filtrarSaida(b));
      const reprovado = filtrados.find((f) => !f.ok);
      if (reprovado) {
        await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'FILTRO_BLOQUEOU', detalhe: { motivos: [...new Set(filtrados.flatMap((f) => f.motivos))] } });
        ctx.handoff = { motivo: 'FILTRO_DE_SAIDA', resumo: `A resposta do robô foi bloqueada (${[...new Set(filtrados.flatMap((f) => f.motivos))].join(', ')}). Responder ao cliente.` };
      } else if (painel.modo === 'SOMBRA') {
        await db.execute(sql`INSERT INTO wa_sugestoes (loja_id, conversa_id, texto) VALUES (${lojaId}, ${conversaId}, ${filtrados.map((f) => f.texto).join('\n\n')})`);
        await db.execute(sql`UPDATE wa_conversas SET status = 'AGUARDANDO_APROVACAO' WHERE id = ${conversaId} AND status IN ('ROBO', 'PAUSADA')`);
        await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'SUGESTAO_CRIADA' });
        resultado = 'SUGESTAO';
      } else {
        let primeira: string | null = null;
        for (const f of filtrados) {
          await dormir(Math.min(9000, Math.max(1200, Math.round((f.texto.length / 3.5) * 1000))));
          void mostrarDigitandoMeta(cfg, ultima.wamid ?? '');
          const m = await enviarTexto(db, cfg, { lojaId, conversaId, texto: f.texto, origem: 'ROBO' });
          primeira ??= m.id;
        }
        if (primeira) await db.execute(sql`UPDATE wa_uso SET mensagem_id = ${primeira} WHERE conversa_id = ${conversaId} AND tipo = 'IA' AND mensagem_id IS NULL AND criado_em >= ${inicio.toISOString()}::timestamptz`);
        resultado = 'RESPONDIDO';
      }
    }

    if (ctx.encerrar) {
      await db.execute(sql`UPDATE wa_conversas SET status = 'ENCERRADA', pausa_motivo = ${ctx.encerrar.motivo.slice(0, 300)} WHERE id = ${conversaId}`);
      await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'CONVERSA_ENCERRADA', detalhe: { motivo: ctx.encerrar.motivo } });
      return 'ENCERRADA';
    }
    if (ctx.handoff) { await aplicarHandoff(deps, conversaId, { ...conv, clienteId: ctx.clienteId }, ctx.handoff); return 'HANDOFF'; }
    return resultado;
  } catch (e) {
    const motivo = e instanceof Error ? e.message.slice(0, 200) : 'erro';
    await registrarAcao(db, { lojaId, conversaId, clienteId: ctx.clienteId, tipo: 'ROBO_ERRO', detalhe: { motivo } });
    return 'ERRO';
  }
}

// ───────────────────────── peças ─────────────────────────

/** Existe proposta de verdade para este cliente (orçamento já enviado, fora do rascunho)? Sem cadastro de cliente: não. */
export async function temPropostaEnviada(db: Banco, lojaId: string, clienteId: string | null): Promise<boolean> {
  if (!clienteId) return false;
  const r = await db.execute(sql`SELECT 1 FROM orcamentos WHERE loja_id = ${lojaId} AND cliente_id = ${clienteId} AND status <> 'RASCUNHO' LIMIT 1`);
  return r.rows.length > 0;
}

async function enviarFixa(deps: DepsRobo, conversaId: string, _clienteId: string | null, texto: string, origem: 'ROBO' | 'SISTEMA', wamid: string | null) {
  const f = filtrarSaida(texto);
  if (!f.ok) throw new Error('Texto fixo reprovado pelo filtro de saída.');
  void mostrarDigitandoMeta(deps.cfg, wamid ?? '');
  await enviarTexto(deps.db, deps.cfg, { lojaId: deps.cfg.lojaId, conversaId, texto: f.texto, origem });
}

/** Passa para o Gabriel: pausa a conversa (aguardando), registra e avisa no chat do Sistema. Depois disso o robô fica quieto até ser liberado. */
export async function aplicarHandoff(
  deps: DepsRobo, conversaId: string, conv: { clienteId: string | null; nomePerfil: string | null; telefone: string }, h: { motivo: MotivoHandoff; resumo: string },
): Promise<void> {
  const { db, cfg } = deps;
  await db.execute(sql`UPDATE wa_conversas SET status = 'AGUARDANDO_GABRIEL', pausa_motivo = ${ROTULO_MOTIVO[h.motivo]}, pausada_ate = NULL WHERE id = ${conversaId} AND loja_id = ${cfg.lojaId}`);
  await registrarAcao(db, { lojaId: cfg.lojaId, conversaId, clienteId: conv.clienteId, tipo: 'CHAMOU_GABRIEL', detalhe: { motivo: h.motivo, resumo: h.resumo.slice(0, 600) } });
  const quem = conv.nomePerfil ? `${conv.nomePerfil} (${conv.telefone})` : conv.telefone;
  try {
    await publicarAvisoSistema(db, { lojaId: cfg.lojaId, setor: 'ATENDIMENTO_IA', texto: `Atendimento WhatsApp precisa de você: ${quem}. Motivo: ${ROTULO_MOTIVO[h.motivo]}. ${h.resumo}`.slice(0, 1500) });
  } catch { /* o aviso nunca derruba o fluxo; o log já guardou o fato */ }
}

/** Sempre UMA mensagem por resposta. Manual v5: no máximo dois blocos (resposta e pergunta) separados por uma linha em branco; o excesso se junta. */
export function juntarEmUmaMensagem(texto: string): string {
  return normalizarEspacos(texto);
}

function contextoDinamico(p: ConfigPainel, conv: { nomePerfil: string | null; clienteId: string | null }, ficha: Record<string, unknown>, fotos: number, agora: Date, linhaLinks: string, temCatalogoRobo: boolean): string {
  return [
    '# Contexto técnico desta conversa (não faz parte do manual; nunca mencione ao cliente)',
    `- Agora: ${dataHoraBr(agora)} em Curitiba. Atendimento normal das ${p.horaInicio}h às ${p.horaFim}h.`,
    '- O telefone do cliente já está registrado: não peça.',
    `- Nome no perfil do WhatsApp: ${conv.nomePerfil ?? 'não informado'}. Se parecer nome de pessoa, ele já veio no contato: use o primeiro nome e não pergunte (Manual, "Como você fala"). Só pergunte, uma vez, se estiver vazio ou claramente não for nome de pessoa.`,
    `- Cadastro no ERP para este telefone: ${conv.clienteId ? 'SIM' : 'não'}. NUNCA diga isso ao cliente. Se for SIM e a pessoa falar de pedido, entrega ou pagamento em andamento, chame internamente.`,
    `- Fotos recebidas nesta conversa: ${fotos}.`,
    `- Ficha já registrada: ${JSON.stringify(ficha)}`,
    '- Registre cada dado novo com registrar_ficha. Quando a ficha tiver o mínimo (nome, o que quer resolver, ambiente e medida ou foto), use criar_cliente_e_rascunho. "Chamar internamente" = ferramenta chamar_gabriel; para parar, encerrar_conversa.',
    '- Abra o texto final com a etiqueta interna do tipo da mensagem, sozinha no começo: [saudacao], [coleta], [foto], [explicacao], [fechamento] ou [aviso]. O sistema tira a etiqueta antes de enviar e usa o tipo para conferir o tamanho (limites no manual, seção Tamanho e formato das mensagens). Sem etiqueta vale coleta.',
    '- Seu texto final vai direto ao cliente no WhatsApp como UMA mensagem curta: sem markdown (sem asteriscos, sem listas numeradas), sem citar ferramentas, ficha, rascunho nem nome de ninguém da equipe.',
    linhaLinks,
    '- Proposta: validade, prazo de proposta e condição comercial só entram na conversa se existir proposta de verdade enviada ao cliente. Sem proposta, nunca cite validade (o sistema também tira essa frase).',
    '- Nunca informe preço, valor, desconto, percentual de preço ou parcela calculada (o percentual de abertura da tela solar e o blackout 70% ou 100% podem, como no manual; ao citar 1%, 3% ou 5%, escreva "tela solar" na mesma mensagem e não fale de dinheiro nela). Pagamento: só a frase do manual (Pix, débito ou crédito em até 4x sem juros, ou até 12x com acréscimo).',
    temCatalogoRobo
      ? '- Você pode montar e enviar a proposta sozinho, sem chamar ninguém: para cada ambiente já decidido, use incluir_item_orcamento com um código da tabela de modelos liberados (bloco separado do manual). Nunca invente código fora dela. A ferramenta de enviar só aparece depois que pelo menos um ambiente já foi incluído; antes disso, nem tente. Depois de incluir todos os ambientes, faça UMA confirmação curta citando só os ambientes e modelos (nunca medida final, área ou preço) e pergunte se pode mandar; só com um "sim" claro do cliente, chame confirmar_e_enviar_proposta. Se o pedido fugir dos limites da tabela, for motorizado fora dela, ou o cliente quiser mudar algo depois de já ter confirmado o envio, chame internamente (chamar_gabriel).'
      : '- Hoje você não monta nem envia a proposta sozinho nesta conversa: ao concluir a coleta, use criar_cliente_e_rascunho e siga o atendimento normalmente; quem envia a proposta é a equipe.',
  ].join('\n');
}

const FOTOS_OK = /^image\/(jpeg|png|webp|gif)$/;

function descrever(m: { direcao: string; origem: string; tipo: string; texto: string | null; midiaTipo: string | null; linkChave?: string | null }): string {
  // Endereço nunca vai ao modelo: o do cliente vira aviso, e o cartão que nós enviamos aparece só pelo nome do modelo.
  if (m.direcao === 'SAIDA') {
    if (m.linkChave) return descreverCartao(m.texto, m.linkChave);
    return m.origem === 'HUMANO' ? `[a equipe da DHC respondeu pelo sistema] ${removerUrls(m.texto ?? '').texto}` : removerUrls(m.texto ?? '').texto;
  }
  const tx = ocultarUrlsDoCliente(m.texto ?? '');
  switch (m.tipo) {
    case 'text': return tx;
    case 'image': return `[foto enviada]${tx ? ` ${tx}` : ''}`;
    case 'audio': return '[áudio enviado, não transcrito: peça com gentileza para escrever]';
    case 'document': return `[arquivo enviado${m.midiaTipo ? ` (${m.midiaTipo})` : ''}, conteúdo não aberto pelo robô: registre e siga]${tx ? ` ${tx}` : ''}`;
    case 'video': return '[vídeo enviado, não visualizado]';
    case 'sticker': return '[figurinha]';
    case 'location': return `[localização enviada] ${tx}`;
    case 'reaction': return `[reagiu com ${m.texto ?? 'emoji'}]`;
    default: return m.texto ? tx : '[mensagem de tipo não suportado]';
  }
}

async function montarMensagens(deps: DepsRobo, conversaId: string, pendentes: Pendente[]): Promise<{ mensagens: MensagemClaude[]; ficha: Record<string, unknown> }> {
  const { db, cfg } = deps;
  const hist = (await linhas<{ id: string; direcao: string; origem: string; tipo: string; texto: string | null; midiaTipo: string | null; linkChave: string | null }>(db, sql`
    SELECT id, direcao, origem, tipo, texto, midia_tipo AS "midiaTipo", link_chave AS "linkChave" FROM wa_mensagens WHERE conversa_id = ${conversaId} ORDER BY criado_em DESC, id DESC LIMIT ${HISTORICO}`)).reverse();
  const idsPendentes = new Set(pendentes.map((p) => p.id));
  const fotosIds = hist.filter((m) => idsPendentes.has(m.id) && m.tipo === 'image').slice(-MAX_FOTOS_NA_CHAMADA).map((m) => m.id);
  const fotos = new Map<string, { tipo: string; b64: string }>();
  for (const id of fotosIds) {
    const [f] = await linhas<{ dados: Buffer; tipo: string }>(db, sql`SELECT midia_dados AS dados, midia_tipo AS tipo FROM wa_mensagens WHERE id = ${id} AND loja_id = ${cfg.lojaId} AND midia_dados IS NOT NULL`);
    if (f && FOTOS_OK.test(f.tipo) && f.dados.length <= MAX_BYTES_FOTO) fotos.set(id, { tipo: f.tipo, b64: f.dados.toString('base64') });
  }
  const out: MensagemClaude[] = [];
  const empurrar = (role: 'user' | 'assistant', blocos: BlocoEntrada[]) => {
    const ult = out[out.length - 1];
    if (ult && ult.role === role) (ult.content as BlocoEntrada[]).push(...blocos);
    else out.push({ role, content: blocos });
  };
  for (const m of hist) {
    const role = m.direcao === 'ENTRADA' ? 'user' : 'assistant';
    const t = descrever(m).trim();
    const blocos: BlocoEntrada[] = [];
    const foto = fotos.get(m.id);
    if (foto) blocos.push({ type: 'image', source: { type: 'base64', media_type: foto.tipo, data: foto.b64 } });
    if (t) blocos.push({ type: 'text', text: t });
    if (blocos.length) empurrar(role, blocos);
  }
  while (out.length && out[0]!.role === 'assistant') out.shift();
  if (out.length && out[out.length - 1]!.role === 'assistant') {
    out.push({ role: 'user', content: [{ type: 'text', text: '[sistema: a mensagem do cliente acima chegou fora do horário e só recebeu a confirmação de recebimento. Continue o atendimento agora.]' }] });
  }
  return { mensagens: out, ficha: await lerFicha(db, cfg.lojaId, conversaId) };
}
