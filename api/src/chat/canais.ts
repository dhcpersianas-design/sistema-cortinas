import type { Perfil } from '../db/schema.js';

/**
 * Canais fixos do chat interno (Gabriel, 08/12/2026). Desde 16/12/2026 canais e avisos do sistema são SÓ do Presidente (ADMIN):
 * Funcionário vê apenas as conversas diretas dele (lista, busca, abrir, não lidas, menção, tempo real e aviso na tela).
 * `icone` = padrão por tipo de canal; o Presidente pode trocar por canal e empresa (tabela chat_canais_icone).
 */
export const CANAIS = [
  { id: 'geral', nome: 'Geral', descricao: 'Conversa de toda a equipe', icone: 'pessoas', perfis: ['ADMIN'] },
  { id: 'avisos', nome: 'Avisos da Administração', descricao: 'Avisos da Administração', icone: 'megafone', perfis: ['ADMIN'] },
  { id: 'vendas', nome: 'Vendas', descricao: 'Orçamentos e clientes', icone: 'etiqueta', perfis: ['ADMIN'] },
  { id: 'financeiro', nome: 'Financeiro', descricao: 'Contas, recebimentos e relatórios', icone: 'banco', perfis: ['ADMIN'] },
  { id: 'agenda', nome: 'Agenda - Visitas e Instalações', descricao: 'Medições e instalações', icone: 'calendario', perfis: ['ADMIN'] },
  { id: 'social', nome: 'Social Mídia', descricao: 'Postagens, criativos e campanhas', icone: 'camera', perfis: ['ADMIN'] },
] as const satisfies readonly { id: string; nome: string; descricao: string; icone: string; perfis: readonly Perfil[] }[];

/** Ícones que o Presidente pode escolher (a tela desenha cada um com lucide). */
export const ICONES_CANAL = ['pessoas', 'megafone', 'etiqueta', 'carrinho', 'banco', 'dinheiro', 'calendario', 'camera', 'mensagem', 'estrela', 'ferramenta', 'hash'] as const;
export type IconeCanal = (typeof ICONES_CANAL)[number];

/** Remetente fixo das mensagens automáticas do sistema (não é usuário de verdade). */
export const SISTEMA_ID = '00000000-0000-0000-0000-000000000000';
export const SISTEMA_NOME = 'Sistema';
export const SISTEMA_PERFIL = 'SISTEMA';

export type CanalId = (typeof CANAIS)[number]['id'];

export function canaisDoPerfil(perfil: Perfil) {
  return CANAIS.filter((c) => (c.perfis as readonly Perfil[]).includes(perfil));
}

/**
 * Quem acessa o chat: o cargo e a permissão por usuário "Lê avisos financeiros" (Gabriel, 16/12/2026; ligada pelo Presidente na Equipe).
 * Essa permissão libera SÓ LEITURA do canal #Financeiro (onde caem os avisos financeiros do Sistema); não abre nenhum outro canal e não permite escrever.
 */
export type AcessoChat = { perfil: Perfil; lerAvisosFinanceiros?: boolean | null; modoAuditoria?: boolean | null };
export const CANAL_LEITURA_FINANCEIRA = 'financeiro';
/** Canais que a pessoa vê (cargo + permissão de leitura financeira). */
export function canaisDe(a: AcessoChat) {
  // 0.0.118 (Gabriel, 16/12/2026): em Modo Auditoria o Funcionário VÊ todos os canais (só leitura; postar segue só pelo cargo).
  if (a.modoAuditoria && a.perfil === 'MASTER_VENDAS') return [...CANAIS];
  const base = canaisDoPerfil(a.perfil);
  // Atendente - Nível 1 nunca lê avisos do sistema (16/12/2026), mesmo que a chave fique ligada por engano.
  if (a.lerAvisosFinanceiros && a.perfil !== 'ATENDENTE' && !base.some((c) => c.id === CANAL_LEITURA_FINANCEIRA)) {
    return [...base, ...CANAIS.filter((c) => c.id === CANAL_LEITURA_FINANCEIRA)];
  }
  return base;
}
export const podeVerCanal = (a: AcessoChat, canal: string) => canaisDe(a).some((c) => c.id === canal);
/** Postar/apagar/resolver: só o cargo vale; a permissão de leitura financeira nunca escreve. `avisos` = pode postar em Avisos (Administrador sempre; Gerente Geral se o interruptor estiver ligado). */
export const podePostarNoCanal = (perfil: Perfil, canal: string, avisos: boolean = perfil === 'ADMIN') => podeVerCanal({ perfil }, canal) && (canal !== 'avisos' || avisos);

/** Conversa direta: chave única do par (ids em ordem). */
export const chaveDireta = (a: string, b: string) => `d:${[a, b].sort().join(':')}`;
export const ehDireta = (conversa: string) => conversa.startsWith('d:');
export const outroDaDireta = (conversa: string, eu: string) => conversa.slice(2).split(':').find((x) => x !== eu) ?? null;
export const participaDaDireta = (conversa: string, eu: string) => conversa.slice(2).split(':').includes(eu);

/** O chat bloqueia o envio de senhas ("senha: ..."). */
export const TEM_SENHA = /\bsenha\s*[:=]/i;
