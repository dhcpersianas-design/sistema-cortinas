import { api } from '@/lib/cliente';

/** Tipos e funções do setor Social Mídia (Gabriel, 09/12/2026). */
export type Status = 'IDEIA' | 'EM_PRODUCAO' | 'APROVADO' | 'ENVIADO' | 'PUBLICADO';
export const STATUS: { id: Status; nome: string; cor: string }[] = [
  { id: 'IDEIA', nome: 'Ideia', cor: 'bg-muted text-muted-foreground' },
  { id: 'EM_PRODUCAO', nome: 'Em produção', cor: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  { id: 'APROVADO', nome: 'Aprovado', cor: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
  { id: 'ENVIADO', nome: 'Enviado ao Presidente', cor: 'bg-violet-500/15 text-violet-700 dark:text-violet-300' },
  { id: 'PUBLICADO', nome: 'Publicado', cor: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
];
export const nomeStatus = (s: Status) => STATUS.find((x) => x.id === s)!.nome;
export const corStatus = (s: Status) => STATUS.find((x) => x.id === s)!.cor;
export const REDES = [{ id: 'INSTAGRAM', nome: 'Instagram' }, { id: 'FACEBOOK', nome: 'Facebook' }, { id: 'WHATSAPP_STATUS', nome: 'Status do WhatsApp' }] as const;
export const nomeRede = (r: string) => REDES.find((x) => x.id === r)?.nome ?? r;
export const FORMATOS = [{ id: 'FOTO', nome: 'Foto' }, { id: 'CARROSSEL', nome: 'Carrossel (.zip)' }, { id: 'VIDEO', nome: 'Vídeo' }] as const;
export const nomeFormato = (f: string) => FORMATOS.find((x) => x.id === f)?.nome ?? f;

export type Arquivo = {
  id: string; nome: string; tipo: 'FOTO' | 'VIDEO' | 'ZIP'; extensao: string; tamanho: number; produto: string; ambiente: string;
  enviadoPor: string; enviadoEm: string; usos?: number;
};
export type Postagem = {
  id: string; titulo: string; rede: string; formato: string; dataPostagem: string | null; horario: string | null; legenda: string; observacao: string;
  status: Status; statusNome: string; campanhaId: string | null; campanha: string | null; criadoPor: string; qtdArquivos: number; capaId: string | null;
  enviadoEm: string | null; publicadoEm: string | null; publicadoPor: string | null; arquivos?: Arquivo[];
};
export type Campanha = {
  id: string; nome: string; meta: string; inicio: string | null; fim: string | null; alcance: number | null; curtidas: number | null;
  mensagens: number | null; resultados: string; postagens: number; criadoPor: string;
};

export const dataBR = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : 'sem data');
export const hojeISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
export const tamanhoBR = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const urlArquivo = (id: string, ver = false) => `/api/social/arquivos/${id}/baixar${ver ? '?ver=1' : ''}`;

/** Envia um arquivo (foto, vídeo ou .zip) com barra de progresso. O arquivo vai "cru" no corpo da chamada. */
export function enviarArquivo(arquivo: File, extra: { produto: string; ambiente: string }, progresso?: (pct: number) => void): Promise<Arquivo> {
  return new Promise((ok, falha) => {
    const x = new XMLHttpRequest();
    const q = new URLSearchParams({ nome: arquivo.name, produto: extra.produto, ambiente: extra.ambiente });
    x.open('POST', `/api/social/arquivos?${q}`);
    x.setRequestHeader('content-type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) progresso?.(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => {
      let j: { arquivo?: Arquivo; erro?: string } = {};
      try { j = JSON.parse(x.responseText); } catch { /* sem JSON */ }
      if (x.status >= 200 && x.status < 300 && j.arquivo) ok(j.arquivo); else falha(new Error(j.erro ?? `Erro ${x.status}`));
    };
    x.onerror = () => falha(new Error('Sem conexão. O envio de arquivos precisa de internet.'));
    x.send(arquivo);
  });
}

/** Copia texto (a legenda) mesmo no iPhone. */
export async function copiar(texto: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(texto); return true; } catch {
    const t = document.createElement('textarea');
    t.value = texto; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}
export { api };
