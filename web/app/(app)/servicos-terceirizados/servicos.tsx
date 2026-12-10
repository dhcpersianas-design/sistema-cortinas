'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText, Pencil, Plus, Table2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Mensagens } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { api } from '@/lib/cliente';
import { dinheiro } from '@/lib/utils';

/**
 * SERVIÇOS TERCEIRIZADOS (Gabriel, 08/12/2026): instalações de persianas feitas para OUTRA empresa.
 * Independente de orçamentos, markup e financeiro. Só administrador. Precisa de internet.
 * Cadastro: Cliente | Pedido | Endereço | Número | Produto | Quantidade | Total a receber (+ data do serviço,
 * que o relatório "A receber" usa para filtrar o período).
 */
type Servico = {
  id: string; dataServico: string; cliente: string; pedido: string; endereco: string; numero: string;
  produto: string; quantidade: number; totalReceber: string;
};
type Tab = { id: string; produto: string; valorUnidade: string };
type Lista = { servicos: Servico[]; total: string; pecas: number };
type Form = {
  id?: string; dataServico: string; cliente: string; pedido?: string; endereco: string; numero: string;
  produto: string; quantidade: string; totalReceber: string;
};

const hojeISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const primeiroDiaMes = () => `${hojeISO().slice(0, 8)}01`;
const dataBR = (iso: string) => iso.split('-').reverse().join('/');
/** "1.234,50" ou "1234.5" -> número; inválido -> NaN. */
function numeroBR(v: string): number {
  const t = v.trim().replace(/\s/g, '');
  if (!t) return NaN;
  const s = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}
const COLS_REL = [
  { id: 'data', nome: 'Data' }, { id: 'cliente', nome: 'Cliente' }, { id: 'pedido', nome: 'Pedido' }, { id: 'endereco', nome: 'Endereço' },
  { id: 'numero', nome: 'Número' }, { id: 'produto', nome: 'Produto' }, { id: 'quantidade', nome: 'Quantidade' }, { id: 'total', nome: 'Total a receber' },
];
const vazio = (): Form => ({ dataServico: hojeISO(), cliente: '', endereco: '', numero: '', produto: '', quantidade: '1', totalReceber: '' });

