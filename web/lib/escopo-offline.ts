/**
 * Escopo dos dados guardados no aparelho (Gabriel, 23/12/2026; cargo Presencial).
 * Tablet com várias contas (ex.: Presidente e Presencial): a conta Presencial guarda os dados dela num banco local PRÓPRIO
 * (e num cache de catálogo próprio no service worker), para nunca ler o que o Presidente deixou no aparelho (custo, margem etc.).
 * Não acrescenta apagamento: a limpeza de cópias ao sair (lib/empresa-offline.ts) é a de sempre e o trabalho pendente nunca é apagado. As demais contas seguem no banco de sempre (escopo nulo).
 */
let escopo: string | null = null;

export const escopoOffline = () => escopo;
export function definirEscopoOffline(e: string | null) { escopo = e; }
export const sufixoEscopo = () => (escopo ? `-${escopo}` : '');
