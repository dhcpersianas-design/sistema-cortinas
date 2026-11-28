'use client';
import { useState } from 'react';
import { Fuel, Lock, MapPin, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { classeSelect } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { moeda } from '../orcamentos/formato';
import { dataBR, hojeISO } from '../pedidos/formato';

/** Custo de combustível: peças de tela usadas no pedido e na página Combustível. Só ADMIN. */

export type Trecho = { de: string | null; para: string | null; nome: string; deEndereco: string | null; paraEndereco: string | null; km: string | null; fonte: 'MAPA' | 'MANUAL' | null };
export type Viagem = {
  id: string; clienteId: string; clienteNome: string; pedidoId: string | null; pedidoNumero: string | null; medicaoNumero: string | null;
  tipo: string; tipoNome: string; data: string; automatica: boolean; trechos: Trecho[];
  kmTotal: string | null; kmPorLitro: string; precoLitro: string; litros: string | null; custo: string | null;
  pendencia: string | null; observacao: string | null;
};
export type Resumo = { viagens: number; pendentes: number; km: string; litros: string; custo: string };

export const km = (v: string | null | undefined) => (v == null ? '—' : `${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`);
export const litros = (v: string | null | undefined) => (v == null ? '—' : `${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L`);

export const TIPOS_MANUAIS: [string, string][] = [
  ['RETORNO', 'Retorno / outro dia de instalação'],
  ['VISITA', 'Visita extra ao cliente'],
  ['BUSCA_MATERIAL', 'Só buscar material na fábrica'],
  ['MEDICAO', 'Visita de medição'],
  ['INSTALACAO', 'Buscar material na fábrica e instalar'],
  ['OUTRA', 'Outra ida (digitar km)'],
];

export function AvisoConfidencial() {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Lock className="size-3.5" aria-hidden /> Interno: só quem tem acesso total vê. Não aparece para o vendedor nem para o cliente.
    </p>
  );
}

export function Totais({ r, titulo }: { r: Resumo; titulo?: string }) {
  return (
    <div className="grid grid-cols-3 gap-2 rounded-lg bg-accent/60 p-3 text-center text-sm">
      <div><p className="text-xs text-muted-foreground">{titulo ?? 'Distância'}</p><p className="font-semibold">{km(r.km)}</p></div>
      <div><p className="text-xs text-muted-foreground">Combustível</p><p className="font-semibold">{litros(r.litros)}</p></div>
      <div><p className="text-xs text-muted-foreground">Custo</p><p className="font-semibold texto-marca">{moeda(r.custo)}</p></div>
      {r.pendentes > 0 && <p className="col-span-3 text-xs text-amber-700 dark:text-amber-400">{r.pendentes} viagem(ns) sem km ainda: não entram no total.</p>}
    </div>
  );
}

