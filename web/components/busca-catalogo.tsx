'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ArrowLeft, Blinds, Check, Copy, Search, X } from 'lucide-react';
import { api } from '@/lib/cliente';
import { cn, dinheiro } from '@/lib/utils';
import { semAcento } from '@/lib/texto';
import { lerListaCores, modeloCadastro, textoDisponibilidade } from '@sistema/motor-calculo/navegador';
import { MiniaturaProduto } from '@/components/foto-produto';
import { useDesviar } from '@/components/usa-desviar';
import type { ProdutoLista } from '@/app/(app)/catalogo/lista';

/**
 * Busca rápida do catálogo (Gabriel, 13/12/2026): botão flutuante em todas as telas que abre uma janela grande,
 * SÓ LEITURA, com a mesma busca do catálogo, lista espaçada e ficha técnica do produto com botão Copiar.
 * Usa a mesma rota do catálogo (`consulta=1`), então valem a mesma regra de custo (o servidor só manda custo a quem pode)
 * e o mesmo registro "Catálogo consultado" no log (1 por hora). Os dados são baixados só na primeira abertura.
 * Nada aqui edita: não há botão de salvar nem link para o editor.
 */
type Produto = ProdutoLista & { perfil?: string; precoVendaAntiga?: string };
const comparar = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });

