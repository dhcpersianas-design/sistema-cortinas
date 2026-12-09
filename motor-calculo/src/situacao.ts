/**
 * Situação do orçamento na lista (Gabriel, 30/11/2026): bolinhas coloridas em ordem de importância.
 *   1º Não enviado (criado e ainda não enviado; pisca pedindo atenção)
 *   2º Aguardando retorno do cliente (enviado, aguardando medição ou em negociação)
 *      Se marcado "quente" (prestes a fechar, 09/12/2026), sobe para o topo dos amarelos (ordem 1,5) e ganha o foguinho.
 *   3º Pedido fechado (azul) + etapa tirada do pedido: em produção, aguardando instalação, entregue
 *   por último: Não fechou (perdido, vencido ou pedido cancelado), que fica arquivado
 * A mesma regra roda na API (ordem da lista) e no aparelho (lista sem internet).
 */

export type Situacao = 'NAO_ENVIADO' | 'AGUARDANDO_RETORNO' | 'PEDIDO_FECHADO' | 'NAO_FECHOU';
export type EtapaPedido = 'EM_PRODUCAO' | 'AGUARDANDO_INSTALACAO' | 'ENTREGUE';

export const SITUACOES: { valor: Situacao; nome: string; descricao: string; arquivado: boolean }[] = [
  { valor: 'NAO_ENVIADO', nome: 'Não enviado', descricao: 'Criado e ainda não enviado ao cliente', arquivado: false },
  { valor: 'AGUARDANDO_RETORNO', nome: 'Aguardando retorno', descricao: 'Enviado, esperando a resposta do cliente', arquivado: false },
  { valor: 'PEDIDO_FECHADO', nome: 'Pedido fechado', descricao: 'Aprovado: em produção, aguardando instalação ou entregue', arquivado: false },
  { valor: 'NAO_FECHOU', nome: 'Não fechou', descricao: 'Perdido ou vencido (fica arquivado)', arquivado: true },
];

export const NOME_ETAPA: Record<EtapaPedido, string> = {
  EM_PRODUCAO: 'Em produção', AGUARDANDO_INSTALACAO: 'Aguardando instalação', ENTREGUE: 'Entregue',
};

export type EntradaSituacao = {
  /** Status da versão mais nova do orçamento. */
  status: string;
  /** Status operacional do pedido do projeto (null = ainda não virou pedido). */
  pedidoStatus?: string | null;
  /** Pedido já existe (no aparelho só se sabe o id). */
  pedidoId?: string | null;
  instalacaoRealizada?: string | null;
  /** Marcado como quente (só vale para Aguardando retorno). */
  quente?: boolean | null;
};

export type ResultadoSituacao = { situacao: Situacao; etapa: EtapaPedido | null; ordem: number; arquivado: boolean; quente?: boolean };

const STATUS_ENVIADO = new Set(['ENVIADO', 'AGUARDANDO_MEDICAO', 'EM_NEGOCIACAO']);

/** Etapa do pedido a partir do andamento já registrado (compras, produção, agenda e aceite). */
export function etapaPedido(pedidoStatus: string | null | undefined, instalacaoRealizada?: string | null): EtapaPedido {
  if (instalacaoRealizada || pedidoStatus === 'INSTALADO_CONCLUIDO') return 'ENTREGUE';
  if (pedidoStatus === 'PRONTO_ESTOQUE' || pedidoStatus === 'INSTALACAO_AGENDADA') return 'AGUARDANDO_INSTALACAO';
  // Conferência de medidas, aguardando sinal, em compra e em produção: o pedido está sendo feito.
  return 'EM_PRODUCAO';
}

export function situacaoOrcamento(e: EntradaSituacao): ResultadoSituacao {
  const temPedido = Boolean(e.pedidoStatus || e.pedidoId);
  if (e.pedidoStatus === 'CANCELADO') return { situacao: 'NAO_FECHOU', etapa: null, ordem: 6, arquivado: true };
  // O pedido manda: mesmo com um aditivo em rascunho, o projeto já é pedido fechado.
  if (temPedido || e.status === 'APROVADO') {
    const etapa = etapaPedido(e.pedidoStatus, e.instalacaoRealizada);
    return { situacao: 'PEDIDO_FECHADO', etapa, ordem: { EM_PRODUCAO: 3, AGUARDANDO_INSTALACAO: 4, ENTREGUE: 5 }[etapa], arquivado: false };
  }
  if (e.status === 'RASCUNHO') return { situacao: 'NAO_ENVIADO', etapa: null, ordem: 1, arquivado: false };
  if (STATUS_ENVIADO.has(e.status)) {
    const quente = Boolean(e.quente);
    return { situacao: 'AGUARDANDO_RETORNO', etapa: null, ordem: quente ? 1.5 : 2, arquivado: false, quente };
  }
  return { situacao: 'NAO_FECHOU', etapa: null, ordem: 6, arquivado: true };
}

/** Filtro da lista: ATIVOS (padrão, sem os arquivados), ARQUIVADOS, TODOS ou uma situação. */
export type FiltroSituacao = 'ATIVOS' | 'ARQUIVADOS' | 'TODOS' | Situacao;

export function passaNoFiltro(r: ResultadoSituacao, filtro: FiltroSituacao | '' | undefined): boolean {
  if (!filtro || filtro === 'ATIVOS') return !r.arquivado;
  if (filtro === 'TODOS') return true;
  if (filtro === 'ARQUIVADOS') return r.arquivado;
  return r.situacao === filtro;
}

/**
 * Ordena do mais importante para o menos; empate: o mexido por último primeiro
 * (sem data = feito agora no aparelho, ainda não enviado ao servidor).
 */
export function ordenarPorImportancia<T extends { ordem: number; atualizadoEm?: string | Date | null }>(lista: T[]): T[] {
  const quando = (x: T) => (x.atualizadoEm == null ? '9999' : new Date(x.atualizadoEm).toISOString());
  return [...lista].sort((a, b) => a.ordem - b.ordem || quando(b).localeCompare(quando(a)));
}
