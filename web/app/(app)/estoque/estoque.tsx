'use client';
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { CabecalhoPagina, Numero, Pilulas, Vazio } from '@/components/pagina';
import { api } from '@/lib/cliente';
import { moeda } from '../orcamentos/formato';
import { dataBR, hojeISO } from '../pedidos/formato';

type Item = {
  produtoId: string; sku: string; nome: string; unidade: string; ativo: boolean; embalagem: string; fator: string; local: string; minimo: string;
  baixaEm: string; saldo: string; custoMedio?: string; situacao: 'OK' | 'BAIXO' | 'ZERADO' | 'NEGATIVO'; ultimoMovimento: string | null;
  mediaPorPedido: string | null; pedidosQueAtende: number | null; embalagensNoSaldo: string;
};
type Lista = { itens: Item[]; alertas: number; podeConfigurar: boolean; podeComprar: boolean; vendoCustos: boolean };
type Mov = {
  id: string; tipo: 'ENTRADA' | 'BAIXA' | 'AJUSTE' | 'ESTORNO'; quantidade: string; saldoApos: string; custoTotal?: string; embalagens: string | null; data: string;
  motivo: string | null; fornecedor: string | null; pedidoNumero: string | null; estornado: boolean; usuario: string | null; criadoEm: string;
};

const LOCAL: Record<string, string> = { COSTUREIRA: 'Com a costureira', CASA: 'Em casa', OUTRO: 'Outro local' };
const MOMENTO: Record<string, string> = { COSTURA: 'Ao enviar a ordem de costura', INSTALACAO: 'Na instalação', MANUAL: 'Só manual (ajuste)' };
const SITUACAO: Record<string, { texto: string; cor: string }> = {
  OK: { texto: 'Em dia', cor: 'border-emerald-500/50 text-emerald-700 dark:text-emerald-400' },
  BAIXO: { texto: 'Abaixo do mínimo', cor: 'border-amber-500/50 text-amber-700 dark:text-amber-400' },
  ZERADO: { texto: 'Zerado', cor: 'border-red-500/50 text-red-700 dark:text-red-400' },
  NEGATIVO: { texto: 'Negativo', cor: 'border-red-500/50 text-red-700 dark:text-red-400' },
};
const TIPO_MOV: Record<string, string> = { ENTRADA: 'Compra', BAIXA: 'Baixa', AJUSTE: 'Ajuste', ESTORNO: 'Estorno' };
const n = (v: string | number) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const dec = (v: string) => v.trim().replace(/\./g, '').replace(',', '.');

