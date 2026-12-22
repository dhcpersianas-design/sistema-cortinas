/**
 * Cor do sistema por empresa (Gabriel, 06/12/2026). A empresa escolhe 2 cores: FUNDO das telas e DESTAQUE
 * (botões, títulos, ícones). O resto da paleta (textos, cartões, bordas) é calculado daqui, nos dois temas
 * (claro e escuro), garantindo contraste legível. Modo DHC = visual areia/laranja original (nada é sobrescrito).
 */
export type CorModo = 'DHC' | 'PERSONALIZADA';
export type CoresEmpresa = { corModo: CorModo; corFundo: string; corDestaque: string };

export const PADRAO_NOVA = { corFundo: '#ffffff', corDestaque: '#374151' };
export const PADRAO_DHC = { corFundo: '#f4efe6', corDestaque: '#ec5242' };

export const PREDEFINIDAS: { nome: string; modo: CorModo; fundo: string; destaque: string }[] = [
  { nome: 'Branco e cinza escuro', modo: 'PERSONALIZADA', fundo: '#ffffff', destaque: '#374151' },
  { nome: 'Areia e laranja (DHC)', modo: 'DHC', fundo: '#f4efe6', destaque: '#ec5242' },
  { nome: 'Branco e verde', modo: 'PERSONALIZADA', fundo: '#f7faf7', destaque: '#2f7d4f' },
  { nome: 'Cinza claro e azul', modo: 'PERSONALIZADA', fundo: '#f3f4f6', destaque: '#1d4ed8' },
  { nome: 'Creme e vinho', modo: 'PERSONALIZADA', fundo: '#faf6f0', destaque: '#8b2635' },
  { nome: 'Branco e roxo', modo: 'PERSONALIZADA', fundo: '#fbf9ff', destaque: '#6d28d9' },
];

type Rgb = [number, number, number];
export const hexValido = (h: string) => /^#[0-9a-f]{6}$/i.test(h);
const paraRgb = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const paraHex = (c: Rgb) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const misturar = (a: string, b: string, t: number) => { const x = paraRgb(a), y = paraRgb(b); return paraHex(x.map((v, i) => v + (y[i]! - v) * t) as Rgb); };
const rgba = (h: string, a: number) => `rgb(${paraRgb(h).join(' ')} / ${a})`;

export function luminancia(h: string): number {
  const [r, g, b] = paraRgb(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contraste(a: string, b: string): number {
  const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}
/** Preto ou branco, o que ler melhor sobre a cor. */
const textoSobre = (h: string) => (contraste(h, '#ffffff') >= contraste(h, '#111111') ? '#ffffff' : '#111111');
/** Aproxima `cor` do texto até ter contraste mínimo com o fundo. */
function garantir(cor: string, fundo: string, texto: string, minimo: number): string {
  let c = cor;
  for (let t = 0.1; contraste(c, fundo) < minimo && t <= 1.0001; t += 0.1) c = misturar(cor, texto, t);
  return c;
}

/** Avisos de legibilidade para a prévia (a cor é ajustada sozinha quando preciso). */
export function avisoContraste(fundo: string, destaque: string): string | null {
  if (!hexValido(fundo) || !hexValido(destaque)) return null;
  return contraste(fundo, destaque) < 3 ? 'As duas cores são parecidas: o sistema vai escurecer ou clarear o destaque sozinho para dar para ler.' : null;
}

function variaveis(v: Record<string, string>) { return Object.entries(v).map(([k, x]) => `--${k}:${x}`).join(';'); }

export function paletaClara(fundo: string, destaque: string): Record<string, string> {
  const fg = luminancia(fundo) > 0.4 ? '#1f2328' : '#f5f5f5';
  const claro = luminancia(fundo) > 0.4;
  const dest = garantir(destaque, fundo, fg, 4.5);
  return {
    background: fundo, foreground: fg,
    card: claro ? misturar(fundo, '#ffffff', 0.65) : misturar(fundo, '#ffffff', 0.06), 'card-foreground': fg,
    primary: dest, 'primary-foreground': textoSobre(dest),
    muted: misturar(fundo, fg, 0.06), 'muted-foreground': garantir(misturar(fundo, fg, 0.55), fundo, fg, 4.5),
    border: misturar(fundo, fg, 0.12), input: misturar(fundo, fg, 0.24),
    ring: dest, accent: misturar(fundo, fg, 0.08), 'accent-foreground': fg,
    'marca-1': dest, 'marca-2': misturar(dest, fundo, 0.25), 'on-marca': textoSobre(dest), estrela: dest,
    favorito: misturar(fundo, dest, 0.12), 'favorito-borda': misturar(fundo, dest, 0.35), 'icone-favorito': misturar(fundo, dest, 0.22),
    desenho: rgba(fg, 0.045), brilho: rgba(dest, 0.1),
  };
}

export function paletaEscura(fundo: string, destaque: string): Record<string, string> {
  // Fundo escuro neutro com um toque do fundo escolhido; o destaque é clareado até ler bem sobre ele.
  const bg = misturar('#121212', fundo, 0.06);
  const dest = garantir(luminancia(destaque) < 0.35 ? misturar(destaque, '#ffffff', 0.45) : destaque, bg, '#ffffff', 4.5);
  return {
    background: bg, foreground: '#ffffff',
    card: misturar(bg, '#ffffff', 0.05), 'card-foreground': '#ffffff',
    primary: dest, 'primary-foreground': textoSobre(dest),
    muted: misturar(bg, '#ffffff', 0.08), 'muted-foreground': '#b4aea7',
    border: misturar(bg, '#ffffff', 0.12), input: misturar(bg, '#ffffff', 0.2),
    ring: dest, accent: misturar(bg, '#ffffff', 0.09), 'accent-foreground': '#ffffff',
    'marca-1': dest, 'marca-2': misturar(dest, '#ffffff', 0.2), 'on-marca': textoSobre(dest), estrela: dest,
    favorito: misturar(bg, dest, 0.14), 'favorito-borda': misturar(bg, dest, 0.4), 'icone-favorito': misturar(bg, dest, 0.25),
    desenho: 'rgb(255 255 255 / 0.03)', brilho: rgba(dest, 0.08),
  };
}

/** CSS que sobrescreve as variáveis do tema. DHC (modo original) não sobrescreve nada. */
export function cssDaEmpresa(c: CoresEmpresa): string {
  if (c.corModo === 'DHC' || !hexValido(c.corFundo) || !hexValido(c.corDestaque)) return '';
  const f = c.corFundo.toLowerCase(), d = c.corDestaque.toLowerCase();
  return `:root{${variaveis(paletaClara(f, d))}}.dark{${variaveis(paletaEscura(f, d))}}`;
}
