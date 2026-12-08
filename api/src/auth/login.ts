import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';

/** Senha inicial padrão de quem é cadastrado na Equipe (a troca é obrigatória no primeiro acesso). */
export const SENHA_PADRAO = '@123';

/** Presença: quem deu sinal nos últimos 5 minutos está online. */
export const ONLINE_MINUTOS = 5;
/** Os acessos ficam guardados por 14 dias. */
export const LOG_DIAS = 14;

/** "João da Silva" -> "joaodasilva" (sem acento, minúsculo, só letras e números). */
export function baseDoLogin(nome: string): string {
  const b = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return b || 'usuario';
}

/** Primeiro login livre: joao@, joao2@, joao3@... (logins de excluídos ficam livres). */
export async function proximoLogin(db: Banco, nome: string): Promise<string> {
  const base = baseDoLogin(nome);
  const { rows } = await db.execute(sql`SELECT login FROM usuarios WHERE login IS NOT NULL AND login LIKE ${base + '%@'}`);
  const usados = new Set((rows as { login: string }[]).map((r) => r.login));
  let n = 1;
  for (;;) {
    const cand = `${base}${n === 1 ? '' : n}@`;
    if (!usados.has(cand)) return cand;
    n++;
  }
}

/** Quem digita "joao" ou "joao@" é login; com "@" no meio é o e-mail (administrador antigo). */
export function tipoDeIdentificador(texto: string): { login: string } | { email: string } {
  const t = texto.trim().toLowerCase();
  const i = t.indexOf('@');
  if (i === -1) return { login: `${t}@` };
  if (i === t.length - 1) return { login: t };
  return { email: t };
}

/** Apaga os acessos com mais de 14 dias. */
export async function limparLogAcessos(db: Banco): Promise<void> {
  await db.execute(sql`DELETE FROM acessos_log WHERE em < NOW() - make_interval(days => ${LOG_DIAS})`);
}
