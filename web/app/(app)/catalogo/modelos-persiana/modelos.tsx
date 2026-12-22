'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useBuscaComLista } from '@/lib/teclado';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, Mensagens } from '@/components/cadastro/campos';
import { avisar } from '@/components/aviso-flutuante';
import { SeletorProduto, TituloIdentificacao } from '@/components/seletor-produto';
import { opcaoProduto } from '@/lib/opcao-produto';
import { api } from '@/lib/cliente';
import { dinheiro } from '@/lib/utils';
import { semAcento } from '@/lib/texto';
import { IconeModelo, ROTULO_ICONE, tipoPersianaPeloNome } from '@/components/icone-modelo';
import { carregarCatalogo, type ModeloPersiana, type ProdutoCatalogo } from '@/lib/orcamentos-offline';
import { coresDoProdutoTela } from '@/lib/cores-tela';
import {
  ALTURAS_COMANDO, CORES_COMPONENTES, MODELOS_ACIONAMENTO, ROTULO_REGRA_EXTRA, acionamentosDoModelo, adicionaisCompativeis, bandosDoModelo, calcularItem,
  entradaDoModeloPersiana, rotuloBando, temBando, temGuiaLateral, textoAdicional, type Catalogo, type EntradaItem, type RegraExtraPersiana,
} from '@sistema/motor-calculo/navegador';

/**
 * Modelos prontos de persiana (Gabriel, 01/12/2026). O administrador monta a persiana uma vez;
 * no orçamento o vendedor escolhe o modelo, digita largura e altura e a cor do tecido.
 */

type Extra = { sku: string; regra: RegraExtraPersiana; quantidade: string; recomendado: boolean };
type Rascunho = Omit<ModeloPersiana, 'id' | 'extras' | 'alturaComandoM' | 'titulo' | 'cor' | 'corComponentes' | 'modeloAcionamento' | 'skuBando' | 'controleSku'> & {
  id?: string; titulo: string; alturaComandoM: string; cor: string; corComponentes: string; modeloAcionamento: string; skuBando: string; controleSku: string;
  extras: Extra[];
};

const VAZIO: Rascunho = {
  nome: '', titulo: '', sku: '', acionamento: 'MANUAL', modeloAcionamento: '', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL',
  alturaComandoM: '', corComponentes: 'Branco', cor: '', modoMedida: 'PRODUCAO', possuiBando: false, skuBando: '', possuiGuiaLateral: false,
  adicionais: [], extras: [], controleSku: '', ativo: true,
};
const MODO_MEDIDA: Record<string, string> = {
  PRODUCAO: 'Medida final da persiana', DENTRO_VAO: 'Vão bruto, dentro do vão', FORA_VAO: 'Vão bruto, fora do vão', TETO: 'Vão bruto, no teto',
};
const br = (v: string | null | undefined) => (v ? String(v).replace('.', ',') : '');

/** Modelo da tela -> corpo da API e modelo do motor (para a prévia). */
function paraModelo(r: Rascunho): ModeloPersiana {
  return {
    id: r.id ?? 'novo', nome: r.nome || 'Modelo', titulo: r.titulo || null, sku: r.sku, acionamento: r.acionamento,
    modeloAcionamento: r.modeloAcionamento || null, ladoComando: r.ladoComando, sentidoEnrolamento: r.sentidoEnrolamento,
    alturaComandoM: r.acionamento === 'MANUAL' ? r.alturaComandoM.replace(',', '.') || null : null,
    corComponentes: r.corComponentes || null, cor: r.cor.trim() || null, modoMedida: r.modoMedida,
    possuiBando: r.possuiBando, skuBando: r.possuiBando ? r.skuBando || null : null, possuiGuiaLateral: r.possuiGuiaLateral,
    adicionais: r.adicionais, controleSku: r.acionamento === 'MOTORIZADO' ? r.controleSku || null : null, ativo: r.ativo,
    extras: r.extras.filter((x) => x.sku).map((x) => ({ sku: x.sku, regra: x.regra, quantidade: (x.quantidade || '1').replace(',', '.'), ...(x.recomendado ? { recomendado: true } : {}) })),
  };
}

