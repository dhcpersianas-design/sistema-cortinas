import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { Permissao } from './permissoes.js';

/**
 * Permissões por cargo, ajustáveis pelo Presidente SEM código (Gabriel, 16/12/2026; hoje só o Atendente - Nível 1).
 * Cada interruptor liga um grupo de permissões. O PADRÃO fica aqui no código; só as escolhas DIFERENTES do padrão ficam
 * gravadas (tabela permissoes_cargo), POR EMPRESA: o que se muda numa empresa não vale em nenhuma outra.
 * Nunca entram aqui (nenhum interruptor concede): usuarios.gerenciar, whatsapp.enviar, parametros.editar, backups.gerenciar,
 * financeiro.configurar, gerente.permissoes, logs, precos/catalogo.editar/excluir, canais e avisos do chat (chat.avisos).
 */
export interface InterruptorCargo {
  chave: string;
  grupo: string;
  nome: string;
  ajuda: string;
  perms: readonly Permissao[];
  padrao: boolean;
}

export const CARGOS_CONFIGURAVEIS = ['ATENDENTE'] as const;
export type CargoConfiguravel = (typeof CARGOS_CONFIGURAVEIS)[number];

/** Permissões fixas do Atendente: o atendimento básico (não aparecem como interruptor). */
export const BASE_ATENDENTE: readonly Permissao[] = [
  'chat.usar', 'clientes.ver', 'clientes.editar', 'orcamentos.proprios', 'medicoes.proprias', 'calculo.usar',
];

export const GRUPOS_CARGO: { id: string; nome: string }[] = [
  { id: 'orcamentos', nome: 'Orçamentos' }, { id: 'clientes', nome: 'Clientes e pedidos' }, { id: 'agenda', nome: 'Agenda' },
  { id: 'catalogo', nome: 'Catálogo e custos' }, { id: 'financeiro', nome: 'Financeiro' },
];

export const INTERRUPTORES_ATENDENTE: readonly InterruptorCargo[] = [
  { chave: 'catalogo_ver', grupo: 'catalogo', nome: 'Consultar o catálogo (sem custo)', padrao: true,
    ajuda: 'Escolher produtos no orçamento e abrir o catálogo só para olhar.', perms: ['catalogo.ver'] },
  { chave: 'orc_pdf', grupo: 'orcamentos', nome: 'Abrir o PDF do orçamento', padrao: true,
    ajuda: 'Ver o PDF na tela para conferir (não envia ao cliente).', perms: ['proposta.pdf'] },
  { chave: 'orc_enviar', grupo: 'orcamentos', nome: 'Enviar e aprovar orçamento', padrao: false,
    ajuda: 'Desligado: o orçamento dele fica sempre em rascunho até um Funcionário ou o Presidente enviar.', perms: ['orcamentos.enviar'] },
  { chave: 'orc_todos', grupo: 'orcamentos', nome: 'Ver orçamentos de todos', padrao: false,
    ajuda: 'Desligado: vê só os orçamentos que ele mesmo montou.', perms: ['orcamentos.todos'] },
  { chave: 'orc_excluir', grupo: 'orcamentos', nome: 'Excluir orçamento', padrao: false, ajuda: 'Excluir orçamento perdido.', perms: ['orcamentos.excluir'] },
  { chave: 'cli_todos', grupo: 'clientes', nome: 'Ver clientes de todos', padrao: false,
    ajuda: 'Desligado: vê só os clientes que ele cadastrou.', perms: ['clientes.todos'] },
  { chave: 'ped_ver', grupo: 'clientes', nome: 'Ver pedidos dos próprios clientes', padrao: false,
    ajuda: 'Acompanhar o pedido dos clientes dele.', perms: ['pedidos.proprios'] },
  { chave: 'agenda_todas', grupo: 'agenda', nome: 'Ver a agenda de todos', padrao: false,
    ajuda: 'Desligado: vê só os compromissos atribuídos a ele.', perms: ['medicoes.todas'] },
  { chave: 'custos_ver', grupo: 'catalogo', nome: 'Ver custos de fábrica', padrao: false,
    ajuda: 'Somente leitura; cada consulta fica no log.', perms: ['custos.ver'] },
  { chave: 'financeiro', grupo: 'financeiro', nome: 'Financeiro e relatórios', padrao: false,
    ajuda: 'Contas a pagar e a receber, DRE e relatórios (a aba Configurar continua só do Presidente).', perms: ['financeiro.gerenciar', 'relatorios.ver'] },
  { chave: 'terceirizados', grupo: 'financeiro', nome: 'Serviços terceirizados', padrao: false,
    ajuda: 'Instalações feitas para outra empresa.', perms: ['terceirizados.gerenciar'] },
];

const POR_CARGO: Record<CargoConfiguravel, readonly InterruptorCargo[]> = { ATENDENTE: INTERRUPTORES_ATENDENTE };
const BASE_POR_CARGO: Record<CargoConfiguravel, readonly Permissao[]> = { ATENDENTE: BASE_ATENDENTE };

export const ehCargoConfiguravel = (p: string): p is CargoConfiguravel => (CARGOS_CONFIGURAVEIS as readonly string[]).includes(p);
export const interruptoresDe = (c: CargoConfiguravel) => POR_CARGO[c];
export const chaveValidaDe = (c: CargoConfiguravel, chave: string) => POR_CARGO[c].some((i) => i.chave === chave);
export const padraoDe = (c: CargoConfiguravel, chave: string) => POR_CARGO[c].find((i) => i.chave === chave)?.padrao ?? false;

/** Escolhas gravadas (diferentes do padrão): "loja|cargo|chave" -> ligado. Recarregado do banco a cada poucos segundos. */
let escolhas = new Map<string, boolean>();
let carregadoEm = 0;
const VALIDADE_MS = 2000;
const k = (loja: string, cargo: string, chave: string) => `${loja}|${cargo}|${chave}`;

export async function carregarPermissoesCargo(db: Banco): Promise<void> {
  const { rows } = await db.execute<{ loja_id: string; perfil: string; chave: string; ligado: boolean }>(sql`SELECT loja_id, perfil, chave, ligado FROM permissoes_cargo`);
  escolhas = new Map(rows.map((r) => [k(r.loja_id, r.perfil, r.chave), r.ligado]));
  carregadoEm = Date.now();
}

/** Chamado a cada requisição: recarrega se o estado está velho (a mudança vale na próxima ação de quem está logado). */
export async function atualizarPermissoesCargoSeVelho(db: Banco): Promise<void> {
  if (Date.now() - carregadoEm < VALIDADE_MS) return;
  carregadoEm = Date.now();
  try { await carregarPermissoesCargo(db); } catch { carregadoEm = 0; }
}

/** Estado de cada interruptor do cargo NA EMPRESA (padrão, salvo se o Presidente mudou). */
export function estadoDoCargo(lojaId: string, cargo: CargoConfiguravel): Map<string, boolean> {
  return new Map(POR_CARGO[cargo].map((i) => [i.chave, escolhas.get(k(lojaId, cargo, i.chave)) ?? i.padrao]));
}

/** Permissões do cargo na empresa: base fixa + grupos dos interruptores ligados. */
export function permissoesDoCargo(lojaId: string | undefined, cargo: CargoConfiguravel): Set<Permissao> {
  const p = new Set<Permissao>(BASE_POR_CARGO[cargo]);
  for (const i of POR_CARGO[cargo]) {
    const ligado = lojaId ? (escolhas.get(k(lojaId, cargo, i.chave)) ?? i.padrao) : i.padrao;
    if (ligado) for (const x of i.perms) p.add(x);
  }
  return p;
}
