import { useId } from 'react';

/**
 * Ícones próprios dos modelos prontos de cortina e persiana (Gabriel, 22/12/2026): substituem o texto grande dos cards.
 * Redesenhados (Gabriel, 22/12/2026, 0.0.171): ilustração realista (tecido com volume, luz e sombra, vão de janela), cinza neutro.
 * Só apresentação, SVG 64x64 (conteúdo próprio e fixo, sem dado de usuário).
 */
export type TipoIcone =
  | 'WAVE' | 'PREGA' | 'FRANZIDO'
  | 'ROLO' | 'ROMANA' | 'HORIZONTAL' | 'VERTICAL' | 'CELULAR' | 'PAINEL' | 'DOUBLE';

/** Descobre o tipo de persiana pelo nome do produto (ex.: "PERSIANA ROLÔ ...", "PH 25MM ..."). */
export function tipoPersianaPeloNome(nome: string | null | undefined): TipoIcone {
  const n = (nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/double|shangri|dupla vis/.test(n)) return 'DOUBLE';
  if (/painel/.test(n)) return 'PAINEL';
  if (/romana/.test(n)) return 'ROMANA';
  if (/celular|colmeia|duplex|favo/.test(n)) return 'CELULAR';
  if (/vertical|\bpv\b|pvc|pvt/.test(n)) return 'VERTICAL';
  if (/horizontal|\bph\b|\bph ?\d|aluminio|madeira/.test(n)) return 'HORIZONTAL';
  if (/rolo|rol[oô]|blackout|screen/.test(n)) return 'ROLO';
  return 'HORIZONTAL';
}

export const ROTULO_ICONE: Record<TipoIcone, string> = {
  WAVE: 'Wave', PREGA: 'Prega macho', FRANZIDO: 'Franzida',
  ROLO: 'Rolô', ROMANA: 'Romana', HORIZONTAL: 'Horizontal', VERTICAL: 'Vertical',
  CELULAR: 'Celular', PAINEL: 'Painel', DOUBLE: 'Double vision',
};

const T = '#d6d3d1', D = '#8a8580', L = '#f5f5f4', ST = '#57534e';
const stops = (a: [number, string][]) => a.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('');
function mix(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const A = p(a), B = p(b);
  return '#' + A.map((x, i) => Math.round(x + (B[i]! - x) * t).toString(16).padStart(2, '0')).join('');
}
const onda = (n: number): [number, string][] => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [t, mix(L, D, (1 - Math.cos(t * 2 * Math.PI)) / 2)]; });
const janela = '<rect x="6" y="8" width="52" height="50" rx="1" fill="#eef2f7" stroke="#a1a1aa" stroke-width="1.2"/>';
const trilho = (x1 = 5, x2 = 59) => `<rect x="${x1}" y="6" width="${x2 - x1}" height="4" rx="2" fill="${ST}"/>`;
const gradH = (id: string, periodo: number, x0: number, st: [number, string][]) =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x0}" y1="0" x2="${x0 + periodo}" y2="0" spreadMethod="repeat">${stops(st)}</linearGradient>`;
const gradV = (id: string, st: [number, string][]) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops(st)}</linearGradient>`;
const sombraTopo = (id: string) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".28"/><stop offset=".25" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".12"/></linearGradient>`;
/** Contorno do tecido com a barra ondulada (n ondas por `periodo`). */
function barra(x0: number, x1: number, yb: number, amp: number, periodo: number) {
  const n = Math.max(1, Math.round((x1 - x0) / periodo)), w = (x1 - x0) / n;
  let d = `M${x0} 10 V${yb}`;
  for (let i = 0; i < n; i++) d += ` q${w / 4} ${amp} ${w / 2} 0 q${w / 4} ${-amp} ${w / 2} 0`;
  return d + ' V10Z';
}

