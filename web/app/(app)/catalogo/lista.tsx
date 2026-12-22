'use client';
import { useEffect, useMemo, useState } from 'react';
import { useBuscaComLista } from '@/lib/teclado';
import Link from 'next/link';
import { CabecalhoPagina, CampoBusca, Vazio } from '@/components/pagina';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { MiniaturaProduto } from '@/components/foto-produto';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { api } from '@/lib/cliente';
import { dinheiro } from '@/lib/utils';
import { semAcento } from '@/lib/texto';
import { ROTULO_DISPONIBILIDADE, coresDoProduto, lerListaCores, textoDisponibilidade } from '@sistema/motor-calculo/navegador';

const COR_STATUS: Record<string, string> = {
  EM_FALTA_SEM_PREVISAO: 'border-amber-500/60 text-amber-600 dark:text-amber-400',
  EM_FALTA_COM_PREVISAO: 'border-amber-500/60 text-amber-600 dark:text-amber-400',
  FORA_DE_LINHA: 'border-red-500/60 text-red-600 dark:text-red-400',
  SOB_CONSULTA: 'border-orange-500/60 text-orange-600 dark:text-orange-400',
};

export type ProdutoLista = {
  id: string; sku: string; nome: string; corColecao: string | null; categoriaId: number; categoria: string; unidade: string;
  categoriaPrincipalId?: number | null; categoriaPrincipal?: string; faltaSubcategoria?: boolean;
  disponibilidade?: string; previsaoDisponivel?: string | null; metadata?: Record<string, unknown>;
  custoUnitario?: string; precoVendaUnitario: string; ativo: boolean | null; fornecedorNome?: string | null;
  fotoV?: number | null;
  tabelaBarrasCompleta: boolean; barras: { tamanhoM: number; custo?: string; venda: string }[];
};

/**
 * Lista do catálogo. Baixa tudo de uma vez e filtra no aparelho: a mesma
 * resposta fica no cache do service worker e a tela abre offline na obra.
 */
const comparar = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });

