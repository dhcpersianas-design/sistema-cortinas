'use client';
import { useEffect, useRef, useState } from 'react';
import { Smartphone, ImagePlus, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/cliente';

type Info = { lojaId: string | null; personalizado: boolean; versao: number; podeAlterar: boolean };

/** Recorta a imagem em quadrado (centro) e gera o PNG no tamanho pedido, sobre fundo branco. */
function gerarPng(img: HTMLImageElement, lado: number): string {
  const c = document.createElement('canvas');
  c.width = lado; c.height = lado;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, lado, lado);
  const m = Math.min(img.naturalWidth, img.naturalHeight);
  g.drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2, m, m, 0, 0, lado, lado);
  return c.toDataURL('image/png').split(',')[1] ?? '';
}

/** Ícone do app instalado (celular e PC), por empresa; o Presidente da empresa troca o seu. */
export function IconeApp() {
  const [info, setInfo] = useState<Info | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const carregar = () => api<Info>('/api/app-icone/info').then(setInfo).catch(() => {});
  useEffect(() => { void carregar(); }, []);
  if (!info?.podeAlterar) return null;

  function enviar(f: File | undefined) {
    if (!f) return;
    setMsg(null);
    if (!/^image\/(png|jpeg)$/.test(f.type)) return setMsg({ tipo: 'erro', texto: 'Use uma imagem PNG ou JPG.' });
    if (f.size > 5_000_000) return setMsg({ tipo: 'erro', texto: 'A imagem passa de 5 MB. Use uma menor.' });
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = async () => {
      try {
        await api('/api/app-icone', { method: 'PUT', corpo: { icone512: gerarPng(img, 512), icone192: gerarPng(img, 192) } });
        setMsg({ tipo: 'ok', texto: 'Ícone salvo. Quem já instalou o app pode precisar remover e instalar de novo para ver o ícone novo.' });
        await carregar();
      } catch (err) { setMsg({ tipo: 'erro', texto: (err as Error).message }); }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { setMsg({ tipo: 'erro', texto: 'Não consegui ler esta imagem. Tente outra.' }); URL.revokeObjectURL(url); };
    img.src = url;
    if (arquivo.current) arquivo.current.value = '';
  }

  async function restaurar() {
    setMsg(null);
    try { await api('/api/app-icone', { method: 'DELETE' }); setMsg({ tipo: 'ok', texto: 'Ícone padrão restaurado.' }); await carregar(); }
    catch (err) { setMsg({ tipo: 'erro', texto: (err as Error).message }); }
  }

  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Smartphone className="size-5" aria-hidden /> Ícone do app (celular e PC)</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex size-20 items-center justify-center overflow-hidden rounded-2xl border bg-muted/40">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={info.personalizado ? `/api/app-icone/${info.lojaId}/192?v=${info.versao}` : '/icone.svg'} alt="Ícone atual do app" className="size-full object-cover" />
          </div>
          <input ref={arquivo} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => enviar(e.target.files?.[0])} />
          <Button type="button" variant="outline" onClick={() => arquivo.current?.click()}><ImagePlus className="mr-2 size-4" aria-hidden /> Trocar ícone</Button>
          {info.personalizado && <Button type="button" variant="ghost" onClick={restaurar}><RotateCcw className="mr-2 size-4" aria-hidden /> Voltar ao padrão</Button>}
        </div>
        <p className="text-xs text-muted-foreground">PNG ou JPG, de preferência quadrado (512 × 512 px); se não for, o centro é recortado. Vale para o app desta empresa, no celular e no computador (o app instalado a partir do login dela). Quem já instalou o app antes da troca precisa remover e instalar de novo para ver o ícone novo (alguns aparelhos atualizam sozinhos depois de alguns dias).</p>
        {msg && <p role={msg.tipo === 'erro' ? 'alert' : 'status'} className={`text-sm ${msg.tipo === 'erro' ? 'text-destructive' : 'text-primary'}`}>{msg.texto}</p>}
      </CardContent>
    </Card>
  );
}