function desenho(tipo: TipoIcone, g: string): string {
  switch (tipo) {
    case 'WAVE': { // ondas largas e uniformes, barra ondulada
      const p = 49 / 5, d = barra(5, 59, 52, 3, p);
      return `<defs>${gradH(g, p, 5, onda(8))}${sombraTopo(g + 's')}</defs>${janela}<path d="${d}" fill="url(#${g})" stroke="${ST}" stroke-width="1" stroke-linejoin="round"/><path d="${d}" fill="url(#${g}s)"/>${trilho()}`;
    }
    case 'PREGA': { // pregas regulares presas no topo, barra reta
      const p = 18, st: [number, string][] = [[0, D], [.08, T], [.2, L], [.33, T], [.45, D], [.55, T], [.67, L], [.8, T], [.92, D], [1, D]];
      let c = '';
      for (let i = 0; i < 3; i++) [.17, .5, .83].forEach((f) => { c += `<path d="M${5 + i * p + p * f} 10 V24" stroke="${ST}" stroke-width="1.2"/>`; });
      return `<defs>${gradH(g, p, 5, st)}${sombraTopo(g + 's')}</defs>${janela}<rect x="5" y="10" width="54" height="46" fill="url(#${g})" stroke="${ST}" stroke-width="1"/><rect x="5" y="10" width="54" height="46" fill="url(#${g}s)"/>${c}<path d="M5 24 H59" stroke="${ST}" stroke-width=".8" opacity=".6"/>${trilho()}`;
    }
    case 'FRANZIDO': { // franzido miúdo e denso
      const d = barra(5, 59, 53, 1.6, 3.9);
      return `<defs>${gradH(g, 3.9, 5, [[0, D], [.5, L], [1, D]])}${sombraTopo(g + 's')}</defs>${janela}<path d="${d}" fill="url(#${g})" stroke="${ST}" stroke-width="1"/><path d="${d}" fill="url(#${g}s)"/><rect x="5" y="10" width="54" height="6" fill="#000" opacity=".12"/>${trilho()}`;
    }
    case 'VERTICAL': { // lâminas alinhadas
      let s = '';
      for (let i = 0; i < 7; i++) s += `<rect x="${5 + i * (54 / 7) + .5}" y="10" width="${54 / 7 - 1}" height="46" fill="url(#${g})" stroke="${ST}" stroke-width=".9"/>`;
      return `<defs><linearGradient id="${g}" x1="0" x2="1">${stops([[0, D], [.35, L], [.65, T], [1, D]])}</linearGradient></defs>${janela}${s}${trilho(5, 59)}`;
    }
    case 'ROLO':
      return `<defs>${gradV(g, [[0, '#a8a29e'], [.5, '#fafaf9'], [1, '#78716c']])}${gradV(g + 'f', [[0, '#a8a29e'], [.12, '#e7e5e4'], [1, '#d6d3d1']])}</defs>${janela}<rect x="9" y="12" width="46" height="40" fill="url(#${g}f)" stroke="${ST}" stroke-width="1"/><rect x="9" y="51" width="46" height="4" rx="1" fill="${ST}"/><rect x="5" y="5" width="54" height="8" rx="4" fill="url(#${g})" stroke="${ST}" stroke-width="1"/><path d="M58 13 V36" stroke="${ST}" stroke-width="1.2" stroke-dasharray="1.2 1.8"/><circle cx="58" cy="39" r="1.6" fill="${ST}"/>`;
    case 'ROMANA': {
      let s = '';
      [13, 24, 35, 46].forEach((y) => { s += `<path d="M9 ${y} H55 V${y + 11} Q32 ${y + 14} 9 ${y + 11}Z" fill="url(#${g})" stroke="${ST}" stroke-width="1"/>`; });
      return `<defs>${gradV(g, [[0, L], [.55, T], [1, '#a8a29e']])}</defs>${janela}${s}<rect x="9" y="52" width="46" height="3" fill="${ST}"/>${trilho(8, 56)}`;
    }
    case 'HORIZONTAL': {
      let s = '';
      for (let i = 0; i < 10; i++) { const y = 12 + i * 4.4; s += `<path d="M8 ${y + 1.2} Q32 ${y - 1.2} 56 ${y + 1.2} V${y + 3.4} Q32 ${y + 1} 8 ${y + 3.4}Z" fill="url(#${g})" stroke="${ST}" stroke-width=".7"/>`; }
      return `<defs>${gradV(g, [[0, L], [1, '#a8a29e']])}</defs>${janela}${s}<path d="M14 10 V54 M50 10 V54" stroke="${ST}" stroke-width=".8" stroke-dasharray="1 2"/><rect x="7" y="54" width="50" height="3" rx="1" fill="${ST}"/>${trilho(6, 58)}`;
    }
    case 'CELULAR': { // favo: pregas horizontais em V
      let s = '';
      for (let i = 0; i < 8; i++) { const y = 13 + i * 5; s += `<path d="M9 ${y} L32 ${y + 3} L55 ${y} V${y + 5} L32 ${y + 8} L9 ${y + 5}Z" fill="url(#${g})" stroke="${ST}" stroke-width=".8"/>`; }
      return `<defs>${gradV(g, [[0, L], [1, T]])}</defs>${janela}${s}<rect x="9" y="52" width="46" height="3" fill="${ST}"/>${trilho(8, 56)}`;
    }
    case 'PAINEL': { // painéis largos deslizantes em trilhos
      let s = '';
      [[7, 0], [24, 0], [41, 0]].forEach(([x], i) => { s += `<rect x="${x}" y="${12 + (i === 1 ? 2 : 0)}" width="17" height="${44 - (i === 1 ? 2 : 0)}" fill="url(#${g})" stroke="${ST}" stroke-width="1"/>`; });
      return `<defs><linearGradient id="${g}" x1="0" x2="1">${stops([[0, T], [.5, L], [1, T]])}</linearGradient></defs>${janela}${s}<rect x="5" y="6" width="54" height="2" fill="${ST}"/><rect x="5" y="9" width="54" height="2" fill="${ST}"/>`;
    }
    case 'DOUBLE': { // faixas opacas e translúcidas alternadas
      let s = '';
      for (let i = 0; i < 5; i++) { const y = 14 + i * 8; s += `<rect x="9" y="${y}" width="46" height="4" fill="${ST}" opacity=".75"/><rect x="9" y="${y + 4}" width="46" height="4" fill="#fff" opacity=".6" stroke="${ST}" stroke-width=".6"/>`; }
      return `<defs>${gradV(g, [[0, '#a8a29e'], [.5, '#fafaf9'], [1, '#78716c']])}</defs>${janela}${s}<rect x="5" y="5" width="54" height="8" rx="4" fill="url(#${g})" stroke="${ST}" stroke-width="1"/>`;
    }
  }
}

