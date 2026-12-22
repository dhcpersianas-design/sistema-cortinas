import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

const variantes = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_8px_18px_-10px_rgb(0_0_0/0.55)] hover:bg-primary/90 hover:shadow-marca',
        marca: 'btn-marca',
        outline: 'border bg-card shadow-sm hover:border-primary/40 hover:bg-accent hover:text-accent-foreground',
        ghost: 'hover:bg-muted',
        destructive: 'border border-erro/30 bg-erro/10 text-erro hover:bg-erro/20',
        sucesso: 'border border-ok/30 bg-ok/10 text-ok hover:bg-ok/20',
      },
      size: { default: 'h-10 px-4 max-sm:h-11', sm: 'h-8 px-3 max-sm:h-10', lg: 'h-12 px-6 text-base' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof variantes> {
  asChild?: boolean;
  /** Ação em andamento: mostra o giro, não aceita novo clique e não anima. */
  carregando?: boolean;
}

export function Button({ className, variant, size, asChild, carregando, children, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  if (asChild || !carregando) return <Comp className={cn(variantes({ variant, size }), className)} {...props}>{children}</Comp>;
  return (
    <button className={cn(variantes({ variant, size }), className)} {...props} aria-busy="true" onClick={undefined}>
      <Loader2 className="size-4 sl-gira" aria-hidden />{children}
    </button>
  );
}
