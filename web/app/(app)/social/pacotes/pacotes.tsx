'use client';
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Mensagens } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { cn } from '@/lib/utils';
import { api, copiar, corStatus, dataBR, nomeFormato, nomeRede, nomeStatus, tamanhoBR, urlArquivo, type Postagem } from '../comum';

/**
 * SOCIAL MÍDIA — PACOTES PARA O PRESIDENTE (Gabriel, 09/12/2026): tudo o que ele precisa para subir no feed
 * (arquivos, legenda, data e horário), pensado para o celular. Só o Presidente marca "Publicado".
 */
export function Pacotes({ podePublicar }: { podePublicar: boolean }) {
  const [lista, setLista] = useState<Postagem[]>([]);
  const [recentes, setRecentes] = useState<Postagem[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      setErro(null);
      const [a, b] = await Promise.all([
        api<{ postagens: Postagem[] }>('/api/social/postagens?status=ENVIADO'),
        api<{ postagens: Postagem[] }>('/api/social/postagens?status=PUBLICADO'),
      ]);
      const abrir = (p: Postagem) => api<{ postagem: Postagem }>(`/api/social/postagens/${p.id}`).then((r) => r.postagem);
      setLista(await Promise.all(a.postagens.map(abrir)));
      setRecentes(b.postagens.sort((x, y) => (y.publicadoEm ?? '').localeCompare(x.publicadoEm ?? '')).slice(0, 5));
    } catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function publicar(p: Postagem) {
    try { await api(`/api/social/postagens/${p.id}/status`, { method: 'POST', corpo: { status: 'PUBLICADO' } }); avisar('Marcada como publicada.'); await carregar(); } catch (e) { setErro((e as Error).message); }
  }
  async function devolver(p: Postagem) {
    try { await api(`/api/social/postagens/${p.id}/status`, { method: 'POST', corpo: { status: 'EM_PRODUCAO' } }); avisar('Devolvida ao Social Mídia.'); await carregar(); } catch (e) { setErro((e as Error).message); }
  }

  return (
    <div className="entrar space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Pacotes para o Presidente</h1>
        <p className="text-sm text-muted-foreground">Postagens prontas: baixe os arquivos, copie a legenda e suba no horário indicado. Depois toque em "Publicado".</p>
      </div>
      <Mensagens erro={erro} />
      {lista.length === 0 && <p className="text-sm text-muted-foreground">Nenhum pacote esperando publicação.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {lista.sort((a, b) => `${a.dataPostagem}${a.horario}`.localeCompare(`${b.dataPostagem}${b.horario}`)).map((p) => (
          <Card key={p.id}>
            <CardContent className="space-y-3 pt-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{p.titulo}</h2>
                  <p className="text-sm text-muted-foreground">{nomeRede(p.rede)} · {nomeFormato(p.formato)}{p.campanha ? ` · ${p.campanha}` : ''}</p>
                </div>
                <Badge className={cn('border-transparent', corStatus(p.status))}>{nomeStatus(p.status)}</Badge>
              </div>
              <div className="rounded-lg bg-muted px-3 py-2 text-sm font-medium">Postar em {dataBR(p.dataPostagem)} às {p.horario}</div>
              <div className="space-y-1">
                <div className="flex items-center justify-between"><span className="text-sm font-medium">Legenda</span>
                  <Button size="sm" variant="outline" onClick={async () => avisar((await copiar(p.legenda)) ? 'Legenda copiada.' : 'Não deu para copiar.')}><Copy className="size-4" /> Copiar legenda</Button>
                </div>
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border p-3 text-sm">{p.legenda}</p>
              </div>
              {p.observacao && <p className="rounded-lg border border-dashed p-3 text-sm"><b>Recado do Social Mídia:</b> {p.observacao}</p>}
              <div className="space-y-2">
                <span className="text-sm font-medium">Arquivos ({p.arquivos?.length ?? 0})</span>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {p.arquivos?.map((a) => (
                    <li key={a.id} className="flex items-center gap-2 rounded-lg border p-2 text-sm">
                      {a.tipo === 'FOTO' ? <img src={urlArquivo(a.id, true)} alt="" className="size-12 rounded object-cover" /> : <div className="grid size-12 place-items-center rounded bg-muted text-[10px] font-bold">{a.extensao.toUpperCase()}</div>}
                      <span className="min-w-0 flex-1 truncate">{a.nome}<span className="block text-xs text-muted-foreground">{tamanhoBR(a.tamanho)}</span></span>
                      <a href={urlArquivo(a.id)} download aria-label={`Baixar ${a.nome}`} className="grid size-10 place-items-center rounded-lg border hover:bg-muted"><Download className="size-4" /></a>
                    </li>
                  ))}
                </ul>
              </div>
              {podePublicar && (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => void publicar(p)}><Check className="size-4" /> Marcar como publicado</Button>
                  <Button variant="outline" onClick={() => void devolver(p)}>Devolver ao Social Mídia</Button>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
      {recentes.length > 0 && (
        <Card>
          <CardContent className="space-y-1 pt-4">
            <h2 className="font-semibold">Últimas publicadas</h2>
            {recentes.map((p) => <p key={p.id} className="text-sm text-muted-foreground">{p.titulo} · {nomeRede(p.rede)} · {dataBR(p.dataPostagem)}{p.publicadoPor ? ` · por ${p.publicadoPor}` : ''}</p>)}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
