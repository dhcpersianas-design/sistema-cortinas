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
    </div>
  );
}
