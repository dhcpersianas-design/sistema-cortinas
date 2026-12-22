'use client';
import { createContext, useContext, useId } from 'react';
import { NOME_ETAPA, SITUACOES, type EtapaPedido, type Situacao } from '@sistema/motor-calculo/navegador';

/**
 * Situação da lista de orçamentos (Gabriel, 30/11/2026): no lugar de etiquetas com texto, um indicador por cor
 * (desde 09/12/2026 ícone 3D animado em vez de bolinha). A legenda no topo da tela explica cada um, do mais importante ao menos.
 */

export const COR_SITUACAO: Record<Situacao, string> = {
  NAO_ENVIADO: 'bg-orange-500',
  AGUARDANDO_RETORNO: 'bg-yellow-400',
  PEDIDO_FECHADO: 'bg-blue-500',
  NAO_FECHOU: 'bg-red-500',
};

export const nomeSituacao = (s: Situacao) => SITUACOES.find((x) => x.valor === s)?.nome ?? s;

export function textoSituacao(s: Situacao, etapa: EtapaPedido | null) {
  return etapa ? `${nomeSituacao(s)} · ${NOME_ETAPA[etapa]}` : nomeSituacao(s);
}

/**
 * Ícones 3D animados das situações (Gabriel, 09/12/2026), no mesmo estilo do foguinho: SVG com degradê e sombra,
 * animação leve em CSS (globals.css, classes ic-*), parada para quem pediu menos movimento. Cada ícone mantém a
 * cor da situação: laranja, amarelo, azul (selo da caixa) e vermelho.
 */
/** Prefixo único por SVG: ids repetidos entre vários SVGs da página faziam os degradês sumirem (ícone pela metade) quando o primeiro estava oculto. */
const Pfx = createContext('');
const TAMANHO_ICONE = { sm: 'size-6', md: 'size-8' } as const;

