'use client';
import { Input } from '@/components/ui/input';
import { classeSelect } from '@/components/cadastro/campos';
import { CamposCartao, FORMAS_RECEB } from '../financeiro/comum';

export type EstadoSinal = { valor: string; forma: string; parcelas: number; canal: string; data: string };

/** Valor inicial do sinal: metade do total, forma combinada (ou PIX) e data de hoje. */
export function sinalInicial(total: number | string, formaCombinada: string | null | undefined, hoje: string): EstadoSinal {
  const forma = FORMAS_RECEB.some(([k]) => k === formaCombinada) ? (formaCombinada as string) : 'PIX';
  return { valor: (Number(total) / 2).toFixed(2).replace('.', ','), forma, parcelas: 3, canal: 'VISA_MASTER', data: hoje };
}

/** Corpo do POST /api/pedidos/:id/liberar-compras para um sinal recebido. */
export function corpoSinal(s: EstadoSinal): object {
  const credito = s.forma === 'CREDITO_AVISTA' || s.forma === 'CREDITO_PARCELADO';
  return { valor: s.valor, forma: s.forma, recebidoEm: s.data, ...(s.forma === 'CREDITO_PARCELADO' ? { parcelas: s.parcelas } : {}), ...(credito ? { bandeira: s.canal } : {}) };
}

/** Campos do sinal (valor, forma, cobrança no cartão e data), usados no pedido e na aprovação do orçamento. */
export function CamposSinal({ s, onChange, compacto }: { s: EstadoSinal; onChange: (s: EstadoSinal) => void; compacto?: boolean }) {
  const set = (p: Partial<EstadoSinal>) => onChange({ ...s, ...p });
  return (
    <div className={compacto ? 'grid gap-2' : 'grid gap-2 sm:grid-cols-3'}>
      <label className="flex flex-col gap-1">Valor do sinal<Input inputMode="decimal" required value={s.valor} onChange={(e) => set({ valor: e.target.value })} /></label>
      <label className="flex flex-col gap-1">Forma
        <select className={classeSelect} value={s.forma} onChange={(e) => set({ forma: e.target.value })}>
          {FORMAS_RECEB.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select>
      </label>
      {(s.forma === 'CREDITO_AVISTA' || s.forma === 'CREDITO_PARCELADO') && (
        <label className="flex flex-col gap-1">Cobrado por
          <select className={classeSelect} value={s.canal} onChange={(e) => set({ canal: e.target.value })}>
            <option value="VISA_MASTER">Maquininha</option>
            <option value="LINK">Link de pagamento</option>
          </select>
        </label>
      )}
      <CamposCartao forma={s.forma} valor={s.valor} parcelas={s.parcelas} setParcelas={(n) => set({ parcelas: n })} canal={s.canal} />
      <label className="flex flex-col gap-1">Recebido em<Input type="date" required value={s.data} onChange={(e) => set({ data: e.target.value })} /></label>
    </div>
  );
}
