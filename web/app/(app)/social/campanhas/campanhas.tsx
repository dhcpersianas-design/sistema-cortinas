'use client';
import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Mensagens, classeTextarea } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { api, dataBR, type Campanha } from '../comum';

/**
 * SOCIAL MÍDIA — CAMPANHAS E METAS (Gabriel, 09/12/2026): o Social Mídia anota à mão os resultados
 * (alcance, curtidas, mensagens recebidas). Não há ligação automática com o Instagram/Meta. Precisa de internet.
 */
type Form = { id?: string; nome: string; meta: string; inicio: string; fim: string; alcance: string; curtidas: string; mensagens: string; resultados: string };
const vazio = (): Form => ({ nome: '', meta: '', inicio: '', fim: '', alcance: '', curtidas: '', mensagens: '', resultados: '' });
const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(/\D/g, '')));
const n = (v: number | null) => (v === null ? '—' : v.toLocaleString('pt-BR'));

export function Campanhas({ podeEditar }: { podeEditar: boolean }) {
  const [lista, setLista] = useState<Campanha[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(async () => {
    try { setErro(null); setLista((await api<{ campanhas: Campanha[] }>('/api/social/campanhas')).campanhas); } catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function salvar() {
    if (!form) return;
    setErro(null);
    const corpo = { nome: form.nome, meta: form.meta, inicio: form.inicio || null, fim: form.fim || null, alcance: num(form.alcance), curtidas: num(form.curtidas), mensagens: num(form.mensagens), resultados: form.resultados };
    try {
      if (form.id) await api(`/api/social/campanhas/${form.id}`, { method: 'PUT', corpo }); else await api('/api/social/campanhas', { method: 'POST', corpo });
      avisar('Campanha salva.'); setForm(null); await carregar();
    } catch (e) { setErro((e as Error).message); }
  }
  async function excluir(c: Campanha) {
    if (!window.confirm(`Excluir a campanha "${c.nome}"? As postagens dela ficam sem campanha.`)) return;
    try { await api(`/api/social/campanhas/${c.id}`, { method: 'DELETE' }); avisar('Campanha excluída.'); await carregar(); } catch (e) { setErro((e as Error).message); }
  }
  const campo = (rotulo: string, k: keyof Form, extra: { type?: string; inputMode?: 'numeric'; placeholder?: string } = {}) => (
    <div className="space-y-1"><Label htmlFor={`cp-${k}`}>{rotulo}</Label><Input id={`cp-${k}`} value={form?.[k] ?? ''} onChange={(e) => setForm((f) => (f ? { ...f, [k]: e.target.value } : f))} {...extra} /></div>
  );

  return (
    <div className="entrar space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Campanhas e metas</h1>
          <p className="text-sm text-muted-foreground">Defina a meta e anote os resultados à mão.</p>
        </div>
        {podeEditar && <Button onClick={() => { setErro(null); setForm(vazio()); }}><Plus className="size-4" /> Nova campanha</Button>}
      </div>
      <Mensagens erro={erro} />
      {form && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <h2 className="font-semibold">{form.id ? 'Editar campanha' : 'Nova campanha'}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {campo('Nome', 'nome', { placeholder: 'Ex.: Verão 2027' })}
              {campo('Meta', 'meta', { placeholder: 'Ex.: 30 pedidos de orçamento' })}
              {campo('Início', 'inicio', { type: 'date' })}
              {campo('Fim', 'fim', { type: 'date' })}
              {campo('Alcance (pessoas)', 'alcance', { inputMode: 'numeric' })}
              {campo('Curtidas', 'curtidas', { inputMode: 'numeric' })}
              {campo('Mensagens recebidas', 'mensagens', { inputMode: 'numeric' })}
            </div>
            <div className="space-y-1"><Label htmlFor="cp-res">Resultados e aprendizados</Label>
              <textarea id="cp-res" className={classeTextarea} value={form.resultados} maxLength={4000} onChange={(e) => setForm({ ...form, resultados: e.target.value })} /></div>
            <div className="flex gap-2"><Button onClick={() => void salvar()}>Salvar</Button><Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button></div>
          </CardContent>
        </Card>
      )}
      {lista.length === 0 && !form && <p className="text-sm text-muted-foreground">Nenhuma campanha ainda.</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {lista.map((c) => (
          <Card key={c.id}>
            <CardContent className="space-y-2 pt-4">
              <div className="flex items-start justify-between gap-2">
                <div><h2 className="font-semibold">{c.nome}</h2><p className="text-xs text-muted-foreground">{c.inicio ? `${dataBR(c.inicio)} a ${dataBR(c.fim)}` : 'Sem período'} · {c.postagens} postagem(ns)</p></div>
                {podeEditar && (
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" aria-label={`Editar ${c.nome}`} onClick={() => { setErro(null); setForm({ id: c.id, nome: c.nome, meta: c.meta, inicio: c.inicio ?? '', fim: c.fim ?? '', alcance: c.alcance?.toString() ?? '', curtidas: c.curtidas?.toString() ?? '', mensagens: c.mensagens?.toString() ?? '', resultados: c.resultados }); }}><Pencil className="size-4" /></Button>
                    <Button size="sm" variant="ghost" aria-label={`Excluir ${c.nome}`} className="text-destructive" onClick={() => void excluir(c)}><Trash2 className="size-4" /></Button>
                  </div>
                )}
              </div>
              {c.meta && <p className="text-sm"><b>Meta:</b> {c.meta}</p>}
              <div className="grid grid-cols-3 gap-2 text-center text-sm">
                <div className="rounded-lg bg-muted p-2"><div className="font-semibold">{n(c.alcance)}</div><div className="text-xs text-muted-foreground">Alcance</div></div>
                <div className="rounded-lg bg-muted p-2"><div className="font-semibold">{n(c.curtidas)}</div><div className="text-xs text-muted-foreground">Curtidas</div></div>
                <div className="rounded-lg bg-muted p-2"><div className="font-semibold">{n(c.mensagens)}</div><div className="text-xs text-muted-foreground">Mensagens</div></div>
              </div>
              {c.resultados && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{c.resultados}</p>}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
