import { sql } from 'drizzle-orm';
import { d, type Decimal } from '@sistema/motor-calculo';
import { ErroFinanceiro, inserirLancamento, ratear, type Exec } from './servico.js';

/**
 * Cartão de crédito (Financeiro, etapa 3).
 *  - Compra parcelada: cada parcela cai na fatura certa pelo dia de fechamento do cartão
 *    (Nubank fecha dia 9: compra do dia 10 em diante entra na fatura seguinte).
 *  - Cada fatura tem UM lançamento em A pagar (origem FATURA_CARTAO) pelo total e vencimento dela. Ele fica
 *    FORA do DRE: a despesa é a parcela (cartao_itens), na categoria da compra. Pagar a fatura só baixa o caixa.
 *  - Fatura de valor único: um item só, sem detalhe.
 */

async function linhas<T>(db: Exec, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}

const iso = (a: number, m: number, dia: number) => {
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate(); // m = 1..12
  return `${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`;
};

/** Soma meses a (ano, mês 1..12). */
export function somarMeses(a: number, m: number, n: number): [number, number] {
  const t = a * 12 + (m - 1) + n;
  return [Math.floor(t / 12), (t % 12) + 1];
}

export type Cartao = { id: string; nome: string; diaFechamento: number | null; diaVencimento: number | null };

/**
 * Fatura onde cai uma compra feita em `dataCompra` (AAAA-MM-DD), `n` faturas depois da primeira.
 * Fechamento: compra até o dia de fechamento (inclusive) entra na fatura que fecha neste mês; depois, na do mês seguinte.
 * Vencimento: no mesmo mês do fechamento se o dia de vencer vem depois do fechamento; senão no mês seguinte.
 */
export function faturaDaCompra(c: { diaFechamento: number; diaVencimento: number }, dataCompra: string, n = 0) {
  const [a, m, dia] = dataCompra.split('-').map(Number) as [number, number, number];
  const [fa, fm] = somarMeses(a, m, (dia > c.diaFechamento ? 1 : 0) + n);
  const [va, vm] = c.diaVencimento > c.diaFechamento ? [fa, fm] : somarMeses(fa, fm, 1);
  return { fechamento: iso(fa, fm, c.diaFechamento), vencimento: iso(va, vm, c.diaVencimento), referencia: iso(va, vm, 1) };
}

export async function lerCartao(db: Exec, lojaId: string, id: string): Promise<Cartao | null> {
  const [c] = await linhas<Cartao>(db, sql`
    SELECT id, nome, dia_fechamento AS "diaFechamento", dia_vencimento AS "diaVencimento"
      FROM contas_financeiras WHERE id = ${id} AND loja_id = ${lojaId} AND tipo = 'CARTAO_CREDITO'`);
  return c ?? null;
}

export const mesAno = (ref: string) => `${ref.slice(5, 7)}/${ref.slice(0, 4)}`;

async function faturaDoMes(db: Exec, lojaId: string, cartao: Cartao, f: { fechamento: string | null; vencimento: string; referencia: string }, unica: boolean): Promise<string> {
  const [e] = await linhas<{ id: string; lanc: string | null; status: string | null }>(db, sql`
    SELECT f.id, f.lancamento_id AS lanc, l.status FROM cartao_faturas f LEFT JOIN lancamentos_financeiros l ON l.id = f.lancamento_id
     WHERE f.cartao_id = ${cartao.id} AND f.referencia = ${f.referencia}::date`);
  if (e) {
    if (e.status === 'LIQUIDADO') throw new ErroFinanceiro(`A fatura ${mesAno(f.referencia)} do ${cartao.nome} já foi paga. Desfaça o pagamento para mexer nela.`, 409);
    return e.id;
  }
  const [n] = await linhas<{ id: string }>(db, sql`
    INSERT INTO cartao_faturas (loja_id, cartao_id, referencia, fechamento, vencimento, unica)
    VALUES (${lojaId}, ${cartao.id}, ${f.referencia}::date, ${f.fechamento}::date, ${f.vencimento}::date, ${unica}) RETURNING id`);
  return n!.id;
}

