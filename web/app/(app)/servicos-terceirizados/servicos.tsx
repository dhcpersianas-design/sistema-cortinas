'use client';
import { avisarProximidade } from '@/components/logistica';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CopyCheck, FileText, Pencil, Plus, Table2, Trash2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MenuMais } from '@/components/menu-mais';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Mensagens } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { api } from '@/lib/cliente';
import { dinheiro } from '@/lib/utils';
import { CabecalhoPagina, Pilulas, Numero, Vazio } from '@/components/pagina';

/**
 * SERVIÇOS TERCEIRIZADOS (Gabriel, 08/12/2026): instalações de persianas feitas para OUTRA empresa.
 * Independente de orçamentos, markup e financeiro. Só administrador. Precisa de internet.
 * Cadastro: Cliente | Pedido | Endereço | Número | Produto | Quantidade | Total a receber (+ data do serviço,
 * que o relatório "A receber" usa para filtrar o período).
 */
type Servico = {
  id: string; dataServico: string; cliente: string; pedido: string; endereco: string; numero: string;
  produto: string; quantidade: number; totalReceber: string; extras: Extra[];
  status: 'A_RECEBER' | 'RECEBIDO'; dataRecebimento: string | null; baixadoEm: string | null; baixadoPor: string | null;
  horaInicio: string | null; periodo: Periodo | null; duracaoHoras: number | null; responsavelId: string | null; responsavelNome: string | null; observacoes: string | null;
  criadoPor: string | null; atualizadoPor: string | null;
  /** 0.0.124 (API): AGENDADO, CONCLUIDO ou CANCELADO (cancelado sai da Agenda e do A receber e não aceita baixa). */
  situacao?: 'AGENDADO' | 'CONCLUIDO' | 'CANCELADO'; motivoCancelamento?: string | null;
};
type Periodo = 'MANHA' | 'TARDE' | 'DIA_TODO';
const NOME_PERIODO: Record<Periodo, string> = { MANHA: 'Manhã (8h às 12h)', TARDE: 'Tarde (13h às 18h)', DIA_TODO: 'Dia todo (8h às 18h)' };
type StatusFiltro = 'A_RECEBER' | 'RECEBIDO' | 'TODOS';
/** Serviço adicional do mesmo registro (ex.: taxa de retorno); `valor` = valor total da linha, em texto BR. */
type Extra = { descricao: string; quantidade: number; valor: string | number };
type ExtraForm = { descricao: string; quantidade: string; valor: string };
type Tab = { id: string; produto: string; valorUnidade: string };
type Lista = { servicos: Servico[]; total: string; pecas: number };
type Form = {
  id?: string; dataServico: string; cliente: string; pedido?: string; endereco: string; numero: string;
  produto: string; quantidade: string; totalReceber: string; extras: ExtraForm[];
  horaInicio: string; periodo: Periodo | ''; duracaoHoras: string; responsavelId: string; observacoes: string;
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
  { id: 'recebimento', nome: 'Recebido em' },
];
const vazio = (): Form => ({ dataServico: hojeISO(), cliente: '', endereco: '', numero: '', produto: '', quantidade: '1', totalReceber: '', extras: [], horaInicio: '', periodo: '', duracaoHoras: '', responsavelId: '', observacoes: '' });

