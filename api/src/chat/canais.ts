import type { Perfil } from '../db/schema.js';

/**
 * Canais fixos do chat interno (Gabriel, 08/12/2026). Quem vê cada canal depende do perfil.
 * Administrador e Gerente Geral veem todos e postam em todos, inclusive Avisos (09/12/2026). Os cargos antigos (VENDEDOR, FINANCEIRO,
 * AUXILIAR, AGENDA, SOCIAL) estão aposentados e inativos; ficam nas listas só para o histórico e os testes antigos.
 */
export const CANAIS = [
  { id: 'geral', nome: 'Geral', descricao: 'Conversa de toda a equipe', perfis: null },
  { id: 'avisos', nome: 'Avisos da Administração', descricao: 'Só Administrador e Gerente postam', perfis: null },
  { id: 'vendas', nome: 'Vendas', descricao: 'Orçamentos e clientes', perfis: ['ADMIN', 'GERENTE', 'MASTER_VENDAS', 'VENDEDOR', 'AUXILIAR'] },
  { id: 'financeiro', nome: 'Financeiro', descricao: 'Contas, recebimentos e relatórios', perfis: ['ADMIN', 'GERENTE', 'FINANCEIRO'] },
  { id: 'agenda', nome: 'Agenda - Visitas e Instalações', descricao: 'Medições e instalações', perfis: ['ADMIN', 'GERENTE', 'MASTER_VENDAS', 'AGENDA', 'VENDEDOR', 'AUXILIAR'] },
  { id: 'social', nome: 'Social Mídia', descricao: 'Postagens, criativos e campanhas', perfis: ['ADMIN', 'GERENTE', 'MASTER_VENDAS', 'SOCIAL'] },
] as const satisfies readonly { id: string; nome: string; descricao: string; perfis: readonly Perfil[] | null }[];

export type CanalId = (typeof CANAIS)[number]['id'];

export function canaisDoPerfil(perfil: Perfil) {
  return CANAIS.filter((c) => c.perfis === null || (c.perfis as readonly Perfil[]).includes(perfil));
}
export const podeVerCanal = (perfil: Perfil, canal: string) => canaisDoPerfil(perfil).some((c) => c.id === canal);
/** `avisos` = pode postar em Avisos (Administrador sempre; Gerente Geral se o interruptor estiver ligado). */
export const podePostarNoCanal = (perfil: Perfil, canal: string, avisos: boolean = perfil === 'ADMIN' || perfil === 'GERENTE') => podeVerCanal(perfil, canal) && (canal !== 'avisos' || avisos);

/** Conversa direta: chave única do par (ids em ordem). */
export const chaveDireta = (a: string, b: string) => `d:${[a, b].sort().join(':')}`;
export const ehDireta = (conversa: string) => conversa.startsWith('d:');
export const outroDaDireta = (conversa: string, eu: string) => conversa.slice(2).split(':').find((x) => x !== eu) ?? null;
export const participaDaDireta = (conversa: string, eu: string) => conversa.slice(2).split(':').includes(eu);

/** O chat bloqueia o envio de senhas ("senha: ..."). */
export const TEM_SENHA = /\bsenha\s*[:=]/i;
