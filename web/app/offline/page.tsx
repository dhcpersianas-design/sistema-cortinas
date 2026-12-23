import { TelaMarca } from '@/components/tela-marca';

export const dynamic = 'force-static';

// Telas que o aparelho guarda para abrir sem internet (public/sw.js, TELAS_OFFLINE). Links comuns (<a>), não <Link>: precisam passar pelo service worker.
const TELAS = [
  { href: '/', nome: 'Início' },
  { href: '/orcamentos', nome: 'Orçamentos' },
  { href: '/clientes', nome: 'Clientes' },
  { href: '/catalogo', nome: 'Catálogo' },
  { href: '/agenda', nome: 'Agenda' },
  { href: '/pedidos', nome: 'Pedidos' },
  { href: '/mensagens-rapidas', nome: 'Mensagens rápidas' },
];

export default function Offline() {
  return (
    <TelaMarca
      titulo="Sem conexão"
      subtitulo="Esta tela não está guardada neste aparelho. Abra uma das telas salvas abaixo. O que você registrar sem internet é enviado quando a conexão voltar. Se nenhuma abrir, entre no sistema uma vez com internet para o aparelho se preparar."
    >
      <div className="grid grid-cols-2 gap-2">
        {TELAS.map((t) => (
          <a key={t.href} href={t.href} className="rounded-xl border bg-background px-4 py-3 text-center text-sm font-medium hover:bg-muted">{t.nome}</a>
        ))}
      </div>
    </TelaMarca>
  );
}
