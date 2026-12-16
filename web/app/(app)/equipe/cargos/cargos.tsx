'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/cliente';

type Item = { chave: string; nome: string; ajuda: string; padrao: boolean; ligado: boolean };
export type Tela = { cargo: string; nome: string; grupos: { id: string; nome: string; itens: Item[] }[] };

/** Interruptor liga/desliga com área de toque grande (celular). */
function Chave({ ligado, onClick, nome }: { ligado: boolean; onClick: () => void; nome: string }) {
  return (
    <button type="button" role="switch" aria-checked={ligado} aria-label={nome} onClick={onClick}
      className={`relative h-8 w-14 shrink-0 rounded-full border transition-colors ${ligado ? 'border-green-600 bg-green-600' : 'border-input bg-muted'}`}>
      <span className={`absolute top-0.5 size-6 rounded-full bg-white shadow transition-all ${ligado ? 'left-[1.625rem]' : 'left-0.5'}`} />
    </button>
  );
}

export function PermissoesCargo({ inicial }: { inicial: Tela }) {
  const [tela, setTela] = useState(inicial);
  const [salvo, setSalvo] = useState(inicial);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const todos = (t: Tela) => t.grupos.flatMap((g) => g.itens);
  const mudancas = todos(tela).filter((i) => todos(salvo).find((s) => s.chave === i.chave)?.ligado !== i.ligado);

  function virar(chave: string) {
    setOk(null);
    setTela((t) => ({ ...t, grupos: t.grupos.map((g) => ({ ...g, itens: g.itens.map((i) => (i.chave === chave ? { ...i, ligado: !i.ligado } : i)) })) }));
  }

  async function salvar() {
    setErro(null); setOk(null); setOcupado(true);
    try {
      const itens = Object.fromEntries(mudancas.map((i) => [i.chave, i.ligado]));
      const r = await api<Tela & { alterados: number }>(`/api/permissoes-cargo/${tela.cargo}`, { method: 'PUT', corpo: { itens } });
      setTela(r); setSalvo(r);
      setOk('Salvo. Vale na próxima ação de quem já está logado nesta empresa.');
    } catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }

  async function restaurar() {
    if (!window.confirm('Voltar tudo ao padrão do cargo?')) return;
    setErro(null); setOk(null); setOcupado(true);
    try {
      const r = await api<Tela>(`/api/permissoes-cargo/${tela.cargo}/restaurar`, { method: 'POST', corpo: {} });
      setTela(r); setSalvo(r);
      setOk('Padrão restaurado.');
    } catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Permissões: {tela.nome}</h1>
        <p className="text-sm text-muted-foreground">
          Ligado = o cargo pode fazer. Desligado = o sistema recusa (no menu, na lista e no servidor). Vale só para esta empresa; só o Presidente vê
          esta tela e cada mudança fica no log. Fixos do cargo (sempre): agenda própria, clientes e orçamentos próprios (rascunho) e chat só com
          conversas diretas. Nunca liberados a este cargo: Equipe, Configurações, WhatsApp, cadastros e preços, conversas de setor e avisos do sistema.
        </p>
      </div>
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      {ok && <p className="text-sm text-primary">{ok}</p>}

      {tela.grupos.map((g) => (
        <Card key={g.id}>
          <CardHeader><CardTitle className="text-base">{g.nome}</CardTitle></CardHeader>
          <CardContent className="flex flex-col divide-y">
            {g.itens.map((i) => (
              <div key={i.chave} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{i.nome} {i.ligado !== i.padrao && <Badge>diferente do padrão</Badge>}</div>
                  <div className="text-sm text-muted-foreground">{i.ajuda}</div>
                </div>
                <span className="w-20 shrink-0 text-right text-sm text-muted-foreground">{i.ligado ? 'Ligado' : 'Desligado'}</span>
                <Chave ligado={i.ligado} nome={i.nome} onClick={() => virar(i.chave)} />
              </div>
            ))}
          </CardContent>
        </Card>
      ))}

      <div className="sticky bottom-2 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 shadow">
        <Button disabled={ocupado || mudancas.length === 0} onClick={salvar}>
          {mudancas.length ? `Salvar ${mudancas.length} mudança(s)` : 'Sem mudanças'}
        </Button>
        {mudancas.length > 0 && <Button variant="ghost" disabled={ocupado} onClick={() => setTela(salvo)}>Descartar</Button>}
        <Button variant="outline" className="ml-auto" disabled={ocupado} onClick={restaurar}>Restaurar padrão</Button>
      </div>
    </div>
  );
}
