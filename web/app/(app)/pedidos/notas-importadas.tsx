'use client';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { moeda } from '../orcamentos/formato';
import { dataBR, dataHoraBR } from './formato';

/**
 * NOTAS FISCAIS IMPORTADAS (XML) — Solicitação 4, 16/12/2026. A nota é emitida no portal do governo; aqui só se importa o XML
 * para consulta, vinculado ao pedido/cliente. Usado na aba Documentos do pedido (pedidoId) e na tela Financeiro > Notas fiscais.
 */
type Nota = {
  id: string; tipo: 'NFE' | 'NFSE'; chave: string; numero: string; serie: string | null; emissao: string | null;
  emitenteNome: string | null; emitenteDoc: string | null; destinatarioNome: string | null; destinatarioDoc: string | null; valorTotal: string;
  pedidoId: string | null; pedidoNumero: string | null; clienteId: string | null; clienteNome: string | null;
  importadoEm: string; importadoPor: string | null; vinculadoEm: string | null;
};
type Sugestao = { pedidoId: string; pedidoNumero: string; clienteNome: string; valorTotal: string; mesmoValor: boolean };
type Lida = { nota: Omit<Nota, 'id' | 'pedidoId' | 'pedidoNumero' | 'clienteId' | 'clienteNome' | 'importadoEm' | 'importadoPor' | 'vinculadoEm'> & { destinatarioDoc: string | null }; duplicada: Nota | null; sugestoes: Sugestao[] };

const docBR = (d?: string | null) => (!d ? '' : d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d);
const nomeTipo = (t: string) => (t === 'NFE' ? 'NF-e' : 'NFS-e');