function Defs() {
  const p = useContext(Pfx);
  return (
    <defs>
      <linearGradient id={`${p}sit-lar`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffb066" /><stop offset="0.55" stopColor="#f97316" /><stop offset="1" stopColor="#c2410c" /></linearGradient>
      <linearGradient id={`${p}sit-lar2`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fdba74" /><stop offset="1" stopColor="#ea580c" /></linearGradient>
      <linearGradient id={`${p}sit-ama`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fde68a" /><stop offset="0.55" stopColor="#facc15" /><stop offset="1" stopColor="#ca8a04" /></linearGradient>
      <radialGradient id={`${p}sit-branco`} cx="0.35" cy="0.3" r="0.8"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#fef3c7" /></radialGradient>
      <linearGradient id={`${p}sit-pap-e`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#e2b072" /><stop offset="1" stopColor="#a8692b" /></linearGradient>
      <linearGradient id={`${p}sit-pap-d`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#b97f3d" /><stop offset="1" stopColor="#7c4a1c" /></linearGradient>
      <linearGradient id={`${p}sit-azu`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#60a5fa" /><stop offset="1" stopColor="#1d4ed8" /></linearGradient>
      <linearGradient id={`${p}sit-ver`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fca5a5" /><stop offset="0.55" stopColor="#ef4444" /><stop offset="1" stopColor="#b91c1c" /></linearGradient>
      <linearGradient id={`${p}sit-vde`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#86efac" /><stop offset="1" stopColor="#16a34a" /></linearGradient>
    </defs>
  );
}

function Sombra({ cx = 32, rx = 14 }: { cx?: number; rx?: number }) {
  return <ellipse cx={cx} cy="59" rx={rx} ry="2.6" fill="#000" opacity="0.18" />;
}

function Aviao() {
  const p = useContext(Pfx);
  return (
    <>
      <Sombra />
      <g className="ic-aviao">
        <path d="M6 30 56 8 44 54 31 40Z" fill={`url(#${p}sit-lar)`} />
        <path d="M6 30 31 40 56 8Z" fill={`url(#${p}sit-lar2)`} />
        <path d="M31 40 33 54 40 44Z" fill="#9a3412" />
        <path d="M31 40 56 8 36 38Z" fill="#fff" opacity="0.28" />
      </g>
    </>
  );
}

function Relogio() {
  const p = useContext(Pfx);
  return (
    <>
      <Sombra cx={32} rx={15} />
      <circle cx="32" cy="31" r="26" fill={`url(#${p}sit-ama)`} />
      <circle cx="32" cy="31" r="20" fill={`url(#${p}sit-branco)`} />
      <circle cx="32" cy="31" r="20" fill="none" stroke="#a16207" strokeWidth="1.2" opacity="0.5" />
      <path d="M32 14v3M32 45v3M15 31h3M46 31h3" stroke="#a16207" strokeWidth="2" strokeLinecap="round" />
      <g className="ic-ponteiro-lento"><path d="M32 31V22" stroke="#713f12" strokeWidth="3" strokeLinecap="round" /></g>
      <g className="ic-ponteiro"><path d="M32 31V19" stroke="#ca8a04" strokeWidth="2.2" strokeLinecap="round" /></g>
      <circle cx="32" cy="31" r="3" fill="#713f12" />
      <path d="M14 20A22 22 0 0 1 30 8" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.6" />
    </>
  );
}

/** Caixa de encomenda (papelão com fita) e selo azul da etapa: engrenagem (produção), chave (instalação), visto (entregue). */
function Caixa({ etapa }: { etapa: EtapaPedido | null }) {
  const p = useContext(Pfx);
  const entregue = etapa === 'ENTREGUE';
  return (
    <>
      <Sombra cx={30} rx={18} />
      <g className={`ic-caixa ${entregue ? 'opacity-60' : ''}`}>
        <path d="M8 20 30 10 52 20 30 30Z" fill="#ecc98f" />
        <path d="M8 20 30 30V56L8 46Z" fill={`url(#${p}sit-pap-e)`} />
        <path d="M30 30 52 20V46L30 56Z" fill={`url(#${p}sit-pap-d)`} />
        <path d="M19 15 41 25" stroke="#fdf0d5" strokeWidth="3.4" opacity="0.9" />
        <path d="M30 30V56" stroke="#5c3510" strokeWidth="1" opacity="0.35" />
      </g>
      {entregue ? (
        <g className="ic-visto">
          <circle cx="48" cy="46" r="11" fill={`url(#${p}sit-vde)`} stroke="#fff" strokeWidth="1.5" />
          <path d="m42.5 46.5 4 4 7.5-8.5" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </g>
      ) : (
        <>
          <circle cx="48" cy="46" r="11" fill={`url(#${p}sit-azu)`} stroke="#fff" strokeWidth="1.5" />
          {etapa === 'AGUARDANDO_INSTALACAO' ? (
            <g className="ic-ferramenta">
              <path d="M43 52 50.5 44.5M50.5 38.5a4.5 4.5 0 0 0 5.8 5.8l-2.3-.5-1.4-1.4-.5-2.3Z" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="#fff" />
            </g>
          ) : (
            <g className="ic-engrenagem">
              <path d="M48 38v3M48 51v3M40 46h3M53 46h3M42.3 40.3l2.1 2.1M51.6 49.6l2.1 2.1M53.7 40.3l-2.1 2.1M44.4 49.6l-2.1 2.1" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
              <circle cx="48" cy="46" r="4.6" fill="#fff" />
              <circle cx="48" cy="46" r="1.8" fill="#2563eb" />
            </g>
          )}
        </>
      )}
    </>
  );
}

function SeloX() {
  const p = useContext(Pfx);
  return (
    <>
      <Sombra />
      <g className="ic-selo">
        <circle cx="32" cy="31" r="26" fill={`url(#${p}sit-ver)`} />
        <circle cx="32" cy="31" r="20" fill="#fff" opacity="0.12" />
        <path d="M23 22 41 40M41 22 23 40" stroke="#fff" strokeWidth="6.5" strokeLinecap="round" />
        <path d="M13 21A22 22 0 0 1 29 8" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.5" />
      </g>
    </>
  );
}

export function Bolinha({ situacao, etapa = null, tamanho = 'md' }: { situacao: Situacao; etapa?: EtapaPedido | null; tamanho?: 'sm' | 'md' }) {
  const texto = textoSituacao(situacao, etapa);
  const p = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg viewBox="0 0 64 64" className={`ic-sit shrink-0 ${TAMANHO_ICONE[tamanho]}`} role="img" aria-label={texto}>
      <title>{texto}</title>
      <Pfx.Provider value={p}>
      <Defs />
      {situacao === 'NAO_ENVIADO' && <Aviao />}
      {situacao === 'AGUARDANDO_RETORNO' && <Relogio />}
      {situacao === 'PEDIDO_FECHADO' && <Caixa etapa={etapa} />}
      {situacao === 'NAO_FECHOU' && <SeloX />}
      </Pfx.Provider>
    </svg>
  );
}

/**
 * Foguinho animado do orçamento "quente" (prestes a fechar). Chama em SVG; a animação (balanço leve e brilho)
 * é desligada para quem pediu menos movimento (prefers-reduced-motion).
 */
export function Foguinho({ className = 'size-6' }: { className?: string }) {
  const p = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg viewBox="0 0 512 512" className={`foguinho shrink-0 ${className}`} role="img" aria-label="Quente: prestes a fechar">
      <title>Quente: prestes a fechar</title>
      <defs>
        <linearGradient id={`${p}fogo-fora`} x1="0.1" y1="0" x2="0.9" y2="1"><stop offset="0" stopColor="#ff7a2f" /><stop offset="0.5" stopColor="#ff4d00" /><stop offset="1" stopColor="#d9480f" /></linearGradient>
        <linearGradient id={`${p}fogo-dentro`} x1="0.1" y1="0.1" x2="0.9" y2="1"><stop offset="0" stopColor="#fbbf24" /><stop offset="1" stopColor="#f59e0b" /></linearGradient>
      </defs>
      <path className="foguinho-fora" fill={`url(#${p}fogo-fora)`} d="M148 45C260 55 340 100 355 215C375 190 410 180 428 186C435 240 440 330 400 400C370 450 310 470 260 470C190 470 100 430 82 320C78 260 100 210 132 172C128 200 130 225 152 232C180 238 195 215 188 170C180 110 160 70 148 45Z" />
      <path className="foguinho-dentro" fill={`url(#${p}fogo-dentro)`} d="M232 175C290 205 325 255 320 313C335 300 350 300 368 303C360 340 350 400 340 420C320 455 270 470 255 470C200 465 140 420 143 340C146 310 158 290 168 283C172 310 185 335 210 333C240 325 240 250 232 175Z" />
    </svg>
  );
}

/** Legenda: cada cor e a ordem de importância (1 = mais importante). */
export function Legenda() {
  return (
    <div className="rounded-lg border bg-card px-3 py-2 text-xs" aria-label="Legenda das cores">
      <p className="mb-1.5 font-medium text-muted-foreground">Legenda · do mais importante para o menos</p>
      <ol className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-4">
        {SITUACOES.map((s, n) => (
          <li key={s.valor} className="flex items-start gap-2">
            <span><Bolinha situacao={s.valor} tamanho="sm" /></span>
            <span>
              <span className="font-medium">{n + 1}. {s.nome}</span>
              <span className="block text-muted-foreground">
                {s.valor === 'PEDIDO_FECHADO' ? 'Em produção, aguardando instalação ou entregue' : s.descricao}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-2 flex items-center gap-1.5 border-t pt-2 text-muted-foreground">
        <Foguinho className="size-4" />
        <span><span className="font-medium text-foreground">Quente</span> (prestes a fechar): dê 2 cliques rápidos no relógio amarelo do cliente; 2 cliques de novo tiram.</span>
      </p>
    </div>
  );
}
