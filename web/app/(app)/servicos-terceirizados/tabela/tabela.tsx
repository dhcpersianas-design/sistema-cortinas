'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Mensagens } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { api } from '@/lib/cliente';
import { dinheiro } from '@/lib/utils';

/** TABELA DE INSTALAÇÃO (Gabriel, 08/12/2026): Produto | Valor Unidade, por empresa. Só administrador. */
type Item = { id: string; produto: string; valorUnidade: string };
type Form = { id?: string; produto: string; valorUnidade: string };

function numeroBR(v: string): number {
  const t = v.trim().replace(/\s/g, '');
  if (!t) return NaN;
  const s = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

export function TabelaInstalacao() {
  const [itens, setItens] = useState<Item[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try { setItens((await api<{ itens: Item[] }>('/api/tabela-instalacao')).itens); } catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function salvar() {
    if (!form) return;
    const valorUnidade = numeroBR(form.valorUnidade);
    if (!Number.isFinite(valorUnidade)) { setErro('Informe o valor da unidade (ex.: 45,00).'); return; }
    setSalvando(true); setErro(null);
    try {
      const corpo = { produto: form.produto, valorUnidade };
      if (form.id) await api(`/api/tabela-instalacao/${form.id}`, { method: 'PUT', corpo });
      else await api('/api/tabela-instalacao', { method: 'POST', corpo });
      avisar('Item salvo.');
      setForm(null);
      await carregar();
    } catch (e) { setErro((e as Error).message); } finally { setSalvando(false); }
  }

  async function apagar(id: string) {
    setErro(null);
    try { await api(`/api/tabela-instalacao/${id}`, { method: 'DELETE' }); avisar('Item excluído.'); setExcluir(null); await carregar(); } catch (e) { setErro((e as Error).message); }
  }

  return (
    <div className="entrar space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Tabela de instalação</h1>
          <p className="text-sm text-muted-foreground">Valor da instalação por unidade, para os serviços terceirizados.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/servicos-terceirizados"><Button variant="outline"><ArrowLeft className="size-4" /> Serviços</Button></Link>
          <Button onClick={() => { setErro(null); setForm({ produto: '', valorUnidade: '' }); }}><Plus className="size-4" /> Novo item</Button>
        </div>
      </div>

      <Mensagens erro={erro} />

      {form && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <h2 className="font-semibold">{form.id ? 'Editar item' : 'Novo item'}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="ti-produto">Produto</Label>
                <Input id="ti-produto" value={form.produto} onChange={(e) => setForm({ ...form, produto: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="ti-valor">Valor unidade (R$)</Label>
                <Input id="ti-valor" inputMode="decimal" placeholder="0,00" value={form.valorUnidade} onChange={(e) => setForm({ ...form, valorUnidade: e.target.value })} /></div>
            </div>
            <div className="flex gap-2">
              <Button onClick={salvar} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</Button>
              <Button variant="outline" onClick={() => setForm(null)} disabled={salvando}>Cancelar</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="pt-4">
          {itens && itens.length === 0 && <p className="text-sm text-muted-foreground">Nenhum produto cadastrado.</p>}
          {itens && itens.length > 0 && (
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-muted-foreground"><th className="py-2 pr-2">Produto</th><th className="pr-2 text-right">Valor unidade</th><th /></tr></thead>
              <tbody>
                {itens.map((i) => (
                  <tr key={i.id} className="border-b last:border-0">
                    <td className="py-2 pr-2">{i.produto}</td>
                    <td className="pr-2 text-right whitespace-nowrap">{dinheiro(i.valorUnidade)}</td>
                    <td className="whitespace-nowrap text-right">
                      {excluir === i.id ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="text-xs">Excluir?</span>
                          <Button size="sm" variant="destructive" onClick={() => apagar(i.id)}>Sim</Button>
                          <Button size="sm" variant="outline" onClick={() => setExcluir(null)}>Não</Button>
                        </span>
                      ) : (
                        <span className="inline-flex gap-1">
                          <Button size="sm" variant="ghost" aria-label="Editar" onClick={() => { setErro(null); setForm({ id: i.id, produto: i.produto, valorUnidade: i.valorUnidade.replace('.', ',') }); }}><Pencil className="size-4" /></Button>
                          <Button size="sm" variant="ghost" aria-label="Excluir" onClick={() => setExcluir(i.id)}><Trash2 className="size-4" /></Button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
