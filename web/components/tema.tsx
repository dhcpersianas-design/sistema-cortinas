'use client';
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Tema = 'claro' | 'escuro';

/** Padrão: claro (areia). Escuro só quando o usuário escolhe (Gabriel, 30/11/2026). */
function ler(): Tema {
  try { return localStorage.getItem('tema') === 'escuro' ? 'escuro' : 'claro'; } catch { return 'claro'; }
}

function aplicar(t: Tema) {
  document.documentElement.classList.toggle('dark', t === 'escuro');
}

/** Tema salvo no aparelho. */
export function useTema() {
  const [tema, setTema] = useState<Tema>('claro');
  useEffect(() => { setTema(ler()); }, []);
  function escolher(t: Tema) {
    try { localStorage.setItem('tema', t); } catch { /* aparelho sem armazenamento: vale só nesta tela */ }
    setTema(t);
    aplicar(t);
  }
  return { tema, escolher };
}

/** Sol/lua na barra do topo: um toque troca entre claro e escuro. */
export function BotaoTema({ className }: { className?: string }) {
  const { tema, escolher } = useTema();
  const escuro = tema === 'escuro';
  return (
    <button
      type="button"
      onClick={() => escolher(escuro ? 'claro' : 'escuro')}
      aria-label={escuro ? 'Mudar para o tema claro' : 'Mudar para o tema escuro'}
      title={escuro ? 'Tema claro' : 'Tema escuro'}
      className={cn('inline-flex size-10 shrink-0 items-center justify-center rounded-full border bg-card shadow-sm transition-colors hover:bg-muted', className)}
    >
      {escuro ? <Sun className="size-5 text-[color:var(--marca-2)]" aria-hidden /> : <Moon className="size-5" aria-hidden />}
    </button>
  );
}

const OPCOES: { valor: Tema; rotulo: string; Icone: typeof Sun }[] = [
  { valor: 'claro', rotulo: 'Claro', Icone: Sun },
  { valor: 'escuro', rotulo: 'Escuro', Icone: Moon },
];

export function SeletorTema() {
  const { tema, escolher } = useTema();
  return (
    <div role="radiogroup" aria-label="Tema" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
      {OPCOES.map(({ valor, rotulo, Icone }) => (
        <button
          key={valor}
          type="button"
          role="radio"
          aria-checked={tema === valor}
          onClick={() => escolher(valor)}
          className={cn(
            'flex flex-col items-center gap-1 rounded-md px-2 py-2 text-xs font-medium transition-colors',
            tema === valor ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icone className="size-4" aria-hidden />
          {rotulo}
        </button>
      ))}
    </div>
  );
}