export function NotasImportadas({ pedidoId, mostrarBusca = false }: { pedidoId?: string; mostrarBusca?: boolean }) {
  const [notas, setNotas] = useState<Nota[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [q, setQ] = useState(''); const [de, setDe] = useState(''); const [ate, setAte] = useState('');
  const [xml, setXml] = useState<string | null>(null);
  const [lida, setLida] = useState<Lida | null>(null);
  const [escolha, setEscolha] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [aberta, setAberta] = useState<string | null>(null);
  const [vinculando, setVinculando] = useState<string | null>(null);
  const [numPedido, setNumPedido] = useState('');
  const [excluindo, setExcluindo] = useState<string | null>(null);

  const carregar = useCallback(() => {
    const p = new URLSearchParams();
    if (pedidoId) p.set('pedidoId', pedidoId);
    if (q.trim()) p.set('q', q.trim());
    if (de) p.set('de', de);
    if (ate) p.set('ate', ate);
    api<{ notas: Nota[] }>(`/api/notas-fiscais?${p}`).then((r) => setNotas(r.notas)).catch((e) => setErro((e as Error).message));
  }, [pedidoId, q, de, ate]);
  useEffect(() => { carregar(); }, [carregar]);

  async function escolherArquivo(f: File | undefined) {
    setErro(null); setOk(null); setLida(null); setXml(null);
    if (!f) return;
    if (f.size > 2_000_000) return setErro('Arquivo grande demais (máximo 2 MB).');
    const texto = await f.text();
    setOcupado(true);
    try {
      const r = await api<Lida>('/api/notas-fiscais/ler', { method: 'POST', corpo: { xml: texto } });
      setXml(texto); setLida(r);
      setEscolha(pedidoId ?? r.sugestoes.find((s) => s.mesmoValor)?.pedidoId ?? r.sugestoes[0]?.pedidoId ?? '');
    } catch (e) { setErro((e as Error).message); }
    setOcupado(false);
  }
  async function importar() {
    if (!xml) return;
    setOcupado(true); setErro(null);
    try {
      await api('/api/notas-fiscais', { method: 'POST', corpo: { xml, pedidoId: pedidoId ?? (escolha || null) } });
      setOk('Nota importada.'); setLida(null); setXml(null); carregar();
    } catch (e) { setErro((e as Error).message); }
    setOcupado(false);
  }
  async function vincular(id: string) {
    setOcupado(true); setErro(null);
    try {
      await api(`/api/notas-fiscais/${id}/vinculo`, { method: 'POST', corpo: { pedidoNumero: numPedido.trim() || null } });
      setOk(numPedido.trim() ? 'Vínculo atualizado.' : 'Nota desvinculada.'); setVinculando(null); setNumPedido(''); carregar();
    } catch (e) { setErro((e as Error).message); }
    setOcupado(false);
  }
  async function excluir(id: string) {
    setOcupado(true); setErro(null);
    try { await api(`/api/notas-fiscais/${id}/excluir`, { method: 'POST', corpo: { confirmar: true } }); setOk('Nota excluída.'); setExcluindo(null); carregar(); }
    catch (e) { setErro((e as Error).message); }
    setOcupado(false);
  }

  const lista = (
    <>
      {mostrarBusca && (
        <div className="mb-3 grid gap-2 text-sm sm:grid-cols-4">
          <label className="flex flex-col gap-1 sm:col-span-2">Número, chave de acesso ou cliente<Input value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Emissão de<Input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></label>
          <label className="flex flex-col gap-1">até<Input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></label>
        </div>
      )}
      {!notas ? <p className="text-sm text-muted-foreground">Carregando…</p> : notas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma nota importada{pedidoId ? ' para este pedido' : ''}.</p>
      ) : (
        <ul className="divide-y text-sm">
          {notas.map((n) => (
            <li key={n.id} className="py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => setAberta(aberta === n.id ? null : n.id)}>
                  {nomeTipo(n.tipo)} {n.numero}{n.serie ? ` / série ${n.serie}` : ''}
                </button>
                <span>{moeda(n.valorTotal)}</span>
                <span className="text-muted-foreground">{dataBR(n.emissao)}</span>
                <span className="text-muted-foreground">{n.clienteNome ?? n.destinatarioNome ?? 'sem cliente'}{n.pedidoNumero ? ` · ${n.pedidoNumero}` : ' · sem pedido'}</span>
                <span className="ml-auto flex gap-2">
                  <Button asChild size="sm" variant="outline"><a href={`/api/notas-fiscais/${n.id}/xml`}>Baixar XML</a></Button>
                  {!pedidoId && <Button size="sm" variant="outline" onClick={() => { setVinculando(vinculando === n.id ? null : n.id); setNumPedido(n.pedidoNumero ?? ''); }}>Vínculo</Button>}
                  <Button size="sm" variant="outline" onClick={() => setExcluindo(excluindo === n.id ? null : n.id)}>Excluir</Button>
                </span>
              </div>
              {aberta === n.id && (
                <dl className="mt-2 grid gap-x-4 gap-y-1 rounded-md bg-muted/50 p-2 text-xs sm:grid-cols-2">
                  <div><dt className="inline text-muted-foreground">Chave de acesso: </dt><dd className="inline break-all">{n.chave}</dd></div>
                  <div><dt className="inline text-muted-foreground">Emitente: </dt><dd className="inline">{n.emitenteNome} {docBR(n.emitenteDoc)}</dd></div>
                  <div><dt className="inline text-muted-foreground">Destinatário: </dt><dd className="inline">{n.destinatarioNome} {docBR(n.destinatarioDoc)}</dd></div>
                  <div><dt className="inline text-muted-foreground">Importada por: </dt><dd className="inline">{n.importadoPor ?? '-'} em {dataHoraBR(n.importadoEm)}</dd></div>
                </dl>
              )}
              {vinculando === n.id && (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1 text-xs">Número do pedido (vazio = desvincular)<Input value={numPedido} onChange={(e) => setNumPedido(e.target.value)} placeholder="PED-2026-0001" /></label>
                  <Button size="sm" disabled={ocupado} onClick={() => vincular(n.id)}>Salvar vínculo</Button>
                </div>
              )}
              {excluindo === n.id && (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-destructive">Excluir esta nota importada? O pedido e o cliente não são apagados.</span>
                  <Button size="sm" variant="destructive" disabled={ocupado} onClick={() => excluir(n.id)}>Confirmar exclusão</Button>
                  <Button size="sm" variant="outline" onClick={() => setExcluindo(null)}>Cancelar</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );

  return (
    <Card>
      <CardHeader><CardTitle>Notas fiscais importadas</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">As notas são emitidas no portal do governo. Importe aqui o arquivo XML (NF-e ou NFS-e) para consulta.</p>
        <Mensagens erro={erro} ok={ok} />
        <label className="flex flex-col gap-1 text-sm">Importar XML da nota
          <Input type="file" accept=".xml,text/xml,application/xml" disabled={ocupado} onChange={(e) => { void escolherArquivo(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {lida && (
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <p className="font-medium">{nomeTipo(lida.nota.tipo)} {lida.nota.numero}{lida.nota.serie ? ` / série ${lida.nota.serie}` : ''} · {moeda(lida.nota.valorTotal)} · emitida em {dataBR(lida.nota.emissao)}</p>
            <p className="text-xs text-muted-foreground">Emitente: {lida.nota.emitenteNome} {docBR(lida.nota.emitenteDoc)} · Destinatário: {lida.nota.destinatarioNome} {docBR(lida.nota.destinatarioDoc)}</p>
            <p className="break-all text-xs text-muted-foreground">Chave: {lida.nota.chave}</p>
            {lida.duplicada ? (
              <p className="text-destructive">Esta nota já foi importada ({dataHoraBR(lida.duplicada.importadoEm)}) e está vinculada a: {lida.duplicada.pedidoNumero ?? 'nenhum pedido'}{lida.duplicada.clienteNome ? ` · ${lida.duplicada.clienteNome}` : ''}. Não é possível importar de novo.</p>
            ) : (
              <>
                {!pedidoId && (
                  <label className="flex flex-col gap-1">Vincular ao pedido
                    <select className={classeSelect} value={escolha} onChange={(e) => setEscolha(e.target.value)}>
                      <option value="">Sem vínculo por enquanto</option>
                      {lida.sugestoes.map((s) => <option key={s.pedidoId} value={s.pedidoId}>{s.pedidoNumero} · {s.clienteNome} · {moeda(s.valorTotal)}{s.mesmoValor ? ' (mesmo valor)' : ''}</option>)}
                    </select>
                    {lida.sugestoes.length === 0 && <span className="text-xs text-muted-foreground">Nenhum pedido encontrado pelo CNPJ/CPF do destinatário. Dá para vincular depois, pelo número do pedido.</span>}
                  </label>
                )}
                <Button disabled={ocupado} onClick={importar}>Importar nota</Button>
              </>
            )}
          </div>
        )}
        {lista}
      </CardContent>
    </Card>
  );
}
