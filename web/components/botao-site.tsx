'use client';
import { Globe, Instagram } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useDesviar } from './usa-desviar';

/** Endereço do Instagram a partir do que está cadastrado na empresa (@usuario, usuario, instagram.com/usuario ou link completo). */
export function enderecoInstagram(valor: string | null): string | null {
  const v = (valor ?? '').trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  const usuario = v.replace(/^(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '').trim();
  return /^[A-Za-z0-9._]{1,30}$/.test(usuario) ? `https://www.instagram.com/${usuario}/` : null;
}

/** Mesma altura, largura e raio para os dois botões (Site e Instagram). */
const ESTILO = 'flex size-10 items-center justify-center gap-2 rounded-full border bg-card/80 text-card-foreground opacity-80 shadow-lg backdrop-blur transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-12 sm:w-32 sm:opacity-100';

/**
 * Botões redondos fixos no canto inferior esquerdo, lado a lado: Site e Instagram da empresa em uso, em nova aba.
 * Ficam abaixo das janelas (z-40) e somem na impressão. O aviso verde ocupa o canto direito.
 */
export function BotaoSite({ site, instagram }: { site: string | null; instagram?: string | null }) {
  // No Atendimento IA (WhatsApp), estes botões cobriam a primeira mensagem no celular (correção do Gabriel, 19/12/2026).
  const [ref, sobre] = useDesviar<HTMLDivElement>();
  const naTelaCheia = usePathname().startsWith('/whatsapp');
  const hrefSite = site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : null;
  const hrefInsta = enderecoInstagram(instagram ?? null);
  // Os dados são da empresa em uso (cadastro da empresa); o que não estiver cadastrado não aparece.
  if ((!hrefSite && !hrefInsta) || naTelaCheia) return null;
  return (
    <div
      ref={ref}
      style={{ bottom: 'calc(1rem + var(--barra-inferior) + var(--barra-extra, 0px) + env(safe-area-inset-bottom))', left: 'calc(1rem + var(--menu-lateral) + env(safe-area-inset-left))' }}
      className={`fixed z-40 flex items-center gap-2 transition-opacity print:hidden ${sobre ? 'pointer-events-none opacity-20' : ''}`}
    >
      {hrefSite && (
        <a href={hrefSite} target="_blank" rel="noopener noreferrer" aria-label="Abrir o site da empresa em nova aba" title="Site da empresa" className={ESTILO}>
          <Globe className="size-5" aria-hidden />
          <span className="hidden text-sm font-medium sm:inline">Site</span>
        </a>
      )}
      {hrefInsta && (
        <a href={hrefInsta} target="_blank" rel="noopener noreferrer" aria-label="Abrir o Instagram da empresa em nova aba" title="Instagram da empresa" className={ESTILO}>
          <Instagram className="size-5" aria-hidden />
          <span className="hidden text-sm font-medium sm:inline">Instagram</span>
        </a>
      )}
    </div>
  );
}