/** Recalcula o total da fatura e mantém o lançamento em A pagar. Fatura sem itens some. */
export async function sincronizarFatura(db: Exec, lojaId: string, faturaId: string, usuarioId: string | null) {
  const [f] = await linhas<{ id: string; cartao: string; ref: string; venc: string; lanc: string | null; status: string | null; total: string }>(db, sql`
    SELECT f.id, c.nome AS cartao, to_char(f.referencia, 'YYYY-MM-DD') AS ref, to_char(f.vencimento, 'YYYY-MM-DD') AS venc,
           f.lancamento_id AS lanc, l.status::text AS status,
           COALESCE((SELECT SUM(valor) FROM cartao_itens WHERE fatura_id = f.id), 0)::text AS total
      FROM cartao_faturas f JOIN contas_financeiras c ON c.id = f.cartao_id
      LEFT JOIN lancamentos_financeiros l ON l.id = f.lancamento_id
     WHERE f.id = ${faturaId} AND f.loja_id = ${lojaId}`);
  if (!f || f.status === 'LIQUIDADO') return;
  const total = d(f.total);
  if (total.lte(0)) {
    if (f.lanc) await db.execute(sql`UPDATE lancamentos_financeiros SET status = 'CANCELADO', atualizado_em = NOW() WHERE id = ${f.lanc}`);
    await db.execute(sql`DELETE FROM cartao_faturas WHERE id = ${f.id}`);
    return;
  }
  if (f.lanc && f.status === 'PREVISTO') {
    await db.execute(sql`UPDATE lancamentos_financeiros SET valor_bruto = ${total.toFixed(2)}, valor_liquido = ${total.toFixed(2)}, atualizado_em = NOW() WHERE id = ${f.lanc}`);
    return;
  }
  const id = await inserirLancamento(db, {
    lojaId, tipo: 'DESPESA', origem: 'FATURA_CARTAO', planoConta: '5.08', descricao: `Fatura ${f.cartao} ${mesAno(f.ref)}`,
    valor: total, competencia: f.venc, vencimento: f.venc, usuarioId,
  });
  await db.execute(sql`UPDATE cartao_faturas SET lancamento_id = ${id} WHERE id = ${f.id}`);
}

export type EntradaCompra = { descricao: string; planoContaId: number; valor: Decimal; parcelas: number; dataCompra: string; observacoes?: string | null };

/** Lança a compra e espalha as parcelas nas faturas certas. Devolve o id da compra. */
export async function lancarCompra(db: Exec, lojaId: string, cartao: Cartao, e: EntradaCompra, usuarioId: string | null): Promise<string> {
  if (!cartao.diaFechamento || !cartao.diaVencimento) {
    throw new ErroFinanceiro(`O cartão ${cartao.nome} está sem dia de fechamento ou de vencimento. Cadastre em Configurar > Contas e cartões antes de lançar a compra.`, 400);
  }
  const c = { diaFechamento: cartao.diaFechamento, diaVencimento: cartao.diaVencimento };
  const [compra] = await linhas<{ id: string }>(db, sql`
    INSERT INTO cartao_compras (loja_id, cartao_id, descricao, plano_conta_id, valor_total, parcelas, data_compra, observacoes, criado_por_id)
    VALUES (${lojaId}, ${cartao.id}, ${e.descricao}, ${e.planoContaId}, ${e.valor.toFixed(2)}, ${e.parcelas}, ${e.dataCompra}::date, ${e.observacoes ?? null}, ${usuarioId})
    RETURNING id`);
  const partes = ratear(e.valor, e.parcelas);
  const faturas = new Set<string>();
  for (let i = 0; i < e.parcelas; i++) {
    const f = faturaDaCompra(c, e.dataCompra, i);
    const faturaId = await faturaDoMes(db, lojaId, cartao, f, false);
    const unica = (await linhas<{ unica: boolean }>(db, sql`SELECT unica FROM cartao_faturas WHERE id = ${faturaId}`))[0]!.unica;
    if (unica) throw new ErroFinanceiro(`A fatura ${mesAno(f.referencia)} do ${cartao.nome} foi lançada como valor único e não aceita compras. Apague o valor único para detalhar.`, 409);
    const [a, m] = e.dataCompra.split('-').map(Number) as [number, number];
    const [ca, cm] = somarMeses(a, m, i);
    await db.execute(sql`
      INSERT INTO cartao_itens (loja_id, fatura_id, compra_id, numero, total_parcelas, descricao, plano_conta_id, valor, competencia)
      VALUES (${lojaId}, ${faturaId}, ${compra!.id}, ${i + 1}, ${e.parcelas}, ${e.descricao}, ${e.planoContaId}, ${partes[i]!.toFixed(2)},
              ${iso(ca, cm, Number(e.dataCompra.slice(8, 10)))}::date)`);
    faturas.add(faturaId);
  }
  for (const id of faturas) await sincronizarFatura(db, lojaId, id, usuarioId);
  return compra!.id;
}

