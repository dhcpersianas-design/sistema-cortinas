'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Mensagens } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { api } from '@/lib/cliente';
import { dinheiro } from '@/lib/utils';
import { CabecalhoPagina, Vazio } from '@/components/pagina';

/** Conferência de Reuniões manuais que repetem um serviço terceirizado (Gabriel, 16/12/2026). Cancela, nunca exclui. */
type Dup = {
  reuniaoId: string; reuniaoTitulo: string; reuniaoData: string; reuniaoHora: string; reuniaoCliente: string | null; responsavelNome: string;
  servicoId: string; servicoPedido: string; servicoCliente: string; servicoProduto: string; servicoTotal: string; servicoStatus: string;
  confianca: 'ALTA' | 'MEDIA';
};
const chave = (d: Dup) => `${d.reuniaoId}|${d.servicoId}`;
const br = (iso: string) => iso.split('-').reverse().join('/');

export function Duplicatas() {
  const [itens, setItens] = useState<Dup[] | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const carregar = useCallback(async () => {
    setErro(null);
    try { setItens((await api<{ duplicatas: Dup[] }>('/api/servicos-terceirizados/duplicatas')).duplicatas); setMarcados(new Set()); }
    catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const alternar = (k: string) => setMarcados((m) => { const n = new Set(m); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  async function cancelar() {
    if (!itens) return;
    setEnviando(true); setErro(null);
    try {
      const sel = itens.filter((d) => marcados.has(chave(d))).map((d) => ({ reuniaoId: d.reuniaoId, servicoId: d.servicoId }));
      const r = await api<{ canceladas: number; ignoradas: string[] }>('/api/servicos-terceirizados/duplicatas/cancelar', { method: 'POST', corpo: { itens: sel } });
      avisar(`${r.canceladas} reunião(ões) cancelada(s).${r.ignoradas.length ? ` ${r.ignoradas.length} ignorada(s) (já tratadas).` : ''}`);
      setConfirmando(false);
      await carregar();
    } catch (e) { setErro((e as Error).message); } finally { setEnviando(false); }
  }

  return (
    <div className="space-y-4">
      <CabecalhoPagina titulo="Reuniões duplicadas" descricao="Reuniões lançadas à mão que parecem repetir um serviço terceirizado (mesma data e mesmo cliente)."
        acoes={<Link href="/servicos-terceirizados"><Button variant="outline"><ArrowLeft className="size-4" /> Voltar</Button></Link>} />
      <Mensagens erro={erro} />
      <p className="text-sm text-muted-foreground">
        Marque só as que são repetidas de verdade. A reunião marcada é <strong>cancelada</strong> com o motivo &quot;Duplicada de serviço terceirizado nº X&quot;
        (continua visível na Agenda, em Canceladas). Nenhum serviço, valor ou baixa é alterado.
      </p>
      {itens === null ? <p className="text-sm">Carregando...</p> : itens.length === 0 ? <Vazio>Nenhuma reunião duplicada encontrada.</Vazio> : (
        <Card><CardContent className="space-y-3 pt-4">
          {itens.map((d) => (
            <label key={chave(d)} className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm">
              <input type="checkbox" className="mt-1 size-5" checked={marcados.has(chave(d))} onChange={() => alternar(chave(d))} />
              <span className="grid flex-1 gap-2 sm:grid-cols-2">
                <span><strong>Reunião</strong> · {br(d.reuniaoData)} {d.reuniaoHora}<br />{d.reuniaoTitulo}<br />
                  <span className="text-muted-foreground">Cliente: {d.reuniaoCliente ?? '—'} · Responsável: {d.responsavelNome}</span></span>
                <span><strong>Serviço nº {d.servicoPedido}</strong> · {d.servicoStatus === 'RECEBIDO' ? 'Recebido' : 'A receber'}<br />{d.servicoCliente} · {d.servicoProduto}<br />
                  <span className="text-muted-foreground">Total {dinheiro(d.servicoTotal)} · Confiança {d.confianca === 'ALTA' ? 'alta (cliente igual)' : 'média (nome no título)'}</span></span>
              </span>
            </label>
          ))}
          <div className="flex flex-wrap items-center gap-2 pt-2">
            {confirmando ? (<>
              <span className="text-sm">Cancelar {marcados.size} reunião(ões)?</span>
              <Button variant="destructive" disabled={enviando} onClick={cancelar}>Sim, cancelar</Button>
              <Button variant="outline" onClick={() => setConfirmando(false)}>Voltar</Button>
            </>) : (
              <Button disabled={marcados.size === 0} onClick={() => setConfirmando(true)}>Cancelar reuniões marcadas ({marcados.size})</Button>
            )}
          </div>
        </CardContent></Card>
      )}
    </div>
  );
}
