import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import type { EmpresaAtual, EmpresaResumo } from '@/lib/sessao-tipos';
import type { Perfil } from '@/lib/perfis';

const API_URL = process.env.API_URL ?? 'http://localhost:3333';

export type Usuario = {
  id: string; nome: string; email: string; perfil: Perfil;
  podeVerCustos: boolean; descontoMaxPct: string | null; deveTrocarSenha: boolean; permissoes: string[];
};

/** GET na API a partir do servidor do Next, repassando o cookie de sessão. */
export async function apiServidor<T>(caminho: string): Promise<{ status: number; dados: T | null }> {
  const jar = await cookies();
  const sessao = jar.get('sessao');
  const r = await fetch(`${API_URL}${caminho}`, {
    headers: sessao ? { cookie: `sessao=${sessao.value}` } : {},
    cache: 'no-store',
  });
  return { status: r.status, dados: r.ok ? ((await r.json()) as T) : null };
}

/** Empresa em uso e, para o administrador, todas as empresas (seletor do topo). */
type RespostaEu = { usuario: Usuario; empresa: EmpresaAtual | null; empresas: EmpresaResumo[] };

/** Uma única chamada a /api/auth/eu por requisição (layout + página + menus dividem o resultado). */
const lerEu = cache(() => apiServidor<RespostaEu>('/api/auth/eu'));

export async function empresaAtual(): Promise<{ empresa: EmpresaAtual | null; empresas: EmpresaResumo[] }> {
  const { dados } = await lerEu();
  return { empresa: dados?.empresa ?? null, empresas: dados?.empresas ?? [] };
}

export async function usuarioAtual(): Promise<Usuario | null> {
  const { dados } = await lerEu();
  return dados?.usuario ?? null;
}

/** Exige login (e permissão, se informada). Redireciona quando não tem. */
export async function exigirUsuario(permissao?: string): Promise<Usuario> {
  const u = await usuarioAtual();
  if (!u) redirect('/login');
  if (permissao && !u.permissoes.includes(permissao)) redirect('/acesso-negado');
  return u;
}
