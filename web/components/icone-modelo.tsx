import type { ReactNode } from 'react';

/**
 * Ícones próprios dos modelos prontos de cortina e persiana (Gabriel, 22/12/2026): substituem o texto grande dos cards.
 * Só apresentação, desenhados em SVG 64x64 com a cor do texto (currentColor); o detalhe laranja é a cor da marca.
 */
export type TipoIcone =
  | 'WAVE' | 'PREGA' | 'FRANZIDO'
  | 'ROLO' | 'ROMANA' | 'HORIZONTAL' | 'VERTICAL' | 'CELULAR' | 'PAINEL' | 'DOUBLE';

const MARCA = '#f97316';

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
  WAVE: 'Cortina wave', PREGA: 'Cortina prega macho', FRANZIDO: 'Cortina franzida',
  ROLO: 'Persiana rolô', ROMANA: 'Persiana romana', HORIZONTAL: 'Persiana horizontal', VERTICAL: 'Persiana vertical',
  CELULAR: 'Persiana celular', PAINEL: 'Persiana painel', DOUBLE: 'Persiana double vision',
};

const traco = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Trilho/caixa no topo, comum a todos. */
const Trilho = ({ x1 = 8, x2 = 56 }: { x1?: number; x2?: number }) => <line x1={x1} y1="9" x2={x2} y2="9" {...traco} strokeWidth={4} />;