export function ServicosTerceirizados() {
  const [de, setDe] = useState(primeiroDiaMes());
  const [ate, setAte] = useState(hojeISO());
  const [lista, setLista] = useState<Lista | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFiltro>('A_RECEBER');
  const [marcados, setMarcados] = useState<string[]>([]);
  /** Confirmação da baixa (ids + data do recebimento, começa em hoje e pode ser trocada). */
  const [baixa, setBaixa] = useState<{ ids: string[]; data: string } | null>(null);
  const [estornar, setEstornar] = useState<string | null>(null);
  const [relAberto, setRelAberto] = useState(false);
  const [colsRel, setColsRel] = useState<string[]>(['cliente', 'pedido', 'produto', 'total']);
  const [tabela, setTabela] = useState<Tab[]>([]);
  const [equipe, setEquipe] = useState<{ id: string; nome: string }[]>([]);
  /** Conflitos de horário do responsável devolvidos pelo servidor: o usuário confirma para salvar mesmo assim. */
  const [conflitos, setConflitos] = useState<string[] | null>(null);
  useEffect(() => { api<{ vendedores: { id: string; nome: string }[] }>('/api/clientes-vendedores').then((r) => setEquipe(r.vendedores)).catch(() => {}); }, []);
  useEffect(() => { api<{ itens: Tab[] }>('/api/tabela-instalacao').then((r) => setTabela(r.itens)).catch(() => {}); }, []);

  const carregar = useCallback(async () => {
    setErro(null);
    try { setLista(await api<Lista>(`/api/servicos-terceirizados?de=${de}&ate=${ate}&status=${status}`)); setMarcados([]); } catch (e) { setLista(null); setErro((e as Error).message); }
  }, [de, ate, status]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function salvar(confirmarConflito = false) {
    if (!form) return;
    const quantidade = Number(form.quantidade);
    const totalReceber = numeroBR(form.totalReceber);
    if (!Number.isFinite(totalReceber)) { setErro(form.extras.length ? 'Informe o valor do serviço principal (ex.: 150,00).' : 'Informe o total a receber (ex.: 150,00).'); return; }
    const extras = form.extras.map((e) => ({ descricao: e.descricao, quantidade: Number(e.quantidade), valor: numeroBR(e.valor) }));
    if (extras.some((e) => !Number.isFinite(e.valor))) { setErro('Informe o valor de cada serviço adicionado (ex.: 50,00).'); return; }
    const duracaoHoras = form.duracaoHoras.trim() ? numeroBR(form.duracaoHoras) : null;
    if (duracaoHoras !== null && !Number.isFinite(duracaoHoras)) { setErro('Duração inválida (em horas, ex.: 1,5).'); return; }
    setSalvando(true); setErro(null); setConflitos(null);
    try {
      const corpo = { dataServico: form.dataServico, cliente: form.cliente, endereco: form.endereco, numero: form.numero, produto: form.produto, quantidade, totalReceber, extras,
        horaInicio: form.horaInicio || null, periodo: form.periodo || null, duracaoHoras: form.horaInicio ? duracaoHoras : null, responsavelId: form.responsavelId || null, observacoes: form.observacoes.trim() || null, confirmarConflito };
      const salvo = form.id
        ? await api<{ servico: { id: string } }>(`/api/servicos-terceirizados/${form.id}`, { method: 'PUT', corpo })
        : await api<{ servico: { id: string } }>('/api/servicos-terceirizados', { method: 'POST', corpo });
      avisarProximidade('TERCEIRIZADO', salvo.servico.id);
      avisar('Serviço salvo.');
      setForm(null);
      await carregar();
    } catch (e) {
      const x = e as Error & { status?: number; dados?: { conflitos?: string[] } };
      if (x.status === 409 && x.dados?.conflitos) setConflitos(x.dados.conflitos); else setErro(x.message);
    } finally { setSalvando(false); }
  }

  /** Abre o relatório (PDF ou XLSX) do período da tela, só com as colunas marcadas. */
  async function gerarRelatorio(formato: 'pdf' | 'xlsx') {
    if (!colsRel.length) { setErro('Marque pelo menos uma coluna do relatório.'); return; }
    setErro(null);
    const aba = formato === 'pdf' ? window.open('', '_blank') : null; // iPhone: abre a aba já no clique
    try {
      const ordem = COLS_REL.filter((c) => colsRel.includes(c.id)).map((c) => c.id).join(',');
      const resp = await fetch(`/api/servicos-terceirizados/relatorio?de=${de}&ate=${ate}&status=${status}&colunas=${ordem}&formato=${formato}`, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error(((await resp.json().catch(() => ({}))) as { erro?: string }).erro ?? `Erro ${resp.status}`);
      const url = URL.createObjectURL(await resp.blob());
      if (formato === 'pdf') { if (aba) aba.location.href = url; else window.open(url, '_blank'); }
      else { const a = document.createElement('a'); a.href = url; a.download = `${status === 'RECEBIDO' ? 'recebidos' : status === 'TODOS' ? 'todos' : 'a-receber'}-${de}-a-${ate}.xlsx`; a.click(); }
    } catch (e) { aba?.close(); setErro((e as Error).message); }
  }

  async function darBaixa() {
    if (!baixa) return;
    setErro(null);
    try {
      const r = await api<{ baixados: number; total: string }>('/api/servicos-terceirizados/baixa', { method: 'POST', corpo: { ids: baixa.ids, dataRecebimento: baixa.data } });
      avisar(`Baixa feita: ${r.baixados} serviço(s), ${dinheiro(r.total)} nos ganhos.`);
      setBaixa(null); await carregar();
    } catch (e) { setErro((e as Error).message); }
  }
  async function desfazerBaixa(id: string) {
    setErro(null);
    try { await api(`/api/servicos-terceirizados/${id}/estornar`, { method: 'POST', corpo: {} }); avisar('Baixa estornada: voltou para A receber.'); setEstornar(null); await carregar(); } catch (e) { setErro((e as Error).message); }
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

  const somaExtras = form ? form.extras.reduce((a, e) => a + (Number.isFinite(numeroBR(e.valor)) ? Math.round(numeroBR(e.valor) * 100) : 0), 0) / 100 : 0;
  const totalForm = form ? (Number.isFinite(numeroBR(form.totalReceber)) ? Math.round(numeroBR(form.totalReceber) * 100) / 100 : 0) + somaExtras : 0;
  /** Sugestão do valor da linha adicional: descrição igual a um item da tabela x quantidade (sempre editável). */
  function sugerirExtra(e: ExtraForm): ExtraForm {
    const t = tabela.find((x) => x.produto.toLowerCase() === e.descricao.trim().toLowerCase());
    const q = Number(e.quantidade);
    if (!t || !Number.isInteger(q) || q < 1) return e;
    return { ...e, valor: (Math.round(Number(t.valorUnidade) * 100) * q / 100).toFixed(2).replace('.', ',') };
  }
  const mudarExtra = (i: number, parte: Partial<ExtraForm>, sugere = false) =>
    setForm((f) => (f ? { ...f, extras: f.extras.map((e, j) => (j === i ? (sugere ? sugerirExtra({ ...e, ...parte }) : { ...e, ...parte }) : e)) } : f));

  const campo = (rotulo: string, chave: Exclude<keyof Form, 'extras' | 'responsavelId' | 'observacoes'>, extra: { type?: string; inputMode?: 'numeric' | 'decimal'; placeholder?: string; list?: string; disabled?: boolean } = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`st-${chave}`}>{rotulo}</Label>
      <Input id={`st-${chave}`} value={String(form?.[chave] ?? '')} onChange={(e) => setForm((f) => { if (!f) return f; const n = { ...f, [chave]: e.target.value }; return chave === 'produto' || chave === 'quantidade' ? sugerir(n) : n; })} {...extra} />
      {chave === 'produto' && <datalist id="st-produtos">{tabela.map((t) => <option key={t.id} value={t.produto} />)}</datalist>}
    </div>
  );

  const aReceber = (lista?.servicos ?? []).filter((x) => x.status === 'A_RECEBER' && x.situacao !== 'CANCELADO');
  const alternar = (id: string) => setMarcados((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  /** Serviço recebido: mostra data e quem deu a baixa (histórico preservado). */
  const selo = (s: Servico) => s.situacao === 'CANCELADO' ? (
    <div className="text-xs text-red-700 dark:text-red-400">Cancelado{s.motivoCancelamento ? `: ${s.motivoCancelamento}` : ''}</div>
  ) : s.status === 'RECEBIDO' ? (
    <div className="text-xs text-green-700 dark:text-green-400">Recebido em {s.dataRecebimento ? dataBR(s.dataRecebimento) : ''}{s.baixadoPor ? ` · baixa: ${s.baixadoPor}` : ''}</div>
  ) : null;

  return (
    <div className="entrar space-y-4">
      <CabecalhoPagina titulo="Serviços terceirizados" descricao="Instalações de persianas feitas para outra empresa."
        acoes={<>
          <Button onClick={() => { setErro(null); setForm(vazio()); }}><Plus className="size-4" /> Novo serviço</Button>
          <MenuMais itens={[
            { rotulo: <span className="flex items-center gap-2"><Table2 className="size-4" /> Tabela de instalação</span>, href: '/servicos-terceirizados/tabela' },
            { rotulo: <span className="flex items-center gap-2"><CopyCheck className="size-4" /> Reuniões duplicadas</span>, href: '/servicos-terceirizados/duplicatas' },
          ]} />
        </>} />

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
              {campo(form.extras.length ? 'Valor deste serviço (R$)' : 'Total a receber (R$)', 'totalReceber', { inputMode: 'decimal', placeholder: '0,00' })}
              {campo('Hora de início (opcional)', 'horaInicio', { type: 'time' })}
              {campo('Duração em horas (padrão 2)', 'duracaoHoras', { inputMode: 'decimal', placeholder: '2', disabled: !form.horaInicio })}
              <div className="space-y-1"><Label htmlFor="st-periodo">Período (opcional)</Label>
                <select id="st-periodo" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={form.periodo} onChange={(e) => setForm((f) => (f ? { ...f, periodo: e.target.value as Periodo | '' } : f))}>
                  <option value="">Sem período</option>
                  {(Object.keys(NOME_PERIODO) as Periodo[]).map((k) => <option key={k} value={k}>{NOME_PERIODO[k]}</option>)}
                </select></div>
              <div className="space-y-1"><Label htmlFor="st-resp">Responsável</Label>
                <select id="st-resp" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={form.responsavelId} onChange={(e) => setForm((f) => (f ? { ...f, responsavelId: e.target.value } : f))}>
                  <option value="">{form.id ? 'Manter' : 'Eu mesmo'}</option>
                  {equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                </select></div>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="st-obs">Observações</Label>
                <textarea id="st-obs" rows={2} maxLength={1000} className="w-full rounded-md border bg-background px-3 py-2 text-sm" value={form.observacoes} onChange={(e) => setForm((f) => (f ? { ...f, observacoes: e.target.value } : f))} /></div>
              {form.horaInicio === '' && <p className="text-xs text-muted-foreground sm:col-span-2">{form.periodo ? 'Sem hora, o serviço ocupa o período escolhido na Agenda.' : 'Sem hora e sem período, o serviço aparece na Agenda na faixa "Sem hora definida" do dia.'} Entre o fim de um compromisso e o início do próximo do mesmo responsável devem sobrar 2h30 livres.</p>}
            </div>
            {conflitos && (
              <div role="alert" className="space-y-2 rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 text-sm">
                <p className="font-semibold">Conflito de horário: o responsável já tem compromisso neste horário.</p>
                <ul className="list-disc pl-5">{conflitos.map((c) => <li key={c}>{c}</li>)}</ul>
                <div className="flex gap-2"><Button size="sm" disabled={salvando} onClick={() => salvar(true)}>Salvar mesmo assim</Button><Button size="sm" variant="outline" onClick={() => setConflitos(null)}>Ajustar horário</Button></div>
              </div>
            )}
            {form.extras.length > 0 && (
              <div className="space-y-2 rounded-lg border p-3">
                <h3 className="text-sm font-semibold">Serviços adicionais</h3>
                {form.extras.map((e, i) => (
                  <div key={i} className="grid grid-cols-[1fr_5rem_7rem_auto] items-end gap-2 max-sm:grid-cols-2">
                    <div className="space-y-1 max-sm:col-span-2"><Label htmlFor={`st-xd-${i}`}>Serviço (ex.: Taxa de retorno)</Label>
                      <Input id={`st-xd-${i}`} list="st-produtos" value={e.descricao} onChange={(ev) => mudarExtra(i, { descricao: ev.target.value }, true)} /></div>
                    <div className="space-y-1"><Label htmlFor={`st-xq-${i}`}>Qtd</Label>
                      <Input id={`st-xq-${i}`} type="number" inputMode="numeric" value={e.quantidade} onChange={(ev) => mudarExtra(i, { quantidade: ev.target.value }, true)} /></div>
                    <div className="space-y-1"><Label htmlFor={`st-xv-${i}`}>Valor (R$)</Label>
                      <Input id={`st-xv-${i}`} inputMode="decimal" placeholder="0,00" value={e.valor} onChange={(ev) => mudarExtra(i, { valor: ev.target.value })} /></div>
                    <Button type="button" variant="ghost" aria-label="Remover serviço adicional" onClick={() => setForm((f) => (f ? { ...f, extras: f.extras.filter((_, j) => j !== i) } : f))}><Trash2 className="size-4" /></Button>
                  </div>
                ))}
              </div>
            )}
            {form.extras.length > 0 && <p className="text-right text-lg font-bold">Total a receber: {dinheiro(totalForm.toFixed(2))}</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => salvar()} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</Button>
              <Button variant="outline" disabled={salvando || form.extras.length >= 30}
                onClick={() => setForm((f) => (f ? { ...f, extras: [...f.extras, { descricao: '', quantidade: '1', valor: '' }] } : f))}><Plus className="size-4" /> Adicionar serviço</Button>
              <Button variant="outline" onClick={() => setForm(null)} disabled={salvando}>Cancelar</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-3 pt-4">
          <h2 className="font-semibold">{status === 'RECEBIDO' ? 'Recebidos' : status === 'TODOS' ? 'Todos os serviços' : 'A receber'}</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
            {([['A_RECEBER', 'A receber'], ['RECEBIDO', 'Recebidos'], ['TODOS', 'Todos']] as const).map(([v, n]) => (
              <Button key={v} size="sm" variant={status === v ? 'default' : 'outline'} aria-pressed={status === v} onClick={() => setStatus(v)}>{n}</Button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1"><Label htmlFor="st-de">{status === 'RECEBIDO' ? 'Recebido de' : 'Data inicial'}</Label><Input id="st-de" type="date" value={de} onChange={(e) => setDe(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="st-ate">{status === 'RECEBIDO' ? 'Recebido até' : 'Data final'}</Label><Input id="st-ate" type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></div>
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

          {baixa && (
            <div className="space-y-3 rounded-lg border border-primary p-3" role="dialog" aria-label="Confirmar baixa">
              <p className="text-sm"><strong>Dar baixa em {baixa.ids.length} serviço(s)?</strong> O valor entra como receita (Serviços terceirizados) nos ganhos, no DRE e no fluxo de caixa, na data do recebimento.</p>
              <div className="space-y-1"><Label htmlFor="st-drec">Data do recebimento</Label>
                <Input id="st-drec" type="date" className="max-w-48" value={baixa.data} onChange={(e) => setBaixa({ ...baixa, data: e.target.value })} /></div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={darBaixa} disabled={!baixa.data}>Confirmar baixa</Button>
                <Button variant="outline" onClick={() => setBaixa(null)}>Cancelar</Button>
              </div>
            </div>
          )}
          {marcados.length > 0 && !baixa && (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => setBaixa({ ids: marcados, data: hojeISO() })}><CheckCircle2 className="size-4" /> Dar baixa em {marcados.length} marcado(s)</Button>
              <Button variant="ghost" onClick={() => setMarcados([])}>Limpar seleção</Button>
            </div>
          )}
          {lista && lista.servicos.length === 0 && <p className="text-sm text-muted-foreground">Nenhum serviço neste período.</p>}
          {lista && lista.servicos.length > 0 && (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-2">{status !== 'RECEBIDO' && <input type="checkbox" className="size-4" aria-label="Marcar todos a receber" checked={aReceber.length > 0 && marcados.length === aReceber.length} onChange={(e) => setMarcados(e.target.checked ? aReceber.map((x) => x.id) : [])} />}</th><th className="pr-2">Data</th><th className="pr-2">Cliente</th><th className="pr-2">Pedido</th><th className="pr-2">Endereço</th>
                      <th className="pr-2">Nº</th><th className="pr-2">Produto</th><th className="pr-2 text-right">Qtd</th><th className="pr-2 text-right">Total a receber</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {lista.servicos.map((s) => (
                      <tr key={s.id} className="border-b last:border-0">
                        <td className="py-2 pr-2">{s.status === 'A_RECEBER' && <input type="checkbox" className="size-4" aria-label={`Marcar ${s.cliente}`} checked={marcados.includes(s.id)} onChange={() => alternar(s.id)} />}</td>
                        <td className="py-2 pr-2 whitespace-nowrap">{dataBR(s.dataServico)}{s.horaInicio ? ` ${s.horaInicio}` : s.periodo ? ` ${NOME_PERIODO[s.periodo].split(' (')[0]}` : ''}</td><td className="pr-2">{s.cliente}</td><td className="pr-2">{s.pedido}</td>
                        <td className="pr-2">{s.endereco}</td><td className="pr-2">{s.numero}</td><td className="pr-2">{s.produto}{(s.extras ?? []).map((e, i) => <div key={i} className="text-xs text-muted-foreground">+ {e.descricao} ({e.quantidade}x) {dinheiro(String(e.valor))}</div>)}</td>
                        <td className="pr-2 text-right">{s.quantidade}</td><td className="pr-2 text-right whitespace-nowrap">{dinheiro(s.totalReceber)}{selo(s)}</td>
                        <td className="whitespace-nowrap text-right">{acoes(s)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="space-y-2 md:hidden">
                {lista.servicos.map((s) => (
                  <li key={s.id} className="rounded-lg border p-3 text-sm">
                    <div className="flex justify-between gap-2"><strong className="flex items-center gap-2">{s.status === 'A_RECEBER' && <input type="checkbox" className="size-5" aria-label={`Marcar ${s.cliente}`} checked={marcados.includes(s.id)} onChange={() => alternar(s.id)} />}{s.cliente}</strong><span className="whitespace-nowrap">{dataBR(s.dataServico)}{s.horaInicio ? ` ${s.horaInicio}` : s.periodo ? ` ${NOME_PERIODO[s.periodo].split(' (')[0]}` : ''}</span></div>
                    <div className="text-muted-foreground">Pedido {s.pedido} · {s.endereco}, {s.numero}</div>
                    <div>{s.produto} · {s.quantidade} un.</div>
                    {(s.extras ?? []).map((e, i) => <div key={i} className="text-xs text-muted-foreground">+ {e.descricao} ({e.quantidade}x) {dinheiro(String(e.valor))}</div>)}
                    <div className="mt-1 flex items-center justify-between"><strong>{dinheiro(s.totalReceber)}</strong>{selo(s)}<span>{acoes(s)}</span></div>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <span className="text-sm text-muted-foreground">{lista.servicos.length} serviço(s) · {lista.pecas} peça(s)</span>
                <span className="text-lg font-bold">{status === 'RECEBIDO' ? 'Total recebido' : 'Total'}: {dinheiro(lista.total)}</span>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );

  /** Edição: o campo principal = total gravado menos a soma dos adicionais. */
  function paraForm(s: Servico): Form {
    const ex = s.extras ?? [];
    const principal = (Math.round(Number(s.totalReceber) * 100) - ex.reduce((a, e) => a + Math.round(Number(e.valor) * 100), 0)) / 100;
    return { ...s, horaInicio: s.horaInicio ?? '', periodo: s.periodo ?? '', duracaoHoras: s.duracaoHoras ? String(s.duracaoHoras).replace('.', ',') : '', responsavelId: s.responsavelId ?? '', observacoes: s.observacoes ?? '',
      quantidade: String(s.quantidade), totalReceber: principal.toFixed(2).replace('.', ','),
      extras: ex.map((e) => ({ descricao: e.descricao, quantidade: String(e.quantidade), valor: Number(e.valor).toFixed(2).replace('.', ',') })) };
  }

  function acoes(s: Servico) {
    if (s.situacao === 'CANCELADO') return null;
    if (s.status === 'RECEBIDO') {
      return estornar === s.id ? (
        <span className="inline-flex items-center gap-1">
          <span className="text-xs">Desfazer baixa?</span>
          <Button size="sm" variant="destructive" onClick={() => desfazerBaixa(s.id)}>Sim</Button>
          <Button size="sm" variant="outline" onClick={() => setEstornar(null)}>Não</Button>
        </span>
      ) : <Button size="sm" variant="outline" onClick={() => setEstornar(s.id)}><Undo2 className="size-4" /> Desfazer baixa</Button>;
    }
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
        <Button size="sm" variant="outline" onClick={() => setBaixa({ ids: [s.id], data: hojeISO() })}><CheckCircle2 className="size-4" /> Dar baixa</Button>
        <Button size="sm" variant="ghost" aria-label="Editar" onClick={() => { setErro(null); setForm(paraForm(s)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><Pencil className="size-4" /></Button>
        <Button size="sm" variant="ghost" aria-label="Excluir" onClick={() => setExcluir(s.id)}><Trash2 className="size-4" /></Button>
      </span>
    );
  }
}
