import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { d, distribuirControlesCasa, opcoesDeControle, opcoesParcelas, type Produto } from '@sistema/motor-calculo';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { carregarCatalogoDoBanco } from '../catalogo/catalogo-banco.js';
import { regraCartaoParcelas } from '../financeiro/servico.js';
import { condicoes as esquemaCondicoes, type DocumentoEntrada, type ItemDocumento } from '../orcamentos/esquemas.js';
import {
  auditar, documentoPublico, ehRascunhoAditivo, ErroOrcamento, lerDocumento, noEscopo, salvarDocumento, situacaoLiberacao, valoresPix,
} from '../orcamentos/servico.js';
import { contextoItens, ErroIntegracao, type ContextoItens } from './itens.js';

/**
 * Operações da integração sobre o orçamento. Não há cálculo novo aqui: toda gravação passa por
 * `salvarDocumento` (o mesmo caminho da tela), que roda o motor, a instalação global, o PIX, o semáforo e a auditoria.
 */

export type Documento = NonNullable<Awaited<ReturnType<typeof lerDocumento>>>;

/** Uma operação por orçamento de cada vez (buffer do Redis e REVISAR podem chegar juntos). A API roda num container só. */
const filas = new Map<string, Promise<unknown>>();
export async function emFila<T>(chave: string, f: () => Promise<T>): Promise<T> {
  const antes = filas.get(chave) ?? Promise.resolve();
  const agora = antes.catch(() => undefined).then(f);
  filas.set(chave, agora);
  try { return await agora; } finally { if (filas.get(chave) === agora) filas.delete(chave); }
}

export async function lerNoEscopo(db: Banco, u: UsuarioSessao, id: string): Promise<Documento> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErroIntegracao('Orçamento não encontrado.', 404);
  const doc = await lerDocumento(db, id);
  if (!doc || !noEscopo(u, doc.c)) throw new ErroIntegracao('Orçamento não encontrado.', 404);
  return doc;
}

/** Código ORC-2026-0042, ou só "0042" (ano corrente; se não houver, o mais recente com esse número). Devolve a versão mais nova. */
export async function idPorCodigo(db: Banco, u: UsuarioSessao, codigo: string): Promise<string> {
  const c = codigo.trim().toUpperCase();
  let rows: { id: string }[];
  if (/^\d{1,6}$/.test(c)) {
    const n = c.padStart(4, '0');
    ({ rows } = await db.execute<{ id: string }>(sql`
      SELECT id FROM orcamentos WHERE loja_id = ${u.lojaId} AND codigo_sequencial LIKE ${`%-${n}`}
       ORDER BY (codigo_sequencial = ${`ORC-${new Date().getFullYear()}-${n}`}) DESC, data_criacao DESC, versao DESC LIMIT 1`));
  } else {
    ({ rows } = await db.execute<{ id: string }>(sql`
      SELECT id FROM orcamentos WHERE loja_id = ${u.lojaId} AND codigo_sequencial = ${c} ORDER BY versao DESC LIMIT 1`));
  }
  if (!rows[0]) throw new ErroIntegracao(`Orçamento ${codigo} não encontrado.`, 404);
  const doc = await lerNoEscopo(db, u, rows[0].id);
  return doc.c.versaoMaisNovaId;
}

/** Só o rascunho da versão mais nova é editável pela integração (congelado = 409, peça nova versão). */
export function exigirRascunho(doc: Documento) {
  const c = doc.c;
  if (c.versaoMaisNovaId !== c.id) throw new ErroIntegracao(`Esta é a v${c.versao}; a versão mais nova é a v${c.versaoMaisNova}.`, 409, { versao_mais_nova_id: c.versaoMaisNovaId });
  if (ehRascunhoAditivo(c)) throw new ErroIntegracao('Este rascunho é um aditivo de pedido: só a tela do sistema altera.', 409);
  if (c.status !== 'RASCUNHO' || c.congeladoEm) {
    throw new ErroIntegracao(`Orçamento ${c.codigo} v${c.versao} está ${c.status} (congelado). Use criar_nova_versao para alterar.`, 409, { status: c.status });
  }
}

