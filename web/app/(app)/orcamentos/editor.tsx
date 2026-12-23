'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ALERTA_VAO_INTEIRO, controlesDaCasa as controlesCasaMotor, distribuirControlesCasa, ehItemMotorizado, opcoesDeControle, opcoesParcelas, type Ajuste, type Catalogo, type RegraCartao } from '@sistema/motor-calculo/navegador';
import { Button } from '@/components/ui/button';
import { classeBotaoPdf, classeBotaoWhatsapp, IconePdf, IconeWhatsapp } from '@/components/icones-acao';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { classeSelect, classeTextarea, Mensagens } from '@/components/cadastro/campos';
import { AvisoEstoque } from '@/components/aviso-estoque';
import { IconeModelo, tipoPersianaPeloNome, type TipoIcone } from '@/components/icone-modelo';
import { Plus, Wrench } from 'lucide-react';
import {
  abrirOrcamento, calcularLocal, carregarCatalogo, type CatalogoCarregado, descartarNovo, carregarModelosCortina, carregarModelosPersiana, carregarRegraCartao, chamar, ErroApi, excluirOrcamento, gravarOrcamento,
  type Exclusao, type Item, type ModeloCortina, type ModeloPersiana, type Orcamento, type ProdutoCatalogo,
} from '@/lib/orcamentos-offline';
import { AvisoVaoInteiro, FormItem } from './form-item';
import { TabelaComponentes } from './componentes';
import { MedidasDaObra } from './medidas-obra';
import { CamposSinal, corpoSinal, sinalInicial, type EstadoSinal } from '../pedidos/campos-sinal';
import { hojeISO } from '../pedidos/formato';
import { corSemaforo, FORMAS, metros, moeda, nomeSemaforo, pct, STATUS } from './formato';

type Props = { id: string; admin: boolean; verCusto: boolean; podeEnviar?: boolean; podeWhatsapp?: boolean; podePdf?: boolean; podeLiberar?: boolean; podeCriarModelo?: boolean; podeSinal?: boolean; recado?: string | null; onVoltar: (mensagem?: string) => void; onTrocarId: (id: string, mensagem?: string) => void };
type Evento = { id: string; versao: number; acao: string; descricao: string; offline: boolean; criadoEm: string; usuario: string | null };
type Versao = { id: string; versao: number; status: string; total: string; enviadoEm: string | null };

