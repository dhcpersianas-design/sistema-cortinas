import { d, garantiaDoItem, opcoesParcelas, textoGarantia, type RegraCartao } from '@sistema/motor-calculo/navegador';
import { carregarCatalogo, carregarRegraCartao, type Orcamento } from '@/lib/orcamentos-offline';
import { ler, gravar, todos } from '@/lib/offline-db';
import type { Cliente } from '@/lib/clientes-offline';
import { aquecerPdfkit, descreverItem, dinheiroBR, gerarPdfAtual, type DadosProposta, type FontesPdf } from './atual';

/**
 * PDF da proposta feito no próprio aparelho, para ver e baixar sem internet (Gabriel, 23/12/2026).
 * É o layout "Atual" (os outros layouts e o QR/link de pagamento só o servidor gera). Ao voltar a internet,
 * o botão "Ver PDF" do orçamento enviado já traz o PDF oficial da empresa.
 */

type LojaLocal = { nome: string; cnpj: string | null; telefone: string | null; email: string | null; instagram: string | null; site: string | null; endereco: string | null };
const FONTES_URL = { N: '/fontes/Montserrat-Regular.ttf', M: '/fontes/Montserrat-Medium.ttf', S: '/fontes/Montserrat-SemiBold.ttf', B: '/fontes/Montserrat-Bold.ttf' } as const;

/** Guarda no aparelho os dados da empresa (nome, contatos, logo) e as fontes. Chamado com internet. */
export async function guardarBaseDoPdf(): Promise<void> {
  const r = await fetch('/api/empresa', { credentials: 'same-origin' });
  if (r.ok) await gravar('meta', (await r.json()).empresa, 'empresaPdf');
  const l = await fetch('/api/empresa/logo', { credentials: 'same-origin' });
  if (l.ok) await gravar('meta', await l.arrayBuffer(), 'logoPdf'); else if (l.status === 404) await gravar('meta', null, 'logoPdf');
  await aquecerPdfkit().catch(() => {});
  for (const u of Object.values(FONTES_URL)) await fetch(u).catch(() => {}); // o service worker guarda para o modo sem internet
}

async function fontes(): Promise<FontesPdf> {
  const [N, M, S, B] = await Promise.all((Object.values(FONTES_URL)).map(async (u) => (await fetch(u)).arrayBuffer()));
  return { N: N!, M: M!, S: S!, B: B! };
}

const BR = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' });
const dataBR = (v: string | null | undefined) => {
  if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { const [a, m, dd] = v.split('-'); return `${dd}/${m}/${a}`; }
  return BR.format(new Date(v));
};
const FORMAS: Record<string, string> = { PIX: 'PIX', CREDITO_AVISTA: 'Cartão de crédito à vista', CREDITO_PARCELADO: 'Cartão de crédito parcelado', DEBITO: 'Cartão de débito', BOLETO: 'Boleto', DINHEIRO: 'Dinheiro', MISTO: 'Pagamento combinado' };
const qtd = (v: string, un: string) => (un === 'UN' || un === 'PC' ? d(v).toFixed(0) : d(v).toFixed(2).replace('.', ','));

