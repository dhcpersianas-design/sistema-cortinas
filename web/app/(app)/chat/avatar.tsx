'use client';
import { useState } from 'react';
import { cn } from '@/lib/utils';

const CORES = ['bg-rose-500', 'bg-orange-500', 'bg-amber-600', 'bg-emerald-600', 'bg-teal-600', 'bg-sky-600', 'bg-violet-600', 'bg-fuchsia-600'];

/** Foto do funcionário; sem foto, círculo com as iniciais. `online` põe a bolinha verde/cinza no canto. */
export function Avatar({ nome, usuarioId, fotoV, online, tamanho = 40 }: {
  nome: string; usuarioId?: string; fotoV?: number | null; online?: boolean; tamanho?: number;
}) {
  const [falhou, setFalhou] = useState(false);
  const partes = nome.trim().split(/\s+/);
  const iniciais = ((partes[0]?.[0] ?? '?') + (partes.length > 1 ? partes[partes.length - 1]![0]! : '')).toUpperCase();
  const cor = CORES[[...nome].reduce((a, ch) => a + ch.charCodeAt(0), 0) % CORES.length]!;
  return (
    <span className="relative inline-flex shrink-0" style={{ width: tamanho, height: tamanho }}>
      {usuarioId && fotoV && !falhou ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/chat/fotos/${usuarioId}?v=${fotoV}`} alt="" onError={() => setFalhou(true)} className="size-full rounded-full object-cover" />
      ) : (
        <span className={cn('flex size-full items-center justify-center rounded-full font-semibold text-white', cor)} style={{ fontSize: tamanho * 0.38 }} aria-hidden>
          {iniciais}
        </span>
      )}
      {online !== undefined && (
        <span
          className={cn('absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-card', online ? 'bg-emerald-500' : 'bg-muted-foreground/40')}
          title={online ? 'Online' : 'Offline'}
        />
      )}
    </span>
  );
}

/** Reduz a foto no próprio aparelho (JPEG) antes de enviar. `quadrado` recorta o centro (foto de perfil). */
export async function reduzirImagem(arquivo: File, lado: number, quadrado: boolean, qualidade = 0.82): Promise<string> {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((ok, erro) => {
      const i = new Image();
      i.onload = () => ok(i); i.onerror = () => erro(new Error('Não foi possível abrir esta foto.'));
      i.src = url;
    });
    const esc = quadrado ? lado / Math.min(img.width, img.height) : Math.min(1, lado / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = quadrado ? lado : Math.round(img.width * esc);
    c.height = quadrado ? lado : Math.round(img.height * esc);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, (c.width - img.width * esc) / 2, (c.height - img.height * esc) / 2, img.width * esc, img.height * esc);
    return c.toDataURL('image/jpeg', qualidade).split(',')[1]!;
  } finally { URL.revokeObjectURL(url); }
}
