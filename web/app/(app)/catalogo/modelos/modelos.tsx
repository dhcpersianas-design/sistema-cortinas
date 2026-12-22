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
import { IconeModelo, ROTULO_ICONE } from '@/components/icone-modelo';
import { SeletorProduto, TituloIdentificacao } from '@/components/seletor-produto';
import { opcaoProduto } from '@/lib/opcao-produto';
import { api } from '@/lib/cliente';
import { dinheiro } from '@/lib/utils';
import { semAcento } from '@/lib/texto';
import { carregarCatalogo, modeloParaItem, type ModeloCortina, type ProdutoCatalogo } from '@/lib/orcamentos-offline';
import { calcularItem, nomeBaseTecido, REGRAS_ACESSORIO, type Catalogo, type EntradaItem } from '@sistema/motor-calculo/navegador';

/**
 * Modelos prontos de cortina (Gabriel, 28/11/2026). O administrador escolhe os produtos de cada
 * parte da cortina; o vendedor puxa o modelo no orçamento e o cálculo usa estes produtos.
 */

type Aplica = 'PRIMARIO' | 'SECUNDARIO' | 'CORTINA';
type Acessorio = { sku: string; aplica: Aplica; regra: string; quantidade?: string };
type Rascunho = {
  id?: string; nome: string; titulo: string; confeccao: 'WAVE' | 'PREGA' | 'FRANZIDO';
  tecidoSku: string; tecidoFator: string; secundarioSku: string; secundarioFator: string; trilhoSku: string; trilhoSecundarioSku: string;
  acessorios: Acessorio[]; maoObraSku: string; instalacaoSku: string; ativo: boolean;
  /** Cortina motorizada: o trilho do modelo é um trilho motorizado (só na tela; vem do produto escolhido). */
  motorizado: boolean;
};

const VAZIO: Rascunho = {
  nome: '', titulo: '', confeccao: 'WAVE', tecidoSku: '', tecidoFator: '', secundarioSku: '', secundarioFator: '', trilhoSku: '', trilhoSecundarioSku: '',
  acessorios: [], maoObraSku: '', instalacaoSku: '', ativo: true, motorizado: false,
};
/** Trilho motorizado (Gabriel, 01/12/2026): o modelo guarda a família (modelo + cor); a faixa de 0,50 m sai da largura. */
const ehMotorizado = (p: ProdutoCatalogo | undefined) => p?.metadata?.trilho_motorizado === true;
/** "TRILHO MOTORIZADO - WAVE - ATÉ 1,00 MT - BRANCO" -> "TRILHO MOTORIZADO - WAVE - BRANCO". */
const nomeFamiliaMotor = (nome: string) => nome.replace(/ - ATÉ [\d,.]+ ?MT?/i, '');
const CONFECCAO = { WAVE: 'Wave', PREGA: 'Prega macho', FRANZIDO: 'Franzido' } as const;
const PARTES: { aplica: Aplica; titulo: string; dica: string }[] = [
  { aplica: 'PRIMARIO', titulo: 'Acessórios do tecido primário', dica: 'Ex.: deslizante wave e entretela.' },
  { aplica: 'SECUNDARIO', titulo: 'Acessórios do tecido secundário', dica: 'Ex.: deslizante do forro.' },
  { aplica: 'CORTINA', titulo: 'Acessórios da cortina (por janela)', dica: 'Ex.: terminais (6 por cortina) e garras (a cada 40 cm).' },
];
const campo = (v: string | null | undefined) => (v == null ? '' : String(v).replace('.', ','));

/** Regra que mais combina com o produto escolhido (o administrador pode trocar). */
function regraSugerida(p: ProdutoCatalogo | undefined, aplica: Aplica): string {
  if (!p) return 'FIXA';
  const n = p.nome.toLowerCase();
  if (/entretela|fita/.test(n)) return aplica === 'PRIMARIO' ? 'ENTRETELA' : 'ML_TECIDO';
  if (/deslizante|carrinho|rodizio|rodízio/.test(n)) return 'DESLIZANTE';
  if (/terminal|final ?click|ponteira/.test(n)) return 'TERMINAL';
  if (/garra|suporte|presilha/.test(n)) return 'GARRA';
  if (p.perfil === 'TECIDO' || p.unidade === 'ML') return 'ML_TECIDO';
  return 'FIXA';
}

