import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { NotaLida } from './leitor-xml.js';

/** Notas fiscais importadas (XML) para consulta. Tudo filtrado pela empresa do login (empresas independentes). */
export class ErroNota extends Error {
  constructor(message: string, public status = 400, public extra: Record<string, unknown> = {}) { super(message); }
}

type Linha = Record<string, unknown>;
const COLUNAS = sql`n.id, n.tipo, n.chave, n.numero, n.serie, n.emissao::text AS emissao, n.emitente_nome AS "emitenteNome", n.emitente_doc AS "emitenteDoc",
  n.destinatario_nome AS "destinatarioNome", n.destinatario_doc AS "destinatarioDoc", n.valor_total::text AS "valorTotal",
  n.pedido_id AS "pedidoId", p.numero_pedido AS "pedidoNumero", n.cliente_id AS "clienteId", c.nome_completo AS "clienteNome",
  n.importado_em AS "importadoEm", u.nome AS "importadoPor", n.vinculado_em AS "vinculadoEm"`;
const JUNTAS = sql`FROM notas_fiscais_importadas n LEFT JOIN pedidos p ON p.id = n.pedido_id LEFT JOIN clientes c ON c.id = n.cliente_id LEFT JOIN usuarios u ON u.id = n.importado_por_id`;

export async function notaPorChave(db: Banco, lojaId: string, chave: string) {
  return ((await db.execute(sql`SELECT ${COLUNAS} ${JUNTAS} WHERE n.loja_id = ${lojaId} AND n.chave = ${chave}`)).rows as Linha[])[0] ?? null;
}

/** Pedido e cliente sugeridos: pelo CNPJ/CPF do destinatário e pelo valor da nota. */
export async function sugerirVinculo(db: Banco, lojaId: string, n: NotaLida) {
  if (!n.destinatarioDoc) return [];
  return (await db.execute(sql`
    SELECT p.id AS "pedidoId", p.numero_pedido AS "pedidoNumero", p.cliente_id AS "clienteId", c.nome_completo AS "clienteNome",
           p.valor_total_final::text AS "valorTotal", (p.valor_total_final = ${n.valorTotal}::numeric) AS "mesmoValor"
      FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
     WHERE p.loja_id = ${lojaId} AND c.loja_id = ${lojaId} AND regexp_replace(COALESCE(c.cpf_cnpj, ''), '\D', '', 'g') = ${n.destinatarioDoc}
       AND p.status_operacional <> 'CANCELADO'
     ORDER BY (p.valor_total_final = ${n.valorTotal}::numeric) DESC, p.data_compra DESC LIMIT 10`)).rows as Linha[];
}

async function conferirAlvos(db: Banco, lojaId: string, pedidoId: string | null, clienteId: string | null) {
  let cli = clienteId;
  if (pedidoId) {
    const p = ((await db.execute(sql`SELECT cliente_id FROM pedidos WHERE id = ${pedidoId} AND loja_id = ${lojaId}`)).rows as { cliente_id: string }[])[0];
    if (!p) throw new ErroNota('Pedido não encontrado.', 404);
    cli = p.cliente_id;
  } else if (cli) {
    const c = (await db.execute(sql`SELECT id FROM clientes WHERE id = ${cli} AND loja_id = ${lojaId}`)).rows[0];
    if (!c) throw new ErroNota('Cliente não encontrado.', 404);
  }
  return cli;
}

