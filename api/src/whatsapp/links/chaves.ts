/**
 * Chaves fixas dos links do site (Gabriel, 19/12/2026: "o robô manda o site como portfólio"). A lista é fechada: nada de criar modelo com nome parecido.
 * A IA só fala em chaves; o endereço sempre vem do cadastro, montado pelo código.
 */
export const CHAVES_GERAIS = ['SITE', 'PORTFOLIO', 'CORTINAS', 'PERSIANAS', 'INSTAGRAM'] as const;

export type CategoriaModelo = 'CORTINA' | 'PERSIANA' | 'ESPECIAL';

export const MODELOS = [
  { chave: 'WAVE', nome: 'Wave', categoria: 'CORTINA' },
  { chave: 'PREGA_MACHO', nome: 'Prega Macho', categoria: 'CORTINA' },
  { chave: 'FRANZIDA', nome: 'Franzida', categoria: 'CORTINA' },
  { chave: 'ROLO_TELA_SOLAR', nome: 'Rolô Tela Solar', categoria: 'PERSIANA' },
  { chave: 'ROLO_BLACKOUT', nome: 'Rolô Blackout', categoria: 'PERSIANA' },
  { chave: 'CAIXA_BOX', nome: 'Caixa Box', categoria: 'PERSIANA' },
  { chave: 'DOUBLE_VISION', nome: 'Double Vision', categoria: 'PERSIANA' },
  { chave: 'ROMANA', nome: 'Romana', categoria: 'PERSIANA' },
  { chave: 'CELULAR', nome: 'Celular', categoria: 'PERSIANA' },
  { chave: 'PH_25', nome: 'PH 25 mm', categoria: 'PERSIANA' },
  { chave: 'PH_50', nome: 'PH 50 mm', categoria: 'PERSIANA' },
  { chave: 'PAINEL', nome: 'Painel', categoria: 'PERSIANA' },
  { chave: 'VERTICAL', nome: 'Vertical', categoria: 'PERSIANA' },
  { chave: 'SHANGRILA', nome: 'Shangrilá', categoria: 'PERSIANA' },
  { chave: 'MOTORIZACAO', nome: 'Motorização', categoria: 'ESPECIAL' },
  { chave: 'IRREGULAR', nome: 'Irregular', categoria: 'ESPECIAL' },
  { chave: 'PE_DIREITO', nome: 'Pé Direito', categoria: 'ESPECIAL' },
] as const satisfies readonly { chave: string; nome: string; categoria: CategoriaModelo }[];

export type ChaveGeral = (typeof CHAVES_GERAIS)[number];
export type ChaveModelo = (typeof MODELOS)[number]['chave'];
export type ChaveLink = ChaveGeral | ChaveModelo;

/** As 22 chaves, na ordem da tela (gerais primeiro). */
export const TODAS_CHAVES: readonly ChaveLink[] = [...CHAVES_GERAIS, ...MODELOS.map((m) => m.chave)];

const NOMES_GERAIS: Record<ChaveGeral, string> = { SITE: 'Site', PORTFOLIO: 'Portfólio', CORTINAS: 'Cortinas', PERSIANAS: 'Persianas', INSTAGRAM: 'Instagram' };

export const ehChaveLink = (x: unknown): x is ChaveLink => typeof x === 'string' && (TODAS_CHAVES as readonly string[]).includes(x);
export const ehChaveModelo = (x: unknown): x is ChaveModelo => MODELOS.some((m) => m.chave === x);

/** Nome de exibição ("Caixa Box", "Instagram"). */
export function nomeDaChave(chave: ChaveLink): string {
  const m = MODELOS.find((x) => x.chave === chave);
  return m ? m.nome : NOMES_GERAIS[chave as ChaveGeral];
}

export const categoriaDaChave = (chave: ChaveLink): CategoriaModelo | null => MODELOS.find((x) => x.chave === chave)?.categoria ?? null;

/** Slug de rastreio: chave em minúsculas com hífen (CAIXA_BOX -> caixa-box). */
export const slugDaChave = (chave: ChaveLink): string => chave.toLowerCase().replace(/_/g, '-');

/** Endereço sem o rastreio e sem a query: protocolo + host + caminho + âncora. É o que o log guarda. */
export function urlCanonica(url: string): string {
  const u = new URL(url);
  u.search = '';
  return u.toString();
}

/**
 * Chave de comparação de PÁGINA: host sem "www.", caminho sem a barra final, âncora (âncoras diferentes são links diferentes).
 * Duas URLs com a mesma chave são a mesma página para o cliente.
 */
export function chaveDaPagina(url: string): string {
  const u = new URL(url);
  const caminho = u.pathname.replace(/\/+$/, '');
  return `${u.hostname.toLowerCase().replace(/^www\./, '')}${caminho}${u.hash}`;
}

/** Acrescenta `?wa=<slug>` ANTES da âncora (a classe URL cuida da ordem). Instagram vai sem parâmetro. */
export function urlComRastreio(url: string, chave: ChaveLink): string {
  if (chave === 'INSTAGRAM') return url;
  const u = new URL(url);
  u.searchParams.set('wa', slugDaChave(chave));
  return u.toString();
}