function Desenho({ tipo, forro }: { tipo: TipoIcone; forro: boolean }): ReactNode {
  switch (tipo) {
    case 'WAVE': // ondas suaves e regulares
      return (
        <>
          {forro && <path d="M12 13 q5 6 10 0 t10 0 t10 0 t10 0 V54 H12 Z" {...traco} strokeDasharray="3 4" opacity={0.55} />}
          <Trilho />
          <path d="M8 13 q6 7 12 0 t12 0 t12 0 t12 0 V56 H8 Z" {...traco} />
          <path d="M14 20 V50 M26 20 V50 M38 20 V50 M50 20 V50" {...traco} strokeWidth={1.5} opacity={0.5} />
          <circle cx="8" cy="9" r="2" fill={MARCA} /><circle cx="56" cy="9" r="2" fill={MARCA} />
        </>
      );
    case 'PREGA': // pregas macho em grupos de três dobras
      return (
        <>
          {forro && <path d="M12 13 H52 V54 H12 Z" {...traco} strokeDasharray="3 4" opacity={0.55} />}
          <Trilho />
          <path d="M8 13 H56 V56 H8 Z" {...traco} />
          <path d="M14 13 V56 M18 13 V56 M22 13 V56 M30 13 V56 M34 13 V56 M38 13 V56 M46 13 V56 M50 13 V56" {...traco} strokeWidth={1.5} />
          <path d="M8 22 H56" stroke={MARCA} strokeWidth={2.5} strokeLinecap="round" />
        </>
      );
    case 'FRANZIDO': // franzido: barra mais curvada e dobras irregulares
      return (
        <>
          {forro && <path d="M12 13 V52 q20 6 40 0 V13" {...traco} strokeDasharray="3 4" opacity={0.55} />}
          <Trilho />
          <path d="M8 13 C10 28 6 42 8 56 Q20 61 32 56 T56 56 C58 42 54 28 56 13 Z" {...traco} />
          <path d="M18 14 C20 30 16 44 18 57 M30 14 C32 30 28 44 30 57 M42 14 C44 30 40 44 42 56" {...traco} strokeWidth={1.5} opacity={0.6} />
          <path d="M8 18 H56" stroke={MARCA} strokeWidth={2.5} strokeLinecap="round" />
        </>
      );
    case 'ROLO': // cilindro no topo e tecido liso com barra
      return (
        <>
          <rect x="8" y="6" width="48" height="8" rx="4" {...traco} />
          <path d="M12 14 V52 H52 V14" {...traco} />
          <rect x="12" y="52" width="40" height="4" rx="2" fill={MARCA} />
          <path d="M56 10 V26" stroke={MARCA} strokeWidth={2} strokeLinecap="round" strokeDasharray="1 4" />
        </>
      );
    case 'ROMANA': // faixas dobradas, de largura decrescente para baixo
      return (
        <>
          <Trilho />
          <path d="M10 13 H54 V22 H10 Z M10 22 H54 V31 H10 Z M10 31 H54 V40 H10 Z M10 40 H54 V49 H10 Z" {...traco} />
          <path d="M10 49 H54" stroke={MARCA} strokeWidth={3} strokeLinecap="round" />
          <path d="M20 13 V49 M44 13 V49" {...traco} strokeWidth={1.2} opacity={0.4} />
        </>
      );
    case 'HORIZONTAL': // lâminas finas
      return (
        <>
          <Trilho />
          {[16, 22, 28, 34, 40, 46].map((y) => <line key={y} x1="10" y1={y} x2="54" y2={y} {...traco} strokeWidth={3} />)}
          <path d="M32 12 V54" stroke={MARCA} strokeWidth={1.5} strokeDasharray="2 3" />
          <rect x="26" y="52" width="12" height="4" rx="2" fill={MARCA} />
        </>
      );
    case 'VERTICAL': // lâminas verticais
      return (
        <>
          <Trilho />
          {[12, 20, 28, 36, 44, 52].map((x) => <rect key={x} x={x - 3} y="14" width="6" height="40" rx="1.5" {...traco} strokeWidth={2} />)}
          <path d="M9 56 H55" stroke={MARCA} strokeWidth={2.5} strokeLinecap="round" />
        </>
      );
    case 'CELULAR': // favo de mel (duplo)
      return (
        <>
          <Trilho />
          <rect x="10" y="14" width="44" height="38" rx="2" {...traco} />
          {[24, 34, 44].map((y) => <path key={y} d={`M10 ${y} L16 ${y - 5} L22 ${y} L28 ${y - 5} L34 ${y} L40 ${y - 5} L46 ${y} L54 ${y - 5}`} {...traco} strokeWidth={1.8} />)}
          <rect x="10" y="52" width="44" height="4" rx="2" fill={MARCA} />
        </>
      );
    case 'PAINEL': // painéis deslizantes sobrepostos
      return (
        <>
          <Trilho />
          <rect x="8" y="14" width="22" height="40" rx="1.5" {...traco} />
          <rect x="21" y="18" width="22" height="40" rx="1.5" {...traco} fill="currentColor" fillOpacity="0.08" />
          <rect x="34" y="14" width="22" height="40" rx="1.5" {...traco} />
          <path d="M26 40 H38 M35 36 L39 40 L35 44" stroke={MARCA} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      );
    case 'DOUBLE': // faixas alternadas translúcidas/opacas
      return (
        <>
          <rect x="8" y="6" width="48" height="8" rx="4" {...traco} />
          {[16, 28, 40].map((y) => (
            <g key={y}>
              <rect x="10" y={y} width="44" height="6" {...traco} strokeWidth={2} />
              <rect x="10" y={y + 6} width="44" height="6" {...traco} strokeWidth={2} strokeDasharray="2 3" />
            </g>
          ))}
          <rect x="10" y="52" width="44" height="4" rx="2" fill={MARCA} />
        </>
      );
  }
}

/**
 * Ícone do modelo. `forro` desenha o 2º tecido atrás (cortina); `motor` coloca o selo do motor no canto.
 * Decorativo por padrão (o título do modelo é o texto); passe `titulo` para leitores de tela.
 */
export function IconeModelo({ tipo, forro = false, motor = false, className = 'size-14', titulo }: {
  tipo: TipoIcone; forro?: boolean; motor?: boolean; className?: string; titulo?: string;
}) {
  return (
    <svg viewBox="0 0 64 64" className={`shrink-0 ${className}`} role={titulo ? 'img' : undefined} aria-label={titulo} aria-hidden={titulo ? undefined : true} focusable="false">
      <Desenho tipo={tipo} forro={forro} />
      {motor && (
        <g>
          <circle cx="52" cy="52" r="10" fill={MARCA} />
          <path d="M53 45 L47 53 H52 L51 59 L57 51 H52 Z" fill="#fff" />
        </g>
      )}
    </svg>
  );
}
