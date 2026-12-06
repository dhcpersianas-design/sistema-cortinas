import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';

type Tx = Pick<Banco, 'execute'>;
type Linha = Record<string, unknown>;

/** Colunas copiáveis da tabela (sem as geradas), na ordem do banco. */
async function colunas(tx: Tx, tabela: string): Promise<string[]> {
  const { rows } = await tx.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${tabela} AND is_generated = 'NEVER' ORDER BY ordinal_position`);
  return (rows as { column_name: string }[]).map((r) => r.column_name);
}

const aspas = (c: string) => `"${c}"`;

/**
 * Copia uma tabela inteira da empresa de origem para a de destino. `remapear` troca colunas que apontam
 * para outras linhas já copiadas (ex.: categoria_id) pelos ids novos. Tudo que a tabela tem hoje é copiado;
 * colunas novas de migrações futuras entram sozinhas.
 */
async function copiarTabela(
  tx: Tx, tabela: string, origem: string, destino: string,
  opcoes: { semId?: boolean; ignorar?: string[]; remapear?: Record<string, Map<unknown, unknown>>; ajustar?: (l: Linha) => void; ordem?: string } = {},
): Promise<Map<unknown, unknown>> {
  const todas = await colunas(tx, tabela);
  // O id sempre é novo (a cópia não compartilha identificador com a original).
  const lista = todas.filter((c) => c !== 'loja_id' && c !== 'id' && !(opcoes.ignorar ?? []).includes(c));
  const { rows } = await tx.execute(sql.raw(`SELECT ${todas.map(aspas).join(', ')} FROM ${tabela}
    WHERE loja_id = '${origem}' ${opcoes.ordem ? `ORDER BY ${opcoes.ordem}` : ''}`));
  const mapa = new Map<unknown, unknown>();
  for (const linha of rows as Linha[]) {
    const nova: Linha = { ...linha };
    for (const [col, m] of Object.entries(opcoes.remapear ?? {})) {
      if (nova[col] != null) nova[col] = m.get(nova[col]) ?? null;
    }
    opcoes.ajustar?.(nova);
    const cols = lista.filter((c) => c in nova);
    const valores = cols.map((c) => {
      const v = nova[c];
      return v !== null && typeof v === 'object' && !(v instanceof Date) ? sql`${JSON.stringify(v)}::jsonb` : sql`${v}`;
    });
    const temId = !opcoes.semId && todas.includes('id');
    const r = await tx.execute(sql`INSERT INTO ${sql.raw(tabela)} (loja_id, ${sql.raw(cols.map(aspas).join(', '))})
      VALUES (${destino}, ${sql.join(valores, sql`, `)}) ${temId ? sql`RETURNING id` : sql``}`);
    if (temId) mapa.set(linha['id'], (r.rows[0] as { id: unknown }).id);
  }
  return mapa;
}

export type ResumoCopia = Record<string, number>;

/**
 * Cadastro rápido da empresa nova (Gabriel, 06/12/2026): copia o que já existe na empresa de origem
 * (produtos, categorias e markup, preços de barra, modelos de cortina e persiana, fornecedores, mensagens
 * rápidas, parâmetros, taxas do cartão, plano de contas e configuração do PDF) e para por aí.
 * Depois da cópia as duas empresas não têm ligação nenhuma: nenhuma linha aponta para a outra empresa.
 * NÃO copia: clientes, orçamentos, pedidos, agenda, financeiro (lançamentos), usuários, logo e identidade.
 * Contas financeiras nascem com saldo zero.
 */
export async function duplicarCadastro(tx: Tx, origem: string, destino: string): Promise<ResumoCopia> {
  const resumo: ResumoCopia = {};

  // Categorias em árvore: pais antes dos filhos (copia por níveis, remapeando pai_id).
  const mapaCat = new Map<unknown, unknown>();
  {
    const todas = await colunas(tx, 'categorias_produto');
    const lista = todas.filter((c) => c !== 'loja_id' && c !== 'id');
    const { rows } = await tx.execute(sql`SELECT * FROM categorias_produto WHERE loja_id = ${origem} ORDER BY id`);
    const pendentes = rows as Linha[];
    let restante = [...pendentes];
    while (restante.length) {
      const prontas = restante.filter((c) => c['pai_id'] == null || mapaCat.has(c['pai_id']));
      if (!prontas.length) throw new Error('Categorias com pai inexistente: não foi possível copiar a árvore.');
      for (const c of prontas) {
        const nova: Linha = { ...c, pai_id: c['pai_id'] == null ? null : mapaCat.get(c['pai_id']) };
        const r = await tx.execute(sql`INSERT INTO categorias_produto (loja_id, ${sql.raw(lista.map(aspas).join(', '))})
          VALUES (${destino}, ${sql.join(lista.map((k) => sql`${nova[k]}`), sql`, `)}) RETURNING id`);
        mapaCat.set(c['id'], (r.rows[0] as { id: number }).id);
      }
      restante = restante.filter((c) => !prontas.includes(c));
    }
    resumo['categorias'] = pendentes.length;
  }

  const mapaForn = await copiarTabela(tx, 'fornecedores', origem, destino);
  resumo['fornecedores'] = mapaForn.size;

  const mapaProd = await copiarTabela(tx, 'produtos', origem, destino, {
    remapear: { categoria_id: mapaCat, fornecedor_padrao_id: mapaForn }, ordem: 'criado_em, sku',
  });
  resumo['produtos'] = mapaProd.size;

  // Preços de barra do trilho (por produto).
  {
    const cols = (await colunas(tx, 'precos_barra_trilho')).filter((c) => c !== 'produto_id');
    let n = 0;
    for (const [velho, novo] of mapaProd) {
      const r = await tx.execute(sql`INSERT INTO precos_barra_trilho (produto_id, ${sql.raw(cols.map(aspas).join(', '))})
        SELECT ${novo}, ${sql.raw(cols.map(aspas).join(', '))} FROM precos_barra_trilho WHERE produto_id = ${velho}`);
      n += r.rowCount ?? 0;
    }
    resumo['precosBarra'] = n;
  }

  resumo['modelosCortina'] = (await copiarTabela(tx, 'modelos_cortina', origem, destino)).size;
  resumo['modelosPersiana'] = (await copiarTabela(tx, 'modelos_persiana', origem, destino)).size;
  resumo['mensagensRapidas'] = (await copiarTabela(tx, 'mensagens_rapidas', origem, destino)).size;
  resumo['parametros'] = (await copiarTabela(tx, 'parametros_sistema', origem, destino, { semId: true })).size;
  resumo['taxasCartao'] = (await copiarTabela(tx, 'taxas_pagamento', origem, destino, { semId: true })).size;
  resumo['planoContas'] = (await copiarTabela(tx, 'plano_contas', origem, destino, { semId: true })).size;
  await copiarTabela(tx, 'config_pdf', origem, destino, { semId: true });
  resumo['contas'] = (await copiarTabela(tx, 'contas_financeiras', origem, destino, {
    ajustar: (l) => { l['saldo_inicial'] = 0; },
  })).size;
  return resumo;
}
