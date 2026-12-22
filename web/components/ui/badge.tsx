import * as React from 'react';
import { cn } from '@/lib/utils';

export function Badge({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold [&[class*=border-ok]]:bg-ok/10 [&[class*=border-aviso]]:bg-aviso/10 [&[class*=border-erro]]:bg-erro/10 [&[class*=border-info]]:bg-info/10', className)} {...props} />;
}