/**
 * Etiquetas coloridas do card (só apresentação), derivadas dos dados do modelo. Cores fixas e escuras com texto branco:
 * leem bem nos temas claro e escuro.
 */
function etiquetasModelo(m: ModeloCortina, motorizada: boolean): { texto: string; cor: string }[] {
  const conf = { WAVE: 'bg-sky-700 text-white', PREGA: 'bg-violet-700 text-white', FRANZIDO: 'bg-emerald-700 text-white' }[m.confeccao];
  const e: { texto: string; cor: string }[] = [{ texto: CONFECCAO[m.confeccao], cor: conf }];
  if (m.secundarioSku) e.push({ texto: 'Com forro', cor: 'bg-amber-700 text-white' });
  if (motorizada) e.push({ texto: 'Motorizada', cor: 'bg-rose-700 text-white' });
  if (motorizada && m.trilhoSecundarioSku) e.push({ texto: 'Trilho duplo', cor: 'bg-fuchsia-700 text-white' });
  if (!m.ativo) e.push({ texto: 'Inativo', cor: 'bg-slate-600 text-white' });
  return e;
}

export function ModelosCortina({ aprovador = true }: { aprovador?: boolean }) {
  const [modelos, setModelos] = useState<ModeloCortina[] | null>(null);
  const [produtos, setProdutos] = useState<ProdutoCatalogo[]>([]);
  const [catalogo, setCatalogo] = useState<Catalogo | null>(null);
  const [editando, setEditando] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [excluir, setExcluir] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const { listaRef, propsBusca } = useBuscaComLista(busca, { focar: false });

  async function recarregar() {
    try { setModelos((await api<{ modelos: ModeloCortina[] }>(aprovador ? '/api/catalogo/modelos-cortina?inativos=1' : '/api/catalogo/modelos-cortina?meus=1')).modelos); }
    catch (e) { setErro((e as Error).message); }
  }
  useEffect(() => {
    recarregar();
    carregarCatalogo().then((c) => { setProdutos(c.produtos); setCatalogo(c.catalogo); }).catch((e) => setErro((e as Error).message));
  }, []);

  const produto = (sku: string | null | undefined) => (sku ? produtos.find((p) => p.sku === sku) : undefined);
  // Busca por nome do modelo ou dos produtos dele, sem ligar para acento; lista sempre de A a Z.
  const visiveis = useMemo(() => {
    const partes = semAcento(busca.trim()).split(/\s+/).filter(Boolean);
    const nomeDe = (sku: string) => produtos.find((p) => p.sku === sku)?.nome ?? sku;
    return [...(modelos ?? [])]
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' }))
      .filter((m) => {
        if (!partes.length) return true;
        const alvo = semAcento([m.titulo, m.nome, CONFECCAO[m.confeccao], m.tecidoSku, m.secundarioSku, m.trilhoSku, m.maoObraSku, ...m.acessorios.map((a) => a.sku)]
          .flatMap((x) => (x ? [x, nomeDe(x)] : [])).join(' '));
        return partes.every((t) => alvo.includes(t));
      });
  }, [modelos, busca, produtos]);

  function abrir(m?: ModeloCortina) {
    setErro(null);
    setEditando(m ? {
      id: m.id, nome: m.nome, titulo: m.titulo ?? '', confeccao: m.confeccao, tecidoSku: m.tecidoSku, tecidoFator: campo(m.tecidoFator),
      secundarioSku: m.secundarioSku ?? '', secundarioFator: campo(m.secundarioFator), trilhoSku: m.trilhoSku, trilhoSecundarioSku: m.trilhoSecundarioSku ?? '',
      acessorios: m.acessorios.map((a) => ({ ...a, quantidade: a.quantidade ? campo(a.quantidade) : undefined })),
      maoObraSku: m.maoObraSku ?? '', instalacaoSku: m.instalacaoSku ?? '', ativo: m.ativo,
      motorizado: ehMotorizado(produto(m.trilhoSku)),
    } : { ...VAZIO });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function salvar() {
    if (!editando) return;
    setErro(null);
    const r = editando;
    const corpo = {
      nome: r.nome, titulo: r.titulo.trim() || null, confeccao: r.confeccao, tecidoSku: r.tecidoSku, tecidoFator: r.tecidoFator || null,
      secundarioSku: r.secundarioSku || null, secundarioFator: r.secundarioSku ? r.secundarioFator || null : null,
      trilhoSku: r.trilhoSku, trilhoSecundarioSku: r.motorizado && r.secundarioSku ? r.trilhoSecundarioSku || null : null,
      acessorios: r.acessorios.filter((a) => a.sku && (a.aplica !== 'SECUNDARIO' || r.secundarioSku))
        .map((a) => ({ sku: a.sku, aplica: a.aplica, regra: a.regra, ...(a.regra === 'FIXA' ? { quantidade: (a.quantidade || '1').replace(',', '.') } : {}) })),
      maoObraSku: r.maoObraSku || null, instalacaoSku: r.instalacaoSku || null, ativo: r.ativo,
    };
    try {
      if (!r.tecidoSku) throw new Error('Escolha o tecido primário.');
      if (!r.trilhoSku) throw new Error(r.motorizado ? 'Escolha o trilho motorizado (modelo e cor).' : 'Escolha o trilho.');
      if (r.motorizado && r.secundarioSku && !r.trilhoSecundarioSku) throw new Error('Com tecido secundário (forro) a cortina motorizada usa 2 trilhos: escolha também o trilho motorizado Stander do forro.');
      if (r.id) await api(`/api/catalogo/modelos-cortina/${r.id}`, { method: 'PUT', corpo });
      else await api('/api/catalogo/modelos-cortina', { method: 'POST', corpo });
      avisar(r.id ? 'Modelo atualizado.' : aprovador ? 'Modelo salvo.' : 'Modelo salvo. Aguardando aprovação do administrador para poder ser usado no orçamento.');
      setEditando(null);
      await recarregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function aprovar(id: string) {
    try {
      await api(`/api/catalogo/modelos-cortina/${id}/aprovar`, { method: 'POST' });
      avisar('Modelo aprovado: já pode ser usado no orçamento.');
      await recarregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function apagar(id: string) {
    try {
      await api(`/api/catalogo/modelos-cortina/${id}`, { method: 'DELETE' });
      avisar('Modelo excluído.');
      setExcluir(null);
      await recarregar();
    } catch (e) { setErro((e as Error).message); }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Modelos de cortina</h1>
          <p className="text-sm text-muted-foreground">Monte a cortina uma vez; no orçamento o vendedor só escolhe o modelo e digita as medidas.</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline"><Link href="/catalogo">Catálogo</Link></Button>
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
          <Input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar modelo pelo título, nome, tecido ou trilho" aria-label="Buscar modelo" {...propsBusca} />
        )}
        {busca.trim() && visiveis.length === 0 && <p className="text-sm text-muted-foreground">Nenhum modelo encontrado com “{busca.trim()}”.</p>}
        <div ref={listaRef} className="grid gap-3 md:grid-cols-2">
          {visiveis.map((m) => (
            <Card key={m.id} data-teclado-item className={m.ativo ? '' : 'opacity-60'}>
              <CardContent className="flex flex-col gap-3 p-4">
                {/* Card enxuto (Gabriel, 09/12/2026): só título [ ], nome em branco/negrito e etiquetas. Detalhes ficam na edição. */}
                <div className="flex items-center gap-3 rounded-md bg-zinc-900 px-3 py-2.5 text-white">
                  <IconeModelo tipo={m.confeccao} forro={!!m.secundarioSku} motor={ehMotorizado(produto(m.trilhoSku))} titulo={`${ROTULO_ICONE[m.confeccao]}${m.secundarioSku ? ' com forro' : ''}`} className="size-16" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    {m.titulo ? <TituloIdentificacao texto={m.titulo} className="block" /> : <span className="text-sm italic text-zinc-400">sem título de identificação</span>}
                    <p className="text-sm font-bold leading-snug text-white">{m.nome}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {m.aprovacao === 'PENDENTE' && <Badge className="border-transparent bg-amber-500 px-2.5 py-1 text-xs font-bold text-black">Aguardando aprovação do administrador</Badge>}
                  {etiquetasModelo(m, ehMotorizado(produto(m.trilhoSku))).map((e) => (
                    <Badge key={e.texto} className={`border-transparent px-2.5 py-1 text-xs font-bold ${e.cor}`}>{e.texto}</Badge>
                  ))}
                </div>
                {excluir === m.id ? (
                  <div role="alertdialog" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
                    <span className="flex-1">Excluir este modelo? Orçamentos já feitos com ele não mudam.</span>
                    <Button size="sm" variant="destructive" onClick={() => apagar(m.id)}>Excluir</Button>
                    <Button size="sm" variant="ghost" onClick={() => setExcluir(null)}>Cancelar</Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {aprovador && m.aprovacao === 'PENDENTE' && <Button size="sm" onClick={() => aprovar(m.id)}>Aprovar</Button>}
                    {(aprovador || m.aprovacao === 'PENDENTE') ? (
                      <>
                        <Button size="sm" variant="outline" data-teclado-abrir onClick={() => abrir(m)}>Editar</Button>
                        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setExcluir(m.id)}>Excluir</Button>
                      </>
                    ) : <span className="text-xs text-muted-foreground">Modelo aprovado: só o administrador altera.</span>}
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
  // Nome do modelo montado pelas escolhas (evita erro de digitação): "Cortina Wave em [tecido] c/ forro [tecido]".
  const nomeTecido = (sku: string) => nomeBaseTecido(produtos.find((p) => p.sku === sku)?.nome ?? sku);
  const CONF_NOME = { WAVE: 'Wave', PREGA: 'Prega macho', FRANZIDO: 'Franzida' } as const;
  const nomeAuto = (v: Pick<Rascunho, 'confeccao' | 'tecidoSku' | 'secundarioSku'>) =>
    v.tecidoSku ? `Cortina ${CONF_NOME[v.confeccao]} em ${nomeTecido(v.tecidoSku)}${v.secundarioSku ? ` c/ forro ${nomeTecido(v.secundarioSku)}` : ''}` : '';
  // Só reescreve o nome quando a pessoa mexe no tecido, no forro ou na confecção (nome antigo fica como está).
  const setComNome = (p: Partial<Rascunho>) => { const n = { ...r, ...p }; mudar({ ...n, nome: nomeAuto(n) || n.nome }); };
  // Linha nova do "+": o menu de produto já abre, com o cursor na busca (Gabriel, 01/12/2026).
  const novaLinha = useRef<number | null>(null);
  useEffect(() => { novaLinha.current = null; });
  const ativos = useMemo(() => produtos.filter((p) => p.disponibilidade !== 'FORA_DE_LINHA'), [produtos]);
  const grupo = useMemo(() => ({
    tecidos: ativos.filter((p) => p.perfil === 'TECIDO' || (!p.perfil && /^tecido/i.test(p.categoria))),
    trilhos: ativos.filter((p) => (p.perfil === 'TRILHO' || (!p.perfil && /^trilho/i.test(p.categoria))) && p.metadata?.trilho_motorizado !== true),
    maoObra: ativos.filter((p) => p.perfil === 'CONFECCAO' || /^m[aã]o de obra/i.test(p.categoria)),
    instalacao: ativos.filter((p) => (p.perfil === 'INSTALACAO' || /instala/i.test(p.nome)) && p.metadata?.['avulso'] !== true),
    acessorios: ativos.filter((p) => p.perfil !== 'PERSIANA' && p.metadata?.trilho_motorizado !== true),
    // Uma opção por modelo e cor (a 1ª faixa da família); o cálculo troca para a faixa "ATÉ" a largura.
    trilhosMotorizados: ativos.filter((p) => ehMotorizado(p)
      && (!Array.isArray(p.metadata?.faixas_skus) || p.metadata.faixas_skus[0]?.sku === p.sku)),
  }), [ativos]);
  const familiaMotor = (lista: ProdutoCatalogo[]) => lista.map((p) => Array.isArray(p.metadata?.faixas_skus)
    ? { ...opcaoProduto(p, nomeFamiliaMotor(p.nome)), detalhe: 'A faixa de 0,50 m é escolhida pela largura' }
    : opcaoProduto(p));

  // Prévia: o modelo calculado numa janela de 2,50 m x 2,60 m (2 folhas).
  const previa = useMemo(() => {
    if (!catalogo || !r.tecidoSku || !r.trilhoSku || (r.motorizado && r.secundarioSku && !r.trilhoSecundarioSku)) return null;
    try {
      const m: ModeloCortina = {
        id: r.id ?? 'novo', nome: r.nome || 'Modelo', confeccao: r.confeccao, tecidoSku: r.tecidoSku, tecidoFator: r.tecidoFator.replace(',', '.') || null,
        secundarioSku: r.secundarioSku || null, secundarioFator: r.secundarioFator.replace(',', '.') || null, trilhoSku: r.trilhoSku,
        trilhoSecundarioSku: r.trilhoSecundarioSku || null,
        acessorios: r.acessorios.filter((a) => a.sku).map((a) => ({ ...a, quantidade: a.quantidade?.replace(',', '.') })) as ModeloCortina['acessorios'],
        maoObraSku: r.maoObraSku || null, instalacaoSku: r.instalacaoSku || null, ativo: true,
      };
      const entrada = {
        larguraTrilho: '2.50', alturaPronta: '2.60', numFolhas: 2, confeccao: m.confeccao,
        tecido: { sku: m.tecidoSku, ...(m.tecidoFator ? { fator: m.tecidoFator } : {}) },
        ...(m.secundarioSku ? { forro: { sku: m.secundarioSku, ...(m.secundarioFator ? { fator: m.secundarioFator } : {}) } } : {}),
        ...(r.motorizado ? { trilhoMotorizado: m.trilhoSku, ...(m.secundarioSku && r.trilhoSecundarioSku ? { trilhoMotorizadoForro: r.trilhoSecundarioSku } : {}), skus: {} } : { skus: { trilho: m.trilhoSku } }),
        modelo: modeloParaItem(m),
      };
      const res = calcularItem({ tipo: 'CORTINA', entrada } as unknown as EntradaItem, [], catalogo);
      return { linhas: res.componentes.map((c) => ({ descricao: c.descricao, qtd: `${c.quantidade.toNumber().toLocaleString('pt-BR')} ${c.unidade}`, log: c.formulaLog })), total: res.vendaTotal.toFixed(2), alertas: res.alertas.map((a) => a.mensagem) };
    } catch (e) {
      // Ex.: tecido sem largura do rolo no cadastro: explica em português e aponta o produto.
      const msg = (e as Error).message.replace(/^SKU (\S+): metadata "largura_rolo" ausente$/, (_, sku: string) =>
        `${produtos.find((p) => p.sku === sku)?.nome ?? sku} (${sku}) está sem a largura do rolo no cadastro. Preencha no Catálogo para a cortina calcular.`);
      return { linhas: [], total: '0', alertas: [msg] };
    }
  }, [r, catalogo, produtos]);

  // Menu em pastas (categoria › subcategoria › produto) com busca, igual ao orçamento.
  const opcoes = (lista: ProdutoCatalogo[]) => lista.map((p) => opcaoProduto(p));
  const sel = (id: string, rotulo: string, valor: string, onChange: (v: string) => void, lista: ProdutoCatalogo[], vazio: string, largo = false) => (
    <SeletorProduto id={id} rotulo={rotulo} valor={valor} vazio={vazio} onEscolher={onChange} largo={largo}
      opcoes={valor && !lista.some((p) => p.sku === valor)
        ? [...opcoes(lista), { valor, rotulo: `${valor} (fora da lista)`, caminho: [] }]
        : opcoes(lista)} />
  );

  function mudarAcessorio(i: number, p: Partial<Acessorio>) {
    set({ acessorios: r.acessorios.map((a, n) => (n === i ? { ...a, ...p } : a)) });
  }

  return (
    <Card>
      <CardHeader><CardTitle>{r.id ? 'Editar modelo' : 'Novo modelo'}</CardTitle></CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="m-titulo">Título de identificação (opcional)</Label>
          <Input id="m-titulo" value={r.titulo} maxLength={60} onChange={(e) => set({ titulo: e.target.value })} placeholder="Ex.: Wave Linho + Forro" />
          <span className="text-xs text-muted-foreground">
            Só para quem monta o orçamento achar o modelo rápido. Aparece entre [ ] em destaque; o cliente nunca vê (não vai para a proposta).
          </span>
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="m-nome">Nome do modelo (montado sozinho pelas escolhas abaixo)</Label>
          <Input id="m-nome" value={r.nome} readOnly className="bg-muted" placeholder="Escolha o tecido para o nome aparecer" />
          <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
            <p className="font-semibold text-foreground">Como montar o modelo</p>
            <p>Cortina Wave no tecido: <b>[escolha o tecido]</b> &nbsp; Com Forro no tecido: <b>[escolha o tecido do forro, se tiver]</b></p>
            <p className="mt-1">Exemplo: <i>Cortina Wave em Linho Sintetico Gaze c/ forro Forro Microfibra 80%</i>. No orçamento, o título do item usa sempre o tecido e o forro que estiverem nos componentes (se você trocar um tecido, o título acompanha). As medidas aparecem conforme a caixa de exibir ao cliente.</p>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="m-conf">Confecção (Wave, Prega macho ou Franzida)</Label>
          <select id="m-conf" value={r.confeccao} onChange={(e) => setComNome({ confeccao: e.target.value as Rascunho['confeccao'], ...(r.motorizado ? { trilhoSku: '' } : {}) })} className={classeSelect}>
            <option value="WAVE">Wave</option><option value="PREGA">Prega macho</option><option value="FRANZIDO">Franzido</option>
          </select>
          <span className="text-xs text-muted-foreground">O tecido secundário é sempre franzido.</span>
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label>Acionamento</Label>
          <div className="flex gap-2">
            {[false, true].map((mot) => (
              <Button key={String(mot)} type="button" size="sm" variant={r.motorizado === mot ? 'default' : 'outline'}
                onClick={() => mot !== r.motorizado && set({ motorizado: mot, trilhoSku: '' })}>
                {mot ? 'Motorizada (trilho motorizado)' : 'Manual'}
              </Button>
            ))}
          </div>
        </div>
        {r.motorizado ? (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            {(() => {
              // 1 trilho motorizado por TECIDO: Wave no principal (prega/franzido: Stander) e Stander no forro.
              const modeloPrincipal = r.confeccao === 'WAVE' ? 'WAVE' : 'FRANZIDA';
              const listaPrincipal = grupo.trilhosMotorizados.filter((p) => p.metadata?.modelo === modeloPrincipal);
              const listaForro = grupo.trilhosMotorizados.filter((p) => p.metadata?.modelo === 'FRANZIDA');
              const com = (lista: ProdutoCatalogo[], valor: string) => (valor && !lista.some((p) => p.sku === valor)
                ? [...familiaMotor(lista), { valor, rotulo: nomeFamiliaMotor(produtos.find((p) => p.sku === valor)?.nome ?? valor), caminho: [] }]
                : familiaMotor(lista));
              return (
                <>
                  <SeletorProduto id="m-trilho" rotulo={`Trilho motorizado do tecido principal (${r.confeccao === 'WAVE' ? 'Wave' : 'Stander'})`} valor={r.trilhoSku}
                    vazio="Escolha o trilho motorizado…" largo onEscolher={(v) => set({ trilhoSku: v })} opcoes={com(listaPrincipal, r.trilhoSku)} />
                  {r.secundarioSku && (
                    <SeletorProduto id="m-trilho-forro" rotulo="Trilho motorizado do forro (Stander)" valor={r.trilhoSecundarioSku}
                      vazio="Escolha o trilho Stander do forro…" largo onEscolher={(v) => set({ trilhoSecundarioSku: v })} opcoes={com(listaForro, r.trilhoSecundarioSku)} />
                  )}
                </>
              );
            })()}
            <span className="text-xs text-muted-foreground">
              Regra: 1 trilho motorizado para cada tecido (não para cada janela). Cortina Wave usa o trilho WAVE no tecido principal; com forro,
              entra também 1 trilho STANDER para o forro. O preço de cada trilho muda a cada 0,50 m: no orçamento o sistema usa sozinho a faixa que
              atende a largura (ex.: 2,30 m cobra a faixa ATÉ 2,50 m; máximo 12 m). O motor já vem no trilho, e também os deslizantes, garras e
              terminais (não coloque esses acessórios). O controle remoto é escolhido no orçamento.
            </span>
          </div>
        ) : sel('m-trilho', 'Trilho', r.trilhoSku, (v) => set({ trilhoSku: v }), grupo.trilhos, 'Escolha o trilho…')}

        {sel('m-tecido', `Cortina ${CONF_NOME[r.confeccao]} no tecido:`, r.tecidoSku, (v) => setComNome({ tecidoSku: v }), grupo.tecidos, 'Escolha o tecido…')}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="m-ftec">Fator do primário (opcional)</Label>
          <Input id="m-ftec" inputMode="decimal" value={r.tecidoFator} onChange={(e) => set({ tecidoFator: e.target.value })} />
          <span className="text-xs text-muted-foreground">Em branco: {{ WAVE: '2,8', PREGA: '3,0', FRANZIDO: '2,5' }[r.confeccao]} (padrão da loja).</span>
        </div>
        {sel('m-sec', 'Com Forro no tecido: (opcional)', r.secundarioSku, (v) => setComNome({ secundarioSku: v }), grupo.tecidos, 'Sem tecido secundário')}
        {r.secundarioSku ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="m-fsec">Fator do secundário (opcional)</Label>
            <Input id="m-fsec" inputMode="decimal" value={r.secundarioFator} onChange={(e) => set({ secundarioFator: e.target.value })} />
            <span className="text-xs text-muted-foreground">Em branco: 1,6 (padrão da loja).</span>
          </div>
        ) : <div className="max-sm:hidden" />}

        {PARTES.filter((pt) => pt.aplica !== 'SECUNDARIO' || r.secundarioSku).map((pt) => (
          <fieldset key={pt.aplica} className="flex flex-col gap-2 rounded-md border p-3 sm:col-span-2">
            <legend className="px-1 text-sm font-medium">{pt.titulo}</legend>
            <p className="text-xs text-muted-foreground">{pt.dica}</p>
            {r.acessorios.map((a, i) => a.aplica !== pt.aplica ? null : (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_18rem_5rem_auto] sm:items-end">
                <SeletorProduto id={`m-acess-${i}`} rotulo="Produto" semRotulo titulo="Acessórios" valor={a.sku} vazio="Escolha o produto…" abrirAoMontar={novaLinha.current === i}
                  onEscolher={(v) => mudarAcessorio(i, { sku: v, regra: regraSugerida(produtos.find((p) => p.sku === v), pt.aplica) })}
                  opcoes={opcoes(grupo.acessorios)} />
                <select aria-label="Como calcula" value={a.regra} onChange={(e) => mudarAcessorio(i, { regra: e.target.value })} className={classeSelect}>
                  {Object.entries(REGRAS_ACESSORIO)
                    .filter(([k]) => k !== 'ENTRETELA' || (pt.aplica === 'PRIMARIO' && r.confeccao === 'WAVE') || a.regra === k)
                    .filter(([k]) => k !== 'ML_TECIDO' || pt.aplica !== 'CORTINA' || a.regra === k)
                    .map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                </select>
                {a.regra === 'FIXA'
                  ? <Input aria-label="Quantidade" inputMode="decimal" value={a.quantidade ?? '1'} onChange={(e) => mudarAcessorio(i, { quantidade: e.target.value })} />
                  : <span className="max-sm:hidden" />}
                <Button type="button" variant="ghost" size="sm" onClick={() => set({ acessorios: r.acessorios.filter((_, n) => n !== i) })}>Tirar</Button>
              </div>
            ))}
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => { novaLinha.current = r.acessorios.length; set({ acessorios: [...r.acessorios, { sku: '', aplica: pt.aplica, regra: 'FIXA' }] }); }}>+ Acessório</Button>
            </div>
          </fieldset>
        ))}

        {sel('m-mdo', 'Mão de obra da confecção (cortina inteira)', r.maoObraSku, (v) => set({ maoObraSku: v }), grupo.maoObra, 'Sem mão de obra', true)}
        <p className="-mt-2 text-xs text-muted-foreground sm:col-span-2">
          Cobra o valor do serviço x a largura do trilho e cobre a cortina toda ({r.secundarioSku ? 'primário + secundário' : 'só 1 tecido'}).
          Cortina de 1 tecido usa outro modelo, com o serviço de 1 tecido.
        </p>
        {sel('m-inst', 'Instalação (opcional)', r.instalacaoSku, (v) => set({ instalacaoSku: v }), grupo.instalacao, 'Pelo tipo: prega/franzida ou wave com cordão')}
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={r.ativo} onChange={(e) => set({ ativo: e.target.checked })} /> Ativo (aparece para o vendedor no orçamento)
        </label>

        {previa && (
          <div className="rounded-md border bg-muted/30 p-3 text-sm sm:col-span-2">
            <p className="mb-2 font-medium">Exemplo: janela de 2,50 m x 2,60 m, 2 folhas</p>
            <ul className="space-y-1">
              {previa.linhas.map((l, n) => (
                <li key={n} className="flex flex-wrap justify-between gap-x-3">
                  <span>{l.descricao}</span><span className="tabular-nums text-muted-foreground">{l.qtd}</span>
                </li>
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