/** Itens no formato do documento (o mesmo que a tela manda no PUT). */
export function itensDoDocumento(doc: Documento): ItemDocumento[] {
  return doc.itens.map((i) => ({
    id: i.id, ambiente: i.ambiente, tipo: i.tipo, descricaoComercial: i.descricaoComercial ?? undefined, entrada: i.entrada, ajustes: i.ajustes,
  }) as ItemDocumento);
}

export function condicoesDoDocumento(u: UsuarioSessao, doc: Documento): DocumentoEntrada['condicoes'] {
  return esquemaCondicoes.parse(documentoPublico(u, doc).condicoes);
}

/** Catálogo da empresa (o mesmo do cálculo) + modelos prontos aprovados. */
export async function contexto(db: Banco, lojaId: string, tabelaAntiga = false): Promise<{ ctx: ContextoItens; produtos: Produto[] }> {
  const { catalogo } = await carregarCatalogoDoBanco(db, lojaId, { tabelaAntiga });
  const { rows } = await db.execute(sql`SELECT sku, nome, metadata_tecnica AS metadata FROM produtos WHERE loja_id = ${lojaId} AND ativo`);
  const produtos = (rows as { sku: string }[]).map((r) => catalogo.obter(r.sku));
  return { ctx: contextoItens(db, lojaId, catalogo, produtos), produtos };
}

/**
 * Grava os itens novos do orçamento (rascunho), com a regra dos controles da casa toda, e registra o motivo.
 * `idOperacao` (Idempotency-Key do n8n): repetir a mesma chamada não aplica duas vezes.
 */
export async function gravarItens(
  db: Banco, u: UsuarioSessao, doc: Documento, itens: ItemDocumento[], produtos: Produto[],
  registro: { acao: string; descricao: string; detalhes?: Record<string, unknown> } | null, idOperacao?: string,
) {
  const distribuidos = distribuirControlesCasa(itens, opcoesDeControle(produtos));
  const r = await salvarDocumento(db, u, doc.c.id, {
    clienteId: doc.c.clienteId, titulo: doc.c.titulo, condicoes: condicoesDoDocumento(u, doc), itens: distribuidos,
    atualizarPrecos: false, offline: false, ...(idOperacao ? { idOperacao } : {}),
  });
  if (r.novaVersao) throw new ErroIntegracao('O orçamento mudou durante a gravação e virou nova versão. Leia o orçamento de novo.', 409, { orcamento_id: r.id });
  if (registro && !r.repetido) await auditar(db, r.id, u.id, [{ ...registro, detalhes: { ...registro.detalhes, origem: 'INTEGRACAO_WHATSAPP' } }]);
  return r;
}

export const novoId = () => randomUUID();

// ------------------------------------------------------------------ resposta (contrato 5.1 do documento)

const n2 = (v: unknown) => Number(d(String(v ?? 0)).toFixed(2));

