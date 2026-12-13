'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/cliente';

/** Equipe > Funcionário: o Presidente digita a senha provisória do painel inicial e clica Ativar; o funcionário entra em Modo Auditoria por 5 min. */
export function AuditoriaEquipe({ id, nome, restanteInicial, aoMudar }: { id: string; nome: string; restanteInicial: number; aoMudar?: (restante: number) => void }) {
  const [resta, setResta] = useState(restanteInicial);
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => setResta(restanteInicial), [restanteInicial]);
  useEffect(() => {
    if (resta <= 0) return;
    const t = setInterval(() => setResta((r) => Math.max(0, r - 1)), 1000);
    return () => clearInterval(t);
  }, [resta > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  async function ativar() {
    setErro(null); setOcupado(true);
    try {
      const r = await api<{ auditoriaRestanteSeg: number }>(`/api/auditoria/usuarios/${id}/ativar`, { method: 'POST', corpo: { codigo } });
      setResta(r.auditoriaRestanteSeg); setCodigo(''); aoMudar?.(r.auditoriaRestanteSeg);
    } catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }
  async function prorrogar() {
    setErro(null); setOcupado(true);
    try {
      const r = await api<{ auditoriaRestanteSeg: number }>(`/api/auditoria/usuarios/${id}/prorrogar`, { method: 'POST', corpo: { minutos: 1 } });
      setResta(r.auditoriaRestanteSeg); aoMudar?.(r.auditoriaRestanteSeg);
    } catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }
  async function encerrar() {
    setErro(null); setOcupado(true);
    try { await api(`/api/auditoria/usuarios/${id}/encerrar`, { method: 'POST', corpo: {} }); setResta(0); aoMudar?.(0); }
    catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }

  const mm = String(Math.floor(resta / 60)).padStart(2, '0'), ss = String(resta % 60).padStart(2, '0');
  return (
    <div className="flex w-full flex-col gap-2 rounded-xl border bg-muted/30 p-3" role="group" aria-label={`Modo Auditoria de ${nome}`}>
      <div className="text-sm font-medium">Modo Auditoria</div>
      {resta > 0 ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="rounded-full bg-amber-500/15 px-3 py-1 font-semibold text-amber-700 dark:text-amber-300">ATIVO · {mm}:{ss}</span>
          <span className="inline-flex items-center gap-1 rounded-xl border bg-card px-2 py-1">
            <span className="text-xs font-semibold">PRORROGAR</span>
            <Button size="sm" variant="outline" disabled={ocupado} onClick={prorrogar} aria-label={`Prorrogar o Modo Auditoria de ${nome} em 1 minuto`}>+1</Button>
          </span>
          <Button size="sm" variant="outline" disabled={ocupado} onClick={encerrar}>Encerrar agora</Button>
        </div>
      ) : (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void ativar(); }}>
          <Input inputMode="numeric" autoComplete="off" maxLength={6} placeholder="Senha provisória (6 dígitos)" aria-label={`Senha provisória para ${nome}`}
            value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} className="h-10 w-56 font-mono tracking-widest" />
          <Button size="sm" type="submit" disabled={ocupado || codigo.length !== 6}>Ativar</Button>
        </form>
      )}
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <p className="text-xs text-muted-foreground">Dura 5 minutos. Com ele ativo, {nome.split(' ')[0]} tem as permissões do Presidente, menos excluir produto/serviço e alterar nome, preço de venda ou custo. Tudo vai para o log.</p>
    </div>
  );
}