export function ModelosPersiana({ aprovador = true }: { aprovador?: boolean }) {
  const [modelos, setModelos] = useState<ModeloPersiana[] | null>(null);
  const [produtos, setProdutos] = useState<ProdutoCatalogo[]>([]);
  const [catalogo, setCatalogo] = useState<Catalogo | null>(null);
  const [editando, setEditando] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [excluir, setExcluir] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const { listaRef, propsBusca } = useBuscaComLista(busca, { focar: false });

  async function recarregar() {
    try { setModelos((await api<{ modelos: ModeloPersiana[] }>(aprovador ? '/api/catalogo/modelos-persiana?inativos=1' : '/api/catalogo/modelos-persiana?meus=1')).modelos); }
    catch (e) { setErro((e as Error).message); }
  }
  useEffect(() => {
    recarregar();
    carregarCatalogo().then((c) => { setProdutos(c.produtos); setCatalogo(c.catalogo); }).catch((e) => setErro((e as Error).message));
  }, []);

  const nome = (sku: string | null | undefined) => (sku ? produtos.find((p) => p.sku === sku)?.nome ?? sku : '');
  const visiveis = useMemo(() => {
    const partes = semAcento(busca.trim()).split(/\s+/).filter(Boolean);
    return [...(modelos ?? [])]
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' }))
      .filter((m) => {
        if (!partes.length) return true;
        const alvo = semAcento([m.titulo, m.nome, m.sku, nome(m.sku), m.acionamento === 'MOTORIZADO' ? 'motorizada' : 'manual', m.cor, m.corComponentes].filter(Boolean).join(' '));
        return partes.every((t) => alvo.includes(t));
      });
  }, [modelos, busca, produtos]); // eslint-disable-line react-hooks/exhaustive-deps

  function abrir(m?: ModeloPersiana) {
    setErro(null);
    setEditando(m ? {
      id: m.id, nome: m.nome, titulo: m.titulo ?? '', sku: m.sku, acionamento: m.acionamento, modeloAcionamento: m.modeloAcionamento ?? '',
      ladoComando: m.ladoComando, sentidoEnrolamento: m.sentidoEnrolamento, alturaComandoM: m.alturaComandoM ? Number(m.alturaComandoM).toFixed(2) : '',
      corComponentes: m.corComponentes ?? '', cor: m.cor ?? '', modoMedida: m.modoMedida, possuiBando: m.possuiBando, skuBando: m.skuBando ?? '',
      possuiGuiaLateral: m.possuiGuiaLateral, adicionais: [...m.adicionais], controleSku: m.controleSku ?? '', ativo: m.ativo,
      extras: m.extras.map((x) => ({ sku: x.sku, regra: x.regra, quantidade: br(String(x.quantidade ?? '1')), recomendado: Boolean(x.recomendado) })),
    } : { ...VAZIO });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function salvar() {
    if (!editando) return;
    setErro(null);
    try {
      if (!editando.sku) throw new Error('Escolha a persiana (produto).');
      if (editando.extras.some((x) => !x.sku)) throw new Error('Há item obrigatório/recomendado sem produto: escolha o produto ou toque em Tirar.');
      const { id: _id, ...corpo } = paraModelo(editando);
      if (editando.id) await api(`/api/catalogo/modelos-persiana/${editando.id}`, { method: 'PUT', corpo });
      else await api('/api/catalogo/modelos-persiana', { method: 'POST', corpo });
      avisar(editando.id ? 'Modelo atualizado.' : aprovador ? 'Modelo salvo.' : 'Modelo salvo. Aguardando aprovação do administrador para poder ser usado no orçamento.');
      setEditando(null);
      await recarregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function aprovar(id: string) {
    try {
      await api(`/api/catalogo/modelos-persiana/${id}/aprovar`, { method: 'POST' });
      avisar('Modelo aprovado: já pode ser usado no orçamento.');
      await recarregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function apagar(id: string) {
    try {
      await api(`/api/catalogo/modelos-persiana/${id}`, { method: 'DELETE' });
      avisar('Modelo excluído.');
      setExcluir(null);
      await recarregar();
    } catch (e) { setErro((e as Error).message); }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Modelos de persiana</h1>
          <p className="text-sm text-muted-foreground">Monte a persiana uma vez; no orçamento o vendedor escolhe o modelo, digita largura e altura e a cor.</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline"><Link href="/catalogo/modelos">Modelos de cortina</Link></Button>
          {!editando && <Button onClick={() => abrir()}>Novo modelo</Button>}
        </div>
      </div>
      <Mensagens erro={erro} />

      {editando && (
        <EditorModelo r={editando} mudar={setEditando} produtos={produtos} catalogo={catalogo} onSalvar={salvar} onCancelar={() => { setEditando(null); setErro(null); }} />
      )}

      {modelos === null ? <p className="text-sm text-muted-foreground">Carregando…</p> : modelos.length === 0 && !editando ? (
        <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Nenhum modelo ainda. Toque em <strong>Novo modelo</strong> para montar o primeiro.</p>
      ) : (
        <>
          {modelos.length > 0 && (
            <Input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo pelo título, nome, persiana ou cor" aria-label="Buscar modelo" {...propsBusca} />
          )}
          {busca.trim() && visiveis.length === 0 && <p className="text-sm text-muted-foreground">Nenhum modelo encontrado com “{busca.trim()}”.</p>}
          <div ref={listaRef} className="grid gap-3 md:grid-cols-2">
            {visiveis.map((m) => (
              <Card key={m.id} data-teclado-item className={m.ativo ? '' : 'opacity-60'}>
                <CardContent className="flex flex-col gap-3 p-4 text-sm">
                  {/* Card enxuto (Gabriel, 22/12/2026): ícone do tipo de persiana + título [ ] + nome e etiquetas. Detalhes ficam na edição. */}
                  <div className="flex items-center gap-3 rounded-md bg-zinc-900 px-3 py-2.5 text-white">
                    <IconeModelo tipo={tipoPersianaPeloNome(nome(m.sku))} motor={m.acionamento === 'MOTORIZADO'} titulo={ROTULO_ICONE[tipoPersianaPeloNome(nome(m.sku))]} className="size-16" />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      {m.titulo ? <TituloIdentificacao texto={m.titulo} className="block" /> : <span className="text-sm italic text-zinc-400">sem título de identificação</span>}
                      <p className="text-sm font-bold leading-snug text-white">{m.nome}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge className={`border-transparent px-2.5 py-1 text-xs font-bold text-white ${m.acionamento === 'MOTORIZADO' ? 'bg-rose-700' : 'bg-sky-700'}`}>{m.acionamento === 'MOTORIZADO' ? 'Motorizada' : 'Manual'}</Badge>
                    {m.cor && <Badge className="border-transparent bg-slate-600 px-2.5 py-1 text-xs font-bold text-white">{m.cor}</Badge>}
                    {!m.ativo && <Badge className="border-transparent bg-slate-600 px-2.5 py-1 text-xs font-bold text-white">Inativo</Badge>}
                    {m.aprovacao === 'PENDENTE' && <Badge className="border-transparent bg-amber-500 px-2.5 py-1 text-xs font-bold text-black">Aguardando aprovação do administrador</Badge>}
                  </div>
                  {excluir === m.id ? (
                    <div role="alertdialog" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2">
                      <span className="flex-1">Excluir este modelo? Orçamentos já feitos com ele não mudam.</span>
                      <Button size="sm" variant="destructive" onClick={() => apagar(m.id)}>Excluir</Button>
                      <Button size="sm" variant="ghost" onClick={() => setExcluir(null)}>Cancelar</Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {aprovador && m.aprovacao === 'PENDENTE' && <Button size="sm" onClick={() => aprovar(m.id)}>Aprovar</Button>}
                      {(aprovador || m.aprovacao === 'PENDENTE') && <Button size="sm" variant="outline" data-teclado-abrir onClick={() => abrir(m)}>Editar</Button>}
                      <Button size="sm" variant="ghost" onClick={() => abrir({ ...m, id: undefined as unknown as string, nome: `${m.nome} (cópia)`, titulo: m.titulo })}>Duplicar</Button>
                      {(aprovador || m.aprovacao === 'PENDENTE') ? <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setExcluir(m.id)}>Excluir</Button>
                        : <span className="self-center text-xs text-muted-foreground">Aprovado: só o administrador altera.</span>}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function EditorModelo({ r, mudar, produtos, catalogo, onSalvar, onCancelar }: {
  r: Rascunho; mudar: (r: Rascunho) => void; produtos: ProdutoCatalogo[]; catalogo: Catalogo | null; onSalvar: () => void; onCancelar: () => void;
}) {
  const set = (p: Partial<Rascunho>) => mudar({ ...r, ...p });
  // Linha nova do "+": o menu de produto já abre, com o cursor na busca (Gabriel, 01/12/2026).
  const novaLinha = useRef<number | null>(null);
  useEffect(() => { novaLinha.current = null; });
  const ativos = useMemo(() => produtos.filter((p) => p.disponibilidade !== 'FORA_DE_LINHA'), [produtos]);
  const persianas = useMemo(() => ativos.filter((p) => p.perfil === 'PERSIANA' || (!p.perfil && /^persiana/i.test(p.categoria))), [ativos]);
  const outros = useMemo(() => ativos.filter((p) => p.perfil !== 'PERSIANA' && p.perfil !== 'TECIDO'), [ativos]);
  const controles = useMemo(() => produtos.filter((p) => Number(p.metadata?.canais) > 0).sort((a, b) => Number(a.metadata.canais) - Number(b.metadata.canais)), [produtos]);
  const obter = (sku: string) => produtos.find((p) => p.sku === sku);
  const persiana = obter(r.sku);
  const motor = r.acionamento === 'MOTORIZADO';
  const modelosAcion = acionamentosDoModelo(persiana);
  const bandos = bandosDoModelo(persiana, { motorizado: motor, obter });
  const opcionais = adicionaisCompativeis(persiana, { motorizado: motor, modelo: r.modeloAcionamento || undefined });
  const cores = coresDoProdutoTela(persiana);

  /** Trocar a persiana limpa o que é da linha antiga (opcionais, bandô e modelo de acionamento). */
  function trocarPersiana(sku: string) {
    const p = obter(sku);
    const b = bandosDoModelo(p, { motorizado: motor, obter });
    set({ sku, adicionais: [], modeloAcionamento: '', skuBando: b[0] ?? '', possuiBando: r.possuiBando && temBando(p), possuiGuiaLateral: r.possuiGuiaLateral && temGuiaLateral(p), cor: '' });
  }

  // Prévia: o modelo calculado numa janela de 1,20 m x 1,60 m.
  const previa = useMemo(() => {
    if (!catalogo || !r.sku) return null;
    try {
      const entrada = entradaDoModeloPersiana(paraModelo(r), { largura: '1.20', altura: '1.60' });
      const res = calcularItem({ tipo: 'PERSIANA', entrada } as unknown as EntradaItem, [], catalogo);
      return { linhas: res.componentes.map((c) => ({ descricao: c.descricao, qtd: `${c.quantidade.toNumber().toLocaleString('pt-BR')} ${c.unidade}` })), total: res.vendaTotal.toFixed(2), alertas: res.alertas.map((a) => a.mensagem) };
    } catch (e) { return { linhas: [], total: '0', alertas: [(e as Error).message] }; }
  }, [r, catalogo]);

  const mudarExtra = (i: number, p: Partial<Extra>) => set({ extras: r.extras.map((x, n) => (n === i ? { ...x, ...p } : x)) });

  return (
    <Card>
      <CardHeader><CardTitle>{r.id ? 'Editar modelo' : 'Novo modelo'}</CardTitle></CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="mp-titulo">Título de identificação (opcional)</Label>
          <Input id="mp-titulo" value={r.titulo} maxLength={60} onChange={(e) => set({ titulo: e.target.value })} placeholder="Ex.: ROLÔ SCREEN SALA" />
          <span className="text-xs text-muted-foreground">Só para quem monta o orçamento achar o modelo rápido. Aparece entre [ ] em destaque; o cliente nunca vê.</span>
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="mp-nome">Nome do modelo</Label>
          <Input id="mp-nome" value={r.nome} onChange={(e) => set({ nome: e.target.value })} placeholder="Persiana Rolô Screen 1% manual com bandô" />
        </div>
        <SeletorProduto id="mp-sku" rotulo="Persiana (produto)" titulo="Persianas" valor={r.sku} vazio="Escolha a persiana…" largo onEscolher={trocarPersiana}
          opcoes={persianas.map((p) => opcaoProduto(p))} />

        <div className="flex flex-col gap-1.5">
          <Label>Acionamento</Label>
          <div className="flex gap-2">
            {(['MANUAL', 'MOTORIZADO'] as const).map((a) => (
              <Button key={a} type="button" size="sm" variant={r.acionamento === a ? 'default' : 'outline'} className="flex-1"
                onClick={() => a !== r.acionamento && set({ acionamento: a, adicionais: [], skuBando: bandosDoModelo(persiana, { motorizado: a === 'MOTORIZADO', obter })[0] ?? '', controleSku: a === 'MOTORIZADO' ? (r.controleSku || controles[0]?.sku || '') : '' })}>
                {a === 'MANUAL' ? 'Manual' : 'Motorizada'}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>Lado do comando</Label>
          <div className="flex gap-2">
            {(['ESQUERDO', 'DIREITO'] as const).map((l) => (
              <Button key={l} type="button" size="sm" variant={r.ladoComando === l ? 'default' : 'outline'} className="flex-1" onClick={() => set({ ladoComando: l })}>
                {l === 'ESQUERDO' ? 'Esquerdo' : 'Direito'}
              </Button>
            ))}
          </div>
        </div>
        {modelosAcion.length > 0 && (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="mp-macion">Modelo de acionamento</Label>
            <select id="mp-macion" className={classeSelect} value={r.modeloAcionamento} onChange={(e) => set({ modeloAcionamento: e.target.value, adicionais: [] })}>
              <option value="">Não informar</option>
              {modelosAcion.map((a) => <option key={a} value={a}>{MODELOS_ACIONAMENTO[a] ?? `Modelo ${a}`}</option>)}
            </select>
          </div>
        )}
        {!motor && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mp-altura">Altura do comando</Label>
            <select id="mp-altura" className={classeSelect} value={r.alturaComandoM} onChange={(e) => set({ alturaComandoM: e.target.value })}>
              <option value="">Padrão da fábrica</option>
              {ALTURAS_COMANDO.map((a) => <option key={a} value={a}>{br(a)} m</option>)}
            </select>
            <span className="text-xs text-muted-foreground">Comprimento da corrente/cordão. No orçamento dá para trocar.</span>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mp-corcomp">Cor dos componentes</Label>
          <select id="mp-corcomp" className={classeSelect} value={r.corComponentes} onChange={(e) => set({ corComponentes: e.target.value })}>
            <option value="">Não informar</option>
            {[...new Set([...CORES_COMPONENTES, ...(r.corComponentes ? [r.corComponentes] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <span className="text-xs text-muted-foreground">Suportes, ponteiras, corrente e bandô.</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mp-cor">Cor do tecido (opcional)</Label>
          {cores.length > 0 ? (
            <select id="mp-cor" className={classeSelect} value={r.cor} onChange={(e) => set({ cor: e.target.value })}>
              <option value="">Vendedor escolhe no orçamento</option>
              {cores.map((c) => <option key={c.nome} value={c.nome}>{c.nome}{c.alerta !== 'DISPONIVEL' ? ` (${c.alerta === 'EM_FALTA' ? 'em falta' : 'fora de linha'})` : ''}</option>)}
            </select>
          ) : (
            <Input id="mp-cor" value={r.cor} maxLength={60} onChange={(e) => set({ cor: e.target.value })} placeholder="Em branco: vendedor escolhe no orçamento" />
          )}
          <span className="text-xs text-muted-foreground">Já vem escolhida no orçamento; o vendedor troca se o cliente quiser outra.</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mp-modo">Como o vendedor mede</Label>
          <select id="mp-modo" className={classeSelect} value={r.modoMedida} onChange={(e) => set({ modoMedida: e.target.value as Rascunho['modoMedida'] })}>
            {Object.entries(MODO_MEDIDA).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mp-enrol">Enrolamento</Label>
          <select id="mp-enrol" className={classeSelect} value={r.sentidoEnrolamento} onChange={(e) => set({ sentidoEnrolamento: e.target.value as Rascunho['sentidoEnrolamento'] })}>
            <option value="NORMAL">Normal</option><option value="REVERSO">Reverso</option>
          </select>
        </div>
        {motor && (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="mp-controle">Controle remoto padrão</Label>
            <select id="mp-controle" className={classeSelect} value={r.controleSku} onChange={(e) => set({ controleSku: e.target.value })}>
              <option value="">Sem controle (usa o de outra peça)</option>
              {controles.map((p) => <option key={p.sku} value={p.sku}>{p.nome} ({String(p.metadata.canais)} canal/is)</option>)}
            </select>
            <span className="text-xs text-muted-foreground">No orçamento o sistema sugere o controle pela quantidade de peças motorizadas da casa; o vendedor pode trocar.</span>
          </div>
        )}

        {persiana && (temBando(persiana) || temGuiaLateral(persiana)) && (
          <fieldset className="flex flex-col gap-2 rounded-md border p-3 sm:col-span-2">
            <legend className="px-1 text-sm font-medium">Acabamento</legend>
            {temBando(persiana) && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={r.possuiBando} onChange={(e) => set({ possuiBando: e.target.checked, skuBando: r.skuBando || bandos[0] || '' })} />
                {rotuloBando(persiana)}
              </label>
            )}
            {r.possuiBando && bandos.length > 1 && (
              <select aria-label={`Modelo do ${rotuloBando(persiana).toLowerCase()}`} className={classeSelect} value={r.skuBando} onChange={(e) => set({ skuBando: e.target.value })}>
                {bandos.map((s) => <option key={s} value={s}>{obter(s)?.nome ?? s}</option>)}
              </select>
            )}
            {temGuiaLateral(persiana) && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={r.possuiGuiaLateral} onChange={(e) => set({ possuiGuiaLateral: e.target.checked })} /> Guia lateral
              </label>
            )}
          </fieldset>
        )}

        {opcionais.length > 0 && (
          <fieldset className="flex flex-col gap-1.5 rounded-md border p-3 sm:col-span-2">
            <legend className="px-1 text-sm font-medium">Opcionais da linha já marcados</legend>
            <p className="text-xs text-muted-foreground">Os que dependem da medida (ex.: comando de alívio acima de 6 m²) entram sozinhos no orçamento: não precisam estar aqui.</p>
            {opcionais.map((a) => (
              <label key={a.codigo} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={r.adicionais.includes(a.codigo)}
                  onChange={(e) => set({ adicionais: e.target.checked ? [...r.adicionais, a.codigo] : r.adicionais.filter((x) => x !== a.codigo) })} />
                {textoAdicional(a)}
              </label>
            ))}
          </fieldset>
        )}

        <fieldset className="flex flex-col gap-2 rounded-md border p-3 sm:col-span-2">
          <legend className="px-1 text-sm font-medium">Itens obrigatórios e recomendados</legend>
          <p className="text-xs text-muted-foreground">
            Obrigatório entra sempre. Recomendado já vem marcado no orçamento e o vendedor pode tirar. A quantidade vale para cada peça.
          </p>
          {r.extras.map((x, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_13rem_5rem_auto_auto] sm:items-end">
              <SeletorProduto id={`mp-extra-${i}`} rotulo="Produto" semRotulo titulo="Itens" valor={x.sku} vazio="Escolha o produto…" abrirAoMontar={novaLinha.current === i}
                onEscolher={(v) => mudarExtra(i, { sku: v, regra: obter(v)?.unidade === 'ML' ? 'ML_LARGURA' : obter(v)?.unidade === 'M2' ? 'M2' : 'PECA' })}
                opcoes={outros.map((p) => opcaoProduto(p))} />
              <select aria-label="Como calcula" className={classeSelect} value={x.regra} onChange={(e) => mudarExtra(i, { regra: e.target.value as RegraExtraPersiana })}>
                {Object.entries(ROTULO_REGRA_EXTRA).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
              </select>
              <Input aria-label="Quantidade" inputMode="decimal" value={x.quantidade} onChange={(e) => mudarExtra(i, { quantidade: e.target.value })} />
              <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={x.recomendado} onChange={(e) => mudarExtra(i, { recomendado: e.target.checked })} /> Recomendado</label>
              <Button type="button" variant="ghost" size="sm" onClick={() => set({ extras: r.extras.filter((_, n) => n !== i) })}>Tirar</Button>
            </div>
          ))}
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => { novaLinha.current = r.extras.length; set({ extras: [...r.extras, { sku: '', regra: 'PECA', quantidade: '1', recomendado: false }] }); }}>+ Item</Button>
          </div>
        </fieldset>

        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={r.ativo} onChange={(e) => set({ ativo: e.target.checked })} /> Ativo (aparece para o vendedor no orçamento)
        </label>

        {previa && (
          <div className="rounded-md border bg-muted/30 p-3 text-sm sm:col-span-2">
            <p className="mb-2 font-medium">Exemplo: janela de 1,20 m x 1,60 m</p>
            <ul className="space-y-1">
              {previa.linhas.map((l, n) => (
                <li key={n} className="flex flex-wrap justify-between gap-x-3"><span>{l.descricao}</span><span className="tabular-nums text-muted-foreground">{l.qtd}</span></li>
              ))}
            </ul>
            <p className="mt-2 border-t pt-2 text-right font-medium">Venda: {dinheiro(previa.total)}</p>
            {previa.alertas.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-amber-700 dark:text-amber-300">{previa.alertas.map((a, n) => <li key={n}>{a}</li>)}</ul>
            )}
          </div>
        )}

        <div className="flex gap-2 sm:col-span-2">
          <Button type="button" onClick={onSalvar}>Salvar modelo</Button>
          <Button type="button" variant="ghost" onClick={onCancelar}>Cancelar</Button>
        </div>
      </CardContent>
    </Card>
  );
}
