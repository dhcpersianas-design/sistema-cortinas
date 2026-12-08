import { sql } from 'drizzle-orm';
import { d } from '@sistema/motor-calculo';
import { parametro } from '../catalogo/parametros.js';
import type { Banco } from '../db/conexao.js';
import { criarLinkInfinitePay, telefoneApi, type Comprador } from './infinitepay.js';
import { gerarBrCode } from './pix-brcode.js';
import type { PagamentoQr } from './proposta-pagamento.js';

type Dec = ReturnType<typeof d>;
const brl = (v: string) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Dados do bloco "Pague com PIX / no cartão" do PDF (Gabriel, 08/12/2026).
 * - PIX: QR do valor INTEGRAL à vista no PIX (já com o desconto) e do SINAL (SINAL_PADRAO_PCT, 50%) sobre esse valor.
 *   Só aparece se a empresa tiver chave PIX cadastrada (tela Empresas). O pagamento é lançado à mão no pedido.
 * - Cartão: link da InfinitePay com o valor cheio, só se "Oferecer link" estiver ligado e houver InfiniteTag.
 * Falha na InfinitePay = sem o bloco do cartão; o PDF nunca deixa de sair.
 */
export async function montarPagamentoQr(db: Banco, o: { id: string; lojaId: string; codigo: string; versao: number; oferecerLink: boolean },
  cheio: Dec, pix: Dec, semJuros: number, deps: { criarLink?: typeof criarLinkInfinitePay } = {}): Promise<PagamentoQr | undefined> {
  if (!cheio.gt(0)) return undefined;
  const [l] = (await db.execute(sql`SELECT nome, pix_chave AS chave, pix_nome AS "pixNome", pix_cidade AS cidade, infinitepay_tag AS tag,
      (pagamento_pdf_desde IS NOT NULL AND pagamento_pdf_desde <= (SELECT data_criacao FROM orcamentos WHERE id = ${o.id})) AS novo FROM lojas WHERE id = ${o.lojaId}`)).rows as
    { nome: string; chave: string | null; pixNome: string | null; cidade: string | null; tag: string | null; novo: boolean }[];
  // Orçamentos criados antes da configuração não mudam (Gabriel: só PDFs novos).
  if (!l?.novo) return undefined;
  const out: PagamentoQr = {};

  if (l.chave && pix.gt(0)) {
    try {
      const pct = d((await parametro(db, o.lojaId, 'SINAL_PADRAO_PCT')) ?? 50);
      const sinal = pix.times(pct).div(100).toDecimalPlaces(2, 4);
      const base = { chave: l.chave, nome: l.pixNome || l.nome, cidade: l.cidade || 'BRASIL' };
      const opcoes = [{ rotulo: 'Valor integral', valor: pix.toFixed(2) }];
      if (sinal.gt(0) && sinal.lt(pix)) opcoes.push({ rotulo: `Sinal de ${pct.toDecimalPlaces(0).toString()}%`, valor: sinal.toFixed(2) });
      out.pix = { opcoes: opcoes.map((x) => ({ rotulo: x.rotulo, valor: brl(x.valor), brcode: gerarBrCode({ ...base, valor: x.valor }) })) };
    } catch { /* chave ou valor inválidos: o bloco do PIX não sai */ }
  }

  // Segurança (Gabriel, 08/12/2026): o link do cartão só sai com CPF e endereço completo do cliente no cadastro.
  // A InfinitePay não tem campo de CPF; nome, e-mail, telefone e endereço seguem pré-preenchidos no checkout.
  const [cli] = (await db.execute(sql`SELECT c.nome_completo AS nome, c.cpf_cnpj AS cpf, c.email, c.telefone_whatsapp AS tel, c.cep, c.logradouro AS rua, c.numero,
      c.complemento, c.bairro, c.cidade, c.uf FROM clientes c JOIN orcamentos q ON q.cliente_id = c.id WHERE q.id = ${o.id}`)).rows as
    { nome: string; cpf: string | null; email: string | null; tel: string | null; cep: string | null; rua: string | null; numero: string | null; complemento: string | null; bairro: string | null; cidade: string | null; uf: string | null }[];
  const cadastroOk = !!cli && (cli.cpf ?? '').replace(/\D/g, '').length >= 11 && !!(cli.cep && cli.rua && cli.numero && cli.bairro && cli.cidade && cli.uf);
  if (o.oferecerLink && l.tag && cadastroOk) {
    const valor = cheio.toDecimalPlaces(2, 4).toFixed(2);
    const [cache] = (await db.execute(sql`SELECT link_cartao_url AS url, link_cartao_valor::text AS valor, link_cartao_tag AS tag FROM orcamentos WHERE id = ${o.id}`)).rows as
      { url: string | null; valor: string | null; tag: string | null }[];
    let url = cache?.url && cache.tag === l.tag && cache.valor != null && Number(cache.valor) === Number(valor) ? cache.url : null;
    if (!url) {
      url = await (deps.criarLink ?? criarLinkInfinitePay)({
        tag: l.tag, valorCentavos: Math.round(Number(valor) * 100), descricao: `Orçamento ${o.codigo}${o.versao > 1 ? ` v${o.versao}` : ''} - ${l.nome}`,
        nsu: `${o.codigo}-v${o.versao}-${Date.now().toString(36)}`,
        comprador: {
          nome: cli!.nome, email: cli!.email ?? undefined, telefone: telefoneApi(cli!.tel),
          endereco: { cep: cli!.cep!, street: cli!.rua!, number: cli!.numero!, neighborhood: cli!.bairro!, city: cli!.cidade!, state: cli!.uf!, complement: cli!.complemento ?? undefined },
        } satisfies Comprador,
      });
      if (url) await db.execute(sql`UPDATE orcamentos SET link_cartao_url = ${url}, link_cartao_valor = ${valor}, link_cartao_tag = ${l.tag} WHERE id = ${o.id}`);
    }
    if (url) out.cartao = { url, parcelas: Math.max(semJuros, 1), valor: brl(valor) };
  }
  return out.pix || out.cartao ? out : undefined;
}
