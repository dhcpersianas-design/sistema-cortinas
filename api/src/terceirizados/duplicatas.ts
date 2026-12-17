import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import { publicarAvisoSistema } from '../chat/avisos-sistema.js';
import { chaveDireta, SISTEMA_ID } from '../chat/canais.js';

/**
 * Reuniões manuais que repetem um serviço terceirizado (Gabriel, 16/12/2026, etapa 2 do espelhamento).
 * Regra: mesma data (fuso de São Paulo) + nome do cliente igual/contido (sem acento, sem diferenciar maiúscula).
 * Confiança ALTA = cliente da reunião bate com o do serviço; MEDIA = só o título da reunião cita o cliente.
 * A prévia NÃO altera nada. O cancelamento só mexe na reunião (status CANCELADA + motivo); serviço, valor e baixa ficam intactos.
 */
const norm = (s: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const bate = (a: string, b: string) => a.length >= 3 && b.length >= 3 && (a === b || a.includes(b) || b.includes(a));

export type Duplicata = {
  reuniaoId: string; reuniaoTitulo: string; reuniaoData: string; reuniaoHora: string; reuniaoCliente: string | null; responsavelNome: string; responsavelId: string;
  servicoId: string; servicoPedido: string; servicoCliente: string; servicoProduto: string; servicoTotal: string; servicoStatus: string;
  confianca: 'ALTA' | 'MEDIA';
};

export async function listarDuplicatas(db: Banco, lojaId: string): Promise<Duplicata[]> {
  const reu = (await db.execute(sql`
    SELECT r.id, r.titulo, to_char(r.data_inicio AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data,
           to_char(r.data_inicio AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS hora, c.nome_completo AS cliente, u.nome AS responsavel, r.responsavel_id AS "responsavelId"
      FROM reunioes r JOIN usuarios u ON u.id = r.responsavel_id LEFT JOIN clientes c ON c.id = r.cliente_id
     WHERE r.loja_id = ${lojaId} AND r.status = 'AGENDADA' ORDER BY r.data_inicio`)).rows as
    { id: string; titulo: string; data: string; hora: string; cliente: string | null; responsavel: string; responsavelId: string }[];
  const ser = (await db.execute(sql`
    SELECT id, pedido, to_char(data_servico, 'YYYY-MM-DD') AS data, cliente, produto, total_receber::text AS total, status
      FROM servicos_terceirizados WHERE loja_id = ${lojaId} AND situacao <> 'CANCELADO' ORDER BY data_servico, numero_pedido`)).rows as
    { id: string; pedido: string; data: string; cliente: string; produto: string; total: string; status: string }[];
  const out: Duplicata[] = [];
  for (const r of reu) {
    const nc = norm(r.cliente); const nt = norm(r.titulo);
    for (const s of ser) {
      if (s.data !== r.data) continue;
      const ns = norm(s.cliente);
      const alta = bate(nc, ns); const media = !alta && ns.length >= 3 && nt.includes(ns);
      if (!alta && !media) continue;
      out.push({ reuniaoId: r.id, reuniaoTitulo: r.titulo, reuniaoData: r.data, reuniaoHora: r.hora, reuniaoCliente: r.cliente, responsavelNome: r.responsavel, responsavelId: r.responsavelId,
        servicoId: s.id, servicoPedido: s.pedido, servicoCliente: s.cliente, servicoProduto: s.produto, servicoTotal: s.total, servicoStatus: s.status,
        confianca: alta ? 'ALTA' : 'MEDIA' });
    }
  }
  return out;
}

/** Cancela (nunca exclui) as reuniões marcadas. Revalida a duplicidade no servidor; ignora o que já não for duplicata. */
export async function cancelarDuplicatas(db: Banco, lojaId: string, itens: { reuniaoId: string; servicoId: string }[]) {
  const validas = await listarDuplicatas(db, lojaId);
  let canceladas = 0;
  const ignoradas: string[] = [];
  const feitas = new Set<string>();
  for (const it of itens) {
    const d = validas.find((v) => v.reuniaoId === it.reuniaoId && v.servicoId === it.servicoId);
    if (!d || feitas.has(it.reuniaoId)) { ignoradas.push(it.reuniaoId); continue; }
    const motivo = `Duplicada de serviço terceirizado nº ${d.servicoPedido}`;
    const { rowCount } = await db.execute(sql`UPDATE reunioes SET status = 'CANCELADA', cancelada_em = NOW(), motivo_cancelamento = ${motivo}, atualizado_em = NOW()
      WHERE id = ${it.reuniaoId} AND loja_id = ${lojaId} AND status = 'AGENDADA'`);
    if (rowCount) {
      canceladas++; feitas.add(it.reuniaoId);
      // Avisa o responsável pela reunião (conversa direta do Sistema; o Funcionário também enxerga). Falha no chat não desfaz o cancelamento.
      const quando = `${d.reuniaoData.split('-').reverse().join('/')} ${d.reuniaoHora}`;
      // Atendente - Nível 1 não recebe avisos do sistema (16/12/2026).
      const [atend] = (await db.execute(sql`SELECT 1 FROM usuarios WHERE id = ${d.responsavelId} AND perfil = 'ATENDENTE'`)).rows;
      if (!atend) await publicarAvisoSistema(db, { lojaId, setor: 'AGENDA', canais: [chaveDireta(SISTEMA_ID, d.responsavelId)],
        texto: `Sua reunião "${d.reuniaoTitulo}" de ${quando} foi cancelada. Motivo: ${motivo}.` }).catch(() => []);
    } else ignoradas.push(it.reuniaoId);
  }
  return { canceladas, ignoradas };
}
