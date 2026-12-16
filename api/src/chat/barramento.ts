import type { Perfil } from '../db/schema.js';
import { ehDireta, participaDaDireta, podeVerCanal } from './canais.js';

/** Evento de chat entregue ao vivo (SSE). `conversa` = canal ou 'd:A:B' (canônico); cada ouvinte recebe a chave do ponto de vista dele. */
export interface EventoChat { tipo: 'msg' | 'atualizada' | 'digitando'; lojaId: string; conversa: string; dados: Record<string, unknown> }
export interface Ouvinte { usuarioId: string; lojaId: string; perfil: Perfil; lerAvisosFinanceiros?: boolean | null; modoAuditoria?: boolean | null; enviar: (e: { tipo: string; conversa: string; dados: Record<string, unknown> }) => void }

const ouvintes = new Set<Ouvinte>();

export function assinar(o: Ouvinte): () => void {
  ouvintes.add(o);
  return () => { ouvintes.delete(o); };
}

/** Entrega só a quem pode ver a conversa (canal liberado ao perfil, ou um dos dois da conversa direta). */
export function publicar(e: EventoChat): void {
  for (const o of ouvintes) {
    if (o.lojaId !== e.lojaId) continue;
    let chave = e.conversa;
    if (ehDireta(e.conversa)) {
      if (!participaDaDireta(e.conversa, o.usuarioId)) continue;
      chave = `d:${e.conversa.slice(2).split(':').find((x) => x !== o.usuarioId) ?? o.usuarioId}`;
    } else if (!podeVerCanal(o, e.conversa)) continue;
    try { o.enviar({ tipo: e.tipo, conversa: chave, dados: e.dados }); } catch { /* conexão caída: some no fechamento */ }
  }
}
export const ouvintesAtivos = () => ouvintes.size;