/** Uma viagem com seus trechos. Permite digitar o km de um trecho, recalcular e apagar. */
export function CartaoViagem({ v, mostrarCliente, onMudou, onErro }: {
  v: Viagem; mostrarCliente?: boolean; onMudou: (msg: string) => void; onErro: (m: string) => void;
}) {
  const [editando, setEditando] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function chamar(caminho: string, metodo: string, corpo: unknown, msg: string) {
    setOcupado(true);
    try { await api(caminho, { method: metodo, corpo }); setEditando(null); onMudou(msg); }
    catch (e) { onErro((e as Error).message); }
    finally { setOcupado(false); }
  }
  return (
    <div className="rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Fuel className="size-4 text-muted-foreground" aria-hidden />
        <span className="font-medium">{v.tipoNome}</span>
        <span className="text-muted-foreground">{dataBR(v.data)}</span>
        {v.automatica && <Badge className="text-muted-foreground">automática</Badge>}
        {v.custo == null && <Badge className="border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400">sem km</Badge>}
        <span className="ml-auto font-semibold">{v.custo == null ? '—' : moeda(v.custo)}</span>
      </div>
      {(mostrarCliente || v.medicaoNumero || v.observacao) && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {[mostrarCliente && v.clienteNome, mostrarCliente && v.pedidoNumero, v.medicaoNumero && `medição ${v.medicaoNumero}`, v.observacao].filter(Boolean).join(' · ')}
        </p>
      )}
      <ul className="mt-2 space-y-1">
        {v.trechos.map((t, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1">
              {t.nome}
              {t.paraEndereco && <span className="block truncate text-xs text-muted-foreground">até {t.paraEndereco}</span>}
            </span>
            {editando === i ? (
              <form className="flex items-center gap-1" onSubmit={(e) => {
                e.preventDefault();
                const valor = String(new FormData(e.currentTarget).get('km') ?? '');
                chamar(`/api/combustivel/viagens/${v.id}/km`, 'POST', { trecho: i, km: valor }, 'Km salvo.');
              }}>
                <Input name="km" inputMode="decimal" defaultValue={t.km ? t.km.replace('.', ',') : ''} className="h-9 w-24" placeholder="km" autoFocus />
                <Button size="sm" disabled={ocupado}>Salvar</Button>
                <Button size="sm" variant="ghost" type="button" onClick={() => setEditando(null)}>Cancelar</Button>
              </form>
            ) : (
              <>
                <span className={t.km == null ? 'text-amber-700 dark:text-amber-400' : ''}>{km(t.km)}</span>
                {t.fonte === 'MANUAL' && t.km != null && <span className="text-xs text-muted-foreground">(digitado)</span>}
                <Button size="sm" variant="ghost" aria-label="Digitar km" onClick={() => setEditando(i)}><Pencil className="size-3.5" /></Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {v.pendencia && <p className="mt-2 rounded bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-300">{v.pendencia}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {v.kmTotal && <span>{km(v.kmTotal)} ÷ {Number(v.kmPorLitro).toLocaleString('pt-BR')} km/L = {litros(v.litros)} × {moeda(v.precoLitro)}</span>}
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" disabled={ocupado} title="Buscar de novo no mapa, com endereços e preço do litro de hoje"
            onClick={() => chamar(`/api/combustivel/viagens/${v.id}/calcular`, 'POST', { refazer: true }, 'Viagem recalculada.')}>
            <RefreshCw className="size-3.5" /> Recalcular
          </Button>
          <Button size="sm" variant="ghost" disabled={ocupado} className="text-destructive"
            onClick={() => { if (window.confirm('Apagar esta viagem do custo de combustível?')) chamar(`/api/combustivel/viagens/${v.id}`, 'DELETE', undefined, 'Viagem apagada.'); }}>
            <Trash2 className="size-3.5" /> Apagar
          </Button>
        </span>
      </div>
    </div>
  );
}

/** Formulário para lançar uma ida a mais (retorno, visita extra, buscar material...). */
export function NovaViagem({ pedidoId, clienteId, onFeito, onErro, onCancelar }: {
  pedidoId?: string; clienteId?: string; onFeito: (m: string) => void; onErro: (m: string) => void; onCancelar: () => void;
}) {
  const [tipo, setTipo] = useState('RETORNO');
  const [ocupado, setOcupado] = useState(false);
  return (
    <form className="grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-2" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setOcupado(true);
      try {
        await api('/api/combustivel/viagens', {
          method: 'POST',
          corpo: { pedidoId, clienteId, tipo, data: f.get('data'), observacao: f.get('observacao') || null, kmManual: tipo === 'OUTRA' ? f.get('kmManual') : null },
        });
        onFeito('Viagem lançada.');
      } catch (err) { onErro((err as Error).message); }
      finally { setOcupado(false); }
    }}>
      <label className="space-y-1 sm:col-span-2">
        <span className="text-xs text-muted-foreground">Que ida foi essa?</span>
        <select className={classeSelect} value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {TIPOS_MANUAIS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
        </select>
      </label>
      <label className="space-y-1"><span className="text-xs text-muted-foreground">Dia</span><Input type="date" name="data" defaultValue={hojeISO()} max={hojeISO()} required /></label>
      {tipo === 'OUTRA'
        ? <label className="space-y-1"><span className="text-xs text-muted-foreground">Km da ida e volta</span><Input name="kmManual" inputMode="decimal" required /></label>
        : <label className="space-y-1"><span className="text-xs text-muted-foreground">Anotação (opcional)</span><Input name="observacao" maxLength={250} /></label>}
      <div className="flex gap-2 sm:col-span-2">
        <Button disabled={ocupado}>{ocupado ? 'Calculando…' : 'Lançar viagem'}</Button>
        <Button type="button" variant="ghost" onClick={onCancelar}>Cancelar</Button>
      </div>
    </form>
  );
}
