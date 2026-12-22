'use client';
import { useRef, useState } from 'react';
import { Camera, ImageIcon, Trash2 } from 'lucide-react';
import { api } from '@/lib/cliente';
import { Button } from '@/components/ui/button';
import { reduzirImagem } from '@/app/(app)/chat/avatar';

/** Miniatura da foto do produto (ou ícone cinza quando não tem). `fotoV` troca a imagem em cache quando a foto muda. */
export function MiniaturaProduto({ id, fotoV, className = 'size-10' }: { id: string; fotoV?: number | null; className?: string }) {
  const [falhou, setFalhou] = useState(false);
  return (
    <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-muted-foreground ${className}`}>
      {fotoV && !falhou
        ? <img src={`/api/catalogo/produtos/${id}/foto?v=${fotoV}`} alt="" loading="lazy" onError={() => setFalhou(true)} className="size-full object-cover" />
        : <ImageIcon className="size-1/2 opacity-60" aria-hidden />}
    </span>
  );
}

/** Bloco "Foto do produto" do cadastro: tirar/escolher (reduzida no navegador para JPG de até ~800 px) ou remover. Salva na hora. */
export function CampoFotoProduto({ id, fotoV, onMudou }: { id: string; fotoV: number | null; onMudou: (v: number | null) => void }) {
  const campo = useRef<HTMLInputElement>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function enviar(f: File | undefined) {
    if (!f) return;
    setOcupado(true); setErro(null);
    try {
      const url = await reduzirImagem(f, 800, false, 0.8);
      const r = await api<{ fotoV: number }>(`/api/catalogo/produtos/${id}/foto`, { method: 'PUT', corpo: { dados: url.replace(/^data:[^,]*,/, '') } });
      onMudou(r.fotoV);
    } catch (e) { setErro((e as Error).message); } finally { setOcupado(false); if (campo.current) campo.current.value = ''; }
  }
  async function remover() {
    setOcupado(true); setErro(null);
    try { await api(`/api/catalogo/produtos/${id}/foto`, { method: 'DELETE' }); onMudou(null); }
    catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }

  return (
    <div className="flex flex-col gap-2 sm:col-span-2">
      <span className="text-sm font-medium">Foto do produto</span>
      <div className="flex items-center gap-3">
        <MiniaturaProduto id={id} fotoV={fotoV} className="size-24" />
        <div className="flex flex-col items-start gap-2">
          <input ref={campo} type="file" accept="image/*" className="hidden" onChange={(e) => enviar(e.target.files?.[0])} />
          <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => campo.current?.click()}>
            <Camera className="size-4" /> {fotoV ? 'Trocar foto' : 'Adicionar foto'}
          </Button>
          {fotoV && <Button type="button" variant="ghost" size="sm" disabled={ocupado} onClick={remover}><Trash2 className="size-4" /> Remover</Button>}
          <span className="text-xs text-muted-foreground">Uma foto por produto. Salva na hora, sem precisar clicar em Salvar.</span>
        </div>
      </div>
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
    </div>
  );
}
