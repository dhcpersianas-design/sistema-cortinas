'use client';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as TeclaReact } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronDown, ChevronRight, Folder, Search, X } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { IconeModelo, TextoModelo, type TipoIcone } from '@/components/icone-modelo';
import { buscarOpcoes, caminhoAte, montarArvore, type NoMenu, type OpcaoMenu } from '@/lib/arvore-produtos';
import { focarNoComputador, useListaTeclado } from '@/lib/teclado';

export type { OpcaoMenu } from '@/lib/arvore-produtos';

type Props = {
  /** Nome do campo no formulário (vai num input escondido, como um select faria). */
  nome?: string;
  id?: string;
  rotulo: string;
  opcoes: OpcaoMenu[];
  /** Valor inicial (modo livre). Sem valor: a primeira opção, igual a um select. */
  valorInicial?: string;
  /** Modo controlado: o pai guarda o valor. */
  valor?: string;
  /** Opção "nenhum" no topo do menu (ex.: "Sem forro", "Escolha…"). */
  vazio?: string;
  onEscolher?: (valor: string) => void;
  largo?: boolean;
  /** Título do topo do menu (ex.: "Persianas"). */
  titulo?: string;
  /** Classes extras do bloco (ex.: largura numa linha de botões). */
  className?: string;
  /** Esconde o rótulo na tela (continua para leitor de tela), para linhas compactas. */
  semRotulo?: boolean;
  /** Já abre o menu ao aparecer (ex.: linha nova do "+ Acessório"). */
  abrirAoMontar?: boolean;
};

/**
 * Escolha de produto por menu em níveis: categoria › subcategoria › produto, com Voltar
 * em cada nível e busca por nome ou código. No celular abre em tela cheia.
 * Substitui o select aberto, que ficava enorme no iPhone (Gabriel, 28/11/2026).
 */
export function SeletorProduto({ nome, id, rotulo, opcoes, valorInicial, valor, vazio, onEscolher, largo, titulo, className, semRotulo, abrirAoMontar }: Props) {
  const controlado = valor !== undefined;
  const [interno, setInterno] = useState<string>(() => {
    // Igual a um select: valor que não está na lista cai na primeira opção (ou no "nenhum").
    if (valorInicial !== undefined && (opcoes.some((o) => o.valor === valorInicial) || (valorInicial === '' && vazio !== undefined))) return valorInicial;
    return vazio !== undefined ? '' : opcoes[0]?.valor ?? '';
  });
  const atual = controlado ? valor : interno;
  const [aberto, setAberto] = useState(!!abrirAoMontar);
  // Letra digitada com o campo em foco: abre o menu já buscando por ela.
  const [buscaInicial, setBuscaInicial] = useState('');
  const botao = useRef<HTMLButtonElement>(null);
  // Item novo (valor só por ser o 1º da lista): o menu abre no topo. Já escolhido: abre na pasta dele.
  const [tocado, setTocado] = useState(() => valorInicial !== undefined && opcoes.some((o) => o.valor === valorInicial));
  const escolhida = opcoes.find((o) => o.valor === atual);
  const idCampo = id ?? nome ?? rotulo;

  function escolher(v: string) {
    if (!controlado) setInterno(v);
    setTocado(true);
    fechar();
    onEscolher?.(v);
  }

  function abrir(texto = '') {
    setBuscaInicial(texto);
    setAberto(true);
  }

  // Ao fechar, o cursor volta para o campo: Tab segue para o próximo, Enter/↓ reabre.
  function fechar() {
    setAberto(false);
    focarNoComputador(botao.current);
  }

  function teclaNoCampo(ev: TeclaReact<HTMLButtonElement>) {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === 'ArrowDown') { ev.preventDefault(); abrir(); return; }
    if (ev.key.length === 1 && ev.key.trim() !== '') { ev.preventDefault(); abrir(ev.key); }
  }

  return (
    <div className={`flex flex-col gap-1.5 ${largo ? 'sm:col-span-2' : ''} ${className ?? ''}`}>
      <Label htmlFor={idCampo} className={semRotulo ? 'sr-only' : undefined}>{rotulo}</Label>
      {nome && <input type="hidden" name={nome} value={atual} />}
      <button ref={botao} id={idCampo} type="button" onClick={() => abrir()} onKeyDown={teclaNoCampo} aria-haspopup="dialog"
        className="flex min-h-11 w-full items-center gap-2 rounded-md border border-input bg-card px-3 py-2 text-left text-base outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 sm:min-h-10 sm:text-sm">
        {escolhida?.icone && <IconeModelo tipo={escolhida.icone.tipo as TipoIcone} forro={escolhida.icone.forro} motor={escolhida.icone.motor} className="size-9 text-foreground" />}
        <span className="min-w-0 flex-1">
          {escolhida?.icone ? (
            <TextoModelo tipo={escolhida.icone.tipo as TipoIcone} forro={escolhida.icone.forro} motor={escolhida.icone.motor} sub={escolhida.destaque || escolhida.rotulo} />
          ) : escolhida ? (
            <>
              {escolhida.destaque && <TituloIdentificacao texto={escolhida.destaque} className="block truncate" />}
              <span className="block truncate">{escolhida.rotulo}</span>
              {escolhida.detalhe && <span className="block truncate text-xs text-muted-foreground">{escolhida.detalhe}</span>}
            </>
          ) : (
            <span className="text-muted-foreground">{atual === '' && vazio !== undefined ? vazio : atual || 'Escolha…'}</span>
          )}
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {aberto && (
        <MenuProduto titulo={titulo ?? rotulo} opcoes={opcoes} atual={atual} vazio={vazio} abrirEm={controlado || tocado ? atual : ''}
          buscaInicial={buscaInicial} onEscolher={escolher} onFechar={fechar} />
      )}
    </div>
  );
}

