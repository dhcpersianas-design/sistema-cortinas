'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/cliente';

export function FormRedefinirSenha() {
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setErro(null);
    setEnviando(true);
    try {
      await api('/api/auth/redefinir-senha-presidente', { method: 'POST', corpo: { usuario: f.get('usuario'), chave: f.get('chave') } });
      setFeito(true);
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  if (feito) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="text-sm">Pronto! A senha voltou para <strong>@123</strong>. Entre com ela e crie uma nova senha.</p>
        <Button asChild size="lg"><Link href="/login">Ir para o login</Link></Button>
      </div>
    );
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="usuario">Nome do usuário (login)</Label>
        <Input id="usuario" name="usuario" type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="nome@" required />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="chave">Chave de recuperação</Label>
        <Input id="chave" name="chave" type="password" autoComplete="off" required />
      </div>
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <Button type="submit" size="lg" disabled={enviando}>{enviando ? 'Redefinindo…' : 'Redefinir'}</Button>
      <Link href="/login" className="text-center text-sm text-muted-foreground underline">Voltar ao login</Link>
    </form>
  );
}
