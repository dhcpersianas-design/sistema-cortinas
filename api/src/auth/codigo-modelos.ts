import { createHmac, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from './sessao.js';

/**
 * Senha provisória de 6 dígitos do Presidente: o Funcionário que a digita assume o MODO AUDITORIA por 5 minutos (Gabriel, 13/12/2026).
 * Dentro dele edita/exclui modelos e tem as permissões do Presidente, menos excluir produto/serviço e alterar nome, preço de venda ou custo.
 * Mesmo princípio dos aplicativos autenticadores (RFC 6238, HMAC-SHA1): muda a cada 5 minutos, só números.
 * O segredo é por empresa, nasce no servidor e nunca vai para a tela. Só o Presidente vê o código (painel inicial).
 * Depois do código certo o Modo Auditoria dura 5 minutos a contar do uso (mesmo que o código fosse trocar em segundos); vencido, qualquer ação pede outro código.
 */
export const PERIODO_SEG = 300;
export const LIBERACAO_SEG = 300;
/** Logo depois da troca o código anterior ainda vale por estes segundos (digitação/rede). */
export const TOLERANCIA_SEG = 10;

export function codigoDoPeriodo(segredo: string, contador: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(contador));
  const h = createHmac('sha1', Buffer.from(segredo, 'hex')).update(buf).digest();
  const off = h[h.length - 1]! & 0x0f;
  const n = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

/** Código de agora e quantos segundos faltam para ele trocar. */
export function codigoAtual(segredo: string, agoraMs = Date.now()) {
  const t = Math.floor(agoraMs / 1000);
  return { codigo: codigoDoPeriodo(segredo, Math.floor(t / PERIODO_SEG)), restanteSeg: PERIODO_SEG - (t % PERIODO_SEG), periodoSeg: PERIODO_SEG };
}

export function codigoConfere(segredo: string, digitado: string, agoraMs = Date.now()): boolean {
  if (!/^\d{6}$/.test(digitado)) return false;
  const t = Math.floor(agoraMs / 1000);
  const c = Math.floor(t / PERIODO_SEG);
  if (codigoDoPeriodo(segredo, c) === digitado) return true;
  return t % PERIODO_SEG < TOLERANCIA_SEG && codigoDoPeriodo(segredo, c - 1) === digitado;
}

/** Segredo da empresa; cria na primeira vez (sem corrida: só grava se ainda estiver vazio). */
export async function segredoDaEmpresa(db: Banco, lojaId: string): Promise<string> {
  const novo = randomBytes(20).toString('hex');
  await db.execute(sql`UPDATE lojas SET segredo_modelos = ${novo} WHERE id = ${lojaId} AND segredo_modelos IS NULL`);
  const { rows } = await db.execute(sql`SELECT segredo_modelos AS s FROM lojas WHERE id = ${lojaId}`);
  return (rows[0] as { s: string }).s;
}

/** Ativa o Modo Auditoria por 5 min a partir de agora (renova o prazo a cada código certo). */
export async function ativarAuditoria(db: Banco, usuarioId: string): Promise<Date> {
  const ate = new Date(Date.now() + LIBERACAO_SEG * 1000);
  await db.execute(sql`UPDATE usuarios SET auditoria_ate = ${ate.toISOString()}::timestamptz WHERE id = ${usuarioId}`);
  return ate;
}

export async function encerrarAuditoria(db: Banco, usuarioId: string): Promise<void> {
  await db.execute(sql`UPDATE usuarios SET auditoria_ate = NULL WHERE id = ${usuarioId}`);
}

/** `necessario` = só o Funcionário usa o código; `restanteSeg` = segundos que faltam do Modo Auditoria (0 = inativo). */
export async function situacaoAuditoria(db: Banco, u: UsuarioSessao): Promise<{ necessario: boolean; ativo: boolean; restanteSeg: number }> {
  if (u.perfil !== 'MASTER_VENDAS') return { necessario: false, ativo: false, restanteSeg: 0 };
  const { rows } = await db.execute(sql`SELECT GREATEST(0, EXTRACT(EPOCH FROM (auditoria_ate - NOW())))::int AS r FROM usuarios WHERE id = ${u.id}`);
  const restanteSeg = Number((rows[0] as { r: number | null } | undefined)?.r ?? 0);
  return { necessario: true, ativo: restanteSeg > 0, restanteSeg };
}
