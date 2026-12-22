/**
 * Atalhos de teclado (0.0.166, Gabriel 22/12/2026). Valem para a empresa toda; o Presidente troca as teclas.
 * No navegador do Windows a tecla Fn não existe e Ctrl+N/T/W são do Chrome: os atalhos usam Alt + letra/número
 * (ou Alt + Shift + letra). Ctrl+S (salvar a tela aberta) é fixo.
 * Cada ação só aparece/funciona para quem tem a permissão do item de menu correspondente.
 */
export type AcaoAtalho = { id: string; titulo: string; href: string; permissao: string; padrao: string };

export const ACOES: AcaoAtalho[] = [
  { id: 'novo-cliente', titulo: 'Cadastrar cliente', href: '/clientes?c=novo', permissao: 'clientes.ver', padrao: 'Alt+C' },
  { id: 'novo-orcamento', titulo: 'Novo orçamento', href: '/orcamentos?novo=1', permissao: 'orcamentos.proprios', padrao: 'Alt+O' },
  { id: 'agenda-medicao', titulo: 'Incluir na agenda (marcar medição)', href: '/agenda?marcar=medicao', permissao: 'medicoes.proprias', padrao: 'Alt+A' },
  { id: 'agenda-reuniao', titulo: 'Incluir na agenda (marcar reunião)', href: '/agenda?marcar=reuniao', permissao: 'medicoes.proprias', padrao: 'Alt+R' },
  { id: 'pedidos', titulo: 'Pedidos', href: '/pedidos', permissao: 'pedidos.proprios', padrao: 'Alt+P' },
  { id: 'inicio', titulo: 'Tela inicial', href: '/', permissao: '', padrao: 'Alt+I' },
  { id: 'orcamentos', titulo: 'Lista de orçamentos', href: '/orcamentos', permissao: 'orcamentos.proprios', padrao: 'Alt+Q' },
  { id: 'clientes', titulo: 'Lista de clientes', href: '/clientes', permissao: 'clientes.ver', padrao: 'Alt+L' },
  { id: 'agenda', titulo: 'Agenda', href: '/agenda', permissao: 'medicoes.proprias', padrao: 'Alt+G' },
  { id: 'catalogo', titulo: 'Catálogo', href: '/catalogo', permissao: 'catalogo.ver', padrao: 'Alt+K' },
  { id: 'novo-produto', titulo: 'Novo produto ou serviço', href: '/catalogo/novo', permissao: 'catalogo.editar', padrao: 'Alt+N' },
  { id: 'fornecedores', titulo: 'Fornecedores', href: '/fornecedores', permissao: 'fornecedores.ver', padrao: 'Alt+U' },
  { id: 'compras', titulo: 'Compras e produção', href: '/compras', permissao: 'compras.gerenciar', padrao: 'Alt+B' },
  { id: 'financeiro', titulo: 'Financeiro', href: '/financeiro', permissao: 'financeiro.gerenciar', padrao: 'Alt+Y' },
  { id: 'relatorios', titulo: 'Relatórios', href: '/relatorios', permissao: 'relatorios.ver', padrao: 'Alt+S' },
  { id: 'pos-venda', titulo: 'Pós-venda', href: '/pos-venda', permissao: 'pedidos.proprios', padrao: 'Alt+V' },
  { id: 'mensagens', titulo: 'Mensagens rápidas', href: '/mensagens-rapidas', permissao: 'orcamentos.proprios', padrao: 'Alt+M' },
  { id: 'chat', titulo: 'Chat', href: '/chat', permissao: 'chat.usar', padrao: 'Alt+T' },
  { id: 'equipe', titulo: 'Equipe', href: '/equipe', permissao: 'usuarios.gerenciar', padrao: 'Alt+J' },
  { id: 'atalhos', titulo: 'Atalhos de teclado', href: '/atalhos', permissao: '', padrao: 'Alt+1' },
];