function MenuProduto({ titulo, opcoes, atual, vazio, abrirEm, buscaInicial, onEscolher, onFechar }: {
  titulo: string; opcoes: OpcaoMenu[]; atual: string; vazio?: string; abrirEm: string; buscaInicial: string;
  onEscolher: (v: string) => void; onFechar: () => void;
}) {
  const raiz = useMemo(() => montarArvore(opcoes, titulo), [opcoes, titulo]);
  // Abre já na pasta do produto escolhido; Voltar sobe um nível.
  const [pilha, setPilha] = useState<NoMenu[]>(() => caminhoAte(raiz, abrirEm) ?? [raiz]);
  const [busca, setBusca] = useState(buscaInicial);
  const campoBusca = useRef<HTMLInputElement>(null);
  const no = pilha[pilha.length - 1]!;
  const achados = useMemo(() => buscarOpcoes(opcoes, busca), [opcoes, busca]);
  const buscando = busca.trim() !== '';
  // Setas ↑/↓ andam pela lista e Enter escolhe (Gabriel, 01/12/2026). Na busca o 1º resultado
  // já vem destacado; nas pastas, só depois que a pessoa usa as setas.
  const [usouSetas, setUsouSetas] = useState(false);
  const { listaRef: lista, onKeyDown } = useListaTeclado({
    chave: `${pilha.length}|${no.id}|${busca}`, destacarPrimeiro: buscando || usouSetas,
    onVoltar: () => { if (pilha.length > 1) setPilha((p) => p.slice(0, -1)); },
  });

  // No computador o cursor já fica na busca (também depois de abrir uma pasta com o mouse).
  // No iPhone não: o teclado abriria cobrindo as pastas; quem quer buscar toca na barra.
  useEffect(() => {
    const el = campoBusca.current;
    focarNoComputador(el);
    if (el && document.activeElement === el) { const n = el.value.length; try { el.setSelectionRange(n, n); } catch { /* */ } }
  }, [pilha.length]);

  useEffect(() => {
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const tecla = (ev: KeyboardEvent) => { if (ev.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', tecla);
    return () => { document.body.style.overflow = antes; window.removeEventListener('keydown', tecla); };
  }, [onFechar]);
  useEffect(() => { lista.current?.scrollTo({ top: 0 }); }, [pilha.length, buscando]);

  function voltar() {
    if (buscando) return setBusca('');
    if (pilha.length > 1) return setPilha((p) => p.slice(0, -1));
    onFechar();
  }

  const linha = 'flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-base transition-colors hover:bg-muted active:bg-muted sm:text-sm';
  const item = (o: OpcaoMenu, comCaminho = false) => (
    <li key={o.valor}>
      <button type="button" data-teclado-item onClick={() => onEscolher(o.valor)} className={`${linha} ${o.valor === atual ? 'bg-muted font-medium' : ''}`}>
        {o.icone && <IconeModelo tipo={o.icone.tipo as TipoIcone} forro={o.icone.forro} motor={o.icone.motor} className="size-11 text-foreground" />}
        <span className="min-w-0 flex-1">
          {o.icone ? (
            <TextoModelo tipo={o.icone.tipo as TipoIcone} forro={o.icone.forro} motor={o.icone.motor} sub={o.destaque || o.rotulo} />
          ) : (
            <>
              {o.destaque && <TituloIdentificacao texto={o.destaque} className="block" />}
              <span className="block">{o.rotulo}</span>
              {(o.detalhe || comCaminho) && (
                <span className="block text-xs text-muted-foreground">{[comCaminho ? o.caminho.join(' › ') : '', o.detalhe].filter(Boolean).join(' · ')}</span>
              )}
            </>
          )}
        </span>
        {o.valor === atual && <Check aria-label="escolhido" className="size-4 shrink-0 text-primary" />}
      </button>
    </li>
  );

  return createPortal(
    <div data-sl="fundo" className="fixed inset-0 z-[60] flex bg-black/50 sm:items-center sm:justify-center sm:p-4" onClick={onFechar}>
      <div data-sl="folha" role="dialog" aria-modal="true" aria-label={titulo} onClick={(ev) => ev.stopPropagation()}
        className="flex h-full w-full flex-col bg-card pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-card-foreground sm:h-[80vh] sm:max-w-lg sm:rounded-xl sm:border sm:pt-0 sm:pb-0 sm:shadow-marca">
        <div className="flex items-center gap-2 border-b px-2 py-2">
          <button type="button" onClick={voltar} className="flex min-h-11 items-center gap-1 rounded-md px-2 text-base font-medium hover:bg-muted sm:text-sm">
            <ArrowLeft aria-hidden className="size-5" /> Voltar
          </button>
          <p className="min-w-0 flex-1 truncate text-center text-sm font-semibold">
            {buscando ? 'Busca' : no.nome}
          </p>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="flex size-11 items-center justify-center rounded-md hover:bg-muted">
            <X aria-hidden className="size-5" />
          </button>
        </div>
        <div className="border-b px-3 py-2">
          <label className="flex min-h-11 items-center gap-2 rounded-md border border-input bg-background px-3 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/25">
            <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <input ref={campoBusca} type="search" value={busca} onChange={(ev) => setBusca(ev.target.value)} placeholder="Buscar pelo nome ou código"
              onKeyDown={(ev) => { if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') setUsouSetas(true); onKeyDown(ev); }}
              aria-label="Buscar pelo nome ou código" autoComplete="off" enterKeyHint="search" className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm" />
          </label>
          {!buscando && pilha.length > 1 && (
            <p className="mt-1.5 truncate text-xs text-muted-foreground">{pilha.map((n) => n.nome).join(' › ')}</p>
          )}
        </div>
        <div ref={lista} className="flex-1 overflow-y-auto overscroll-contain p-2">
          {buscando ? (
            achados.length ? <ul className="flex flex-col">{achados.map((o) => item(o, true))}</ul>
              : <p className="p-4 text-center text-sm text-muted-foreground">Nada encontrado com “{busca.trim()}”.</p>
          ) : (
            <ul className="flex flex-col">
              {pilha.length === 1 && vazio !== undefined && (
                <li>
                  <button type="button" data-teclado-item onClick={() => onEscolher('')} className={`${linha} ${atual === '' ? 'bg-muted font-medium' : ''}`}>
                    <span className="flex-1 text-muted-foreground">{vazio}</span>
                    {atual === '' && <Check aria-label="escolhido" className="size-4 shrink-0 text-primary" />}
                  </button>
                </li>
              )}
              {no.pastas.map((p) => (
                <li key={p.id}>
                  <button type="button" data-teclado-item onClick={() => setPilha((s) => [...s, p])} className={linha}>
                    <Folder aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 font-medium">{p.nome}</span>
                    <span className="text-xs text-muted-foreground">{p.total}</span>
                    <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
              {no.itens.map((o) => item(o))}
              {no.total === 0 && vazio === undefined && <p className="p-4 text-center text-sm text-muted-foreground">Nenhum produto aqui.</p>}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Título de identificação do modelo (Gabriel, 01/12/2026): entre [ ], em negrito, no laranja da
 * logo e no mesmo tamanho do título da página ("Modelos de cortina"). Só interno, nunca no PDF.
 */
export function TituloIdentificacao({ texto, className }: { texto: string; className?: string }) {
  return <span className={`texto-marca text-xl font-bold leading-snug ${className ?? ''}`}>[{texto}]</span>;
}