export async function importarNota(db: Banco, lojaId: string, usuarioId: string, n: NotaLida, xml: string, pedidoId: string | null, clienteId: string | null) {
  const ja = await notaPorChave(db, lojaId, n.chave);
  if (ja) throw new ErroNota('Esta nota já foi importada nesta empresa.', 409, { duplicada: ja });
  const cli = await conferirAlvos(db, lojaId, pedidoId, clienteId);
  const vinc = pedidoId || cli;
  try {
    const r = (await db.execute(sql`
      INSERT INTO notas_fiscais_importadas (loja_id, pedido_id, cliente_id, tipo, chave, numero, serie, emissao, emitente_nome, emitente_doc,
        destinatario_nome, destinatario_doc, valor_total, xml, importado_por_id, vinculado_por_id, vinculado_em)
      VALUES (${lojaId}, ${pedidoId}, ${cli}, ${n.tipo}, ${n.chave}, ${n.numero}, ${n.serie}, ${n.emissao}, ${n.emitenteNome}, ${n.emitenteDoc},
        ${n.destinatarioNome}, ${n.destinatarioDoc}, ${n.valorTotal}, ${xml}, ${usuarioId}, ${vinc ? usuarioId : null}, ${vinc ? sql`NOW()` : null})
      RETURNING id`)).rows as { id: string }[];
    return r[0]!.id;
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ErroNota('Esta nota já foi importada nesta empresa.', 409, { duplicada: await notaPorChave(db, lojaId, n.chave) });
    throw e;
  }
}

export async function lerNota(db: Banco, lojaId: string, id: string) {
  return ((await db.execute(sql`SELECT ${COLUNAS} ${JUNTAS} WHERE n.loja_id = ${lojaId} AND n.id = ${id}`)).rows as Linha[])[0] ?? null;
}

export async function xmlOriginal(db: Banco, lojaId: string, id: string) {
  return ((await db.execute(sql`SELECT xml, numero, tipo FROM notas_fiscais_importadas WHERE loja_id = ${lojaId} AND id = ${id}`)).rows as { xml: string; numero: string; tipo: string }[])[0] ?? null;
}

export interface FiltroNotas { q?: string; de?: string; ate?: string; pedidoId?: string; clienteId?: string }
export async function listarNotas(db: Banco, lojaId: string, f: FiltroNotas) {
  const dig = (f.q ?? '').replace(/\D/g, '');
  const busca = f.q?.trim()
    ? sql`AND (n.numero = ${f.q.trim()} OR ${dig.length >= 6 ? sql`n.chave LIKE ${'%' + dig + '%'}` : sql`FALSE`} OR c.nome_completo ILIKE ${'%' + f.q.trim() + '%'} OR n.destinatario_nome ILIKE ${'%' + f.q.trim() + '%'})`
    : sql``;
  return (await db.execute(sql`SELECT ${COLUNAS} ${JUNTAS} WHERE n.loja_id = ${lojaId} ${busca}
      ${f.de ? sql`AND n.emissao >= ${f.de}::date` : sql``} ${f.ate ? sql`AND n.emissao <= ${f.ate}::date` : sql``}
      ${f.pedidoId ? sql`AND n.pedido_id = ${f.pedidoId}` : sql``} ${f.clienteId ? sql`AND n.cliente_id = ${f.clienteId}` : sql``}
      ORDER BY n.emissao DESC NULLS LAST, n.importado_em DESC LIMIT 300`)).rows as Linha[];
}

export async function vincularNota(db: Banco, lojaId: string, usuarioId: string, id: string, pedidoId: string | null, clienteId: string | null) {
  const cli = await conferirAlvos(db, lojaId, pedidoId, clienteId);
  const r = await db.execute(sql`UPDATE notas_fiscais_importadas SET pedido_id = ${pedidoId}, cliente_id = ${cli},
    vinculado_por_id = ${usuarioId}, vinculado_em = NOW() WHERE id = ${id} AND loja_id = ${lojaId}`);
  if (!r.rowCount) throw new ErroNota('Nota não encontrada.', 404);
}

export async function excluirNota(db: Banco, lojaId: string, id: string) {
  const r = await db.execute(sql`DELETE FROM notas_fiscais_importadas WHERE id = ${id} AND loja_id = ${lojaId}`);
  if (!r.rowCount) throw new ErroNota('Nota não encontrada.', 404);
}

export async function pedidoPorNumero(db: Banco, lojaId: string, numero: string) {
  return ((await db.execute(sql`SELECT id FROM pedidos WHERE loja_id = ${lojaId} AND upper(numero_pedido) = upper(${numero})`)).rows as { id: string }[])[0]?.id ?? null;
}