/** Combinações que o navegador toma para ele (menu do Chrome/Edge): não deixamos escolher. */
export const RESERVADAS = ['Alt+D', 'Alt+F', 'Alt+E', 'Alt+Shift+D', 'Alt+Shift+F', 'Alt+Shift+E'];

const FORMATO = /^Alt\+(Shift\+)?[A-Z0-9]$/;

export function tecladoValido(t: string): boolean { return FORMATO.test(t); }

/** Combinação do evento ("Alt+C", "Alt+Shift+C") ou null se não for Alt + letra/número. Usa `code` (vale em qualquer layout). */
export function teclaDoEvento(ev: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; code: string }): string | null {
  if (!ev.altKey || ev.ctrlKey || ev.metaKey) return null;
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(ev.code);
  if (!m) return null;
  return `Alt+${ev.shiftKey ? 'Shift+' : ''}${m[1] ?? m[2]}`;
}

/** Tecla de cada ação: o que o Presidente trocou ("" = sem atalho) ou o padrão. */
export function teclasEfetivas(trocadas: Record<string, string> | null | undefined): Record<string, string> {
  const r: Record<string, string> = {};
  for (const a of ACOES) r[a.id] = trocadas && a.id in trocadas ? trocadas[a.id]! : a.padrao;
  return r;
}

/** Texto para o usuário: "Alt + C". */
export function mostrarTecla(t: string): string { return t ? t.split('+').join(' + ') : 'sem atalho'; }

/** Motivo de a tecla não poder ser usada na ação `id` (ou null se pode). */
export function problemaDaTecla(tecla: string, id: string, atuais: Record<string, string>): string | null {
  if (!tecla) return null;
  if (!tecladoValido(tecla)) return 'Use Alt + uma letra ou número.';
  if (RESERVADAS.includes(tecla)) return `${mostrarTecla(tecla)} é do navegador (abre o menu dele). Escolha outra.`;
  const outra = ACOES.find((a) => a.id !== id && atuais[a.id] === tecla);
  if (outra) return `${mostrarTecla(tecla)} já é de "${outra.titulo}".`;
  return null;
}

/** Só as diferenças do padrão (é o que vai para o banco). */
export function soTrocadas(efetivas: Record<string, string>): Record<string, string> {
  const r: Record<string, string> = {};
  for (const a of ACOES) if (efetivas[a.id] !== a.padrao) r[a.id] = efetivas[a.id] ?? '';
  return r;
}

const ROTULO_SALVAR = /^\s*(salvar|gravar|marcar|criar|cadastrar|incluir|confirmar|registrar|concluir)\b/i;

function visivel(el: HTMLElement): boolean {
  return !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}

/**
 * Ctrl+S: acha o botão de salvar da tela aberta. Ordem: botão marcado com data-atalho-salvar; botão de enviar do
 * formulário onde está o cursor; botão de salvar numa janela aberta; botão "Salvar…" da tela. Janela sempre vem antes
 * da tela (é o que está por cima). Devolve null se não houver nada para salvar.
 */
export function acharBotaoSalvar(doc: Document): HTMLElement | null {
  const botoes = (raiz: ParentNode) => Array.from(raiz.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"]')).filter(visivel);
  const marcado = botoes(doc).filter((b) => b.hasAttribute('data-atalho-salvar')).pop();
  if (marcado) return marcado;
  const foco = doc.activeElement as HTMLElement | null;
  const form = foco?.closest('form');
  if (form) {
    const enviar = botoes(form).find((b) => (b as HTMLButtonElement).type === 'submit');
    if (enviar) return enviar;
  }
  const janelas = Array.from(doc.querySelectorAll<HTMLElement>('[role="dialog"], [data-janela], .fixed.inset-0')).filter(visivel);
  for (const j of janelas.reverse()) {
    const b = botoes(j).filter((x) => ROTULO_SALVAR.test(x.textContent ?? '')).pop();
    if (b) return b;
  }
  const main = doc.querySelector('main') ?? doc;
  return botoes(main).find((b) => /^\s*salvar\b/i.test(b.textContent ?? '')) ?? null;
}