/** Alertas e situações que mandam o agente chamar o supervisor, em códigos neutros (sem margem nem cor do semáforo). */
async function codigosSupervisao(db: Banco, doc: Documento): Promise<string[]> {
  const c = doc.c;
  const codigos = new Set<string>();
  const lib = situacaoLiberacao(c);
  if (lib.pendente) codigos.add('LIBERACAO_PENDENTE');
  else if ((c.semaforo ?? 'VERDE') !== 'VERDE' && !d(c.subtotal ?? 0).isZero()) codigos.add('REVISAO_COMERCIAL');
  const alertas = doc.itens.flatMap((i) => (i.alertas ?? []) as { codigo: string; severidade: string }[]);
  if (alertas.some((a) => a.severidade === 'CRITICO')) codigos.add('ALERTA_CRITICO');
  if (doc.itens.length) {
    const { rows } = await db.execute<{ disponibilidade: string }>(sql`
      SELECT DISTINCT p.disponibilidade FROM orcamento_componentes oc
        JOIN orcamento_itens_compostos i ON i.id = oc.item_composto_id
        JOIN produtos p ON p.sku = oc.sku_snapshot AND p.loja_id = ${c.lojaId}
       WHERE i.orcamento_id = ${c.id} AND p.disponibilidade <> 'DISPONIVEL'`);
    for (const r of rows) {
      if (r.disponibilidade === 'FORA_DE_LINHA') codigos.add('PRODUTO_FORA_DE_LINHA');
      else if (r.disponibilidade === 'SOB_CONSULTA') codigos.add('PRODUTO_SOB_CONSULTA');
      else codigos.add('PRODUTO_EM_FALTA');
    }
  }
  return [...codigos];
}

/**
 * Resposta das Tools de cálculo. `completo` (só token de controle e notificação ao supervisor) inclui o
 * controle interno com margem e semáforo; a resposta ao agente do WhatsApp NUNCA leva custo, margem, cor do
 * semáforo, teto de desconto ou taxa (Gabriel, 12/12/2026).
 */
export async function resposta(db: Banco, id: string, opcoes: { completo?: boolean; extra?: Record<string, unknown> } = {}) {
  const doc = (await lerDocumento(db, id))!;
  const c = doc.c;
  const v = valoresPix(c);
  const regra = await regraCartaoParcelas(db, c.lojaId);
  const quatro = opcoesParcelas(v.cheio, { semJuros: c.tabelaComercial === 1 ? regra.semJurosAntiga : regra.semJuros, repassa: regra.repassa, taxas: regra.taxas }, 4, 4)[0];
  const pctBase = c.descontoPixPctBase != null ? d(c.descontoPixPctBase) : v.cheio.isZero() ? d(0) : v.desconto.div(v.cheio).mul(100);
  const codigos = await codigosSupervisao(db, doc);
  const lib = situacaoLiberacao(c);
  return {
    sucesso: true,
    orcamento_id: c.id,
    orcamento_codigo: c.codigo,
    versao: c.versao,
    status: c.status,
    cliente: { id: c.clienteId, nome: c.clienteNome },
    ...opcoes.extra,
    itens: doc.itens.map((i) => ({
      item_id: i.id, ambiente: i.ambiente, tipo: i.tipo, descricao: i.descricaoComercial,
      valor: n2(i.vendaTotal),
      componentes: i.componentes.map((x) => ({ sku: x.sku, descricao: x.descricao, quantidade: Number(x.quantidade), unidade: x.unidade })),
    })),
    resumo_financeiro: {
      subtotal: n2(v.cheio),
      desconto_pix_pct: n2(pctBase),
      desconto_pix_valor: n2(v.desconto),
      total_pix: n2(v.totalPix),
      total_cartao_4x: n2(quatro?.total ?? v.cheio),
      valor_parcela_4x: n2(quatro?.valorParcela ?? v.cheio.div(4)),
      validade: c.validadeAte,
      prazo_entrega_dias_uteis: c.prazoEntregaDias,
    },
    supervisao: { precisa_supervisor: codigos.length > 0, codigos },
    alertas_fabricante: doc.itens.flatMap((i) => ((i.alertas ?? []) as { codigo: string; severidade: string; mensagem: string }[])
      .map((a) => ({ item_id: i.id, ambiente: i.ambiente, codigo: a.codigo, severidade: a.severidade, mensagem: a.mensagem }))),
    ...(opcoes.completo ? {
      controle_interno: {
        semaforo_margem: String(c.semaforo ?? 'VERDE').toLowerCase(),
        margem_liquida_pct: n2(c.margemLiquidaPct),
        precisa_liberacao_admin: lib.pendente,
        liberado: lib.liberado,
        motivos_liberacao: lib.motivos,
      },
    } : {}),
  };
}
