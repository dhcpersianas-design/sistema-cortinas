'use client';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { moeda } from '../orcamentos/formato';
import { dataCurta } from './comum';

type Fixa = {
  id: number; descricao: string; planoContaId: number; contaCodigo: string; contaNome: string; fornecedorId: string | null; fornecedor: string | null;
  contaFinanceiraId: string | null; contaFinanceira: string | null; valor: string; variavel: boolean; dia: number; inicio: string; fim: string | null;
  observacoes: string | null; ativo: boolean; pagos: number;
};
type Mes = { id: string; fixaId: number; mes: string; valor: string; valorOriginal: string | null; vencimento: string; status: string; estimado: boolean; editado: boolean };
type Dados = {
  fixas: Fixa[]; meses: Mes[];
  contas: { id: string; nome: string; tipo: string; ativo: boolean }[];
  planoContas: { id: number; codigo: string; nome: string; grupo: string }[];
};

const mesTxt = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
const virgula = (v: string) => String(v).replace('.', ',');

/** Contas fixas (Copel, condomínio, internet, financiamento...): lançadas todo mês em A pagar. Etapa 2 do Financeiro (16/12/2026). */
export function ContasFixas() {
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [editando, setEditando] = useState<number | 'nova' | null>(null);
  const [mesEdit, setMesEdit] = useState<string | null>(null);
  const [verInativas, setVerInativas] = useState(false);
  const carregar = useCallback(() => api<Dados>('/api/financeiro/contas-fixas').then(setD).catch((e) => setErro((e as Error).message)), []);
  useEffect(() => { carregar(); }, [carregar]);
  const feito = (m: string) => { setOk(m); setErro(null); carregar(); };
  const falha = (e: unknown) => { setErro((e as Error).message); setOk(null); };
  if (!d) return erro ? <Mensagens erro={erro} /> : <p className="text-sm text-muted-foreground">Carregando…</p>;

  const categorias = d.planoContas.filter((p) => p.grupo !== 'RECEITA' && p.grupo !== 'DEDUCAO');
  const contas = d.contas.filter((c) => c.ativo);

  const form = (f?: Fixa) => (
    <form className="grid gap-2 rounded-2xl border bg-muted/30 p-3 sm:grid-cols-6" onSubmit={async (e) => {
      e.preventDefault();
      const x = new FormData(e.currentTarget);
      const corpo = {
        descricao: x.get('descricao'), planoContaId: Number(x.get('conta')), valor: x.get('valor'), variavel: x.get('tipo') === 'VARIAVEL',
        dia: Number(x.get('dia')), contaFinanceiraId: x.get('debito') || null, inicio: x.get('inicio') || undefined, fim: x.get('fim') || null,
        observacoes: x.get('obs') || null, ativo: x.get('ativo') === 'on',
      };
      try {
        await api(f ? `/api/financeiro/contas-fixas/${f.id}` : '/api/financeiro/contas-fixas', { method: f ? 'PUT' : 'POST', corpo });
        setEditando(null); feito('Conta fixa salva. Os meses aparecem em A pagar.');
      } catch (err) { falha(err); }
    }}>
      <label className="flex flex-col gap-1 sm:col-span-2">Descrição<Input name="descricao" required defaultValue={f?.descricao} placeholder="Ex.: Copel" /></label>
      <label className="flex flex-col gap-1 sm:col-span-2">Categoria
        <select name="conta" className={classeSelect} defaultValue={f?.planoContaId}>
          {categorias.map((p) => <option key={p.id} value={p.id}>{p.codigo} {p.nome}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1">Valor
        <select name="tipo" className={classeSelect} defaultValue={f?.variavel ? 'VARIAVEL' : 'FIXO'}>
          <option value="FIXO">Fixo</option><option value="VARIAVEL">Variável (estimado)</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">Valor (R$)<Input name="valor" inputMode="decimal" required defaultValue={f ? virgula(f.valor) : ''} /></label>
      <label className="flex flex-col gap-1">Vence dia<Input name="dia" inputMode="numeric" required defaultValue={f?.dia ?? 10} /></label>
      <label className="flex flex-col gap-1 sm:col-span-2">Conta ou cartão de débito
        <select name="debito" className={classeSelect} defaultValue={f?.contaFinanceiraId ?? ''}>
          <option value="">Não informar</option>
          {contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1">Início<Input name="inicio" type="date" defaultValue={f?.inicio?.slice(0, 7) ? `${f.inicio.slice(0, 7)}-01` : ''} /></label>
      <label className="flex flex-col gap-1">Fim (opcional)<Input name="fim" type="date" defaultValue={f?.fim ?? ''} /></label>
      <label className="flex flex-col gap-1 sm:col-span-4">Observação<Input name="obs" defaultValue={f?.observacoes ?? ''} /></label>
      <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="ativo" defaultChecked={f?.ativo ?? true} /> Ativa (lança todo mês)</label>
      <div className="flex gap-2 sm:col-span-6"><Button>Salvar</Button><Button type="button" variant="ghost" onClick={() => setEditando(null)}>Fechar</Button></div>
    </form>
  );

  const lista = d.fixas.filter((f) => verInativas || f.ativo);
  return (
    <div className="space-y-3">
      <Mensagens erro={erro} ok={ok} />
      <Card>
        <CardHeader><CardTitle>Contas fixas</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            Cada conta cai sozinha em A pagar todo mês (este mês e os 3 seguintes). Em conta variável, o mês nasce com o valor estimado e fica &quot;a confirmar&quot;
            até você informar o valor real. Pausar ou encerrar tira só os meses futuros em aberto: o que já foi pago continua no histórico.
          </p>
          {lista.map((f) => {
            const meses = d.meses.filter((m) => m.fixaId === f.id);
            return (
              <div key={f.id} className="rounded-2xl border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex-1 font-medium">{f.descricao}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {f.contaCodigo} · dia {f.dia}{f.contaFinanceira ? ` · ${f.contaFinanceira}` : ''}{f.fim ? ` · até ${dataCurta(f.fim)}` : ''}
                    </span>
                  </span>
                  <span>{moeda(f.valor)}{f.variavel ? ' (est.)' : ''}</span>
                  <Badge className={f.ativo ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>{f.ativo ? 'ativa' : 'pausada'}</Badge>
                  <Button size="sm" variant="outline" onClick={() => setEditando(editando === f.id ? null : f.id)}>Editar</Button>
                  <Button size="sm" variant="outline" onClick={async () => {
                    try {
                      await api(`/api/financeiro/contas-fixas/${f.id}`, { method: 'PUT', corpo: {
                        descricao: f.descricao, planoContaId: f.planoContaId, valor: f.valor, variavel: f.variavel, dia: f.dia, fornecedorId: f.fornecedorId,
                        contaFinanceiraId: f.contaFinanceiraId, fim: f.fim, observacoes: f.observacoes, ativo: !f.ativo } });
                      feito(f.ativo ? 'Conta fixa pausada. O histórico foi mantido.' : 'Conta fixa ativada.');
                    } catch (err) { falha(err); }
                  }}>{f.ativo ? 'Pausar' : 'Ativar'}</Button>
                </div>
                {editando === f.id && <div className="mt-2">{form(f)}</div>}
                {meses.length > 0 && (
                  <ul className="mt-2 divide-y text-xs">
                    {meses.map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center gap-2 py-1">
                        <span className="w-16">{mesTxt(m.mes)}</span>
                        <span className="w-20 text-muted-foreground">vence {dataCurta(m.vencimento).slice(0, 5)}</span>
                        <span className="flex-1">
                          {moeda(m.valor)}
                          {m.valorOriginal && <span className="text-muted-foreground"> (original {moeda(m.valorOriginal)})</span>}
                          {m.estimado && <Badge className="ml-2 text-amber-700 dark:text-amber-400">a confirmar</Badge>}
                          {m.editado && !m.estimado && m.status === 'PREVISTO' && <Badge className="ml-2 text-amber-700 dark:text-amber-400">ajustado</Badge>}
                        </span>
                        <span className="text-muted-foreground">{m.status === 'LIQUIDADO' ? 'pago' : 'em aberto'}</span>
                        {m.status === 'PREVISTO' && (mesEdit === m.id ? (
                          <form className="flex gap-1" onSubmit={async (e) => {
                            e.preventDefault();
                            const v = new FormData(e.currentTarget).get('valor');
                            try {
                              await api(`/api/financeiro/contas-fixas/${f.id}/mes/${m.mes}`, { method: 'PUT', corpo: { valor: v } });
                              setMesEdit(null); feito(`Valor de ${mesTxt(m.mes)} ajustado. Os outros meses não mudaram.`);
                            } catch (err) { falha(err); }
                          }}>
                            <Input name="valor" inputMode="decimal" required autoFocus className="h-8 w-28" defaultValue={virgula(m.valor)} />
                            <Button size="sm">OK</Button>
                            <Button size="sm" type="button" variant="ghost" onClick={() => setMesEdit(null)}>X</Button>
                          </form>
                        ) : <Button size="sm" variant="ghost" onClick={() => setMesEdit(m.id)}>Ajustar valor</Button>)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          {lista.length === 0 && <p className="text-muted-foreground">Nenhuma conta fixa cadastrada.</p>}
          <div className="flex flex-wrap gap-2">
            {editando === 'nova' ? form() : <Button variant="outline" onClick={() => setEditando('nova')}>Nova conta fixa</Button>}
            <Button variant="ghost" onClick={() => setVerInativas(!verInativas)}>{verInativas ? 'Esconder pausadas' : 'Ver pausadas'}</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
