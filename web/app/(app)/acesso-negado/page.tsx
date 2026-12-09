import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { exigirUsuario } from '@/lib/sessao';

export default async function AcessoNegado() {
  await exigirUsuario();
  return (
    <div className="entrar mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <ShieldAlert className="size-12 text-destructive" aria-hidden />
      <h1 className="text-xl font-bold">Acesso não autorizado para o seu perfil</h1>
      <p className="text-sm text-muted-foreground">Esta área não está liberada para você. Se precisar dela, fale com o Administrador.</p>
      <Link href="/" className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted">Voltar ao início</Link>
    </div>
  );
}