/** Estoque de insumos (deslizante, entretela, garra, terminal): saldo por item, compra do pacote/rolo, inventário e histórico. */
export function Estoque() {
  const [dados, setDados] = useState<Lista | null>(null);
  const [filtro, setFiltro] = useState<'TODOS' | 'ALERTAS'>('TODOS');
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [novo, setNovo] = useState(false);

  const carregar = useCallback(async () => {
    try { setDados(await api<Lista>('/api/estoque')); }
    catch (e) { setErro(e instanceof TypeError ? 'Sem internet.' : (e as Error).message); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const retorno = (m: string | null, okMsg?: string, av: string[] = []) => { setErro(m); setOk(okMsg ?? null); setAvisos(av); if (!m) carregar(); };
  const itens = (dados?.itens ?? []).filter((i) => (filtro === 'ALERTAS' ? i.ativo && i.situacao !== 'OK' : true));

  return (
    <div className="space-y-4">
      <CabecalhoPagina titulo="Estoque de insumos"
        descricao={<>Deslizante, entretela, garra e terminal. O custo do pedido continua pelo custo unitário; o caixa sai só quando você registra a <strong>compra do pacote ou rolo</strong>. Saldo negativo é permitido (com aviso).</>}
        acoes={dados?.podeConfigurar ? <Button size="sm" variant="outline" onClick={() => setNovo(!novo)}>{novo ? 'Fechar' : '+ Controlar um item'}</Button> : undefined} />
      <Mensagens erro={erro} ok={ok} avisos={avisos} />
      {dados && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Numero rotulo="Itens controlados" valor={dados.itens.filter((i) => i.ativo).length} />
          <Numero rotulo="Precisam de reposição" valor={dados.alertas} tom={dados.alertas > 0 ? 'alerta' : 'bom'} onClick={() => setFiltro('ALERTAS')} />
        </div>
      )}
      {novo && dados?.podeConfigurar && <NovoItem onFeito={(m) => { setNovo(false); retorno(null, m); }} onErro={(m) => retorno(m)} />}
      <Pilulas rotulo="Filtro" valor={filtro} onChange={setFiltro} opcoes={[['TODOS', 'Todos'], ['ALERTAS', 'Só alertas']]} />
      {dados && itens.length === 0 && <Vazio>{filtro === 'ALERTAS' ? 'Nenhum item precisa de reposição.' : 'Nenhum item controla estoque ainda.'}</Vazio>}
      {itens.map((i) => <CartaoItem key={i.produtoId} item={i} dados={dados!} onRetorno={retorno} />)}
    </div>
  );
}

function CartaoItem({ item: i, dados, onRetorno }: { item: Item; dados: Lista; onRetorno: (m: string | null, ok?: string, avisos?: string[]) => void }) {
  const [painel, setPainel] = useState<'' | 'compra' | 'ajuste' | 'historico' | 'config'>('');
  const sit = SITUACAO[i.situacao]!;
  const alternar = (p: typeof painel) => setPainel(painel === p ? '' : p);
  return (
    <div className={`rounded-2xl border bg-card p-4 text-sm shadow-sm ${i.ativo ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{i.nome}</span>
        <span className="text-xs text-muted-foreground">{i.sku}</span>
        {i.ativo ? <Badge className={sit.cor}>{sit.texto}</Badge> : <Badge className="text-muted-foreground">Controle desligado</Badge>}
        <Badge className="text-muted-foreground">{LOCAL[i.local]}</Badge>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
        <p><span className="text-muted-foreground">Saldo</span><br /><strong className="text-base tabular-nums">{n(i.saldo)} {i.unidade}</strong><br />({n(i.embalagensNoSaldo)} {i.embalagem})</p>
        <p><span className="text-muted-foreground">Mínimo</span><br />{n(i.minimo)} {i.unidade}</p>
        <p><span className="text-muted-foreground">Atende</span><br />{i.pedidosQueAtende != null ? `cerca de ${i.pedidosQueAtende} pedido(s)` : 'sem histórico'}{i.mediaPorPedido ? <><br />média {n(i.mediaPorPedido)} {i.unidade}/pedido</> : null}</p>
        <p><span className="text-muted-foreground">Último movimento</span><br />{i.ultimoMovimento ? i.ultimoMovimento.slice(8, 10) + '/' + i.ultimoMovimento.slice(5, 7) + ' ' + i.ultimoMovimento.slice(11) : '—'}
          {dados.vendoCustos && i.custoMedio ? <><br />custo médio {moeda(i.custoMedio)}/{i.unidade}</> : null}</p>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {dados.podeComprar && i.ativo && <Button size="sm" onClick={() => alternar('compra')}>Comprei pacote/rolo</Button>}
        {i.ativo && <Button size="sm" variant="outline" onClick={() => alternar('ajuste')}>Inventário / ajuste</Button>}
        <Button size="sm" variant="outline" onClick={() => alternar('historico')}>Histórico</Button>
        {dados.podeConfigurar && <Button size="sm" variant="ghost" onClick={() => alternar('config')}>Configurar</Button>}
      </div>
      {painel === 'compra' && <FormCompra item={i} onRetorno={(m, o) => { setPainel(''); onRetorno(m, o); }} />}
      {painel === 'ajuste' && <FormAjuste item={i} onRetorno={(m, o, a) => { setPainel(''); onRetorno(m, o, a); }} />}
      {painel === 'historico' && <Historico item={i} vendoCustos={dados.vendoCustos} onRetorno={onRetorno} />}
      {painel === 'config' && <FormConfig produtoId={i.produtoId} inicial={i} onRetorno={(m, o) => { setPainel(''); onRetorno(m, o); }} />}
    </div>
  );
}

function Rotulo({ texto, children }: { texto: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1 text-xs"><span>{texto}</span>{children}</label>;
}

function FormCompra({ item, onRetorno }: { item: Item; onRetorno: (m: string | null, ok?: string) => void }) {
  const [f, setF] = useState({ data: hojeISO(), embalagens: '1', custoTotal: '', fornecedorId: '', vencimento: '', pago: false, observacoes: '' });
  const [forn, setForn] = useState<{ id: string; nomeFantasia: string }[]>([]);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { api<{ fornecedores: { id: string; nomeFantasia: string; categoria: string }[] }>('/api/fornecedores').then((r) => setForn(r.fornecedores.filter((x) => x.categoria !== 'INSTALADOR'))).catch(() => undefined); }, []);
  const qtd = Number(dec(f.embalagens || '0')) * Number(item.fator);
  const cu = qtd > 0 && Number(dec(f.custoTotal || '0')) > 0 ? Number(dec(f.custoTotal)) / qtd : null;
  async function salvar() {
    setOcupado(true);
    try {
      const r = await api<{ saldo: string; custoUnitario: string }>('/api/estoque/entradas', { method: 'POST', corpo: {
        produtoId: item.produtoId, data: f.data, embalagens: dec(f.embalagens), custoTotal: dec(f.custoTotal), fornecedorId: f.fornecedorId || null,
        vencimento: f.vencimento || null, pago: f.pago, observacoes: f.observacoes || undefined } });
      onRetorno(null, `Compra registrada: saldo ${n(r.saldo)} ${item.unidade}. A conta a pagar foi lançada no Financeiro.`);
    } catch (e) { onRetorno((e as Error).message); }
    setOcupado(false);
  }
  return (
    <div className="mt-3 grid gap-2 rounded-md border p-3 sm:grid-cols-3">
      <Rotulo texto="Data da compra"><Input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Rotulo>
      <Rotulo texto={`Quantos ${item.embalagem}s (${n(item.fator)} ${item.unidade} cada)`}><Input inputMode="decimal" value={f.embalagens} onChange={(e) => setF({ ...f, embalagens: e.target.value })} /></Rotulo>
      <Rotulo texto="Custo total pago (R$)"><Input inputMode="decimal" value={f.custoTotal} onChange={(e) => setF({ ...f, custoTotal: e.target.value })} /></Rotulo>
      <Rotulo texto="Fornecedor">
        <select className={classeSelect} value={f.fornecedorId} onChange={(e) => setF({ ...f, fornecedorId: e.target.value })}>
          <option value="">Não informado</option>{forn.map((x) => <option key={x.id} value={x.id}>{x.nomeFantasia}</option>)}
        </select>
      </Rotulo>
      <Rotulo texto="Vencimento (se ainda não pagou)"><Input type="date" value={f.vencimento} disabled={f.pago} onChange={(e) => setF({ ...f, vencimento: e.target.value })} /></Rotulo>
      <label className="flex items-end gap-2 pb-2 text-xs"><input type="checkbox" checked={f.pago} onChange={(e) => setF({ ...f, pago: e.target.checked })} /> Já está pago</label>
      <div className="sm:col-span-3"><Rotulo texto="Observação (opcional)"><Input value={f.observacoes} onChange={(e) => setF({ ...f, observacoes: e.target.value })} /></Rotulo></div>
      <p className="text-xs text-muted-foreground sm:col-span-3">
        {cu != null ? <>Entram {n(qtd)} {item.unidade} · custo unitário desta compra R$ {cu.toFixed(4).replace('.', ',')}. </> : null}
        Isto lança UMA conta a pagar (categoria &quot;Compra de insumos em estoque&quot;), sem repetir o custo dos pedidos.
      </p>
      <div className="sm:col-span-3"><Button size="sm" disabled={ocupado || !f.custoTotal || !f.embalagens} onClick={salvar}>Registrar compra</Button></div>
    </div>
  );
}

function FormAjuste({ item, onRetorno }: { item: Item; onRetorno: (m: string | null, ok?: string, avisos?: string[]) => void }) {
  const [contagem, setContagem] = useState('');
  const [motivo, setMotivo] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const dif = contagem.trim() !== '' ? Number(dec(contagem)) - Number(item.saldo) : null;
  async function salvar() {
    setOcupado(true);
    try {
      const r = await api<{ saldo: string; diferenca: string; avisos: string[] }>('/api/estoque/ajustes', { method: 'POST', corpo: { produtoId: item.produtoId, contagem: dec(contagem), motivo } });
      onRetorno(null, `Inventário registrado: saldo ${n(r.saldo)} ${item.unidade} (diferença ${n(r.diferenca)}).`, r.avisos);
    } catch (e) { onRetorno((e as Error).message); }
    setOcupado(false);
  }
  return (
    <div className="mt-3 grid gap-2 rounded-md border p-3 sm:grid-cols-3">
      <Rotulo texto={`Contagem real (${item.unidade})`}><Input inputMode="decimal" value={contagem} onChange={(e) => setContagem(e.target.value)} /></Rotulo>
      <div className="sm:col-span-2"><Rotulo texto="Motivo (obrigatório)"><Input value={motivo} placeholder="Ex.: contagem com a costureira" onChange={(e) => setMotivo(e.target.value)} /></Rotulo></div>
      <p className="text-xs text-muted-foreground sm:col-span-3">Saldo no sistema: {n(item.saldo)} {item.unidade}.{dif != null && !Number.isNaN(dif) ? ` A diferença de ${n(dif)} ${item.unidade} fica registrada no histórico.` : ''}</p>
      <div className="sm:col-span-3"><Button size="sm" disabled={ocupado || !contagem.trim() || motivo.trim().length < 3} onClick={salvar}>Gravar inventário</Button></div>
    </div>
  );
}

function Historico({ item, vendoCustos, onRetorno }: { item: Item; vendoCustos: boolean; onRetorno: (m: string | null, ok?: string, avisos?: string[]) => void }) {
  const [movs, setMovs] = useState<Mov[] | null>(null);
  const [estornando, setEstornando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const carregar = useCallback(() => api<{ movimentos: Mov[] }>(`/api/estoque/${item.produtoId}/movimentos`).then((r) => setMovs(r.movimentos)).catch((e) => onRetorno((e as Error).message)), [item.produtoId, onRetorno]);
  useEffect(() => { carregar(); }, [carregar]);
  async function estornar(id: string) {
    try {
      const r = await api<{ avisos: string[] }>(`/api/estoque/movimentos/${id}/estornar`, { method: 'POST', corpo: { motivo } });
      setEstornando(null); setMotivo(''); onRetorno(null, 'Movimento estornado.', r.avisos); carregar();
    } catch (e) { onRetorno((e as Error).message); }
  }
  if (!movs) return <p className="mt-3 text-xs text-muted-foreground">Carregando…</p>;
  return (
    <ul className="mt-3 space-y-1 text-xs">
      {movs.length === 0 && <li className="text-muted-foreground">Sem movimentos.</li>}
      {movs.map((m) => (
        <li key={m.id} className={`rounded-md border px-2 py-1 ${m.estornado ? 'text-muted-foreground line-through' : ''}`}>
          <div className="flex flex-wrap items-center gap-2 no-underline">
            <Badge className="text-muted-foreground">{TIPO_MOV[m.tipo]}</Badge>
            <span className="tabular-nums">{Number(m.quantidade) > 0 ? '+' : ''}{n(m.quantidade)} {item.unidade}</span>
            <span>→ saldo {n(m.saldoApos)}</span>
            <span className="text-muted-foreground">{dataBR(m.data)}{m.pedidoNumero ? ` · ${m.pedidoNumero}` : ''}{m.fornecedor ? ` · ${m.fornecedor}` : ''}{m.usuario ? ` · ${m.usuario}` : ''}</span>
            {vendoCustos && m.custoTotal ? <span className="text-muted-foreground">{moeda(m.custoTotal)}</span> : null}
            {m.tipo !== 'ESTORNO' && !m.estornado && <button type="button" className="ml-auto text-destructive underline" onClick={() => setEstornando(estornando === m.id ? null : m.id)}>Estornar</button>}
          </div>
          {m.motivo && <p className="text-muted-foreground">{m.motivo}</p>}
          {estornando === m.id && (
            <div className="mt-1 flex gap-2">
              <Input className="h-8" placeholder="Motivo do estorno" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
              <Button size="sm" variant="outline" disabled={motivo.trim().length < 3} onClick={() => estornar(m.id)}>Confirmar</Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function FormConfig({ produtoId, inicial, onRetorno }: {
  produtoId: string; inicial?: Item; onRetorno: (m: string | null, ok?: string) => void;
}) {
  const [f, setF] = useState({
    embalagem: inicial?.embalagem ?? 'pacote', fatorEmbalagem: inicial ? String(Number(inicial.fator)) : '', local: inicial?.local ?? 'COSTUREIRA',
    minimo: inicial ? String(Number(inicial.minimo)) : '0', baixaEm: inicial?.baixaEm ?? 'COSTURA', ativo: inicial?.ativo ?? true,
  });
  const [ocupado, setOcupado] = useState(false);
  async function salvar() {
    setOcupado(true);
    try {
      await api(`/api/estoque/itens/${produtoId}`, { method: 'PUT', corpo: { ...f, fatorEmbalagem: dec(f.fatorEmbalagem), minimo: dec(f.minimo || '0') } });
      onRetorno(null, 'Item configurado.');
    } catch (e) { onRetorno((e as Error).message); }
    setOcupado(false);
  }
  return (
    <div className="mt-3 grid gap-2 rounded-md border p-3 sm:grid-cols-3">
      <Rotulo texto="Como compra (pacote, rolo...)"><Input value={f.embalagem} onChange={(e) => setF({ ...f, embalagem: e.target.value })} /></Rotulo>
      <Rotulo texto={`Quantas ${inicial?.unidade ?? 'unidades'} em cada`}><Input inputMode="decimal" placeholder="Ex.: 1000 ou 150" value={f.fatorEmbalagem} onChange={(e) => setF({ ...f, fatorEmbalagem: e.target.value })} /></Rotulo>
      <Rotulo texto="Estoque mínimo"><Input inputMode="decimal" value={f.minimo} onChange={(e) => setF({ ...f, minimo: e.target.value })} /></Rotulo>
      <Rotulo texto="Onde fica">
        <select className={classeSelect} value={f.local} onChange={(e) => setF({ ...f, local: e.target.value })}>{Object.entries(LOCAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </Rotulo>
      <Rotulo texto="Quando baixa sozinho">
        <select className={classeSelect} value={f.baixaEm} onChange={(e) => setF({ ...f, baixaEm: e.target.value })}>{Object.entries(MOMENTO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </Rotulo>
      <label className="flex items-end gap-2 pb-2 text-xs"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> Controla estoque</label>
      <div className="sm:col-span-3"><Button size="sm" disabled={ocupado || !f.fatorEmbalagem} onClick={salvar}>Salvar</Button></div>
    </div>
  );
}

function NovoItem({ onFeito, onErro }: { onFeito: (m: string) => void; onErro: (m: string) => void }) {
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState<{ id: string; sku: string; nome: string; unidade: string }[]>([]);
  const [escolhido, setEscolhido] = useState<{ id: string; sku: string; nome: string; unidade: string } | null>(null);
  useEffect(() => {
    if (busca.trim().length < 2) { setAchados([]); return; }
    const t = setTimeout(() => { api<{ produtos: typeof achados }>(`/api/estoque/candidatos?busca=${encodeURIComponent(busca.trim())}`).then((r) => setAchados(r.produtos)).catch((e) => onErro((e as Error).message)); }, 250);
    return () => clearTimeout(t);
  }, [busca, onErro]);
  return (
    <div className="space-y-2 rounded-2xl border bg-card p-4 text-sm">
      <p className="font-medium">Escolha o item do catálogo que passa a controlar estoque</p>
      {!escolhido ? (
        <>
          <Input placeholder="Busque por nome ou SKU (ex.: deslizante, entretela, garra, terminal)" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <ul className="space-y-1">{achados.map((p) => (
            <li key={p.id}><button type="button" className="w-full rounded-md border px-3 py-2 text-left text-xs hover:bg-muted" onClick={() => setEscolhido(p)}>{p.nome} <span className="text-muted-foreground">{p.sku} · {p.unidade}</span></button></li>
          ))}</ul>
        </>
      ) : (
        <>
          <p className="text-xs">{escolhido.nome} <span className="text-muted-foreground">({escolhido.sku}, consumo em {escolhido.unidade})</span> <button type="button" className="ml-2 underline" onClick={() => setEscolhido(null)}>trocar</button></p>
          <FormConfig produtoId={escolhido.id} inicial={{ unidade: escolhido.unidade } as Item} onRetorno={(m, o) => (m ? onErro(m) : onFeito(o ?? 'Item configurado.'))} />
        </>
      )}
    </div>
  );
}
