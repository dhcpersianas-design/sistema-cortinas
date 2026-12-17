import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import type { Banco } from '../db/conexao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { paraSP } from '../api-externa/fuso.js';
import { desde as chatDesde } from './chat.js';
import { canaisDe } from '../chat/canais.js';
import { emLista } from './chat.js';
import { horaEfetiva } from '../agenda/intervalo.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly, item 10: GET /api/v1/avisos, o que mudou desde uma data. A agente CONSULTA (sem webhook). SÓ LEITURA: nada é gravado nem enviado.
 * Cada tipo só aparece se o usuário do token tem a permissão da tela correspondente; os omitidos vêm em `semPermissao`.
 * Tipos "de evento" (orçamento respondido, pedido pronto, mensagem nova) respeitam `desde`; os "de situação"
 * (instalação de amanhã, vencimento de hoje) mostram o que vale agora.
 */
export function registrarAvisos(x: DepsFase2) {
  const { app, r, ErroApi, ler, u } = x;
  const db = app.db as unknown as Banco;
  const rows = async (q: ReturnType<typeof sql>) => (await db.execute(q)).rows as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any

  const amanhaDe = (hoje: string) => { const d = new Date(`${hoje}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

  r.get('/api/v1/avisos', { preHandler: exigir() }, async (req) => {
    const usr = u(req);
    const q = ler(z.object({ desde: z.string().trim().min(8).max(40).optional(), limite: z.coerce.number().int().min(1).max(200).default(100) }), req.query);
    let desde: Date;
    if (q.desde) {
      const t = /^\d{4}-\d{2}-\d{2}$/.test(q.desde) ? new Date(`${q.desde}T00:00:00-03:00`) : new Date(q.desde);
      if (Number.isNaN(t.getTime())) throw new ErroApi('Data inválida em "desde". Use 2026-12-17 ou 2026-12-17T08:00:00-03:00.', 400, 'VALIDACAO');
      desde = t;
    } else desde = new Date(Date.now() - 24 * 3600_000);
    const hoje = hojeLoja();
    const amanha = amanhaDe(hoje);
    const avisos: { tipo: string; quando: string | null; titulo: string; detalhe: string; ref: Record<string, unknown> }[] = [];
    const semPermissao: string[] = [];
    const iso = (v: unknown) => (v ? paraSP(new Date(v as string)) : null);

    // ---- orçamento respondido: saiu de ENVIADO (negociação, medição, perdido) ou virou pedido
    if (pode(usr, 'orcamentos.proprios')) {
      const ors = await rows(sql`SELECT o.id, o.codigo_sequencial AS codigo, c.nome_completo AS cliente, a.detalhes->>'para' AS para, a.criado_em AS em
        FROM orcamento_auditoria a JOIN orcamentos o ON o.id = a.orcamento_id JOIN clientes c ON c.id = o.cliente_id
       WHERE o.loja_id = ${usr.lojaId} AND a.acao = 'STATUS' AND a.detalhes->>'de' = 'ENVIADO' AND a.criado_em >= ${desde.toISOString()}::timestamptz
         AND (${pode(usr, 'orcamentos.todos')}::boolean OR o.vendedor_id = ${usr.id}) ORDER BY a.criado_em DESC LIMIT ${q.limite}`);
      const nome: Record<string, string> = { AGUARDANDO_MEDICAO: 'aguardando medição', EM_NEGOCIACAO: 'em negociação', PERDIDO: 'perdido' };
      for (const o of ors) avisos.push({ tipo: 'ORCAMENTO_RESPONDIDO', quando: iso(o.em), titulo: `Orçamento ${o.codigo} de ${o.cliente}: ${nome[o.para] ?? o.para}`, detalhe: `Passou de Enviado para ${nome[o.para] ?? o.para}.`, ref: { orcamentoId: o.id, codigo: o.codigo, status: o.para } });
      const aprov = await rows(sql`SELECT p.id, p.numero_pedido AS numero, c.nome_completo AS cliente, p.data_compra AS em, o.codigo_sequencial AS codigo FROM pedidos p
        JOIN clientes c ON c.id = p.cliente_id JOIN orcamentos o ON o.id = p.orcamento_id
       WHERE p.loja_id = ${usr.lojaId} AND p.data_compra >= ${desde.toISOString()}::timestamptz AND (${pode(usr, 'pedidos.todos')}::boolean OR p.vendedor_id = ${usr.id}) ORDER BY p.data_compra DESC LIMIT ${q.limite}`);
      for (const p of aprov) avisos.push({ tipo: 'ORCAMENTO_RESPONDIDO', quando: iso(p.em), titulo: `Orçamento ${p.codigo} de ${p.cliente} aprovado`, detalhe: `Virou o pedido ${p.numero}.`, ref: { pedidoId: p.id, pedido: p.numero, status: 'APROVADO' } });
    } else semPermissao.push('ORCAMENTO_RESPONDIDO');

    // ---- pedido pronto e instalação de amanhã
    if (pode(usr, 'pedidos.proprios')) {
      const prontos = await rows(sql`SELECT p.id, p.numero_pedido AS numero, c.nome_completo AS cliente, e.criado_em AS em FROM pedido_eventos e
        JOIN pedidos p ON p.id = e.pedido_id JOIN clientes c ON c.id = p.cliente_id
       WHERE p.loja_id = ${usr.lojaId} AND e.acao = 'STATUS' AND e.detalhes->>'para' = 'PRONTO_ESTOQUE' AND e.criado_em >= ${desde.toISOString()}::timestamptz
         AND (${pode(usr, 'pedidos.todos')}::boolean OR p.vendedor_id = ${usr.id}) ORDER BY e.criado_em DESC LIMIT ${q.limite}`);
      for (const p of prontos) avisos.push({ tipo: 'PEDIDO_PRONTO', quando: iso(p.em), titulo: `Pedido ${p.numero} de ${p.cliente} está pronto`, detalhe: 'Pronto para agendar ou entregar a instalação.', ref: { pedidoId: p.id, pedido: p.numero } });
      const inst = await rows(sql`SELECT p.id, p.numero_pedido AS numero, c.nome_completo AS cliente, p.data_instalacao_agendada AS em, p.status_operacional AS status, p.instalador_fornecedor_id IS NULL AS sem_instalador
        FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
       WHERE p.loja_id = ${usr.lojaId} AND p.status_operacional <> 'CANCELADO' AND p.data_instalacao_realizada IS NULL AND p.data_instalacao_agendada IS NOT NULL
         AND (p.data_instalacao_agendada AT TIME ZONE 'America/Sao_Paulo')::date = ${amanha}::date AND (${pode(usr, 'pedidos.todos')}::boolean OR p.vendedor_id = ${usr.id}) ORDER BY p.data_instalacao_agendada`);
      for (const p of inst) avisos.push({
        tipo: 'INSTALACAO_AMANHA', quando: iso(p.em), titulo: `Instalação amanhã: pedido ${p.numero} de ${p.cliente}`,
        detalhe: `${p.status !== 'INSTALACAO_AGENDADA' ? 'O pedido ainda não está pronto (pré-agendada). ' : ''}${p.sem_instalador ? 'Sem instalador definido. ' : ''}O sistema não registra confirmação do cliente: confirme com ele.`,
        ref: { pedidoId: p.id, pedido: p.numero, pedidoNaoPronto: p.status !== 'INSTALACAO_AGENDADA', semInstalador: !!p.sem_instalador, confirmacaoDoCliente: 'NAO_REGISTRADA' },
      });
    } else semPermissao.push('PEDIDO_PRONTO', 'INSTALACAO_AMANHA');
    if (pode(usr, 'terceirizados.gerenciar')) {
      const t = await rows(sql`SELECT s.id, s.numero_pedido AS pedido, s.cliente, to_char(s.hora_inicio, 'HH24:MI') AS hora, s.periodo, s.endereco FROM servicos_terceirizados s
       WHERE s.loja_id = ${usr.lojaId} AND s.data_servico = ${amanha}::date AND s.situacao = 'AGENDADO' ORDER BY ${horaEfetiva('s')} NULLS LAST`);
      for (const s of t) avisos.push({ tipo: 'INSTALACAO_AMANHA', quando: s.hora || s.periodo ? `${amanha}T${s.hora ?? (s.periodo === 'TARDE' ? '13:00' : '08:00')}:00-03:00` : `${amanha}T00:00:00-03:00`, titulo: `Serviço terceirizado amanhã: ${s.cliente} (pedido ${s.pedido})`,
        detalhe: `${s.hora ? `às ${s.hora}` : s.periodo ? `período ${s.periodo}` : 'sem hora definida'}. O sistema não registra confirmação: confirme com a empresa.`, ref: { terceirizadoId: s.id, pedido: s.pedido, confirmacaoDoCliente: 'NAO_REGISTRADA' } });
    }

    // ---- vencimento hoje (Financeiro)
    if (pode(usr, 'financeiro.gerenciar')) {
      const v = await rows(sql`SELECT l.id, l.tipo, l.descricao, l.valor_bruto::text AS valor, l.origem FROM lancamentos_financeiros l
       WHERE l.loja_id = ${usr.lojaId} AND l.status = 'PREVISTO' AND l.data_vencimento = ${hoje}::date ORDER BY l.tipo, l.valor_bruto DESC LIMIT ${q.limite}`);
      for (const l of v) avisos.push({ tipo: 'VENCIMENTO_HOJE', quando: `${hoje}T00:00:00-03:00`, titulo: `${l.tipo === 'RECEITA' ? 'A receber' : 'A pagar'} hoje: ${l.descricao} (R$ ${l.valor})`, detalhe: `Origem: ${l.origem}.`, ref: { lancamentoId: l.id, valor: l.valor, tipo: l.tipo } });
    } else semPermissao.push('VENCIMENTO_HOJE');

    // ---- mensagem nova no chat (não lidas desde a data; só texto resumido, nunca o conteúdo)
    if (pode(usr, 'chat.usar')) {
      const dsd = await chatDesde(db, usr);
      const canais = canaisDe(usr).map((c) => c.id as string);
      const m = await rows(sql`SELECT m.conversa, COUNT(*)::int AS n, MAX(m.em) AS ultima, MAX(m.autor_nome) AS autor,
          COUNT(*) FILTER (WHERE ${usr.id}::uuid = ANY(m.mencoes))::int AS mencoes
        FROM chat_mensagens m LEFT JOIN chat_leituras l ON l.usuario_id = ${usr.id} AND l.conversa = m.conversa
       WHERE m.loja_id = ${usr.lojaId} AND m.em >= GREATEST(${desde.toISOString()}::timestamptz, ${dsd}::timestamptz) AND m.id > COALESCE(l.ate_id, 0)
         AND m.autor_id <> ${usr.id} AND m.apagada_em IS NULL AND (m.conversa IN (${emLista(canais)}) OR (m.conversa LIKE 'd:%' AND POSITION(${usr.id} IN m.conversa) > 0))
       GROUP BY m.conversa ORDER BY MAX(m.em) DESC`);
      for (const c of m) {
        const conversa = String(c.conversa).startsWith('d:') ? `d:${String(c.conversa).slice(2).split(':').find((id) => id !== usr.id)}` : String(c.conversa);
        avisos.push({ tipo: 'MENSAGEM_NOVA', quando: iso(c.ultima), titulo: `${c.n} mensagem(ns) não lida(s) em ${conversa}`, detalhe: `${c.mencoes ? `${c.mencoes} mencionam você. ` : ''}Leia por GET /chat/mensagens.`, ref: { conversa, naoLidas: c.n, mencoes: c.mencoes } });
      }
    } else semPermissao.push('MENSAGEM_NOVA');

    avisos.sort((a, b) => String(b.quando ?? '').localeCompare(String(a.quando ?? '')));
    const contagem: Record<string, number> = {};
    for (const a of avisos) contagem[a.tipo] = (contagem[a.tipo] ?? 0) + 1;
    return {
      desde: paraSP(desde), geradoEm: paraSP(new Date()), hoje, amanha, total: avisos.length, contagem, semPermissao,
      nota: 'Só consulta: nada é enviado a cliente. INSTALACAO_AMANHA e VENCIMENTO_HOJE mostram a situação de agora; os demais, o que aconteceu desde a data.',
      avisos: avisos.slice(0, q.limite),
    };
  });
}
