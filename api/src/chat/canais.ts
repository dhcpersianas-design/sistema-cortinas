import type { Perfil } from '../db/schema.js';

/**
 * Canais fixos do chat interno (Gabriel, 08/12/2026). Quem vê cada canal depende do perfil.
 * Administrador e Gerente Geral veem todos. Em "Avisos da Administração" só o Administrador posta.
 */
export const CANAIS = [
  { id: 'geral', nome: 'Geral', descricao: 'Conversa de toda a equipe', perfis: null },
  { id: 'avisos', nome: 'Avisos da Administração', descricao: 'Só o Administrador posta', perfis: null },
  { id: 'vendas', nome: 'Vendas', descricao: 'Orçamentos e clientes', perfis: ['ADMIN', 'GERENTE', 'VENDEDOR', 'AUXILIAR'] },
  { id: 'financeiro', nome: 'Financeiro', descricao: 'Contas, recebimentos e relatórios', perfis: ['ADMIN', 'GERENTE', 'FINANCEIRO'] },
  { id: 'agenda', nome: 'Agenda - Visitas e Instalações', descricao: 'Medições e instalações', perfis: ['ADMIN', 'GERENTE', 'AGENDA', 'VENDEDOR', 'AUXILIAR'] },
  { id: 'social', nome: 'Social Mídia', descricao: 'Postagens, criativos e campanhas', perfis: ['ADMIN', 'GERENTE', 'SOCIAL'] },
] as const satisfies readonly { id: string; nome: string; descricao: string; perfis: readonly Perfil[] | null }[];

export type CanalId = (typeof CANAIS)[number]['id'];

export function canaisDoPerfil(perfil: Perfil) {
  return CANAIS.filter((c) => c.perfis === null || (c.perfis as readonly Perfil[]).includes(perfil));
}
export const podeVerCanal = (perfil: Perfil, canal: string) => canaisDoPerfil(perfil).some((c) => c.id === canal);
export const podePostarNoCanal = (perfil: Perfil, canal: string) => podeVerCanal(perfil, canal) && (canal !== 'avisos' || perfil === 'ADMIN' || perfil === 'GERENTE');

/** Conversa direta: chave única do par (ids em ordem). */
export const chaveDireta = (a: string, b: string) => `d:${[a, b].sort().join(':')}`;
export const ehDireta = (conversa: string) => conversa.startsWith('d:');
export const outroDaDireta = (conversa: string, eu: string) => conversa.slice(2).split(':').find((x) => x !== eu) ?? null;
export const participaDaDireta = (conversa: string, eu: string) => conversa.slice(2).split(':').includes(eu);

/** O chat bloqueia o envio de senhas ("senha: ..."). */
export const TEM_SENHA = /\bsenha\s*[:=]/i;