export function ServicosTerceirizados() {
  const [de, setDe] = useState(primeiroDiaMes());
  const [ate, setAte] = useState(hojeISO());
  const [lista, setLista] = useState<Lista | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState<string | null>(null);
  const [relAberto, setRelAberto] = useState(false);
  const [colsRel, setColsRel] = useState<string[]>(['cliente', 'pedido', 'produto', 'total']);
  const [tabela, setTabela] = useState<Tab[]>([]);
  useEffect(() => { api<{ itens: Tab[] }>('/api/tabela-instalacao').then((r) => setTabela(r.itens)).catch(() => {}); }, []);

  const carregar = useCallback(async () => {
    setErro(null);
    try { setLista(await api<Lista>(`/api/servicos-terceirizados?de=${de}&ate=${ate}`)); } catch (e) { setLista(null); setErro((e as Error).message); }
  }, [de, ate]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function salvar() {
    if (!form) return;
    const quantidade = Number(form.quantidade);
    const totalReceber = numeroBR(form.totalReceber);
    if (!Number.isFinite(totalReceber)) { setErro('Informe o total a receber (ex.: 150,00).'); return; }
    setSalvando(true); setErro(null);
    try {
      const corpo = { dataServico: form.dataServico, cliente: form.cliente, endereco: form.endereco, numero: form.numero, produto: form.produto, quantidade, totalReceber };
      if (form.id) await api(`/api/servicos-terceirizados/${form.id}`, { method: 'PUT', corpo });
      else await api('/api/servicos-terceirizados', { method: 'POST', corpo });
      avisar('Serviço salvo.');
      setForm(null);
      await carregar();
    } catch (e) { setErro((e as Error).message); } finally { setSalvando(false); }
  }

  /** Abre o relatório (PDF ou XLSX) do período da tela, só com as colunas marcadas. */
  async function gerarRelatorio(formato: 'pdf' | 'xlsx') {
    if (!colsRel.length) { setErro('Marque pelo menos uma coluna do relatório.'); return; }
    setErro(null);
    const aba = formato === 'pdf' ? window.open('', '_blank') : null; // iPhone: abre a aba já no clique
    try {
      const ordem = COLS_REL.filter((c) => colsRel.includes(c.id)).map((c) => c.id).join(',');
      const resp = await fetch(`/api/servicos-terceirizados/relatorio?de=${de}&ate=${ate}&colunas=${ordem}&formato=${formato}`, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error(((await resp.json().catch(() => ({}))) as { erro?: string }).erro ?? `Erro ${resp.status}`);
      const url = URL.createObjectURL(await resp.blob());
      if (formato === 'pdf') { if (aba) aba.location.href = url; else window.open(url, '_blank'); }
      else { const a = document.createElement('a'); a.href = url; a.download = `a-receber-${de}-a-${ate}.xlsx`; a.click(); }
    } catch (e) { aba?.close(); setErro((e as Error).message); }
  }

  async function apagar(id: string) {
    setErro(null);
    try { await api(`/api/servicos-terceirizados/${id}`, { method: 'DELETE' }); avisar('Serviço excluído.'); setExcluir(null); await carregar(); } catch (e) { setErro((e as Error).message); }
  }

  /** Sugestão (sempre editável): produto da tabela de instalação x quantidade -> total a receber. */
  function sugerir(f: Form): Form {
    const t = tabela.find((x) => x.produto.toLowerCase() === f.produto.trim().toLowerCase());
    const q = Number(f.quantidade);
    if (!t || !Number.isInteger(q) || q < 1) return f;
    return { ...f, totalReceber: (Math.round(Number(t.valorUnidade) * 100) * q / 100).toFixed(2).replace('.', ',') };
  }

  const campo = (rotulo: string, chave: keyof Form, extra: { type?: string; inputMode?: 'numeric' | 'decimal'; placeholder?: string; list?: string } = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`st-${chave}`}>{rotulo}</Label>
      <Input id={`st-${chave}`} value={form?.[chave] ?? ''} onChange={(e) => setForm((f) => { if (!f) return f; const n = { ...f, [chave]: e.target.value }; return chave === 'produto' || chave === 'quantidade' ? sugerir(n) : n; })} {...extra} />
      {chave === 'produto' && <datalist id="st-produtos">{tabela.map((t) => <option key={t.id} value={t.produto} />)}</datalist>}
    </div>
  );

  return (
    <div className="entrar space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Serviços terceirizados</h1>
          <p className="text-sm text-muted-foreground">Instalações de persianas feitas para outra empresa.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => { setErro(null); setForm(vazio()); }}><Plus className="size-4" /> Novo serviço</Button>
          <Link href="/servicos-terceirizados/tabela"><Button variant="outline"><Table2 className="size-4" /> Tabela de instalação</Button></Link>
        </div>
      </div>

      <Mensagens erro={erro} />

      {form && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <h2 className="font-semibold">{form.id ? 'Editar serviço' : 'Novo serviço'}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {campo('Data do serviço', 'dataServico', { type: 'date' })}
              {campo('Cliente', 'cliente')}
              <div className="space-y-1"><Label>Pedido</Label><div className="flex h-9 items-center rounded-md border bg-muted px-3 text-sm text-muted-foreground">{form.id ? form.pedido : 'Automático ao salvar'}</div></div>
              {campo('Endereço', 'endereco')}
              {campo('Número', 'numero')}
              {campo('Produto', 'produto', { list: 'st-produtos' })}
              {campo('Quantidade', 'quantidade', { type: 'number', inputMode: 'numeric' })}
              {campo('Total a receber (R$)', 'totalReceber', { inputMode: 'decimal', placeholder: '0,00' })}
            </div>
            <div className="flex gap-2">
              <Button onClick={salvar} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</Button>
              <Button variant="outline" onClick={() => setForm(null)} disabled={salvando}>Cancelar</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-3 pt-4">
          <h2 className="font-semibold">A receber</h2>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1"><Label htmlFor="st-de">Data inicial</Label><Input id="st-de" type="date" value={de} onChange={(e) => setDe(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="st-ate">Data final</Label><Input id="st-ate" type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></div>
          </div>

          <div className="space-y-2">
            <Button variant="outline" onClick={() => setRelAberto((v) => !v)}><FileText className="size-4" /> Gerar relatório</Button>
            {relAberto && (
              <div className="space-y-3 rounded-lg border p-3">
                <p className="text-sm text-muted-foreground">Período: {dataBR(de)} a {dataBR(ate)}. Marque as colunas que saem no relatório:</p>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {COLS_REL.map((c) => (
                    <label key={c.id} className="flex min-h-10 items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4" checked={colsRel.includes(c.id)}
                        onChange={(e) => setColsRel((l) => (e.target.checked ? [...l, c.id] : l.filter((x) => x !== c.id)))} />
                      {c.nome}
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => gerarRelatorio('pdf')}>Abrir PDF</Button>
                  <Button variant="outline" onClick={() => gerarRelatorio('xlsx')}>Baixar Excel</Button>
                  <Button variant="ghost" onClick={() => setColsRel(['cliente', 'pedido', 'produto', 'total'])}>Voltar ao padrão</Button>
                </div>
              </div>
            )}
          </div>

          {lista && lista.servicos.length === 0 && <p className="text-sm text-muted-foreground">Nenhum serviço neste período.</p>}
          {lista && lista.servicos.length > 0 && (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-2">Data</th><th className="pr-2">Cliente</th><th className="pr-2">Pedido</th><th className="pr-2">Endereço</th>
                      <th className="pr-2">Nº</th><th className="pr-2">Produto</th><th className="pr-2 text-right">Qtd</th><th className="pr-2 text-right">Total a receber</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {lista.servicos.map((s) => (
                      <tr key={s.id} className="border-b last:border-0">
                        <td className="py-2 pr-2 whitespace-nowrap">{dataBR(s.dataServico)}</td><td className="pr-2">{s.cliente}</td><td className="pr-2">{s.pedido}</td>
                        <td className="pr-2">{s.endereco}</td><td className="pr-2">{s.numero}</td><td className="pr-2">{s.produto}</td>
                        <td className="pr-2 text-right">{s.quantidade}</td><td className="pr-2 text-right whitespace-nowrap">{dinheiro(s.totalReceber)}</td>
                        <td className="whitespace-nowrap text-right">{acoes(s)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="space-y-2 md:hidden">
                {lista.servicos.map((s) => (
                  <li key={s.id} className="rounded-lg border p-3 text-sm">
                    <div className="flex justify-between gap-2"><strong>{s.cliente}</strong><span className="whitespace-nowrap">{dataBR(s.dataServico)}</span></div>
                    <div className="text-muted-foreground">Pedido {s.pedido} · {s.endereco}, {s.numero}</div>
                    <div>{s.produto} · {s.quantidade} un.</div>
                    <div className="mt-1 flex items-center justify-between"><strong>{dinheiro(s.totalReceber)}</strong><span>{acoes(s)}</span></div>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <span className="text-sm text-muted-foreground">{lista.servicos.length} serviço(s) · {lista.pecas} peça(s)</span>
                <span className="text-lg font-bold">Total a receber: {dinheiro(lista.total)}</span>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );

  function acoes(s: Servico) {
    if (excluir === s.id) {
      return (
        <span className="inline-flex items-center gap-1">
          <span className="text-xs">Excluir?</span>
          <Button size="sm" variant="destructive" onClick={() => apagar(s.id)}>Sim</Button>
          <Button size="sm" variant="outline" onClick={() => setExcluir(null)}>Não</Button>
        </span>
      );
    }
    return (
      <span className="inline-flex gap-1">
        <Button size="sm" variant="ghost" aria-label="Editar" onClick={() => { setErro(null); setForm({ ...s, quantidade: String(s.quantidade), totalReceber: s.totalReceber.replace('.', ',') }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><Pencil className="size-4" /></Button>
        <Button size="sm" variant="ghost" aria-label="Excluir" onClick={() => setExcluir(s.id)}><Trash2 className="size-4" /></Button>
      </span>
    );
  }
}
