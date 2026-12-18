/**
 * Etiquetas de setor do chat (Gabriel, 16/12/2026): selo colorido na mensagem para bater o olho e saber de qual setor veio.
 * Mecanismo geral: para um setor novo, basta acrescentar uma linha aqui (e, se quiser, os canais dele em `canais`).
 * Hoje só FINANCEIRO; o aviso vai para #Financeiro e também para #Geral com a etiqueta.
 */
export const ETIQUETAS = {
  FINANCEIRO: { nome: 'FINANCEIRO', cor: '#15803d', canais: ['financeiro', 'geral'] },
  /** Avisos da Agenda (ex.: reunião cancelada por duplicidade) vão por conversa direta do Sistema com o responsável. */
  AGENDA: { nome: 'AGENDA', cor: '#7c3aed', canais: [] },
  /** Atendimento WhatsApp com IA (0.0.136): alertas de teto de gasto, pausa e conversa passada para o Gabriel. Só no #Geral. */
  ATENDIMENTO_IA: { nome: 'ATENDIMENTO IA', cor: '#0e7490', canais: ['geral'] },
} as const satisfies Record<string, { nome: string; cor: string; canais: readonly string[] }>;

export type SetorEtiqueta = keyof typeof ETIQUETAS;

export const etiquetaDe = (setor: string | null | undefined) =>
  setor && setor in ETIQUETAS ? { setor, nome: ETIQUETAS[setor as SetorEtiqueta].nome, cor: ETIQUETAS[setor as SetorEtiqueta].cor } : null;
