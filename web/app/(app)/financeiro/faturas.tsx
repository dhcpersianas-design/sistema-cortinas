'use client';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { moeda } from '../orcamentos/formato';
import { hojeISO } from '../pedidos/formato';
import { dataCurta } from './comum';

type Item = { id: string; compraId: string | null; descricao: string; numero: number; totalParcelas: number; valor: string; contaCodigo: string; competencia: string };
type Fatura = {
  id: string; cartaoId: string; cartao: string; mes: string; fechamento: string | null; vencimento: string; unica: boolean; lancamentoId: string;
  total: string; totalOriginal: string | null; situacao: 'ABERTA' | 'FECHADA' | 'VENCIDA' | 'PAGA'; pagoEm: string | null; itens: Item[];
};
type Opcoes = {
  contas: { id: string; nome: string; tipo: string; ativo: boolean }[];
  planoContas: { id: number; codigo: string; nome: string; grupo: string }[];
};

const mesTxt = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
const SIT: Record<Fatura['situacao'], [string, string]> = {
  ABERTA: ['aberta', 'text-sky-700 dark:text-sky-400'], FECHADA: ['fechada', 'text-amber-700 dark:text-amber-400'],
  VENCIDA: ['vencida', 'text-destructive'], PAGA: ['paga', 'text-emerald-700 dark:text-emerald-400'],
};