/** Monta os dados da proposta com o que está no aparelho (mesmas regras do servidor, sem custo). */
export async function montarPropostaLocal(o: Orcamento, detalhar: boolean): Promise<DadosProposta> {
  const loja = (await ler<LojaLocal>('meta', 'empresaPdf')) ?? { nome: 'Empresa', cnpj: null, telefone: null, email: null, instagram: null, site: null, endereco: null };
  const logo = await ler<ArrayBuffer | null>('meta', 'logoPdf');
  const cli = (await todos<Cliente>('clientes')).find((c) => c.id === o.clienteId);
  const cat = await carregarCatalogo();
  const catalogo = o.tabelaComercial === 1 ? cat.catalogoAntigo : cat.catalogo;
  const tot = o.totais;
  const c = o.condicoes;
  const cheio = d(tot?.valorCheio ?? d(tot?.subtotal ?? 0).plus(d(c.acrescimo || 0)).toFixed(2));
  const descontoPix = d(tot?.descontoPix ?? tot?.descontoValor ?? 0);
  const pix = d(tot?.totalPix ?? tot?.total ?? cheio.minus(descontoPix).toFixed(2));

  const grupos = new Map<string, DadosProposta['ambientes'][number]>();
  for (const i of o.itens) {
    const comps = i.componentes ?? [];
    const g = grupos.get(i.ambiente) ?? { nome: i.ambiente, itens: [], subtotal: '0' };
    const gar = garantiaDoItem(comps.map((x) => x.sku), catalogo, i.tipo);
    g.itens.push({
      ...descreverItem({ tipo: i.tipo, descricaoComercial: i.descricaoComercial, larguraProducao: i.larguraProducao ?? '0', alturaProducao: i.alturaProducao ?? '0', entrada: i.entrada, ajustes: i.ajustes, componentes: comps }),
      ...(c.mostrarMedidasPdf === false && o.status !== 'APROVADO' ? { medidas: '' } : {}),
      valor: dinheiroBR(i.vendaTotal ?? '0'),
      garantia: textoGarantia(i.tipo === 'CORTINA' ? { ...gar, meses: null } : gar),
      ...(detalhar ? { componentes: comps.map((x) => ({ descricao: x.descricao, quantidade: `${qtd(x.quantidade, x.unidade)} ${x.unidade}` })) } : {}),
    });
    g.subtotal = d(g.subtotal).plus(d(i.vendaTotal ?? 0)).toFixed(2);
    grupos.set(i.ambiente, g);
  }

  // Formas de pagamento (mesma lógica de api/src/orcamentos/proposta.ts, sem o link de pagamento).
  const base = await carregarRegraCartao();
  const regra: RegraCartao | null = base ? (o.tabelaComercial === 1 ? { ...base, semJuros: base.semJurosAntiga ?? 3 } : base) : null;
  const R = (v: { toFixed: (n: number) => string }) => dinheiroBR(v.toFixed(2));
  const parcelaTxt = (n: number) => (regra ? `${n}x de ${dinheiroBR(opcoesParcelas(cheio.toFixed(2), regra, n, n)[0]?.valorParcela ?? '0')}` : '');
  const parcSj = (sj: number) => `${sj}x sem juros de ${dinheiroBR(cheio.div(sj).toDecimalPlaces(2, 0).toFixed(2))}`;
  const pixTxt = `PIX à vista: ${R(pix)}${descontoPix.gt(0) ? ` (desconto de ${R(descontoPix)})` : ''}`;
  const linhasPg: string[] = [];
  if (cheio.gt(0)) {
    const fp = c.formaPagamento;
    const sj = regra?.semJuros ?? 1;
    if (fp && fp !== 'PIX') {
      if (fp === 'CREDITO_PARCELADO' && (c.parcelas ?? 1) > 1) { const n = c.parcelas; linhasPg.push(`Crédito: ${n <= sj ? parcSj(n) : parcelaTxt(n)}`); }
      else if (fp === 'CREDITO_AVISTA') linhasPg.push(`Crédito à vista: ${R(cheio)}`);
      else linhasPg.push(`${FORMAS[fp] ?? fp}: ${R(cheio)}`);
      linhasPg.push(pixTxt);
    } else {
      linhasPg.push(pixTxt);
      linhasPg.push(`Débito à vista: ${R(cheio)}`);
      linhasPg.push(sj >= 2 ? `Crédito: até ${parcSj(sj)}` : `Crédito à vista: ${R(cheio)}`);
      if (regra) linhasPg.push(`Crédito: ${parcelaTxt(12)}`);
    }
  }
  const condicoes = [...linhasPg, c.condicoesPagamentoTexto].filter(Boolean).join('\n') || 'A combinar.';
  const tel = (cli?.telefoneFormatado || o.clienteTelefone || '').toString();
  const endereco = [[cli?.logradouro, cli?.numero].filter(Boolean).join(' '), cli?.complemento, cli?.bairro, [cli?.cidade, cli?.uf].filter(Boolean).join(' - ')].filter(Boolean).join(', ');
  return {
    loja: { nome: loja.nome, cnpj: loja.cnpj || null, telefone: loja.telefone || null, email: loja.email || null, instagram: loja.instagram || null, site: loja.site || null, endereco: loja.endereco || null, logo: logo ? new Uint8Array(logo) : null },
    codigo: o.codigo ?? 'ORC (provisório)', versao: o.versao ?? 1, data: dataBR(o.enviadoEm ?? o.atualizadoEm ?? new Date().toISOString()), validadeAte: dataBR(c.validadeAte),
    titulo: o.titulo, rascunho: o.status === 'RASCUNHO',
    cliente: { nome: o.clienteNome, telefone: tel, endereco, cpfCnpj: cli?.cpfCnpjFormatado || null, email: cli?.email || null, tipoImovel: cli?.tipoImovel || null },
    medidasConferidas: !!c.medidasConferidas,
    vendedor: o.vendedorNome ?? '',
    ambientes: [...grupos.values()].map((g) => ({ ...g, subtotal: dinheiroBR(g.subtotal) })),
    subtotal: dinheiroBR(tot?.subtotal ?? '0'),
    desconto: descontoPix.gt(0) ? `- ${dinheiroBR(descontoPix.toFixed(2))}` : null,
    acrescimo: d(c.acrescimo || 0).gt(0) ? dinheiroBR(c.acrescimo) : null,
    total: dinheiroBR(pix.toFixed(2)),
    condicoesPagamento: condicoes,
    prazoEntrega: c.prazoEntregaDias != null ? `${c.prazoEntregaDias} dias úteis (sem contar sábado e domingo) após a confirmação do pedido e da medição.` : null,
    garantia: c.garantiaTexto || ([...grupos.values()].some((g) => g.itens.some((i) => i.garantia)) ? 'Contra defeitos de fabricação e instalação, no prazo indicado para cada item abaixo.' : null),
    observacoes: c.observacoesCliente,
    avisoConferencia: !c.medidasConferidas,
  };
}

/** Gera o PDF no aparelho. */
export async function gerarPdfLocal(o: Orcamento, detalhar = false): Promise<{ blob: Blob; nome: string }> {
  const dados = await montarPropostaLocal(o, detalhar);
  const blob = await gerarPdfAtual(dados, await fontes());
  const nome = `${(o.codigo ?? 'proposta').replace(/[^\w.-]+/g, '-')}-${o.clienteNome.replace(/[^\p{L}\p{N}]+/gu, '-')}-provisorio.pdf`;
  return { blob, nome };
}
