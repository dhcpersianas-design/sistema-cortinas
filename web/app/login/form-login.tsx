'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/cliente';
import { avisarEscopoSW, escopoDaConta } from '@/components/escopo-offline';

export function FormLogin() {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setErro(null);
    setEnviando(true);
    try {
      const r = await api<{ usuario: { id: string; perfil: string } }>('/api/auth/login', { method: 'POST', corpo: { usuario: f.get('usuario'), senha: f.get('senha') } });
      await avisarEscopoSW(escopoDaConta(r.usuario)); // o cache da conta Presencial vale já na primeira tela
      router.replace('/');
      router.refresh();
    } catch (err) {
      setErro((err as Error).message);
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="usuario">Login</Label>
        <Input id="usuario" name="usuario" type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="nome@" required />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="senha">Senha</Label>
        <Input id="senha" name="senha" type="password" autoComplete="current-password" required />
      </div>
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <Button type="submit" size="lg" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</Button>
      <Link href="/redefinir-senha" className="text-center text-sm text-muted-foreground underline">Redefinir senha (Presidente)</Link>
    </form>
  );
}
