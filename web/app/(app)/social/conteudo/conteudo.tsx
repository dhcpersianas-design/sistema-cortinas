'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Mensagens, classeSelect } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { api, enviarArquivo, tamanhoBR, urlArquivo, type Arquivo } from '../comum';

/**
 * SOCIAL MÍDIA — BANCO DE CONTEÚDO (Gabriel, 09/12/2026): fotos, vídeos e carrosséis (.zip) com produto e ambiente.
 * Os arquivos ficam no disco do servidor (/dados/social), não no banco de dados. Precisa de internet.
 */
export function Conteudo({ podeEditar, podeLimpar }: { podeEditar: boolean; podeLimpar: boolean }) {
  const [lista, setLista] = useState<Arquivo[]>([]);
  const [q, setQ] = useState('');
  const [tipo, setTipo] = useState('');
  const [produto, setProduto] = useState('');
  const [ambiente, setAmbiente] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [pct, setPct] = useState<{ nome: string; v: number } | null>(null);
  const [antigos, setAntigos] = useState<{ quantidade: number; tamanho: number; dias: number } | null>(null);
  const entrada = useRef<HTMLInputElement>(null);

  const carregar = useCallback(async () => {
    try {
      setErro(null);
      setLista((await api<{ arquivos: Arquivo[] }>(`/api/social/arquivos?${new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(tipo && { tipo }) })}`)).arquivos);
    } catch (e) { setErro((e as Error).message); }
  }, [q, tipo]);
  useEffect(() => { const t = setTimeout(() => void carregar(), 250); return () => clearTimeout(t); }, [carregar]);
  useEffect(() => { if (podeLimpar) api<{ quantidade: number; tamanho: number; dias: number }>('/api/social/arquivos-antigos').then(setAntigos).catch(() => {}); }, [podeLimpar, lista.length]);

  async function subir(files: FileList | null) {
    if (!files?.length) return;
    setErro(null);
    for (const f of Array.from(files)) {
      try { setPct({ nome: f.name, v: 0 }); await enviarArquivo(f, { produto, ambiente }, (v) => setPct({ nome: f.name, v })); avisar(`${f.name} enviado.`); }
      catch (e) { setErro(`${f.name}: ${(e as Error).message}`); }
    }
    setPct(null);
    if (entrada.current) entrada.current.value = '';
    await carregar();
  }
  async function editar(a: Arquivo, campo: 'produto' | 'ambiente', valor: string) {
    const novo = { produto: a.produto, ambiente: a.ambiente, [campo]: valor };
    if (novo[campo] === a[campo]) return;
    try { await api(`/api/social/arquivos/${a.id}`, { method: 'PATCH', corpo: novo }); setLista((l) => l.map((x) => (x.id === a.id ? { ...x, ...novo } : x))); } catch (e) { setErro((e as Error).message); }
  }
  async function apagar(a: Arquivo) {
    if (!window.confirm(`Apagar "${a.nome}" do banco de conteúdo? Ele sai também das postagens.`)) return;
    try { await api(`/api/social/arquivos/${a.id}`, { method: 'DELETE' }); avisar('Arquivo apagado.'); await carregar(); } catch (e) { setErro((e as Error).message); }
  }
  async function limpar() {
    if (!antigos || !window.confirm(`Apagar ${antigos.quantidade} arquivo(s) de postagens publicadas há mais de ${antigos.dias} dias? As postagens ficam no calendário; só os arquivos saem.`)) return;
    try { const r = await api<{ apagados: number }>('/api/social/arquivos-antigos/apagar', { method: 'POST', corpo: {} }); avisar(`${r.apagados} arquivo(s) apagado(s).`); await carregar(); } catch (e) { setErro((e as Error).message); }
  }

  return (
    <div className="entrar space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Banco de conteúdo</h1>
        <p className="text-sm text-muted-foreground">Fotos, vídeos e carrosséis (.zip), organizados por produto e ambiente.</p>
      </div>
      <Mensagens erro={erro} />

      {podeEditar && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <h2 className="font-semibold">Enviar arquivos</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="sc-prod">Produto (vale para os arquivos deste envio)</Label><Input id="sc-prod" value={produto} onChange={(e) => setProduto(e.target.value)} placeholder="Ex.: Cortina Wave" /></div>
              <div className="space-y-1"><Label htmlFor="sc-amb">Ambiente</Label><Input id="sc-amb" value={ambiente} onChange={(e) => setAmbiente(e.target.value)} placeholder="Ex.: Sala de estar" /></div>
            </div>
            <input ref={entrada} type="file" multiple accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.zip" className="hidden" onChange={(e) => void subir(e.target.files)} />
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => entrada.current?.click()} disabled={!!pct}><Upload className="size-4" /> {pct ? `Enviando ${pct.nome}… ${pct.v}%` : 'Escolher arquivos'}</Button>
              <span className="text-xs text-muted-foreground">Foto JPG/PNG/WEBP até 15 MB · vídeo MP4/MOV e .zip até 100 MB.</span>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1 space-y-1"><Label htmlFor="sc-q">Buscar</Label><Input id="sc-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, produto ou ambiente" /></div>
        <div className="space-y-1"><Label htmlFor="sc-tipo">Tipo</Label>
          <select id="sc-tipo" className={classeSelect} value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="">Todos</option><option value="FOTO">Fotos</option><option value="VIDEO">Vídeos</option><option value="ZIP">Carrosséis (.zip)</option></select>
        </div>
        {podeLimpar && antigos && antigos.quantidade > 0 && <Button variant="outline" onClick={() => void limpar()}><Trash2 className="size-4" /> Limpar antigos ({antigos.quantidade}, {tamanhoBR(antigos.tamanho)})</Button>}
      </div>

      {lista.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum arquivo encontrado.</p> : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {lista.map((a) => (
            <li key={a.id} className="overflow-hidden rounded-xl border bg-card">
              {a.tipo === 'FOTO'
                ? <img src={urlArquivo(a.id, true)} alt={a.nome} loading="lazy" className="h-40 w-full object-cover" />
                : <div className="grid h-40 place-items-center bg-muted text-2xl font-bold text-muted-foreground">{a.tipo === 'VIDEO' ? '▶ VÍDEO' : '🗂 .ZIP'}</div>}
              <div className="space-y-2 p-3">
                <p className="truncate text-sm font-medium" title={a.nome}>{a.nome}</p>
                <p className="text-xs text-muted-foreground">{tamanhoBR(a.tamanho)} · {a.enviadoPor} · {new Date(a.enviadoEm).toLocaleDateString('pt-BR')}{a.usos ? ` · em ${a.usos} postagem(ns)` : ''}</p>
                <div className="grid grid-cols-2 gap-2">
                  <Input aria-label="Produto" defaultValue={a.produto} disabled={!podeEditar} placeholder="Produto" onBlur={(e) => void editar(a, 'produto', e.target.value.trim())} />
                  <Input aria-label="Ambiente" defaultValue={a.ambiente} disabled={!podeEditar} placeholder="Ambiente" onBlur={(e) => void editar(a, 'ambiente', e.target.value.trim())} />
                </div>
                <div className="flex gap-2">
                  <a href={urlArquivo(a.id)} download className="inline-flex h-8 items-center gap-1 rounded-lg border px-3 text-sm hover:bg-muted"><Download className="size-4" /> Baixar</a>
                  {podeEditar && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void apagar(a)}><Trash2 className="size-4" /> Apagar</Button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
