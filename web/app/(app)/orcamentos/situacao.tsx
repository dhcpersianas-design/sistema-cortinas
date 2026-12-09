'use client';
import { NOME_ETAPA, SITUACOES, type EtapaPedido, type Situacao } from '@sistema/motor-calculo/navegador';

/**
 * Bolinhas de situação da lista de orçamentos (Gabriel, 30/11/2026): no lugar de etiquetas com
 * texto, uma bolinha colorida; a mais importante (Não enviado) pulsa pedindo atenção. A legenda
 * no topo da tela explica cada cor na ordem de importância.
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

export function Bolinha({ situacao, etapa = null, tamanho = 'md' }: { situacao: Situacao; etapa?: EtapaPedido | null; tamanho?: 'sm' | 'md' }) {
  const texto = textoSituacao(situacao, etapa);
  const t = tamanho === 'sm' ? 'size-2.5' : 'size-3';
  return (
    <span className={`relative inline-flex shrink-0 ${t}`} title={texto} role="img" aria-label={texto}>
      {situacao === 'NAO_ENVIADO' && <span className={`absolute inline-flex h-full w-full rounded-full opacity-70 motion-safe:animate-ping ${COR_SITUACAO[situacao]}`} />}
      <span className={`relative inline-flex rounded-full ${t} ${COR_SITUACAO[situacao]} ${etapa === 'ENTREGUE' ? 'opacity-50' : ''}`} />
    </span>
  );
}

/**
 * Foguinho animado do orçamento "quente" (prestes a fechar). Chama em SVG; a animação (balanço leve e brilho)
 * é desligada para quem pediu menos movimento (prefers-reduced-motion).
 */
export function Foguinho({ className = 'size-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={`foguinho shrink-0 ${className}`} role="img" aria-label="Quente: prestes a fechar">
      <title>Quente: prestes a fechar</title>
      <defs>
        <linearGradient id="fogo-fora" x1="0.1" y1="0" x2="0.9" y2="1"><stop offset="0" stopColor="#ff7a2f" /><stop offset="0.5" stopColor="#ff4d00" /><stop offset="1" stopColor="#d9480f" /></linearGradient>
        <linearGradient id="fogo-dentro" x1="0.1" y1="0.1" x2="0.9" y2="1"><stop offset="0" stopColor="#fbbf24" /><stop offset="1" stopColor="#f59e0b" /></linearGradient>
      </defs>
      <path className="foguinho-fora" fill="url(#fogo-fora)" d="M148 45C260 55 340 100 355 215C375 190 410 180 428 186C435 240 440 330 400 400C370 450 310 470 260 470C190 470 100 430 82 320C78 260 100 210 132 172C128 200 130 225 152 232C180 238 195 215 188 170C180 110 160 70 148 45Z" />
      <path className="foguinho-dentro" fill="url(#fogo-dentro)" d="M232 175C290 205 325 255 320 313C335 300 350 300 368 303C360 340 350 400 340 420C320 455 270 470 255 470C200 465 140 420 143 340C146 310 158 290 168 283C172 310 185 335 210 333C240 325 240 250 232 175Z" />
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
            <span className="mt-0.5"><Bolinha situacao={s.valor} tamanho="sm" /></span>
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
        <span><span className="font-medium text-foreground">Quente</span> (prestes a fechar): dê 2 cliques rápidos na bolinha amarela do cliente; 2 cliques de novo tiram.</span>
      </p>
    </div>
  );
}
