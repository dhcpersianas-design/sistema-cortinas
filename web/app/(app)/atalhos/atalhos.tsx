'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CabecalhoPagina } from '@/components/pagina';
import { api } from '@/lib/cliente';
import { ACOES, mostrarTecla, problemaDaTecla, soTrocadas, teclaDoEvento, teclasEfetivas } from '@/lib/atalhos';

/** Tela "Atalhos de teclado" (0.0.166): todos veem a lista; só quem edita parâmetros (Presidente) troca as teclas da empresa. */
export function Atalhos({ trocadas, permissoes, podeEditar }: { trocadas: Record<string, string>; permissoes: string[]; podeEditar: boolean }) {
  const router = useRouter();
  const [teclas, setTeclas] = useState<Record<string, string>>(() => teclasEfetivas(trocadas));
  const [gravando, setGravando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ id: string; texto: string } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [sujo, setSujo] = useState(false);

  const mudar = (id: string, tecla: string) => {
    const p = problemaDaTecla(tecla, id, teclas);
    if (p) { setAviso({ id, texto: p }); return; }
    setAviso(null); setMsg(null); setSujo(true);
    setTeclas({ ...teclas, [id]: tecla });
  };

  async function salvar() {
    setSalvando(true); setMsg(null);
    try {
      await api('/api/atalhos', { method: 'PUT', corpo: { teclas: soTrocadas(teclas) } });
      setSujo(false); setMsg({ ok: true, texto: 'Atalhos salvos. Já valem para toda a empresa.' });
      router.refresh();
    } catch (e) { setMsg({ ok: false, texto: (e as Error).message }); }
    setSalvando(false);
  }

  const visiveis = ACOES.filter((a) => !a.permissao || permissoes.includes(a.permissao));

  return (
    <div className="flex flex-col gap-5">
      <CabecalhoPagina titulo="Atalhos de teclado"
        descricao="Aperte Alt + a tecla de qualquer tela para abrir. Os atalhos são os mesmos para toda a empresa."
        acoes={podeEditar && (
          <>
            <Button variant="outline" onClick={() => { setTeclas(teclasEfetivas(null)); setSujo(true); setAviso(null); setMsg(null); }}>Restaurar o padrão</Button>
            <Button onClick={salvar} disabled={salvando || !sujo}>{salvando ? 'Salvando…' : 'Salvar atalhos'}</Button>
          </>
        )} />
      <Card className="flex items-center justify-between gap-3 p-4 text-sm">
        <span><strong>Ctrl + S</strong> salva a tela ou a janela que estiver aberta.</span>
        <span className="text-xs text-muted-foreground">fixo</span>
      </Card>
      {msg && <p role="status" className={msg.ok ? 'text-sm font-medium' : 'text-sm font-medium text-destructive'}>{msg.texto}</p>}
      {!podeEditar && <p className="text-sm text-muted-foreground">Só o Presidente troca as teclas. Aqui estão as que você pode usar.</p>}
      <ul className="flex flex-col gap-2">
        {visiveis.map((a) => (
          <li key={a.id}>
            <Card className="flex flex-wrap items-center justify-between gap-3 p-3 sm:px-4">
              <div className="min-w-0">
                <p className="text-sm font-medium">{a.titulo}</p>
                {aviso?.id === a.id && <p role="alert" className="text-xs text-destructive">{aviso.texto}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {gravando === a.id ? (
                  <button autoFocus type="button" aria-label={`Aperte a nova tecla para ${a.titulo}`}
                    className="min-h-10 rounded-xl border-2 border-primary bg-card px-4 text-sm font-semibold animate-pulse"
                    onBlur={() => setGravando(null)}
                    onKeyDown={(e) => {
                      e.preventDefault(); e.stopPropagation();
                      if (e.key === 'Escape') { setGravando(null); return; }
                      if (['Alt', 'Shift', 'Control', 'Meta'].includes(e.key)) return;
                      const t = teclaDoEvento(e.nativeEvent);
                      if (!t) { setAviso({ id: a.id, texto: 'Aperte Alt junto com uma letra ou número.' }); return; }
                      mudar(a.id, t); setGravando(null);
                    }}>Aperte Alt + a tecla… (Esc cancela)</button>
                ) : (
                  <kbd className="inline-flex min-h-10 items-center rounded-xl border bg-muted px-3 text-sm font-semibold">{mostrarTecla(teclas[a.id] ?? '')}</kbd>
                )}
                {podeEditar && gravando !== a.id && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => { setAviso(null); setGravando(a.id); }}>Trocar</Button>
                    <Button size="sm" variant="ghost" onClick={() => mudar(a.id, '')} disabled={!teclas[a.id]}>Sem atalho</Button>
                    <Button size="sm" variant="ghost" onClick={() => mudar(a.id, a.padrao)} disabled={teclas[a.id] === a.padrao}>Padrão</Button>
                  </>
                )}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Alt + D, F e E ficam com o navegador. Cada pessoa só abre o que o cargo dela permite.</p>
    </div>
  );
}