export function BuscaCatalogo({ verCusto }: { verCusto: boolean }) {
  // No Atendimento IA (WhatsApp), o botão flutuante cobria a conversa e o campo de resposta no celular
  // (correção do Gabriel, 19/12/2026): some nessa tela, como o balão do chat já faz em /chat.
  const naTelaCheia = usePathname().startsWith('/whatsapp');
  const [aberto, setAberto] = useState(false);
  const [refBotao, sobre] = useDesviar<HTMLButtonElement>();
  const [produtos, setProdutos] = useState<Produto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [categoria, setCategoria] = useState('');
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const campoBusca = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!aberto || produtos) return;
    api<{ produtos: Produto[] }>('/api/catalogo/produtos?consulta=1')
      .then((r) => setProdutos(r.produtos)).catch((e) => setErro((e as Error).message));
  }, [aberto, produtos]);

  useEffect(() => {
    if (!aberto) return;
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [aberto]);
  useEffect(() => {
    // No computador o cursor já cai na busca; no celular o teclado não abre sozinho.
    if (aberto && !escolhido && window.matchMedia('(min-width: 768px)').matches) campoBusca.current?.focus();
  }, [aberto, escolhido, produtos]);

  const categorias = useMemo(() => [...new Set((produtos ?? []).map((p) => p.categoriaPrincipal || p.categoria))].sort(comparar), [produtos]);
  const filtrados = useMemo(() => {
    const t = semAcento(q.trim());
    return (produtos ?? [])
      .filter((p) => p.ativo !== false && (!categoria || (p.categoriaPrincipal || p.categoria) === categoria)
        && (!t || t.split(/\s+/).every((parte) => semAcento(`${p.sku} ${p.nome} ${p.corColecao ?? ''} ${p.categoria}`).includes(parte))))
      .sort((a, b) => comparar(a.nome, b.nome) || comparar(a.sku, b.sku));
  }, [produtos, q, categoria]);
  const produto = escolhido ? (produtos ?? []).find((p) => p.id === escolhido) ?? null : null;

  if (naTelaCheia) return null;
  return (
    <>
      {aberto && (
        <section
          data-sl="folha" role="dialog" aria-label="Busca rápida do catálogo"
          className={cn(
            'fixed z-[60] flex flex-col overflow-hidden border bg-card text-card-foreground shadow-2xl print:hidden',
            'inset-x-0 bottom-0 h-[92dvh] rounded-t-2xl pb-[env(safe-area-inset-bottom)]',
            // Janela com 2,5x a largura da janelinha do chat (24 rem = 60 rem), limitada à tela.
            'md:inset-x-auto md:bottom-4 md:right-4 md:h-[min(46rem,calc(100dvh-2rem))] md:w-[min(60rem,calc(100vw-2rem))] md:rounded-2xl md:pb-0',
          )}
        >
          <div className="mx-auto mt-1.5 h-1 w-10 shrink-0 rounded-full bg-border md:hidden" aria-hidden />
          <header className="flex items-center gap-3 border-b bg-primary/10 px-4 py-3">
            {produto && (
              <button type="button" onClick={() => setEscolhido(null)} className="inline-flex size-10 items-center justify-center rounded-full hover:bg-muted" aria-label="Voltar para a lista"><ArrowLeft className="size-5" aria-hidden /></button>
            )}
            <Blinds className="size-5 shrink-0 text-[color:var(--marca-1)]" aria-hidden />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-semibold leading-tight">{produto ? produto.nome : 'Busca rápida do catálogo'}</h2>
              <p className="truncate text-xs text-muted-foreground">{produto ? produto.sku : 'Somente leitura · nada aqui altera o catálogo'}</p>
            </div>
            <button type="button" onClick={() => setAberto(false)} className="inline-flex size-10 items-center justify-center rounded-full hover:bg-muted" aria-label="Fechar busca do catálogo"><X className="size-5" aria-hidden /></button>
          </header>
          {produto ? <Ficha p={produto} verCusto={verCusto} /> : (
            <>
              <div className="grid gap-2 border-b p-3 sm:grid-cols-[1fr_16rem]">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <input ref={campoBusca} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto (nome, código ou cor)" aria-label="Buscar produtos"
                    className="h-11 w-full rounded-full border border-input bg-background pl-9 pr-3 text-sm" />
                </div>
                <select value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Categoria" className="h-11 rounded-full border border-input bg-background px-3 text-sm">
                  <option value="">Todas as categorias</option>
                  {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <p className="px-4 pt-2 text-xs text-muted-foreground" aria-live="polite">{produtos ? `${filtrados.length} de ${produtos.filter((p) => p.ativo !== false).length} produtos` : erro ?? 'Carregando…'}</p>
              <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
                {produtos && filtrados.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">Nenhum produto encontrado.</li>}
                {filtrados.slice(0, 150).map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => setEscolhido(p.id)} className="flex w-full items-center gap-4 rounded-xl border bg-background px-4 py-3 text-left hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-semibold">{p.nome}{p.corColecao ? (lerListaCores(p.corColecao).length >= 2 ? ` · ${lerListaCores(p.corColecao).length} cores` : ` · ${p.corColecao}`) : ''}</span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground"><span className="font-mono">{p.sku}</span> · {p.categoria}</span>
                        {p.disponibilidade && p.disponibilidade !== 'DISPONIVEL' && (
                          <span className="mt-1 block text-xs font-medium text-aviso">{textoDisponibilidade(p.disponibilidade, p.previsaoDisponivel)}</span>
                        )}
                      </span>
                      <span className="shrink-0 text-right text-sm tabular-nums">
                        <span className="block font-semibold">{dinheiro(p.precoVendaUnitario)}<span className="text-xs font-normal text-muted-foreground"> /{p.unidade}</span></span>
                        {verCusto && p.custoUnitario !== undefined && <span className="block text-xs text-muted-foreground">custo {dinheiro(p.custoUnitario)}</span>}
                      </span>
                    </button>
                  </li>
                ))}
                {filtrados.length > 150 && <li className="p-3 text-center text-xs text-muted-foreground">Mostrando os 150 primeiros. Digite mais para filtrar.</li>}
              </ul>
            </>
          )}
        </section>
      )}
      <button
        ref={refBotao}
        type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} aria-label={aberto ? 'Fechar busca do catálogo' : 'Abrir busca rápida do catálogo'} title="Busca rápida do catálogo"
        // Logo acima do balão do chat (1 rem de margem + 3,5 rem do balão + 0,75 rem de respiro).
        style={{ bottom: 'calc(5rem + var(--barra-inferior) + var(--barra-extra, 0px) + env(safe-area-inset-bottom))', right: 'calc(1rem + env(safe-area-inset-right))' }}
        className={cn('fixed z-50 flex size-12 items-center justify-center rounded-full border-2 border-card bg-primary text-primary-foreground shadow-xl transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden', aberto && 'max-md:hidden', !aberto && sobre && 'pointer-events-none opacity-20')}
      >
        {aberto ? <X className="size-5" aria-hidden /> : <Blinds className="size-5" aria-hidden />}
      </button>
    </>
  );
}

type Linha = [rotulo: string, valor: string];

