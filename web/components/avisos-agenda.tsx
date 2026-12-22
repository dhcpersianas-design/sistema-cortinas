'use client';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/cliente';

/**
 * Avisos da Agenda no celular (0.0.120, Gabriel 16/12/2026): véspera às 18h e 1 hora antes, com cliente, horário e endereço.
 * Push web (PWA). No iPhone só funciona com o sistema instalado na Tela Inicial (iOS 16.4 ou superior), e a permissão só pode ser
 * pedida por um toque do usuário: por isso o botão. Cada aparelho é ativado separadamente.
 */
type Estado = 'carregando' | 'sem-suporte' | 'iphone-fora-da-tela-inicial' | 'bloqueado' | 'desativado' | 'ativo';

const paraBytes = (b64: string) => {
  const p = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const ehIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const instalado = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

export function AvisosAgenda({ admin }: { admin: boolean }) {
  const [estado, setEstado] = useState<Estado>('carregando');
  const [todos, setTodos] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const ler = useCallback(async () => {
    if (ehIos() && !instalado()) { setEstado('iphone-fora-da-tela-inicial'); return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { setEstado('sem-suporte'); return; }
    if (Notification.permission === 'denied') { setEstado('bloqueado'); return; }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) { setEstado('desativado'); return; }
      const r = await api<{ ativo: boolean; receberTodos: boolean }>(`/api/push/estado?endpoint=${encodeURIComponent(sub.endpoint)}`);
      setTodos(r.receberTodos);
      setEstado(r.ativo ? 'ativo' : 'desativado');
    } catch { setEstado('desativado'); }
  }, []);
  useEffect(() => { void ler(); }, [ler]);

  async function ativar() {
    setOcupado(true); setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setEstado(perm === 'denied' ? 'bloqueado' : 'desativado'); return; }
      const reg = await navigator.serviceWorker.ready;
      const { chave } = await api<{ chave: string }>('/api/push/chave');
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: paraBytes(chave) as BufferSource });
      await api('/api/push/inscrever', { method: 'POST', corpo: { ...sub.toJSON(), receberTodos: admin && todos } });
      await api('/api/push/teste', { method: 'POST' });
      setMsg('Avisos ativados neste aparelho. Mandei um aviso de teste.');
      await ler();
    } catch (e) { setMsg(`Não consegui ativar: ${(e as Error).message}`); }
    finally { setOcupado(false); }
  }
  async function desativar() {
    setOcupado(true); setMsg(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await api('/api/push/desinscrever', { method: 'POST', corpo: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
      setMsg('Avisos desligados neste aparelho.');
      await ler();
    } catch (e) { setMsg((e as Error).message); } finally { setOcupado(false); }
  }
  async function alternarTodos(v: boolean) {
    setTodos(v);
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await api('/api/push/preferencia', { method: 'POST', corpo: { endpoint: sub.endpoint, receberTodos: v } }).catch(() => setTodos(!v));
  }
  async function testar() {
    setOcupado(true);
    try { const r = await api<{ enviados: number }>('/api/push/teste', { method: 'POST' }); setMsg(r.enviados ? 'Aviso de teste enviado.' : 'Nenhum aparelho ativo.'); }
    catch (e) { setMsg((e as Error).message); } finally { setOcupado(false); }
  }

  if (estado === 'carregando') return null;
  return (
    <section aria-label="Avisos no celular" className="rounded-2xl border bg-card px-4 py-2.5 text-sm shadow-[var(--sombra)]">
      <div className="flex flex-wrap items-center gap-2">
        <strong>Avisos no celular</strong>
        {estado === 'ativo' && <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">Ativos neste aparelho</span>}
        {estado === 'desativado' && <Button size="sm" onClick={ativar} disabled={ocupado}>Ativar avisos da agenda</Button>}
        {estado === 'ativo' && <>
          <Button size="sm" variant="outline" onClick={testar} disabled={ocupado}>Enviar teste</Button>
          <Button size="sm" variant="outline" onClick={desativar} disabled={ocupado}>Desligar</Button>
          {admin && <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-4" checked={todos} onChange={(e) => void alternarTodos(e.target.checked)} />Receber também os compromissos da equipe</label>}
        </>}
      </div>
      {estado === 'desativado' && <p className="mt-1 text-xs text-muted-foreground">Você recebe um aviso na véspera às 18h e outro 1 hora antes de cada compromisso seu, com cliente, horário e endereço.{admin ? ' Como Presidente, pode ligar também os da equipe depois de ativar.' : ''}</p>}
      {estado === 'iphone-fora-da-tela-inicial' && <p className="mt-1 text-xs text-muted-foreground">No iPhone os avisos só funcionam com o sistema instalado na Tela Inicial (iOS 16.4 ou superior): toque em Compartilhar, depois em &quot;Adicionar à Tela de Início&quot;, abra o sistema por esse ícone e volte aqui.</p>}
      {estado === 'bloqueado' && <p className="mt-1 text-xs text-muted-foreground">Os avisos estão bloqueados neste aparelho. Libere em Ajustes do iPhone (ou nas configurações do navegador) &gt; Notificações do sistema e abra esta tela de novo.</p>}
      {estado === 'sem-suporte' && <p className="mt-1 text-xs text-muted-foreground">Este navegador não aceita avisos. No iPhone, atualize para o iOS 16.4 ou superior e abra pelo ícone da Tela Inicial.</p>}
      {estado === 'ativo' && <p className="mt-1 text-xs text-muted-foreground">O iPhone pode atrasar alguns minutos o aviso, e o modo Foco ou Não perturbe pode silenciá-lo.</p>}
      {msg && <p role="status" className="mt-1 text-xs">{msg}</p>}
    </section>
  );
}