export function EditorOrcamento({ id, admin, verCusto, podeEnviar = true, podeWhatsapp = true, podePdf = true, podeLiberar = admin, podeCriarModelo = admin, podeSinal = admin, recado, onVoltar, onTrocarId }: Props) {
  const [doc, setDoc] = useState<Orcamento | null>(null);
  const [transicoes, setTransicoes] = useState<string[]>([]);
  /** Orçamento novo que ainda não foi gravado: voltar sem salvar nada não cria orçamento (Gabriel, 01/12/2026). */
  const [naoGravado, setNaoGravado] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [cats, setCats] = useState<CatalogoCarregado | null>(null);
  const [modelos, setModelos] = useState<ModeloCortina[]>([]);
  const [modelosPersiana, setModelosPersiana] = useState<ModeloPersiana[]>([]);
  const [form, setForm] = useState<string | null>(null); // id do item em edição ou 'novo'
  const [ambienteNovo, setAmbienteNovo] = useState<string | undefined>();
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(recado ?? null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [detalhar, setDetalhar] = useState(false);
  /** Sem internet: o PDF sai do próprio aparelho (lib/pdf-offline). */
  const [online, setOnline] = useState(true);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  useEffect(() => {
    const atualizar = () => setOnline(navigator.onLine);
    atualizar();
    window.addEventListener('online', atualizar); window.addEventListener('offline', atualizar);
    return () => { window.removeEventListener('online', atualizar); window.removeEventListener('offline', atualizar); };
  }, []);
  const [historico, setHistorico] = useState<{ eventos: Evento[]; versoes: Versao[] } | null>(null);
  const [motivoPerda, setMotivoPerda] = useState('');
  const [podeAprovar, setPodeAprovar] = useState(false);
  const [exclusao, setExclusao] = useState<Exclusao | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [aprovacao, setAprovacao] = useState<{ medidasConferidas: boolean; formaPagamento: string; parcelas: number; sinal: EstadoSinal | null } | null>(null);
  /** Pedido criado quando o sinal não pôde ser registrado junto: o botão leva direto a ele. */
  const [pedidoCriado, setPedidoCriado] = useState<string | null>(null);
  const [regraBase, setRegraBase] = useState<RegraCartao | null>(null);
  /** Forma, parcelas e acréscimo enquanto o vendedor mexe no formulário (antes de salvar). */
  const [pg, setPg] = useState({ forma: '', parcelas: 1, acrescimo: '0' });

  async function verPdfNoAparelho() {
    if (!doc) return;
    setErro(null); setGerandoPdf(true);
    try {
      const { gerarPdfLocal } = await import('@/lib/pdf-offline');
      const { blob, nome } = await gerarPdfLocal(doc, detalhar);
      const url = URL.createObjectURL(blob);
      if (!window.open(url, '_blank')) { const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); }
      setOk('PDF provisório gerado neste aparelho (layout padrão, sem link de pagamento). Com internet, "Ver PDF" traz o PDF oficial.');
    } catch (e) { setErro(`Não foi possível gerar o PDF neste aparelho: ${(e as Error).message}`); }
    finally { setGerandoPdf(false); }
  }

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const [r, cat] = await Promise.all([abrirOrcamento(id), carregarCatalogo().catch(() => null)]);
      if (cat) setCats(cat);
      carregarModelosCortina().then(setModelos).catch(() => {});
      carregarModelosPersiana().then(setModelosPersiana).catch(() => {});
      carregarRegraCartao().then(setRegraBase).catch(() => {});
      if (r) { setDoc(r.orcamento); setTransicoes(r.transicoes); setNaoGravado(Boolean(r.naoGravado)); setPodeAprovar(Boolean(r.podeAprovar)); setExclusao(r.exclusao ?? null); }
      setHistorico(null);
    } catch (e) { setErro((e as Error).message); }
    setCarregando(false);
  }, [id]);
  useEffect(() => { carregar(); }, [carregar]);
  /** Modelo pronto salvo pelo passo a passo: a lista do próximo item já mostra o modelo novo. */
  function recarregarModelos() {
    carregarModelosCortina().then(setModelos).catch(() => {});
    carregarModelosPersiana().then(setModelosPersiana).catch(() => {});
  }
  useEffect(() => {
    if (doc) setPg({ forma: doc.condicoes.formaPagamento ?? '', parcelas: doc.condicoes.parcelas || 1, acrescimo: doc.condicoes.acrescimo });
  }, [doc]);

  // Tabela comercial (Gabriel, 04/12/2026): orçamento de antes de 04/12 segue com os preços e o parcelamento antigos.
  const tabelaAntiga = doc?.tabelaComercial === 1;
  const produtos = useMemo(() => (cats ? (tabelaAntiga ? cats.produtosAntigos : cats.produtos) : []), [cats, tabelaAntiga]);
  const catalogo: Catalogo | null = cats ? (tabelaAntiga ? cats.catalogoAntigo : cats.catalogo) : null;
  const regraCartao = useMemo<RegraCartao | null>(() => (regraBase && tabelaAntiga ? { ...regraBase, semJuros: regraBase.semJurosAntiga ?? 3 } : regraBase), [regraBase, tabelaAntiga]);

  const ambientes = useMemo(() => [...new Set(doc?.itens.map((i) => i.ambiente) ?? [])], [doc]);
  const grupos = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const i of doc?.itens ?? []) m.set(i.ambiente, [...(m.get(i.ambiente) ?? []), i]);
    return [...m.entries()];
  }, [doc]);

  /** Aplica a mudança: calcula no aparelho na hora e grava (servidor recalcula o oficial). */
  async function aplicar(novo: Orcamento, opcoes: { atualizarPrecos?: boolean; mensagem?: string } = {}) {
    setErro(null); setOk(null); setAvisos([]);
    let previa = novo;
    if (catalogo) {
      try { previa = calcularLocal(novo, catalogo, verCusto); } catch (e) { setErro((e as Error).message); return false; }
    }
    setDoc(previa);
    setSalvando(true);
    try {
      const r = await gravarOrcamento(previa, opcoes);
      setNaoGravado(false);
      setDoc(r.orcamento);
      setAvisos(r.avisos);
      // Gabriel (14/12/2026): rascunho v1 que voltou a 0 itens (incluiu e removeu) não fica na lista: é descartado.
      if (!r.offline && r.orcamento.itens.length === 0 && r.orcamento.status === 'RASCUNHO' && (r.orcamento.versao ?? 1) === 1 && !r.orcamento.aditivo && !r.orcamento.pedidoId) {
        try {
          await excluirOrcamento(r.orcamento);
          onVoltar('Orçamento ficou sem itens e não foi guardado.');
          return true;
        } catch { /* não deu para descartar agora: segue salvo normalmente */ }
      }
      if (!r.offline) setOk(opcoes.mensagem ?? 'Salvo.');
      if (r.novaVersao && r.orcamento.id !== id) { onTrocarId(r.orcamento.id, `Salvo como v${r.orcamento.versao}. ${r.avisos.join(' ')}`); return true; }
      if (!r.offline) {
        const t = await chamar<{ transicoes: string[] }>(`/api/orcamentos/${r.orcamento.id}`).catch(() => null);
        if (t) setTransicoes(t.transicoes);
      }
      setHistorico(null);
      return true;
    } catch (e) {
      setErro((e as Error).message);
      await carregar();
      return false;
    } finally { setSalvando(false); }
  }

  async function acao(caminho: string, corpo: unknown, mensagem: string) {
    setErro(null); setOk(null); setAvisos([]);
    setSalvando(true);
    try {
      const r = await chamar<{ orcamento: Orcamento }>(caminho, 'POST', corpo);
      if (r.orcamento.id !== id) { onTrocarId(r.orcamento.id, mensagem); return r; }
      await carregar();
      setOk(mensagem);
      return r;
    } catch (e) {
      const dados = e instanceof ErroApi ? e.dados : {};
      setErro(e instanceof ErroApi ? e.message : 'Sem internet: esta ação precisa de conexão.');
      if (dados.exigeLiberacao) await carregar();
      return null;
    } finally { setSalvando(false); }
  }

  /**
   * WhatsApp (Gabriel, 01/12/2026, item 03): vai SÓ o PDF, sem nenhuma mensagem de texto junto.
   * - Celular: abre o "compartilhar" do aparelho só com o arquivo; o vendedor toca no WhatsApp e no cliente.
   * - Computador (não anexa arquivo por link): baixa o PDF e abre a conversa do cliente no WhatsApp, sem
   *   texto; o vendedor arrasta o PDF para a conversa. O link wa.me não consegue anexar arquivo.
   */
  const [envio, setEnvio] = useState<{ arquivo: File; whatsapp: string | null } | null>(null);
  async function compartilhar(x: { arquivo: File; whatsapp: string | null }) {
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [x.arquivo] })) {
      try {
        await nav.share({ files: [x.arquivo] });
        setEnvio(null);
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') { setEnvio(null); return; }
        // Navegador exige um toque novo depois de baixar o PDF: mostra o botão "Enviar agora".
        if ((e as Error).name === 'NotAllowedError') { setEnvio(x); return; }
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(x.arquivo);
    a.download = x.arquivo.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    if (x.whatsapp) window.open(x.whatsapp.replace(/\?text=.*$/, ''), '_blank', 'noopener');
    setOk('PDF baixado. Na conversa do cliente que abriu no WhatsApp, anexe só o PDF (arraste o arquivo baixado).');
    setEnvio(null);
  }
  async function whatsapp() {
    setErro(null); setOk(null);
    try {
      const r = await chamar<{ whatsapp: string | null; arquivo: string; arquivoCompartilhar?: string; pdf: string }>(`/api/orcamentos/${id}/mensagem-whatsapp`, 'POST', {});
      const resp = await fetch(`${r.pdf}${detalhar ? '?detalhar=1' : ''}`, { credentials: 'same-origin' });
      if (!resp.ok) throw new ErroApi((await resp.json().catch(() => ({}))).erro ?? 'Não foi possível gerar o PDF.', resp.status, {});
      const blob = await resp.blob();
      const arquivo = new File([blob], r.arquivo, { type: 'application/pdf' });
      // Celular: o compartilhar usa o nome sem acento (o WhatsApp do Android estraga "versão"); no PC baixa com acento.
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      const paraCompartilhar = new File([blob], r.arquivoCompartilhar ?? r.arquivo, { type: 'application/pdf' });
      if (typeof nav.share === 'function' && nav.canShare?.({ files: [paraCompartilhar] })) await compartilhar({ arquivo: paraCompartilhar, whatsapp: r.whatsapp });
      else await compartilhar({ arquivo, whatsapp: r.whatsapp });
    } catch (e) { setErro(e instanceof ErroApi ? e.message : 'Sem internet: o envio precisa de conexão.'); }
  }

  /** Cliente aprovou: o orçamento vira pedido (precisa de internet). */
  async function aprovar() {
    if (!aprovacao) return;
    setErro(null); setOk(null); setSalvando(true);
    try {
      const r = await chamar<{ pedido: { id: string } }>(`/api/orcamentos/${id}/aprovar`, 'POST', {
        medidasConferidas: aprovacao.medidasConferidas, formaPagamento: aprovacao.formaPagamento || null,
        parcelas: aprovacao.formaPagamento === 'CREDITO_PARCELADO' ? aprovacao.parcelas : 1,
      });
      // Sinal recebido junto: registra e libera as compras na mesma ação (mesma rota e regras do pedido).
      if (aprovacao.sinal && aprovacao.medidasConferidas) {
        try { await chamar(`/api/pedidos/${r.pedido.id}/liberar-compras`, 'POST', corpoSinal(aprovacao.sinal)); }
        catch (e) {
          setPedidoCriado(r.pedido.id); setAprovacao(null);
          setErro(`O pedido foi criado, mas o sinal não foi registrado: ${e instanceof ErroApi ? e.message : 'sem internet'}. Abra o pedido para confirmar o sinal.`);
          setSalvando(false);
          return;
        }
      }
      window.location.href = `/pedidos?p=${r.pedido.id}`;
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Sem internet: a aprovação precisa de conexão.');
      setSalvando(false);
    }
  }

  async function abrirHistorico() {
    try {
      const [ev, ve] = await Promise.all([
        chamar<{ eventos: Evento[] }>(`/api/orcamentos/${id}/auditoria`),
        chamar<{ versoes: Versao[] }>(`/api/orcamentos/${id}/versoes`),
      ]);
      setHistorico({ eventos: ev.eventos, versoes: ve.versoes });
    } catch { setErro('O histórico só abre com internet.'); }
  }

  /** Voltar: orçamento novo sem nada salvo é descartado (não entra na lista). */
  function voltar() {
    if (naoGravado) { descartarNovo(id); onVoltar('Nada foi digitado: o orçamento não foi criado.'); return; }
    onVoltar();
  }

  if (carregando && !doc) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  if (!doc) return <div className="space-y-3"><Mensagens erro={erro ?? 'Orçamento não encontrado.'} /><Button variant="outline" onClick={() => onVoltar()}>Voltar</Button></div>;

  const editavel = doc.editavel && !salvando;
  const t = doc.totais;
  const verCustoDoc = doc.podeVerCustos ?? verCusto;
  const lib = doc.liberacao;
  const ultimaVersao = !doc.versaoMaisNovaId || doc.versaoMaisNovaId === doc.id;
  /** Controle é pela casa toda (Gabriel, 27/11/2026): se já há um no orçamento, a nova persiana vem sem. */
  const temControleNoOrcamento = (ignorar?: string) => doc.itens.some((i) => i.id !== ignorar && ehMotorizado(i)
    && ((i.entrada as { qtdControles?: number }).qtdControles ?? 1) > 0);

  function salvarItem(item: Item) {
    const existe = doc!.itens.some((i) => i.id === item.id);
    const itens = existe ? doc!.itens.map((i) => (i.id === item.id ? item : i)) : [...doc!.itens, item];
    aplicar({ ...doc!, itens }, { mensagem: existe ? 'Item atualizado.' : 'Item incluído.' }).then((foi) => { if (foi) setForm(null); });
  }
  /** Peça motorizada e controles da casa toda: regra única do motor (a mesma da integração com o WhatsApp). */
  function ehMotorizado(i: Item) { return ehItemMotorizado(i); }
  function controlesDaCasa(itens: Item[]) {
    const info = controlesCasaMotor(itens, opcoesDeControle(produtos));
    if (!info) return null;
    const nome = (sku: string) => produtos.find((p) => p.sku === sku)?.nome ?? sku;
    return { ...info, nome };
  }
  /** Põe os controles sugeridos nas primeiras peças motorizadas do orçamento; as outras ficam sem. */
  function aplicarSugestaoControles() {
    if (!controlesDaCasa(doc!.itens)) return;
    const itens = distribuirControlesCasa(doc!.itens, opcoesDeControle(produtos));
    aplicar({ ...doc!, itens }, { mensagem: 'Controles remotos ajustados.' });
  }

  function removerItem(item: Item) {
    aplicar({ ...doc!, itens: doc!.itens.filter((i) => i.id !== item.id) }, { mensagem: 'Item removido.' });
  }
  function ajustar(item: Item, ajustes: Ajuste[]) {
    aplicar({ ...doc!, itens: doc!.itens.map((i) => (i.id === item.id ? { ...i, ajustes } : i)) }, { mensagem: 'Componente ajustado.' });
  }
  function mudouCondicao(e: React.FormEvent<HTMLFormElement>) {
    const el = e.target as HTMLInputElement;
    if (el.name === 'formaPagamento') setPg((x) => ({ ...x, forma: el.value, parcelas: el.value === 'CREDITO_PARCELADO' ? Math.max(2, x.parcelas) : 1 }));
    else if (el.name === 'acrescimo') setPg((x) => ({ ...x, acrescimo: el.value }));
  }
  function salvarCondicoes(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => String(f.get(k) ?? '').trim();
    const n = (k: string) => (s(k) === '' ? null : Number(s(k)));
    aplicar({
      ...doc!,
      titulo: s('titulo') || null,
      condicoes: {
        descontoTipo: s('descontoTipo') as 'PERCENTUAL' | 'VALOR', descontoValor: s('descontoValor').replace(',', '.') || '0',
        acrescimo: s('acrescimo').replace(',', '.') || '0', formaPagamento: s('formaPagamento') || null, parcelas: n('parcelas') ?? 1,
        validadeAte: s('validadeAte') || null, prazoEntregaDias: n('prazoEntregaDias'), garantiaTexto: s('garantiaTexto') || null,
        condicoesPagamentoTexto: s('condicoesPagamentoTexto') || null, observacoesCliente: s('observacoesCliente') || null,
        observacoesInternas: s('observacoesInternas') || null, medidasConferidas: f.get('medidasConferidas') === 'on', oferecerLink: f.get('oferecerLink') === 'on', mostrarMedidasPdf: f.get('mostrarMedidasPdf') === 'on',
      },
    }, { mensagem: 'Condições salvas.' });
  }

  return (
    <div className="space-y-4">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 min-h-10" onClick={voltar}>← Orçamentos</Button>
        <p className="eyebrow mt-1">Orçamento{doc.versao ? ` · versão ${doc.versao}` : ''}</p>
        <h1 className="codigo-grande">{doc.codigo ?? 'Novo orçamento'}</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <p className="text-sm text-muted-foreground">
            {doc.clienteNome}{doc.titulo ? ` · ${doc.titulo}` : ''}{doc.vendedorNome ? ` · vendedor ${doc.vendedorNome}` : ''}
          </p>
          <Badge>{STATUS[doc.status] ?? doc.status}</Badge>
          {doc.pendente && <Badge className="border-amber-500/50 text-amber-700 dark:text-amber-400">Guardado no aparelho</Badge>}
          {doc.provisorio && !doc.pendente && salvando && <Badge className="text-muted-foreground">Salvando…</Badge>}
          {doc.congeladoEm && <Badge className="text-muted-foreground">Congelado</Badge>}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4 lg:col-start-1">
      <Mensagens erro={erro ?? doc.erroSync} ok={ok} avisos={avisos} />
      {pedidoCriado && <Button asChild><a href={`/pedidos?p=${pedidoCriado}`}>Abrir o pedido e confirmar o sinal</a></Button>}
      {!naoGravado && !doc.provisorio && <AvisoEstoque url={`/api/orcamentos/${doc.id}/estoque`} chave={doc.atualizadoEm} />}
      {naoGravado && (
        <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          Orçamento novo, ainda não salvo. Ele só entra na lista de orçamentos quando você incluir o primeiro item.
          Se voltar sem incluir nada, nada fica gravado.
        </p>
      )}
      {!ultimaVersao && (
        <p className="rounded-md border px-3 py-2 text-sm">
          Esta é uma versão antiga.{' '}
          <button type="button" className="underline" onClick={() => onTrocarId(doc.versaoMaisNovaId!)}>Abrir a v{doc.versaoMaisNova}</button>
        </p>
      )}
      {doc.aditivo && doc.pedidoId && (
        <p className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
          Este rascunho é o <strong>aditivo do pedido {doc.pedidoNumero}</strong>. Ajuste medidas e itens aqui; depois confirme (ou descarte) no{' '}
          <a className="underline" href={`/pedidos?p=${doc.pedidoId}`}>pedido</a>.
        </p>
      )}
      {doc.status === 'APROVADO' && doc.pedidoId && (
        <p className="rounded-md border border-emerald-500/50 bg-emerald-500/10 px-3 py-2 text-sm">
          Aprovado pelo cliente: virou o <a className="font-medium underline" href={`/pedidos?p=${doc.pedidoId}`}>pedido {doc.pedidoNumero}</a>.
          Mudanças agora são feitas por aditivo, no pedido.
        </p>
      )}
      {!doc.editavel && ultimaVersao && doc.status !== 'PERDIDO' && doc.status !== 'APROVADO' && (
        <p className="rounded-md border px-3 py-2 text-sm text-muted-foreground">
          Versão enviada ao cliente: os valores estão congelados. Para mudar (ex.: depois da medição), crie uma nova versão.
        </p>
      )}
      {ultimaVersao && ['ENVIADO', 'AGUARDANDO_MEDICAO', 'EM_NEGOCIACAO', 'RASCUNHO'].includes(doc.status) && !doc.aditivo && !doc.condicoes.medidasConferidas && doc.codigo && (
        <p className="text-sm">
          <a className="inline-flex min-h-10 items-center underline" href={`/agenda?novo=1&cliente=${doc.clienteId}&nome=${encodeURIComponent(doc.clienteNome)}&orcamento=${doc.id}`}>Marcar a visita de medição</a>
          <span className="text-muted-foreground"> · as medidas e fotos tiradas na obra aparecem aqui para usar nos itens.</span>
        </p>
      )}

      <MedidasDaObra doc={doc} editavel={editavel} onAplicar={(itens, mensagem) => aplicar({ ...doc, itens }, { mensagem })} />

      {/* Itens por ambiente */}
      <Card className="border-0 bg-transparent shadow-none">
        <CardHeader className="px-0 pt-0"><p className="eyebrow">Ambientes e itens</p></CardHeader>
        <CardContent className="space-y-4 px-0">
          {doc.itens.length === 0 && <p className="text-sm text-muted-foreground">Nenhum item ainda. Inclua o primeiro vão.</p>}
          {(() => {
            const c = controlesDaCasa(doc.itens);
            if (!c) return null;
            const txt = (l: { sku: string; quantidade: number }[]) => (l.length ? l.map((x) => `${x.quantidade}x ${c.nome(x.sku)}`).join(' + ') : 'nenhum');
            return (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-xs">
                <span>Casa toda: {c.pecas} peça(s) motorizada(s) · controles: {txt(c.atual)}</span>
                {!c.igual && c.sugestao.length > 0 && (
                  <>
                    <span className="text-muted-foreground">Sugestão: {txt(c.sugestao)}</span>
                    {editavel && <Button size="sm" variant="outline" onClick={() => aplicarSugestaoControles()}>Usar sugestão</Button>}
                  </>
                )}
              </div>
            );
          })()}
          {grupos.map(([amb, itens]) => (
            <div key={amb} className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{amb}</h3>
                {editavel && <Button size="sm" variant="ghost" className="min-h-10" onClick={() => { setAmbienteNovo(amb); setForm('novo'); }}>+ item em {amb}</Button>}
              </div>
              {itens.map((i) => (
                <div key={i.id} className="cartao-item p-4">
                  {form === i.id ? (
                    <FormItem produtos={produtos} catalogo={catalogo} modelos={modelos} modelosPersiana={modelosPersiana} ambientes={ambientes} inicial={i} temControleNoOrcamento={temControleNoOrcamento}
                      onSalvar={salvarItem} onCancelar={() => setForm(null)}
              podeSalvarModelo={podeCriarModelo} onModeloSalvo={recarregarModelos} />
                  ) : (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="ico-tile" aria-hidden>
                            {i.tipo === 'SERVICO' ? <Wrench className="size-5" /> : <IconeModelo tipo={iconeDoItem(i)} className="size-9" />}
                          </span>
                          <div className="min-w-0">
                            <p className="font-semibold">{i.descricaoComercial || 'Item'}</p>
                            <p className="text-xs text-muted-foreground">
                              {i.tipo === 'SERVICO' ? 'Só serviço' : <>Produção {metros(i.larguraProducao)} x {metros(i.alturaProducao)}</>}
                              {i.ajustes.length > 0 && ` · ${i.ajustes.length} ajuste(s) manual(is)`}
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="font-semibold tabular-nums">{moeda(i.vendaTotal)}</p>
                          {i.descontoRateado && Number(i.descontoRateado) > 0 && <p className="text-xs text-muted-foreground">líquido {moeda(i.vendaLiquida)}</p>}
                          {verCustoDoc && i.custoTotal && <p className="text-xs text-muted-foreground">custo {moeda(i.custoTotal)}</p>}
                        </div>
                      </div>
                      {i.alertas?.some((a) => a.codigo === ALERTA_VAO_INTEIRO) && (
                        <div className="mt-2"><AvisoVaoInteiro texto={i.alertas.find((a) => a.codigo === ALERTA_VAO_INTEIRO)!.mensagem} /></div>
                      )}
                      {(i.alertas?.filter((a) => a.codigo !== ALERTA_VAO_INTEIRO).length ?? 0) > 0 && (
                        <div role="alert" className="mt-2 space-y-1">
                          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">⚠ Atenção (só para você, não vai para a proposta)</p>
                          {i.alertas!.filter((a) => a.codigo !== ALERTA_VAO_INTEIRO).map((a) => (
                            <p key={a.codigo + a.mensagem} className={`rounded border px-2 py-1 text-sm ${a.severidade === 'CRITICO' ? 'border-red-500/60 bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-300' : 'border-amber-500/60 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200'}`}>{a.mensagem}</p>
                          ))}
                        </div>
                      )}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" className="min-h-10" onClick={() => setAbertos((s) => { const n = new Set(s); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); return n; })}>
                          {abertos.has(i.id) ? 'Ocultar componentes' : `Componentes (${i.componentes?.length ?? 0})`}
                        </Button>
                        {editavel && <Button size="sm" variant="outline" className="min-h-10" onClick={() => setForm(i.id)}>Editar</Button>}
                        {editavel && <Button size="sm" variant="ghost" className="min-h-10 text-destructive" onClick={() => removerItem(i)}>Remover</Button>}
                      </div>
                      {abertos.has(i.id) && (
                        <div className="mt-3">
                          <TabelaComponentes item={i} produtos={produtos} editavel={editavel} verCusto={verCustoDoc} onAjustes={(a) => ajustar(i, a)} />
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          ))}
          {form === 'novo' ? (
            <FormItem produtos={produtos} catalogo={catalogo} modelos={modelos} modelosPersiana={modelosPersiana} ambientes={ambientes} ambienteSugerido={ambienteNovo} temControleNoOrcamento={temControleNoOrcamento}
              onSalvar={salvarItem} onCancelar={() => setForm(null)}
              podeSalvarModelo={podeCriarModelo} onModeloSalvo={recarregarModelos} />
          ) : editavel && (
            <Button variant="outline" className="h-12 w-full rounded-2xl border-dashed bg-transparent text-muted-foreground hover:text-foreground" onClick={() => { setAmbienteNovo(undefined); setForm('novo'); }}><Plus aria-hidden className="size-4" />Incluir item (novo ambiente ou vão)</Button>
          )}
          {produtos.length === 0 && <p className="text-xs text-muted-foreground">Catálogo não carregado: abra o app com internet uma vez para usar na obra.</p>}
        </CardContent>
      </Card>

      </div>
      <aside id="resumo-orcamento" className="scroll-mt-4 space-y-4 lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
      {/* Totais e semáforo */}
      <Card>
        <CardHeader className="pb-2"><p className="eyebrow">Total</p></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {/* Gabriel, 01/12/2026: o total em destaque é sempre o à vista no PIX, com o desconto automático
              (o máximo com margem saudável). Débito e crédito até 4x: valor cheio. */}
          <Linha rotulo="Subtotal" valor={moeda(t?.subtotal)} />
          {t && Number(t.descontoPix ?? t.descontoValor) > 0 && (
            <Linha rotulo={`Desconto à vista no PIX (${pct(Number(t.subtotal) > 0 ? (Number(t.descontoPix ?? t.descontoValor) / Number(t.subtotal) * 100).toFixed(2) : '0')})`}
              valor={`- ${moeda(t.descontoPix ?? t.descontoValor)}`} />
          )}
          {t && Number(t.acrescimo) > 0 && <Linha rotulo="Acréscimo" valor={moeda(t.acrescimo)} />}
          <Linha rotulo="Total à vista no PIX" valor={moeda(t?.totalPix ?? t?.total)} forte destaque />
          {t?.valorCheio && Number(t.descontoPix ?? 0) > 0 && (
            <Linha rotulo={`Débito e crédito até ${regraCartao?.semJuros ?? (tabelaAntiga ? 3 : 4)}x`} valor={moeda(t.valorCheio)} />
          )}
          {verCustoDoc && t?.custoTotal && (
            <div className="mt-2 space-y-1 border-t pt-2 text-muted-foreground">
              <Linha rotulo="Custo previsto" valor={moeda(t.custoTotal)} />
              {t.taxaPagamento && Number(t.taxaPagamento) > 0 && <Linha rotulo={`Taxa de pagamento (${pct(t.taxaPagamentoPct)})`} valor={moeda(t.taxaPagamento)} />}
              {t.comissao && Number(t.comissao) > 0 && <Linha rotulo={`Comissão (${pct(t.comissaoPct)})`} valor={moeda(t.comissao)} />}
              {t.lucroLiquido && <Linha rotulo="Lucro líquido previsto" valor={moeda(t.lucroLiquido)} />}
              <Linha rotulo="Margem líquida" valor={pct(t.margemLiquidaPct)} />
            </div>
          )}
          {/* Sem itens não há margem para mostrar (Gabriel, 28/11/2026). */}
          {doc.itens.length > 0 && <div className="pt-2">
            <Badge className={corSemaforo(t?.semaforo)}>{doc.provisorio && !verCustoDoc ? 'Margem conferida ao sincronizar' : nomeSemaforo(t?.semaforo)}</Badge>
            {doc.provisorio && <span className="ml-2 text-xs text-muted-foreground">Cálculo do aparelho (provisório)</span>}
          </div>}
          {lib?.pendente && doc.itens.length > 0 && (
            <Liberacao motivos={lib.motivos} admin={podeLiberar} salvando={salvando}
              onLiberar={(corpo) => acao(`/api/orcamentos/${id}/liberar`, corpo, 'Liberado pelo administrador.')} />
          )}
          {lib?.liberado && <p className="text-xs text-muted-foreground">Liberado por {lib.liberadoPorNome}.</p>}
        </CardContent>
      </Card>

      {doc.teto && doc.itens.length > 0 && <TetoNegociacao teto={doc.teto} desatualizado={!!doc.provisorio} />}

      {/* Ações */}
      <Card>
        <CardHeader><CardTitle>Proposta e andamento</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={detalhar} onChange={(e) => setDetalhar(e.target.checked)} /> Detalhar componentes no PDF
          </label>
          <div className="flex flex-wrap gap-2">
            {podePdf && doc.codigo && !doc.pendente && online && (
              lib?.pendente
                ? <Button variant="outline" className={classeBotaoPdf} disabled><IconePdf />PDF (precisa liberar)</Button>
                : <Button asChild variant="outline" className={classeBotaoPdf}><a href={`/api/orcamentos/${doc.id}/proposta.pdf${detalhar ? '?detalhar=1' : ''}`} target="_blank" rel="noopener"><IconePdf />Ver PDF</a></Button>
            )}
            {podePdf && doc.itens.length > 0 && (!online || doc.pendente || !doc.codigo) && (
              <Button variant="outline" className={classeBotaoPdf} disabled={gerandoPdf} onClick={verPdfNoAparelho}><IconePdf />{gerandoPdf ? 'Gerando…' : 'Ver PDF (neste aparelho)'}</Button>
            )}
            {podeEnviar && transicoes.includes('ENVIADO') && (
              <Button disabled={salvando || doc.itens.length === 0} onClick={() => acao(`/api/orcamentos/${id}/status`, { status: 'ENVIADO' }, 'Proposta enviada: esta versão ficou congelada.')}>
                Enviar proposta (congela a versão)
              </Button>
            )}
            {podeWhatsapp && doc.status !== 'RASCUNHO' && doc.status !== 'PERDIDO' && ultimaVersao && <Button variant="outline" className={classeBotaoWhatsapp} onClick={whatsapp}><IconeWhatsapp />Mandar no WhatsApp</Button>}
            {envio && <Button onClick={() => compartilhar(envio)}>Enviar agora (só o PDF)</Button>}
            {transicoes.includes('AGUARDANDO_MEDICAO') && <Button variant="outline" onClick={() => acao(`/api/orcamentos/${id}/status`, { status: 'AGUARDANDO_MEDICAO' }, 'Aguardando medição.')}>Aguardando medição</Button>}
            {transicoes.includes('EM_NEGOCIACAO') && <Button variant="outline" onClick={() => acao(`/api/orcamentos/${id}/status`, { status: 'EM_NEGOCIACAO' }, 'Em negociação.')}>Em negociação</Button>}
            {!doc.editavel && ultimaVersao && ['ENVIADO', 'AGUARDANDO_MEDICAO', 'EM_NEGOCIACAO', 'EXPIRADO'].includes(doc.status) && (
              <>
                <Button variant="outline" onClick={() => acao(`/api/orcamentos/${id}/nova-versao`, {}, 'Nova versão criada (mesmos preços).')}>Nova versão</Button>
                <Button variant="ghost" onClick={() => acao(`/api/orcamentos/${id}/nova-versao`, { atualizarPrecos: true }, 'Nova versão com os preços de hoje.')}>Nova versão com preços de hoje</Button>
              </>
            )}
            {doc.editavel && doc.codigo && doc.itens.length > 0 && (
              <Button variant="ghost" onClick={() => aplicar(doc, { atualizarPrecos: true, mensagem: 'Preços atualizados pelo catálogo.' })}>Atualizar preços pelo catálogo</Button>
            )}
          </div>
          {podeAprovar && ultimaVersao && (
            <div className="space-y-2 border-t pt-3">
              {!aprovacao ? (
                <Button disabled={salvando} onClick={() => setAprovacao({ medidasConferidas: doc.condicoes.medidasConferidas, formaPagamento: doc.condicoes.formaPagamento ?? '', parcelas: Math.max(2, doc.condicoes.parcelas || 2), sinal: null })}>
                  Cliente aprovou: virar pedido
                </Button>
              ) : (
                <div className="space-y-3 rounded-md border p-3 text-sm">
                  <p className="font-medium">Aprovar a v{doc.versao} ({t ? moeda(t.total) : ''}) e criar o pedido</p>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={aprovacao.medidasConferidas}
                      onChange={(e) => setAprovacao({ ...aprovacao, medidasConferidas: e.target.checked })} />
                    <span>As medidas já foram conferidas no local.
                      <span className="block text-xs text-muted-foreground">Sem marcar, o pedido fica em &quot;Conferência de medidas&quot; e as compras só saem depois da medição.</span>
                    </span>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Forma de pagamento combinada</span>
                    <select className={classeSelect} value={aprovacao.formaPagamento} onChange={(e) => setAprovacao({ ...aprovacao, formaPagamento: e.target.value })}>
                      <option value="">A definir</option>
                      {FORMAS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                    </select>
                  </label>
                  <CampoParcelas forma={aprovacao.formaPagamento} parcelas={aprovacao.parcelas} cheio={valorCheio(t?.subtotal, doc.condicoes.acrescimo)}
                    regra={regraCartao} onParcelas={(n) => setAprovacao({ ...aprovacao, parcelas: n })} semNome />
                  {podeSinal && aprovacao.medidasConferidas && (
                    <div className="space-y-2">
                      <label className="flex items-start gap-2">
                        <input type="checkbox" className="mt-1" checked={!!aprovacao.sinal}
                          onChange={(e) => setAprovacao({ ...aprovacao, sinal: e.target.checked ? sinalInicial(t?.total ?? 0, aprovacao.formaPagamento, hojeISO()) : null })} />
                        <span>Já recebi o sinal.
                          <span className="block text-xs text-muted-foreground">Registra o sinal e libera as compras agora, sem passar pela tela do pedido.</span>
                        </span>
                      </label>
                      {aprovacao.sinal && <CamposSinal compacto s={aprovacao.sinal} onChange={(sinal) => setAprovacao({ ...aprovacao, sinal })} />}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={salvando} onClick={aprovar}>{aprovacao.sinal && aprovacao.medidasConferidas ? 'Aprovar e liberar compras' : 'Confirmar aprovação'}</Button>
                    <Button variant="ghost" onClick={() => setAprovacao(null)}>Cancelar</Button>
                  </div>
                </div>
              )}
            </div>
          )}
          {transicoes.includes('PERDIDO') && (
            <div className="flex flex-wrap items-end gap-2 border-t pt-3">
              <Input className="w-64" placeholder="Motivo da perda (ex.: preço, prazo)" value={motivoPerda} onChange={(e) => setMotivoPerda(e.target.value)} />
              <Button variant="ghost" className="text-destructive" disabled={!motivoPerda.trim()}
                onClick={() => acao(`/api/orcamentos/${id}/status`, { status: 'PERDIDO', motivoPerda }, 'Marcado como perdido (arquivado como "Não fechou").')}>Marcar como perdido</Button>
            </div>
          )}
          {doc.status === 'PERDIDO' && doc.motivoPerda && (
            <p className="border-t pt-3 text-sm text-muted-foreground">Não fechou: {doc.motivoPerda}. Fica nos arquivados da lista.</p>
          )}
          {exclusao?.pode && !doc.pendente && (
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <Button variant="ghost" className="text-destructive" disabled={salvando} onClick={() => setExcluindo(true)}>Excluir orçamento</Button>
              {exclusao.explicacao && <span className="text-xs text-muted-foreground">{exclusao.explicacao}</span>}
            </div>
          )}
        </CardContent>
      </Card>

      </aside>
      <div className="space-y-4 lg:col-start-1">
      {/* Condições */}
      <Card>
        <details className="group">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between px-6 py-4 [&::-webkit-details-marker]:hidden">
            <CardTitle>Condições da proposta</CardTitle>
            <span className="text-muted-foreground transition-transform group-open:rotate-180" aria-hidden>⌄</span>
          </summary>
        <CardContent>
          <form onSubmit={salvarCondicoes} onChange={mudouCondicao} className="grid gap-4 sm:grid-cols-2" key={`${doc.id}-${doc.atualizadoEm}`}>
            <fieldset disabled={!editavel} className="contents">
              <Campo nome="titulo" rotulo="Projeto / obra" valor={doc.titulo} largo />
              {!tabelaAntiga ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="descontoValor">Desconto à vista no PIX</Label>
                  <input type="hidden" name="descontoTipo" value="PERCENTUAL" />
                  <Input id="descontoValor" name="descontoValor" inputMode="decimal" placeholder={`${doc.teto?.pix?.padraoPct ?? 5} (padrão)`}
                    defaultValue={Number(doc.condicoes.descontoValor) > 0 ? doc.condicoes.descontoValor.replace('.', ',') : ''} />
                  <span className="text-xs text-muted-foreground">Em %. Vazio = {doc.teto?.pix?.padraoPct ?? 5}% (padrão; só em produtos e confecção, instalação integral). Até {doc.teto?.pix?.tetoPct ?? 7}% (teto) passa direto; acima de {doc.teto?.pix?.tetoPct ?? 7}% precisa da senha do administrador.</span>
                </div>
              ) : (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="descontoTipo">Desconto extra no PIX</Label>
                <div className="flex gap-2">
                  <select id="descontoTipo" name="descontoTipo" defaultValue={doc.condicoes.descontoTipo} className={`${classeSelect} w-24`}>
                    <option value="PERCENTUAL">%</option><option value="VALOR">R$</option>
                  </select>
                  <Input name="descontoValor" inputMode="decimal" defaultValue={doc.condicoes.descontoValor.replace('.', ',')} />
                </div>
                <span className="text-xs text-muted-foreground">O desconto do PIX já entra sozinho (o máximo com margem saudável). Só digite se quiser dar mais.</span>
              </div>
              )}
              <Campo nome="acrescimo" rotulo="Acréscimo (R$)" valor={doc.condicoes.acrescimo.replace('.', ',')} />
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="formaPagamento">Forma de pagamento</Label>
                <select id="formaPagamento" name="formaPagamento" defaultValue={doc.condicoes.formaPagamento ?? ''} className={classeSelect}>
                  <option value="">A combinar</option>
                  {FORMAS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                </select>
              </div>
              <CampoParcelas forma={pg.forma} parcelas={pg.parcelas} cheio={valorCheio(t?.subtotal, pg.acrescimo)} regra={regraCartao}
                onParcelas={(n) => setPg((x) => ({ ...x, parcelas: n }))} />
              <Campo nome="validadeAte" rotulo="Validade" valor={doc.condicoes.validadeAte} tipo="date" />
              <Campo nome="prazoEntregaDias" rotulo="Prazo de entrega (dias úteis)" valor={doc.condicoes.prazoEntregaDias == null ? '' : String(doc.condicoes.prazoEntregaDias)} tipo="number" />
              <Campo nome="condicoesPagamentoTexto" rotulo="Condições de pagamento (texto)" valor={doc.condicoes.condicoesPagamentoTexto} largo dica="Ex.: 50% de sinal e 50% na instalação" />
              <Campo nome="garantiaTexto" rotulo="Garantia" valor={doc.condicoes.garantiaTexto} largo dica="Em branco: prazo por item (persianas 12 meses; rolo, double vision e painel 2 anos; motor 5 anos). Cortina não tem garantia." />
              <Area nome="observacoesCliente" rotulo="Observações para o cliente (vão no PDF)" valor={doc.condicoes.observacoesCliente} />
              <Area nome="observacoesInternas" rotulo="Observações internas (não vão no PDF)" valor={doc.condicoes.observacoesInternas} />
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" name="oferecerLink" defaultChecked={!!doc.condicoes.oferecerLink} />
                Oferecer também pagamento por link de pagamento no PDF (mesmas parcelas sem juros; acima disso a taxa do link vai embutida). Exige CPF e endereço completo no cadastro do cliente; sem eles o botão do cartão não sai no PDF.
              </label>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" name="mostrarMedidasPdf" defaultChecked={doc.condicoes.mostrarMedidasPdf !== false} />
                Mostrar medidas (largura × altura) no PDF do cliente. Desligado (padrão nos novos), a medida some da linha de cada item. Quando o cliente fecha (aprovado), a cópia do pedido sempre mostra as medidas. Cálculo e ficha de produção não mudam.
              </label>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" name="medidasConferidas" defaultChecked={doc.condicoes.medidasConferidas} />
                Medidas conferidas no local (tira o aviso &quot;sujeitos a conferência técnica&quot; do PDF)
              </label>
              {editavel && <div className="sm:col-span-2"><Button type="submit">Salvar condições</Button></div>}
            </fieldset>
          </form>
        </CardContent>
        </details>
      </Card>

      {excluindo && exclusao && (
        <ConfirmarExclusao codigo={doc.codigo ?? ''} pedidoNumero={doc.pedidoNumero ?? null} exigeSenha={exclusao.exigeSenha}
          aoCancelar={() => setExcluindo(false)}
          aoExcluir={async (senha) => {
            const r = await excluirOrcamento(doc, senha);
            onVoltar(`Orçamento ${r.codigo}${r.pedidoNumero ? ` e pedido ${r.pedidoNumero}` : ''} excluído.`);
          }} />
      )}

      {/* Histórico */}
      {doc.codigo && !doc.pendente && (
        <Card>
          <CardHeader><CardTitle>Versões e histórico</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {!historico ? <Button variant="outline" size="sm" className="min-h-10" onClick={abrirHistorico}>Ver versões e alterações</Button> : (
              <>
                <div className="flex flex-wrap gap-2">
                  {historico.versoes.map((v) => (
                    <Button key={v.id} size="sm" variant={v.id === doc.id ? 'default' : 'outline'} onClick={() => v.id !== doc.id && onTrocarId(v.id)}>
                      v{v.versao} · {STATUS[v.status] ?? v.status} · {moeda(v.total)}
                    </Button>
                  ))}
                </div>
                <ul className="space-y-1">
                  {historico.eventos.map((e) => (
                    <li key={e.id} className="border-t pt-1">
                      <span className="text-xs text-muted-foreground">{new Date(e.criadoEm).toLocaleString('pt-BR')} · v{e.versao} · {e.usuario ?? ''}{e.offline ? ' · offline' : ''}</span>
                      <div>{e.descricao}</div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </CardContent>
        </Card>
      )}
      </div>
      </div>

      {/* Fase 3 do visual novo (Ver. 0.0.69): no celular, barra fixa com o total e o semáforo; o botão leva ao resumo (Negociação e ações). */}
      {doc.itens.length > 0 && (
        <BarraResumo total={moeda(t?.totalPix ?? t?.total)} semaforo={t?.semaforo} rotulo={doc.provisorio && !verCustoDoc ? 'Conferir' : nomeSemaforo(t?.semaforo)} />
      )}
    </div>
  );
}

/** Barra fixa do celular (some no PC, onde o resumo fica ao lado). Sobe os botões flutuantes enquanto está na tela (--barra-extra). */
function BarraResumo({ total, semaforo, rotulo }: { total: string; semaforo?: string | null; rotulo: string }) {
  useEffect(() => {
    document.documentElement.classList.add('com-barra-resumo');
    return () => document.documentElement.classList.remove('com-barra-resumo');
  }, []);
  return (
    <>
      <div className="h-16 lg:hidden" aria-hidden />
      <div className="fixed inset-x-0 bottom-[var(--barra-inferior)] z-30 flex items-center gap-3 border-t bg-card px-4 py-2 shadow-[0_-6px_18px_-8px_rgb(0_0_0/0.25)] lg:hidden">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-muted-foreground">Total à vista no PIX</p>
          <p className="font-titulo truncate text-xl font-bold tabular-nums">{total}</p>
        </div>
        <Badge className={corSemaforo(semaforo ?? undefined)}>{rotulo}</Badge>
        <Button className="h-11 min-w-28" onClick={() => document.getElementById('resumo-orcamento')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Resumo ▼</Button>
      </div>
    </>
  );
}

function Linha({ rotulo, valor, forte, destaque }: { rotulo: string; valor: string; forte?: boolean; destaque?: boolean }) {
  return (
    destaque ? (
      <div className="pb-2">
        <p className="text-xs text-muted-foreground">{rotulo}</p>
        <p className="total-grande">{valor}</p>
      </div>
    ) : (
      <div className={`flex justify-between gap-3 tabular-nums ${forte ? 'text-base font-semibold' : ''}`}>
        <span>{rotulo}</span><span>{valor}</span>
      </div>
    )
  );
}

/** Valor cheio (sem o desconto do PIX): subtotal + acréscimo. É a base das parcelas no cartão. */
function valorCheio(subtotal: string | undefined, acrescimo: string): number {
  const txt = String(acrescimo ?? '0').trim();
  const a = Number(txt.includes(',') ? txt.replace(/\./g, '').replace(',', '.') : txt || '0');
  return Math.max(0, Number(subtotal ?? 0) + (Number.isFinite(a) ? a : 0));
}

/**
 * Parcelas pela forma de pagamento (Gabriel, 28/11/2026): PIX e débito não têm parcelas; crédito à vista
 * mostra "1x de"; crédito parcelado é uma lista de 2x a 12x (até 4x sem juros, depois com a taxa embutida).
 * Mostra só o valor da parcela, nunca a taxa.
 */
function CampoParcelas({ forma, parcelas, cheio, regra, onParcelas, semNome }: {
  forma: string; parcelas: number; cheio: number; regra: RegraCartao | null; onParcelas: (n: number) => void; semNome?: boolean;
}) {
  const nome = semNome ? undefined : 'parcelas';
  if (forma === 'CREDITO_AVISTA') {
    return (
      <div className="flex flex-col gap-1.5">
        <Label>Parcelas</Label>
        <div className="flex h-10 items-center rounded-md border bg-muted/40 px-3 text-sm">1x de {moeda(cheio.toFixed(2))}</div>
        {nome && <input type="hidden" name={nome} value="1" />}
      </div>
    );
  }
  if (forma !== 'CREDITO_PARCELADO') return nome ? <input type="hidden" name={nome} value="1" /> : null;
  const r = regra ?? { semJuros: 3, repassa: true, taxas: {} };
  const opcoes = opcoesParcelas(cheio.toFixed(2), r);
  const escolhida = Math.min(12, Math.max(2, parcelas));
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={nome}>Parcelas</Label>
      <select id={nome} name={nome} value={escolhida} onChange={(e) => onParcelas(Number(e.target.value))} className={classeSelect}>
        {opcoes.length === 0
          ? Array.from({ length: 11 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}x</option>)
          : opcoes.map((o) => (
            <option key={o.parcelas} value={o.parcelas}>{o.parcelas}x {o.semJuros ? 'sem juros' : 'com juros'} de {moeda(o.valorParcela)}</option>
          ))}
      </select>
      {!regra && <span className="text-xs text-muted-foreground">Taxas do cartão não carregadas: abra o app com internet uma vez.</span>}
    </div>
  );
}

function Campo({ nome, rotulo, valor, largo, tipo, dica }: { nome: string; rotulo: string; valor: string | null | undefined; largo?: boolean; tipo?: string; dica?: string }) {
  return (
    <div className={`flex flex-col gap-1.5 ${largo ? 'sm:col-span-2' : ''}`}>
      <Label htmlFor={nome}>{rotulo}</Label>
      <Input id={nome} name={nome} type={tipo ?? 'text'} defaultValue={valor ?? ''} />
      {dica && <span className="text-xs text-muted-foreground">{dica}</span>}
    </div>
  );
}

function Area({ nome, rotulo, valor }: { nome: string; rotulo: string; valor: string | null }) {
  return (
    <div className="flex flex-col gap-1.5 sm:col-span-2">
      <Label htmlFor={nome}>{rotulo}</Label>
      <textarea id={nome} name={nome} defaultValue={valor ?? ''} className={classeTextarea} />
    </div>
  );
}

/** Trava de margem/desconto: ADMIN libera direto; no aparelho do vendedor, o ADMIN digita e-mail e senha. */
function Liberacao({ motivos, admin, salvando, onLiberar }: { motivos: string[]; admin: boolean; salvando: boolean; onLiberar: (corpo: object) => void }) {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  return (
    <div className="mt-3 space-y-2 rounded-md border border-red-500/40 bg-red-500/5 p-3">
      <p className="font-medium">Precisa da liberação do administrador para enviar a proposta</p>
      <ul className="list-disc pl-5 text-xs">{motivos.map((m) => <li key={m}>{m}</li>)}</ul>
      {admin ? (
        <Button size="sm" disabled={salvando} onClick={() => onLiberar({})}>Liberar (sou administrador)</Button>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <Input className="w-56" type="email" placeholder="E-mail do administrador" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          <Input className="w-40" type="password" placeholder="Senha" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" />
          <Button size="sm" disabled={salvando || !email || !senha} onClick={() => { onLiberar({ email, senha }); setSenha(''); }}>Liberar</Button>
        </div>
      )}
    </div>
  );
}

/**
 * Teto de desconto (Gabriel, 27/11/2026): o vendedor vê até onde pode negociar sem sair da margem
 * saudável. Só nesta tela: não vai no PDF, no link do cliente nem no WhatsApp.
 */
function TetoNegociacao({ teto, desatualizado }: { teto: NonNullable<Orcamento['teto']>; desatualizado: boolean }) {
  const passouMinimo = Number(teto.descontoAtual) > Number(teto.senhaAcima.valor);
  const faixaAmarela = Number(teto.senhaAcima.valor) > Number(teto.maximo.valor);
  return (
    <Card className="border-orange-500/40">
      <CardHeader>
        <CardTitle>Negociação</CardTitle>
        <p className="text-xs text-muted-foreground">Só para você. Não aparece para o cliente (PDF, link e WhatsApp).</p>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="rounded-md bg-orange-500/10 px-3 py-2">
          <div className="text-xs text-muted-foreground">Desconto máximo nesta venda (só no PIX)</div>
          <div className="text-lg font-semibold">{moeda(teto.maximo.valor)} <span className="text-sm font-normal">({pct(teto.maximo.pct)})</span></div>
          <div className="text-xs text-muted-foreground">
            {teto.maximo.pelo === 'REGRA_PIX'
              ? `É o teto de renegociação (${teto.pix?.tetoPct ?? 7}% de produtos e confecção; a instalação não tem desconto). Acima disso, só com a senha do administrador. O padrão é ${teto.pix?.padraoPct ?? 5}%.`
              : teto.maximo.pelo === 'VENDEDOR'
              ? `É o seu limite de desconto (${pct(teto.vendedorPct ?? undefined)}).`
              : `Mantém a margem saudável (${teto.saudavel.margemPct}% ou mais).`}
          </div>
        </div>
        {teto.descontoAutomatico != null && !teto.descontoManual && (
          <p>Desconto aplicado sozinho no PIX: <strong>{moeda(teto.descontoAutomatico)}</strong>. O cliente vê o desconto e o valor final, não a margem.</p>
        )}
        {Number(teto.descontoAtual) > 0 && (teto.descontoAutomatico == null || teto.descontoManual) && (
          teto.passou
            ? <p className={passouMinimo ? 'text-destructive' : 'text-amber-700 dark:text-amber-400'}>
                O desconto dado ({moeda(teto.descontoAtual)}) passou do máximo.{passouMinimo ? ' Precisa da senha do administrador.' : ' A margem saiu da faixa saudável.'}
              </p>
            : <p>Já deu {moeda(teto.descontoAtual)} de desconto. Ainda cabe <strong>{moeda(teto.aindaCabe)}</strong>.</p>
        )}
        {teto.descontoIgnorado && (
          <p className="text-amber-700 dark:text-amber-400">
            A forma escolhida não é PIX: o desconto não entra no valor. O cliente paga o valor cheio.
          </p>
        )}
        {teto.cartaoSemJuros && (
          <p className="text-xs">
            Cartão (crédito até {teto.cartaoSemJuros.parcelas}x sem juros; débito só à vista): {moeda(teto.cartaoSemJuros.valor)}, sem desconto. A loja paga a taxa
            {teto.cartaoSemJuros.margemPct != null
              ? `: margem ${pct(teto.cartaoSemJuros.margemPct)}.`
              : `: margem ${teto.cartaoSemJuros.semaforo === 'VERDE' ? 'verde' : teto.cartaoSemJuros.semaforo === 'AMARELO' ? 'amarela' : 'vermelha'}.`}
            {' '}De {teto.cartaoSemJuros.parcelas + 1}x a 12x a taxa vai embutida no valor.
          </p>
        )}
        {teto.linkSemJuros && (
          <p className="text-xs">
            Link de pagamento (até {teto.linkSemJuros.parcelas}x sem juros): {moeda(teto.linkSemJuros.valor)}, sem desconto. A loja paga a taxa do link
            {teto.linkSemJuros.taxaPct != null ? ` (${pct(teto.linkSemJuros.taxaPct)} na maior parcela)` : ''}
            {teto.linkSemJuros.margemPct != null
              ? `: margem ${pct(teto.linkSemJuros.margemPct)}.`
              : `: margem ${teto.linkSemJuros.semaforo === 'VERDE' ? 'verde' : teto.linkSemJuros.semaforo === 'AMARELO' ? 'amarela' : 'vermelha'}.`}
            {' '}De {teto.linkSemJuros.parcelas + 1}x a 12x a taxa do link vai embutida no valor e a margem não muda.
            {teto.oferecerLink ? ' O link está no PDF.' : ' O link não está no PDF (ligue em Condições).'}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {faixaAmarela
            ? `De ${moeda(teto.maximo.valor)} até ${moeda(teto.senhaAcima.valor)} (${pct(teto.senhaAcima.pct)}) a margem fica amarela, abaixo do saudável. Acima disso precisa da senha do administrador.`
            : 'Acima disso precisa da senha do administrador.'}
        </p>
        {desatualizado && <p className="text-xs text-muted-foreground">Calculado na última sincronização: confere de novo quando a internet voltar.</p>}
      </CardContent>
    </Card>
  );
}

/**
 * Card suspenso da exclusão (Gabriel, 30/11/2026). Perdido com motivo: só confirma. Virou pedido:
 * só aparece para o ADMIN e pede a senha de exclusão (o servidor confere; a senha nunca vem para a tela).
 */
function ConfirmarExclusao({ codigo, pedidoNumero, exigeSenha, aoCancelar, aoExcluir }: {
  codigo: string; pedidoNumero: string | null; exigeSenha: boolean; aoCancelar: () => void; aoExcluir: (senha?: string) => Promise<void>;
}) {
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  return (
    <div data-sl="fundo" className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="excluir-titulo"
      onKeyDown={(e) => { if (e.key === 'Escape') aoCancelar(); }}>
      <form data-sl="modal" className="flex w-full max-w-md flex-col gap-3 rounded-lg border bg-card p-4 shadow-lg"
        onSubmit={async (e) => {
          e.preventDefault();
          if (ocupado || (exigeSenha && !senha)) return;
          setOcupado(true); setErro(null);
          try { await aoExcluir(exigeSenha ? senha : undefined); } catch (x) { setErro((x as Error).message); setOcupado(false); }
        }}>
        <h2 id="excluir-titulo" className="text-lg font-semibold">Excluir o orçamento {codigo}?</h2>
        <p className="text-sm">
          {pedidoNumero
            ? <>Este orçamento virou o <strong>pedido {pedidoNumero}</strong>. Excluir apaga também o pedido, as compras, a agenda e o aceite. Valores já recebidos ou pagos continuam no financeiro.</>
            : 'Todas as versões deste orçamento saem do sistema.'}
          {' '}Não dá para desfazer.
        </p>
        {exigeSenha && (
          <label className="flex flex-col gap-1.5 text-sm">
            <span>Senha de exclusão</span>
            <Input type="password" autoFocus value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="off" inputMode="numeric" aria-label="Senha de exclusão" />
          </label>
        )}
        {erro && <p className="text-sm text-destructive">{erro}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={aoCancelar}>Cancelar</Button>
          <Button type="submit" variant="destructive" disabled={ocupado || (exigeSenha && !senha)}>{ocupado ? 'Excluindo…' : 'Excluir'}</Button>
        </div>
      </form>
    </div>
  );
}

/** Ícone do item pelo nome comercial (só aparência). */
function iconeDoItem(i: { tipo: string; descricaoComercial?: string | null }): TipoIcone {
  const n = (i.descricaoComercial ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (i.tipo === 'CORTINA') return /prega/.test(n) ? 'PREGA' : /franz/.test(n) ? 'FRANZIDO' : 'WAVE';
  return tipoPersianaPeloNome(i.descricaoComercial);
}