/** Monta as linhas da ficha: dados gerais + campos técnicos do tipo de produto + o restante simples da metadata. */
function linhasDaFicha(p: Produto, verCusto: boolean): { geral: Linha[]; tecnicas: Linha[]; barras: Linha[] } {
  const geral: Linha[] = [['Código (SKU)', p.sku], ['Categoria', p.categoria], ['Unidade', p.unidade]];
  if (p.corColecao) geral.push(['Cor / coleção', lerListaCores(p.corColecao).join(', ') || p.corColecao]);
  geral.push(['Disponibilidade', textoDisponibilidade(p.disponibilidade ?? 'DISPONIVEL', p.previsaoDisponivel ?? null)]);
  if (p.fornecedorNome) geral.push(['Fornecedor', p.fornecedorNome]);
  geral.push(['Preço de venda', `${dinheiro(p.precoVendaUnitario)} /${p.unidade}`]);
  if (verCusto && p.custoUnitario !== undefined) geral.push(['Custo', `${dinheiro(p.custoUnitario)} /${p.unidade}`]);

  const meta = p.metadata ?? {};
  const modelo = modeloCadastro(p.perfil);
  const usadas = new Set<string>(['cores']);
  const tecnicas: Linha[] = [];
  for (const c of modelo.campos) {
    usadas.add(c.chave);
    const v = meta[c.chave];
    if (v == null || v === '') continue;
    let texto: string;
    if (c.tipo === 'simnao') texto = v === true || v === 'true' ? 'Sim' : 'Não';
    else if (c.tipo === 'opcoes') texto = c.opcoes?.find(([valor]) => valor === String(v))?.[1] ?? String(v);
    else texto = `${String(v).replace('.', ',')}${c.sufixo ? ` ${c.sufixo}` : ''}`;
    tecnicas.push([c.rotulo, texto]);
  }
  for (const [k, v] of Object.entries(meta)) {
    if (usadas.has(k) || v == null || v === '' || typeof v === 'object') continue;
    tecnicas.push([k.replace(/_/g, ' ').replace(/^./, (s) => s.toUpperCase()), typeof v === 'boolean' ? (v ? 'Sim' : 'Não') : String(v).replace('.', ',')]);
  }
  const barras: Linha[] = p.barras.map((b) => [`Barra de ${String(b.tamanhoM).replace('.', ',')} m`, `${dinheiro(b.venda)}${verCusto && b.custo !== undefined ? ` · custo ${dinheiro(b.custo)}` : ''}`]);
  return { geral, tecnicas, barras };
}

function Ficha({ p, verCusto }: { p: Produto; verCusto: boolean }) {
  const { geral, tecnicas, barras } = useMemo(() => linhasDaFicha(p, verCusto), [p, verCusto]);
  const [copiado, setCopiado] = useState(false);
  const copiar = useCallback(async () => {
    const bloco = (t: string, l: Linha[]) => (l.length ? `\n${t}\n${l.map(([r, v]) => `${r}: ${v}`).join('\n')}` : '');
    const texto = `${p.nome}${bloco('Dados gerais', geral)}${bloco('Informações técnicas', tecnicas)}${bloco('Preço por barra', barras)}`;
    try { await navigator.clipboard.writeText(texto); }
    catch {
      // Navegador sem permissão de área de transferência: cópia pelo método antigo.
      const t = document.createElement('textarea'); t.value = texto; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
    }
    setCopiado(true); setTimeout(() => setCopiado(false), 2000);
  }, [p.nome, geral, tecnicas, barras]);

  const Secao = ({ titulo, linhas }: { titulo: string; linhas: Linha[] }) => linhas.length === 0 ? null : (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</h3>
      <dl className="divide-y rounded-xl border bg-background">
        {linhas.map(([r, v]) => (
          <div key={r} className="grid gap-1 px-4 py-2.5 text-sm sm:grid-cols-[14rem_1fr] sm:gap-4">
            <dt className="text-muted-foreground">{r}</dt>
            <dd className="select-text break-words font-medium">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );

  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 select-text">
      {p.fotoV && <MiniaturaProduto id={p.id} fotoV={p.fotoV} className="h-48 w-full max-w-sm" />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Selecione o texto para copiar ou use o botão.</p>
        <button type="button" onClick={copiar} className="inline-flex h-10 items-center gap-2 rounded-full border border-primary bg-primary/10 px-4 text-sm font-medium hover:bg-primary/20">
          {copiado ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{copiado ? 'Copiado' : 'Copiar informações'}
        </button>
      </div>
      <Secao titulo="Dados gerais" linhas={geral} />
      {tecnicas.length > 0 ? <Secao titulo="Informações técnicas" linhas={tecnicas} /> : <p className="text-sm text-muted-foreground">Este produto não tem informações técnicas cadastradas.</p>}
      <Secao titulo="Preço por barra" linhas={barras} />
    </div>
  );
}
