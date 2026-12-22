/**
 * Botões flutuantes (Catálogo, Site, Instagram) não podem tapar botões da tela (vistoria 22/12/2026, 0.0.178).
 * Quando um deles está em cima de algo clicável, ele fica quase transparente e deixa o toque passar; ao rolar a tela
 * e sobrar espaço livre, volta ao normal. Esta função diz se um elemento (ou o que o contém) é clicável.
 */
export const SELETOR_CLICAVEL = 'a[href],button,input,select,textarea,summary,label,[role="button"],[role="tab"],[role="link"],[role="menuitem"],[onclick]';

export function ehClicavel(no: { closest?: (s: string) => unknown } | null | undefined): boolean {
  return !!no && typeof no.closest === 'function' && !!no.closest(SELETOR_CLICAVEL);
}