/**
 * Ícone do modelo. `motor` coloca o selo do motor no canto. O forro não tem desenho (é uma etiqueta "Forro" no card).
 * Decorativo por padrão (o título do modelo é o texto); passe `titulo` para leitores de tela.
 */
export function IconeModelo({ tipo, motor = false, className = 'size-14', titulo }: {
  tipo: TipoIcone; forro?: boolean; motor?: boolean; className?: string; titulo?: string;
}) {
  const g = 'im' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const html = desenho(tipo, g) + (motor ? '<circle cx="54" cy="55" r="8" fill="#292524"/><path d="M55 50 L51 56 H54.5 L53.5 60 L58 54 H54.5Z" fill="#fff"/>' : '');
  return (
    <svg viewBox="0 0 64 64" className={`shrink-0 ${className}`} role={titulo ? 'img' : undefined} aria-label={titulo} aria-hidden={titulo ? undefined : true} focusable="false"
      dangerouslySetInnerHTML={{ __html: html }} />
  );
}

/** Etiqueta pequena e neutra do card (Forro, Motor, Inativo...). */
export function EtiquetaModelo({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium leading-tight text-muted-foreground">{children}</span>;
}

/** Texto do card de modelo pronto: título padrão curto (tipo), etiquetas e uma linha cinza que distingue modelos do mesmo tipo. */
export function TextoModelo({ tipo, forro, motor, sub, extra }: { tipo: TipoIcone; forro?: boolean; motor?: boolean; sub?: string | null; extra?: string[] }) {
  return (
    <span className="block min-w-0">
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold">{ROTULO_ICONE[tipo]}</span>
        {forro && <EtiquetaModelo>Forro</EtiquetaModelo>}
        {motor && <EtiquetaModelo>Motor</EtiquetaModelo>}
        {extra?.map((e) => <EtiquetaModelo key={e}>{e}</EtiquetaModelo>)}
      </span>
      {sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
    </span>
  );
}