/** Faturas dos cartões de crédito: compras e parcelas por fatura (fechamento do cartão), total em A pagar e pagamento. Etapa 3 do Financeiro (16/12/2026). */
export function Faturas({ irConfigurar }: { irConfigurar?: () => void } = {}) {
  const [fat, setFat] = useState<Fatura[] | null>(null);
  const [op, setOp] = useState<Opcoes | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [cartao, setCartao] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);
  const [form, setForm] = useState<'compra' | 'unica' | null>(null);
  const [pagando, setPagando] = useState<string | null>(null);
  const carregar = useCallback(() => {
    api<{ faturas: Fatura[] }>(`/api/financeiro/faturas${cartao ? `?cartaoId=${cartao}` : ''}`).then((r) => setFat(r.faturas)).catch((e) => setErro((e as Error).message));
  }, [cartao]);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { api<Opcoes>('/api/financeiro/opcoes').then(setOp).catch((e) => setErro((e as Error).message)); }, []);
  const feito = (m: string) => { setOk(m); setErro(null); setForm(null); setPagando(null); carregar(); };
  const falha = (e: unknown) => { setErro((e as Error).message); setOk(null); };
  if (!fat || !op) return erro ? <Mensagens erro={erro} /> : <p className="text-sm text-muted-foreground">Carregando…</p>;

  const cartoes = op.contas.filter((c) => c.ativo && c.tipo === 'CARTAO_CREDITO');
  const bancos = op.contas.filter((c) => c.ativo && c.tipo !== 'CARTAO_CREDITO');
  const categorias = op.planoContas.filter((p) => p.grupo !== 'RECEITA' && p.grupo !== 'DEDUCAO' && p.codigo !== '5.08');
  const Cartoes = ({ nome }: { nome: string }) => (
    <label className="flex flex-col gap-1">Cartão
      <select name={nome} className={classeSelect} required>{cartoes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
    </label>
  );
  const Categoria = () => (
    <label className="flex flex-col gap-1 sm:col-span-2">Categoria
      <select name="conta" className={classeSelect} required>{categorias.map((p) => <option key={p.id} value={p.id}>{p.codigo} {p.nome}</option>)}</select>
    </label>
  );

  const formCompra = (
    <form className="grid gap-2 rounded-2xl border bg-muted/30 p-3 text-sm sm:grid-cols-6" onSubmit={async (e) => {
      e.preventDefault();
      const x = new FormData(e.currentTarget);
      try {
        await api('/api/financeiro/compras-cartao', { method: 'POST', corpo: {
          cartaoId: x.get('cartao'), descricao: x.get('descricao'), planoContaId: Number(x.get('conta')), valor: x.get('valor'),
          parcelas: Number(x.get('parcelas')), dataCompra: x.get('data'), observacoes: x.get('obs') || null } });
        feito('Compra lançada. As parcelas já estão nas faturas.');
      } catch (err) { falha(err); }
    }}>
      <Cartoes nome="cartao" />
      <label className="flex flex-col gap-1 sm:col-span-2">Descrição<Input name="descricao" required placeholder="Ex.: Notebook" /></label>
      <Categoria />
      <label className="flex flex-col gap-1">Valor total (R$)<Input name="valor" inputMode="decimal" required /></label>
      <label className="flex flex-col gap-1">Parcelas<Input name="parcelas" inputMode="numeric" required defaultValue={1} /></label>
      <label className="flex flex-col gap-1">Data da compra<Input type="date" name="data" required defaultValue={hojeISO()} /></label>
      <label className="flex flex-col gap-1 sm:col-span-3">Observação<Input name="obs" /></label>
      <div className="flex gap-2 sm:col-span-6"><Button>Lançar compra</Button><Button type="button" variant="ghost" onClick={() => setForm(null)}>Fechar</Button></div>
    </form>
  );
  const formUnica = (
    <form className="grid gap-2 rounded-2xl border bg-muted/30 p-3 text-sm sm:grid-cols-6" onSubmit={async (e) => {
      e.preventDefault();
      const x = new FormData(e.currentTarget);
      try {
        await api('/api/financeiro/faturas/unica', { method: 'POST', corpo: {
          cartaoId: x.get('cartao'), mes: x.get('mes'), vencimento: x.get('venc') || null, planoContaId: Number(x.get('conta')), valor: x.get('valor') } });
        feito('Fatura lançada como valor único. Ela já está em A pagar.');
      } catch (err) { falha(err); }
    }}>
      <Cartoes nome="cartao" />
      <label className="flex flex-col gap-1">Mês do vencimento<Input name="mes" type="month" required defaultValue={hojeISO().slice(0, 7)} /></label>
      <label className="flex flex-col gap-1">Vencimento (opcional)<Input name="venc" type="date" /></label>
      <Categoria />
      <label className="flex flex-col gap-1">Valor da fatura (R$)<Input name="valor" inputMode="decimal" required /></label>
      <p className="text-xs text-muted-foreground sm:col-span-6">Sem detalhar item a item: a fatura inteira vai para uma categoria só (a despesa do DRE).</p>
      <div className="flex gap-2 sm:col-span-6"><Button>Lançar fatura</Button><Button type="button" variant="ghost" onClick={() => setForm(null)}>Fechar</Button></div>
    </form>
  );

  return (
    <div className="space-y-3">
      <Mensagens erro={erro} ok={ok} />
      <Card>
        <CardHeader><CardTitle>Faturas dos cartões</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            A parcela de cada compra cai na fatura certa pelo dia de fechamento do cartão. Cada fatura vira uma conta em A pagar pelo total e vencimento dela.
            A despesa (DRE) é a compra, na categoria dela: pagar a fatura só tira o dinheiro do banco, sem despesa nova.
          </p>
          {cartoes.length === 0 && <p className="rounded-md bg-amber-500/10 px-3 py-2">Cadastre um cartão em Configurar &gt; Contas e cartões (com dia de fechamento e de vencimento). {irConfigurar && <button type="button" className="font-medium underline" onClick={irConfigurar}>Abrir Contas e cartões</button>}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Filtrar por cartão" className={classeSelect + ' max-w-48'} value={cartao} onChange={(e) => setCartao(e.target.value)}>
              <option value="">Todos os cartões</option>{cartoes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
            <Button variant="outline" disabled={!cartoes.length} onClick={() => setForm(form === 'compra' ? null : 'compra')}>Lançar compra</Button>
            <Button variant="outline" disabled={!cartoes.length} onClick={() => setForm(form === 'unica' ? null : 'unica')}>Lançar fatura fechada (valor único)</Button>
          </div>
          {form === 'compra' && formCompra}
          {form === 'unica' && formUnica}
          {fat.map((f) => (
            <div key={f.id} className="rounded-2xl border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="flex-1 text-left font-medium" onClick={() => setAberta(aberta === f.id ? null : f.id)}>
                  {f.cartao} · {mesTxt(f.mes)}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {f.fechamento ? `fecha ${dataCurta(f.fechamento).slice(0, 5)} · ` : ''}vence {dataCurta(f.vencimento).slice(0, 5)}{f.unica ? ' · valor único' : ''}
                  </span>
                </button>
                <span className="font-medium">{moeda(f.total)}</span>
                {f.totalOriginal && <span className="text-xs text-muted-foreground">(fatura {moeda(f.totalOriginal)})</span>}
                <Badge className={SIT[f.situacao][1]}>{SIT[f.situacao][0]}</Badge>
                {f.situacao === 'PAGA'
                  ? <span className="text-xs text-muted-foreground">paga em {f.pagoEm ? dataCurta(f.pagoEm) : ''}</span>
                  : <Button size="sm" variant="outline" onClick={() => setPagando(pagando === f.id ? null : f.id)}>Pagar fatura</Button>}
                {f.unica && f.situacao !== 'PAGA' && (
                  <Button size="sm" variant="ghost" onClick={async () => {
                    if (!window.confirm('Apagar esta fatura de valor único?')) return;
                    try { await api(`/api/financeiro/faturas/${f.id}`, { method: 'DELETE' }); feito('Fatura apagada.'); } catch (err) { falha(err); }
                  }}>Apagar</Button>
                )}
              </div>
              {pagando === f.id && (
                <form className="mt-2 grid gap-2 rounded-2xl border bg-muted/30 p-3 sm:grid-cols-4" onSubmit={async (e) => {
                  e.preventDefault();
                  const x = new FormData(e.currentTarget);
                  try {
                    await api(`/api/financeiro/lancamentos/${f.lancamentoId}/liquidar`, { method: 'POST', corpo: { data: x.get('data'), valor: x.get('valor'), contaFinanceiraId: x.get('conta') || null } });
                    feito('Fatura paga. O dinheiro saiu da conta, sem despesa nova no DRE.');
                  } catch (err) { falha(err); }
                }}>
                  <label className="flex flex-col gap-1">Valor pago (R$)<Input name="valor" inputMode="decimal" required defaultValue={f.total} />
                    <span className="text-xs text-muted-foreground">Se pagou com juros ou desconto, informe o valor real.</span></label>
                  <label className="flex flex-col gap-1">Data do pagamento<Input type="date" name="data" required defaultValue={hojeISO()} /></label>
                  <label className="flex flex-col gap-1">Saiu de
                    <select name="conta" className={classeSelect} defaultValue=""><option value="">Automático</option>{bancos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
                  </label>
                  <div className="flex items-end gap-2"><Button>Pago</Button><Button type="button" variant="ghost" onClick={() => setPagando(null)}>Fechar</Button></div>
                </form>
              )}
              {aberta === f.id && (
                <ul className="mt-2 divide-y text-xs">
                  {f.itens.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-2 py-1">
                      <span className="w-20 text-muted-foreground">{dataCurta(i.competencia).slice(0, 5)}</span>
                      <span className="flex-1">{i.descricao}{i.totalParcelas > 1 ? ` (${i.numero}/${i.totalParcelas})` : ''} <span className="text-muted-foreground">{i.contaCodigo}</span></span>
                      <span>{moeda(i.valor)}</span>
                      {i.compraId && f.situacao !== 'PAGA' && (
                        <Button size="sm" variant="ghost" onClick={async () => {
                          if (!window.confirm(i.totalParcelas > 1 ? 'Apagar a compra inteira (todas as parcelas)?' : 'Apagar esta compra?')) return;
                          try { await api(`/api/financeiro/compras-cartao/${i.compraId}`, { method: 'DELETE' }); feito('Compra apagada.'); } catch (err) { falha(err); }
                        }}>Apagar compra</Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {fat.length === 0 && <p className="text-muted-foreground">Nenhuma fatura ainda. Lance uma compra no cartão.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