/** Apaga a compra e tira as parcelas das faturas (só se nenhuma fatura já foi paga). */
export async function apagarCompra(db: Exec, lojaId: string, compraId: string, usuarioId: string | null) {
  const [c] = await linhas<{ id: string }>(db, sql`SELECT id FROM cartao_compras WHERE id = ${compraId} AND loja_id = ${lojaId}`);
  if (!c) throw new ErroFinanceiro('Compra não encontrada.', 404);
  const fats = await linhas<{ id: string; status: string | null }>(db, sql`
    SELECT DISTINCT f.id, l.status::text AS status FROM cartao_itens i JOIN cartao_faturas f ON f.id = i.fatura_id
      LEFT JOIN lancamentos_financeiros l ON l.id = f.lancamento_id WHERE i.compra_id = ${compraId}`);
  if (fats.some((f) => f.status === 'LIQUIDADO')) throw new ErroFinanceiro('Parte desta compra está em fatura já paga. Desfaça o pagamento da fatura antes de apagar.', 409);
  await db.execute(sql`DELETE FROM cartao_itens WHERE compra_id = ${compraId}`);
  await db.execute(sql`DELETE FROM cartao_compras WHERE id = ${compraId}`);
  for (const f of fats) await sincronizarFatura(db, lojaId, f.id, usuarioId);
}

/** Fatura já fechada lançada como valor único (uma categoria só). */
export async function lancarFaturaUnica(db: Exec, lojaId: string, cartao: Cartao, e: { mes: string; vencimento?: string | null; planoContaId: number; valor: Decimal; descricao?: string | null }, usuarioId: string | null): Promise<string> {
  if (!cartao.diaVencimento && !e.vencimento) throw new ErroFinanceiro(`O cartão ${cartao.nome} está sem dia de vencimento. Informe o vencimento da fatura.`, 400);
  const [a, m] = e.mes.split('-').map(Number) as [number, number];
  const venc = e.vencimento ?? iso(a, m, cartao.diaVencimento!);
  const ref = `${venc.slice(0, 7)}-01`;
  const [ja] = await linhas<{ id: string }>(db, sql`SELECT id FROM cartao_faturas WHERE cartao_id = ${cartao.id} AND referencia = ${ref}::date`);
  if (ja) throw new ErroFinanceiro(`Já existe fatura ${mesAno(ref)} no ${cartao.nome}. Apague a existente para lançar o valor único.`, 409);
  const faturaId = await faturaDoMes(db, lojaId, cartao, { fechamento: null, vencimento: venc, referencia: ref }, true);
  await db.execute(sql`
    INSERT INTO cartao_itens (loja_id, fatura_id, descricao, plano_conta_id, valor, competencia)
    VALUES (${lojaId}, ${faturaId}, ${e.descricao?.trim() || `Fatura ${cartao.nome} ${mesAno(ref)}`}, ${e.planoContaId}, ${e.valor.toFixed(2)}, ${venc}::date)`);
  await sincronizarFatura(db, lojaId, faturaId, usuarioId);
  return faturaId;
}

/** Apaga a fatura de valor único (se não paga). */
export async function apagarFaturaUnica(db: Exec, lojaId: string, faturaId: string, usuarioId: string | null) {
  const [f] = await linhas<{ unica: boolean; status: string | null }>(db, sql`
    SELECT f.unica, l.status::text AS status FROM cartao_faturas f LEFT JOIN lancamentos_financeiros l ON l.id = f.lancamento_id
     WHERE f.id = ${faturaId} AND f.loja_id = ${lojaId}`);
  if (!f) throw new ErroFinanceiro('Fatura não encontrada.', 404);
  if (!f.unica) throw new ErroFinanceiro('Só a fatura de valor único se apaga inteira. Nas detalhadas, apague a compra.', 409);
  if (f.status === 'LIQUIDADO') throw new ErroFinanceiro('Esta fatura já foi paga. Desfaça o pagamento antes.', 409);
  await db.execute(sql`DELETE FROM cartao_itens WHERE fatura_id = ${faturaId}`);
  await sincronizarFatura(db, lojaId, faturaId, usuarioId);
}