export function ListaCatalogo({ verCusto, editar }: { verCusto: boolean; editar: boolean }) {
  const [produtos, setProdutos] = useState<ProdutoLista[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const { listaRef, propsBusca } = useBuscaComLista(q);
  const [categoria, setCategoria] = useState('');
  const [inativos, setInativos] = useState(false);
  const [status, setStatus] = useState('');
  const [ordem, setOrdem] = useState<'nome' | 'categoria' | 'sku'>('nome');

  useEffect(() => {
    api<{ produtos: ProdutoLista[] }>(`/api/catalogo/produtos?consulta=1${editar ? '&inativos=1' : ''}`)
      .then((r) => setProdutos(r.produtos)).catch((e) => setErro((e as Error).message));
  }, [editar]);

  // Filtro pelas categorias principais (Persianas, Tecidos...) e, dentro delas, pela subcategoria.
  const categorias = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of [...(produtos ?? [])].sort((a, b) => a.categoria.localeCompare(b.categoria))) {
      if (p.categoriaPrincipalId != null) m.set(`p${p.categoriaPrincipalId}`, p.categoriaPrincipal ?? '');
    }
    const principais = [...m.entries()];
    const subs = [...new Map((produtos ?? []).filter((p) => p.categoria.includes('›')).map((p) => [`c${p.categoriaId}`, `   ${p.categoria}`])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1]));
    return [...principais, ...subs];
  }, [produtos]);
  const filtrados = useMemo(() => {
    const t = semAcento(q.trim());
    return (produtos ?? []).filter((p) => (inativos || p.ativo !== false)
      && (!categoria || `c${p.categoriaId}` === categoria || `p${p.categoriaPrincipalId}` === categoria)
      && (!status || (p.disponibilidade ?? 'DISPONIVEL') === status)
      && (!t || t.split(/\s+/).every((parte) => semAcento(`${p.sku} ${p.nome} ${p.corColecao ?? ''} ${p.categoria}`).includes(parte))))
      // A API manda por categoria e código; aqui a lista vem de A a Z pelo nome (Gabriel, 28/11/2026).
      .sort((a, b) => ordem === 'sku' ? comparar(a.sku, b.sku)
        : ordem === 'categoria' ? comparar(a.categoria, b.categoria) || comparar(a.nome, b.nome)
        : comparar(a.nome, b.nome) || comparar(a.sku, b.sku));
  }, [produtos, q, categoria, inativos, status, ordem]);

  return (
    <div className="flex flex-col gap-4">
      {/* Fase 4 do visual novo (Ver. 0.0.71) */}
      <CabecalhoPagina titulo="Catálogo" descricao={produtos ? `${filtrados.length} de ${produtos.length} produtos` : undefined} acoes={editar && (
          <>
            {/* 0.0.160: 6 botões viraram um menu "Modelos e regras" (o Novo produto fica como única ação principal). */}
            <details className="group relative">
              <summary className="inline-flex h-10 cursor-pointer list-none items-center gap-1 rounded-xl border bg-background px-4 text-sm font-medium hover:bg-muted [&::-webkit-details-marker]:hidden">
                Modelos e regras <span aria-hidden className="text-xs transition-transform group-open:rotate-180">▾</span>
              </summary>
              <div className="absolute right-0 z-30 mt-1 flex w-60 flex-col rounded-xl border bg-popover p-1 shadow-lg">
                {[['/catalogo/modelos', 'Modelos de cortina'], ['/catalogo/modelos-persiana', 'Modelos de persiana'], ['/catalogo/modelos-robo', 'Modelos do robô'],
                  ['/catalogo/categorias', 'Categorias e markup'], ['/catalogo/instalacao', 'Regras de instalação'], ['/catalogo/importar', 'Importar preços']].map(([href, rotulo]) => (
                  <Link key={href} href={href} className="flex min-h-10 items-center rounded-lg px-3 text-sm hover:bg-muted">{rotulo}</Link>
                ))}
              </div>
            </details>
            <Button asChild><Link href="/catalogo/novo">Novo produto</Link></Button>
          </>
        )} />
      <div className="grid gap-2 sm:grid-cols-[1fr_14rem_12rem_11rem_auto]">
        <CampoBusca value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto (nome, código ou cor)" aria-label="Buscar produtos" {...propsBusca} />
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className={classeSelect} aria-label="Categoria">
          <option value="">Todas as categorias</option>
          {categorias.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={classeSelect} aria-label="Status">
          <option value="">Todos os status</option>
          {Object.entries(ROTULO_DISPONIBILIDADE).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
        </select>
        <select value={ordem} onChange={(e) => setOrdem(e.target.value as typeof ordem)} className={classeSelect} aria-label="Ordem da lista">
          <option value="nome">Nome (A-Z)</option>
          <option value="categoria">Categoria e nome</option>
          <option value="sku">Código (SKU)</option>
        </select>
        {editar && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inativos} onChange={(e) => setInativos(e.target.checked)} /> inativos</label>}
      </div>
      <Mensagens erro={erro} />
      {produtos === null ? <p className="text-sm text-muted-foreground">Carregando…</p> : filtrados.length === 0 ? (
        <Vazio>{produtos.length ? 'Nenhum produto encontrado.' : 'Nenhum produto cadastrado ainda.'}</Vazio>
      ) : (
        <div ref={listaRef} className="overflow-x-auto rounded-2xl border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left">
              <tr>
                <th className="px-3 py-2">SKU</th>
                <th className="px-3 py-2">Produto</th>
                <th className="hidden px-3 py-2 sm:table-cell">Categoria</th>
                <th className="px-3 py-2">Un.</th>
                {verCusto && <th className="px-3 py-2 text-right">Custo</th>}
                <th className="px-3 py-2 text-right">Venda</th>
              </tr>
            </thead>
            <tbody>
              {filtrados.map((p) => (
                <tr key={p.id} data-teclado-item className={`border-t ${p.ativo === false ? 'opacity-50' : ''}`}>
                  <td className="px-3 py-2 font-mono text-xs">{editar ? <Link className="underline" data-teclado-abrir href={`/catalogo/${p.id}`}>{p.sku}</Link> : p.sku}</td>
                  <td className="px-3 py-2">
                    <MiniaturaProduto id={p.id} fotoV={p.fotoV} className="mr-2 size-9 align-middle" />
                    {p.nome}{p.corColecao ? (lerListaCores(p.corColecao).length >= 2 ? ` · ${lerListaCores(p.corColecao).length} cores` : ` · ${p.corColecao}`) : ''}
                    {(() => {
                      // Cores com alerta (em falta / fora de linha): só o vendedor vê.
                      const n = coresDoProduto({ metadata: p.metadata ?? {} }).filter((c) => c.alerta !== 'DISPONIVEL').length;
                      return n > 0 && <Badge className="ml-2 border-amber-500/50">{n} {n === 1 ? 'cor com alerta' : 'cores com alerta'}</Badge>;
                    })()}
                    {p.disponibilidade && p.disponibilidade !== 'DISPONIVEL' && (
                      <Badge className={`ml-2 ${COR_STATUS[p.disponibilidade] ?? ''}`}>{textoDisponibilidade(p.disponibilidade, p.previsaoDisponivel)}</Badge>
                    )}
                    {p.barras.length > 0 && (
                      <Badge className={`ml-2 ${p.tabelaBarrasCompleta ? '' : 'border-amber-500/50'}`}>
                        {p.tabelaBarrasCompleta ? 'preço por barra' : `barras ${p.barras.length}/6`}
                      </Badge>
                    )}
                  </td>
                  <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">
                    {p.categoria}
                    {p.faltaSubcategoria && editar && <Badge className="ml-2 border-amber-500/50">falta subcategoria</Badge>}
                  </td>
                  <td className="px-3 py-2">{p.unidade}</td>
                  {verCusto && <td className="px-3 py-2 text-right tabular-nums">{dinheiro(p.custoUnitario)}</td>}
                  <td className="px-3 py-2 text-right tabular-nums">{dinheiro(p.precoVendaUnitario)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
