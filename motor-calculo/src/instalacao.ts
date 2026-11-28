import type { Produto } from './tipos.js';
import { SKUS_PERSIANA_PADRAO } from './persiana.js';

/**
 * Regras de instalação (Gabriel, 28/11/2026).
 *
 * Quem decide qual serviço de instalação entra na persiana, do mais forte para o mais fraco:
 *  1. Exceção no próprio produto (metadata.skus.instalacaoManual / instalacaoMotorizada).
 *  2. Regra da linha no Catálogo › Regras de instalação (categoria; vazio = a da categoria de cima).
 *  3. Padrão do sistema: SRV-002 (manual) e SRV-003 (motorizada).
 * Cortina continua: SRV-001 até 3 m, SRV-004 acima, com exceção pelo modelo pronto.
 */
export interface RegraInstalacao {
  /** Código do serviço para a persiana manual (null/ausente = segue o padrão). */
  manual?: string | null;
  /** Código do serviço para a persiana motorizada (null/ausente = segue o padrão). */
  motorizada?: string | null;
}

export const INSTALACAO_PADRAO = {
  manual: SKUS_PERSIANA_PADRAO.instalacaoManual,
  motorizada: SKUS_PERSIANA_PADRAO.instalacaoMotorizada,
  cortina: 'SRV-001',
  cortinaAcima3m: 'SRV-004',
} as const;

/** Exceção gravada no próprio produto (ou vazio). */
export function excecaoInstalacao(meta: Record<string, unknown> | undefined): { manual: string | null; motorizada: string | null } {
  const s = meta?.['skus'];
  const o = s && typeof s === 'object' ? (s as Record<string, unknown>) : {};
  const v = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null);
  return { manual: v(o['instalacaoManual']), motorizada: v(o['instalacaoMotorizada']) };
}

/** Grava (ou tira) a exceção de instalação no metadata do produto, sem mexer nos outros códigos. */
export function comExcecaoInstalacao(meta: Record<string, unknown>, exc: RegraInstalacao): Record<string, unknown> {
  const atual = meta['skus'] && typeof meta['skus'] === 'object' ? { ...(meta['skus'] as Record<string, unknown>) } : {};
  delete atual['instalacaoManual'];
  delete atual['instalacaoMotorizada'];
  if (exc.manual) atual['instalacaoManual'] = exc.manual;
  if (exc.motorizada) atual['instalacaoMotorizada'] = exc.motorizada;
  const r = { ...meta };
  if (Object.keys(atual).length) r['skus'] = atual; else delete r['skus'];
  return r;
}

/**
 * Aplica a regra da linha no produto que vai para o cálculo. A exceção do produto vence.
 * Não grava nada: só a cópia usada pelo motor muda.
 */
export function aplicarRegraInstalacao(p: Produto, regra: RegraInstalacao | null | undefined): Produto {
  if (!regra || (!regra.manual && !regra.motorizada)) return p;
  const proprio = excecaoInstalacao(p.metadata);
  const skus = p.metadata?.['skus'] && typeof p.metadata['skus'] === 'object' ? (p.metadata['skus'] as Record<string, unknown>) : {};
  const novo: Record<string, unknown> = { ...skus };
  if (regra.manual && !proprio.manual) novo['instalacaoManual'] = regra.manual;
  if (regra.motorizada && !proprio.motorizada) novo['instalacaoMotorizada'] = regra.motorizada;
  return { ...p, metadata: { ...(p.metadata ?? {}), skus: novo } };
}
