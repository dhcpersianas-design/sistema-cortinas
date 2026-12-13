'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/cliente';

export const EVENTO_PRECISA_CODIGO = 'precisa-codigo-auditoria';
const ESPERA_SEG = 60;

/**
 * Faixa nas telas de modelos (só aparece para o Funcionário): mostra o Modo Auditoria e o contador de 5 min, ou o campo da senha provisória.
 * Ao tentar editar/excluir sem liberação, a tela pede a senha; sem liberar em 1 minuto, volta para a página inicial (Gabriel, 13/12/2026).
 */
export function FaixaAuditoria() {
  const router = useRouter();
  const [s, setS] = useState<{ necessario: boolean; ativo: boolean; restanteSeg: number } | null>(null);
  const [pedindo, setPedindo] = useState(false);
  const [espera, setEspera] = useState(ESPERA_SEG);
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const eraAtivo = useRef(false);

  const ler = useCallback(async () => { try { setS(await api('/api/auditoria/situacao')); } catch { /* sem conexão */ } }, []);
  useEffect(() => { void ler(); }, [ler]);
  useEffect(() => {
    const abrir = () => { setPedindo(true); setEspera(ESPERA_SEG); };
    window.addEventListener(EVENTO_PRECISA_CODIGO, abrir);
    return () => window.removeEventListener(EVENTO_PRECISA_CODIGO, abrir);
  }, []);
  // Contador do Modo Auditoria; ao vencer, recarrega para a tela voltar ao modo comum.
  useEffect(() => {
    if (!s?.ativo) return;
    eraAtivo.current = true;
    const t = setInterval(() => setS((x) => (x && x.restanteSeg > 1 ? { ...x, restanteSeg: x.restanteSeg - 1 } : x && { ...x, ativo: false, restanteSeg: 0 })), 1000);
    return () => clearInterval(t);
  }, [s?.ativo]);
  useEffect(() => { if (s && !s.ativo && eraAtivo.current) { eraAtivo.current = false; window.location.reload(); } }, [s]);
  // Sem liberar em 1 minuto: página inicial.
  useEffect(() => {
    if (!pedindo || s?.ativo) return;
    if (espera <= 0) { router.push('/'); return; }
    const t = setTimeout(() => setEspera((e) => e - 1), 1000);
    return () => clearTimeout(t);
  }, [pedindo, espera, s?.ativo, router]);

  async function ativar() {
    setErro(null);
    try { await api('/api/auditoria/ativar', { method: 'POST', corpo: { codigo } }); window.location.reload(); }
    catch (e) { setErro((e as Error).message); }
  }
  async function encerrar() { await api('/api/auditoria/encerrar', { method: 'POST', corpo: {} }).catch(() => undefined); window.location.reload(); }

  if (!s?.necessario) return null;
  const mm = String(Math.floor(s.restanteSeg / 60)).padStart(2, '0'), ss = String(s.restanteSeg % 60).padStart(2, '0');
  if (s.ativo) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-sm" role="status">
        <b>Modo Auditoria ativo · {mm}:{ss}</b>
        <span className="text-muted-foreground">Tudo o que você fizer fica no log. Depois do tempo, será preciso uma nova senha.</span>
        <Button size="sm" variant="outline" onClick={encerrar}>Encerrar</Button>
      </div>
    );
  }
  return (
    <div className={`flex flex-col gap-2 rounded-xl border p-3 text-sm ${pedindo ? 'border-destructive/60 bg-destructive/5' : 'bg-muted/30'}`}>
      <div>{pedindo
        ? <b>Digite a senha provisória para continuar. Sem ela, você volta ao início em {espera} s.</b>
        : 'Você pode ver todos os componentes. Para editar ou excluir, o Presidente ativa o Modo Auditoria com a senha provisória (ou ele passa a senha de 6 dígitos para você digitar aqui).'}</div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void ativar(); }}>
        <Input inputMode="numeric" autoComplete="off" maxLength={6} placeholder="Senha de 6 dígitos" aria-label="Senha provisória" value={codigo}
          onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} className="h-10 w-48 font-mono tracking-widest" />
        <Button size="sm" type="submit" disabled={codigo.length !== 6}>Ativar</Button>
      </form>
      {erro && <p role="alert" className="text-destructive">{erro}</p>}
    </div>
  );
}
