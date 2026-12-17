import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { coresDoProduto, d, distribuirControlesCasa, opcoesDeControle, type Produto } from '@sistema/motor-calculo';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import { registrarVisualizacaoCusto } from '../auditoria/servico.js';
import { carregarCategorias } from '../catalogo/categorias.js';
import type { Banco } from '../db/conexao.js';
import { textoOpcional } from '../cadastros/campos.js';
import { ErroIntegracao, juntarEdicao, montarItem, pedidoDoItem as lerItemGravado } from '../integracao/itens.js';
import { condicoesDoDocumento, contexto, emFila, exigirRascunho, itensDoDocumento, lerNoEscopo, type Documento } from '../integracao/servico.js';
import { ajuste as esquemaAjuste, condicoes as esquemaCondicoes, FORMAS_PAGAMENTO, type ItemDocumento } from '../orcamentos/esquemas.js';
import { gerarPdfDaLoja } from '../orcamentos/config-pdf.js';
import { contentDisposition, nomeDoPdf } from '../orcamentos/nome-arquivo.js';
import { montarProposta } from '../orcamentos/proposta.js';
import { auditar, novaVersao, salvarDocumento, situacaoLiberacao } from '../orcamentos/servico.js';
import type { DepsFase2 } from './api-v1-fase2.js';
import { corpoEdicao, corpoServico, edicaoDoItem, servicoDoItem } from './api-v1-item.js';

/**
 * API da Gabrielly, item 4: o orçamento inteiro em RASCUNHO. Nada novo de cálculo: toda gravação passa por `salvarDocumento`
 * (motor, instalação, PIX, semáforo e liberação da tela). Nada é enviado ao cliente; não há escrita em preço, custo, markup, catálogo ou modelo.
 */
type Extra = DepsFase2 & {
  documentoDe: (req: FastifyRequest, ref: string) => Promise<Documento>;
  orcamentoApi: (conn: Banco, req: FastifyRequest, id: string) => Promise<object>;
  orc: { preHandler: ReturnType<typeof exigir> };
};

const uuid = z.uuid();
const dataTxt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (AAAA-MM-DD).');
const semInterno = (s: string | null | undefined) => (s ?? '').replace(/\s*\[[^\]]*\]/g, '').trim();
const motivo = z.string({ error: 'Informe o motivo (mínimo 3 letras).' }).trim().min(3, 'Informe o motivo (mínimo 3 letras).').max(200);

export function registrarOrcamentoCompleto(x: Extra) {
  const { app, r, ErroApi, ler, u, criando, documentoDe, orcamentoApi, orc } = x;
  const db = app.db as unknown as Banco;

  /** Resolve o orçamento pelo UUID, serializa por grupo, exige rascunho da versão mais nova e entrega catálogo e produtos. */
  async function emRascunho<T>(req: FastifyRequest, f: (doc: Documento, c: Awaited<ReturnType<typeof contexto>>) => Promise<T>): Promise<T> {
    const id = (req.params as { id: string }).id;
    if (!uuid.safeParse(id).success) throw new ErroApi('Para alterar, use o id (UUID) do orçamento.', 400, 'VALIDACAO');
    const doc0 = await documentoDe(req, id);
    return emFila(doc0.c.grupoId, async () => {
      const doc = await lerNoEscopo(db, u(req), doc0.c.id);
      exigirRascunho(doc);
      return f(doc, await contexto(db, doc.c.lojaId, doc.c.tabelaComercial === 1));
    });
  }

  async function gravar(req: FastifyRequest, doc: Documento, itens: ItemDocumento[], produtos: Produto[], troca: { titulo?: string | null; condicoes?: ReturnType<typeof condicoesDoDocumento> } = {}) {
    const res = await salvarDocumento(db, u(req), doc.c.id, {
      clienteId: doc.c.clienteId, titulo: troca.titulo !== undefined ? troca.titulo : doc.c.titulo, condicoes: troca.condicoes ?? condicoesDoDocumento(u(req), doc),
      itens: distribuirControlesCasa(itens, opcoesDeControle(produtos)), atualizarPrecos: false, offline: false,
    });
    if (res.novaVersao) throw new ErroIntegracao('O orçamento mudou durante a gravação e virou nova versão. Leia o orçamento de novo.', 409, { orcamento_id: res.id });
    return res;
  }

  const achar = (doc: Documento, itemId: string) => {
    const itens = itensDoDocumento(doc);
    const alvo = itens.find((i) => i.id === itemId);
    if (!alvo) throw new ErroApi('Item não encontrado neste orçamento. Leia o orçamento para ver os ids dos itens.', 404, 'NAO_ENCONTRADO');
    return { itens, alvo };
  };
  const trocar = (itens: ItemDocumento[], novo: ItemDocumento) => itens.map((i) => (i.id === novo.id ? novo : i));

  /** Item avulso: o valor só vale para serviço "a combinar" (como na tela); o preço de catálogo nunca é trocado. */
  function aplicarValor(ctx: Awaited<ReturnType<typeof contexto>>['ctx'], item: ItemDocumento, valor: string | number | undefined, anterior?: ItemDocumento) {
    if (item.tipo !== 'SERVICO') return item;
    const linha = item.entrada.servicos[0]!;
    const produto = ctx.catalogo.obter(linha.sku);
    const aCombinar = produto.metadata?.['valor_a_combinar'] === true;
    const antes = anterior?.tipo === 'SERVICO' && anterior.entrada.servicos[0]?.sku === linha.sku ? anterior.entrada.servicos[0]?.valor : undefined;
    const novo = valor !== undefined ? valor : antes;
    if (valor !== undefined && !aCombinar) throw new ErroApi(`${semInterno(produto.nome)} tem preço de catálogo: o valor só vale para serviço "a combinar" (item avulso).`, 400, 'VALIDACAO');
    if (!aCombinar || novo === undefined) return item;
    return { ...item, entrada: { ...item.entrada, servicos: [{ ...linha, valor: String(novo).replace(',', '.') }, ...item.entrada.servicos.slice(1)] } } as ItemDocumento;
  }

  // ---------------------------------------------------------------- item: editar, remover, avulso e de serviço
  r.patch<{ Params: { id: string; itemId: string } }>('/api/v1/orcamentos/:id/itens/:itemId', orc, async (req) => {
    const b = ler(corpoEdicao, req.body);
    return emRascunho(req, async (doc, { ctx, produtos }) => {
      const { itens, alvo } = achar(doc, req.params.itemId);
      if (b.cortina && alvo.tipo !== 'CORTINA') throw new ErroApi('Este item não é cortina: não use o bloco "cortina".', 400, 'VALIDACAO');
      if (b.persiana && alvo.tipo !== 'PERSIANA') throw new ErroApi('Este item não é persiana: não use o bloco "persiana".', 400, 'VALIDACAO');
      if (b.servico && alvo.tipo !== 'SERVICO') throw new ErroApi('Este item não é serviço: não use o bloco "servico".', 400, 'VALIDACAO');
      const ed = edicaoDoItem(b);
      const novo = aplicarValor(ctx, await montarItem(ctx, alvo.id, juntarEdicao(lerItemGravado(alvo), ed), alvo), b.servico?.valor, alvo);
      await gravar(req, doc, trocar(itens, novo), produtos);
      await auditar(db, doc.c.id, u(req).id, [{ acao: 'ITEM_EDITADO_API', descricao: `${novo.ambiente}: ${b.motivo}`, detalhes: { origem: 'API_V1', itemId: alvo.id } }]);
      return { itemId: alvo.id, ...(await orcamentoApi(db, req, doc.c.id)) };
    });
  });

  /** Sem DELETE definitivo: o item sai do rascunho com motivo, e o motivo fica na auditoria do orçamento. */
  r.post<{ Params: { id: string; itemId: string } }>('/api/v1/orcamentos/:id/itens/:itemId/remover', orc, async (req) => {
    const b = ler(z.object({ motivo }), req.body);
    return emRascunho(req, async (doc, { produtos }) => {
      const { itens, alvo } = achar(doc, req.params.itemId);
      await gravar(req, doc, itens.filter((i) => i.id !== alvo.id), produtos);
      await auditar(db, doc.c.id, u(req).id, [{ acao: 'ITEM_REMOVIDO_API', descricao: `${alvo.ambiente}: ${b.motivo}`, detalhes: { origem: 'API_V1', itemId: alvo.id } }]);
      return { removido: alvo.id, ...(await orcamentoApi(db, req, doc.c.id)) };
    });
  });

  /** Item de serviço do catálogo (instalação, conserto, visita) ou avulso "a combinar" com valor digitado. */
  r.post<{ Params: { id: string } }>('/api/v1/orcamentos/:id/itens/servico', orc, async (req, res) => {
    const b = ler(corpoServico, req.body);
    const p = servicoDoItem(b);
    return criando(req, res, req.body, async () => emRascunho(req, async (doc, { ctx, produtos }) => {
      const itemId = randomUUID();
      const item = aplicarValor(ctx, await montarItem(ctx, itemId, p), b.valor);
      await gravar(req, doc, [...itensDoDocumento(doc), item], produtos);
      await auditar(db, doc.c.id, u(req).id, [{ acao: 'ITEM_INCLUIDO_API', descricao: `Serviço "${p.ambiente}" incluído pela API da Gabrielly.`, detalhes: { origem: 'API_V1', itemId, servico: b.servicoSku } }]);
      return { status: 201, corpo: { itemId, ...(await orcamentoApi(db, req, doc.c.id)) } };
    }));
  });

  // ---------------------------------------------------------------- componentes: leitura e ajuste com motivo
  r.get<{ Params: { id: string; itemId: string } }>('/api/v1/orcamentos/:id/itens/:itemId/componentes', orc, async (req) => {
    const doc = await documentoDe(req, req.params.id);
    const o = (await orcamentoApi(db, req, doc.c.id)) as { orcamento: { itens: { id: string; ambiente: string; tipo: string }[] }; mostraMargem: boolean };
    const item = o.orcamento.itens.find((i) => i.id === req.params.itemId);
    if (!item) throw new ErroApi('Item não encontrado neste orçamento.', 404, 'NAO_ENCONTRADO');
    return { item, mostraMargem: o.mostraMargem };
  });

  const corpoAjuste = z.object({
    tipo: z.enum(['QUANTIDADE', 'REMOVER', 'ADICIONAR', 'SUBSTITUIR']),
    sku: z.string().trim().min(2).max(30),
    quantidade: z.union([z.number(), z.string()]).optional(),
    novoSku: z.string().trim().min(2).max(30).optional(),
    motivo,
  });
  r.post<{ Params: { id: string; itemId: string } }>('/api/v1/orcamentos/:id/itens/:itemId/ajustes', orc, async (req) => {
    const b = ler(corpoAjuste, req.body);
    const aj = esquemaAjuste.safeParse({ tipo: b.tipo, sku: b.sku, quantidade: b.quantidade, novoSku: b.novoSku, motivo: b.motivo });
    if (!aj.success) throw new ErroApi(b.tipo === 'SUBSTITUIR' ? 'Informe o novoSku.' : (b.tipo === 'REMOVER' ? 'Ajuste inválido.' : 'Informe a quantidade.'), 400, 'VALIDACAO');
    return emRascunho(req, async (doc, { ctx, produtos }) => {
      const { itens, alvo } = achar(doc, req.params.itemId);
      const novo = { ...alvo, ajustes: [...alvo.ajustes.filter((a) => a.sku !== aj.data.sku), aj.data] } as ItemDocumento;
      // Valida o SKU novo no catálogo (a troca refaz o cálculo com o produto novo) e recalcula tudo na gravação.
      if (aj.data.tipo === 'ADICIONAR' || aj.data.tipo === 'SUBSTITUIR') ctx.catalogo.obter(aj.data.tipo === 'SUBSTITUIR' ? aj.data.novoSku : aj.data.sku);
      await gravar(req, doc, trocar(itens, novo), produtos);
      await auditar(db, doc.c.id, u(req).id, [{
        acao: 'COMPONENTE_AJUSTADO_API', descricao: `${alvo.ambiente}: ${b.tipo} ${b.sku}${b.novoSku ? ` -> ${b.novoSku}` : ''}${b.quantidade !== undefined ? ` x${b.quantidade}` : ''} (motivo: ${b.motivo})`,
        detalhes: { origem: 'API_V1', itemId: alvo.id, ajuste: aj.data },
      }]);
      return { itemId: alvo.id, ...(await orcamentoApi(db, req, doc.c.id)) };
    });
  });

  r.post<{ Params: { id: string; itemId: string } }>('/api/v1/orcamentos/:id/itens/:itemId/ajustes/desfazer', orc, async (req) => {
    const b = ler(z.object({ sku: z.string().trim().min(2).max(30), motivo }), req.body);
    return emRascunho(req, async (doc, { produtos }) => {
      const { itens, alvo } = achar(doc, req.params.itemId);
      const sku = b.sku.toUpperCase();
      if (!alvo.ajustes.some((a) => a.sku === sku)) throw new ErroApi(`Não há ajuste do componente ${sku} neste item.`, 404, 'NAO_ENCONTRADO');
      await gravar(req, doc, trocar(itens, { ...alvo, ajustes: alvo.ajustes.filter((a) => a.sku !== sku) } as ItemDocumento), produtos);
      await auditar(db, doc.c.id, u(req).id, [{ acao: 'AJUSTE_DESFEITO_API', descricao: `${alvo.ambiente}: ajuste de ${sku} desfeito (motivo: ${b.motivo})`, detalhes: { origem: 'API_V1', itemId: alvo.id, sku } }]);
      return { itemId: alvo.id, ...(await orcamentoApi(db, req, doc.c.id)) };
    });
  });

  // ---------------------------------------------------------------- condições da proposta
  /** Validade, forma, parcelas, prazo, textos e observações. Desconto e acréscimo ficam só na tela (mexem no preço). */
  r.patch<{ Params: { id: string } }>('/api/v1/orcamentos/:id/condicoes', orc, async (req) => {
    const b = ler(z.object({
      titulo: z.string().trim().max(120).nullish(),
      validadeAte: dataTxt.nullish(), formaPagamento: z.enum(FORMAS_PAGAMENTO).nullish(), parcelas: z.number().int().min(1).max(24).optional(),
      prazoEntregaDias: z.number().int().min(0).max(365).nullish(),
      garantiaTexto: z.string().trim().max(300).nullish(), condicoesPagamentoTexto: z.string().trim().max(300).nullish(),
      observacoesCliente: textoOpcional(4000).nullish(), observacoesInternas: textoOpcional(4000).nullish(),
      mostrarMedidasPdf: z.boolean().optional(),
    }).strict(), req.body);
    if (!Object.keys(b).length) throw new ErroApi('Nada para alterar. Envie ao menos um campo das condições.', 400, 'VALIDACAO');
    if (b.formaPagamento === 'CREDITO_PARCELADO' && b.parcelas === undefined) throw new ErroApi('Crédito parcelado pede o número de parcelas (2 a 12).', 400, 'VALIDACAO');
    return emRascunho(req, async (doc, { produtos }) => {
      const { titulo, ...resto } = b;
      const atual = condicoesDoDocumento(u(req), doc);
      const condicoes = esquemaCondicoes.parse({ ...atual, ...Object.fromEntries(Object.entries(resto).filter(([, v]) => v !== undefined)) });
      await gravar(req, doc, itensDoDocumento(doc), produtos, { condicoes, ...(titulo !== undefined ? { titulo: titulo || null } : {}) });
      await auditar(db, doc.c.id, u(req).id, [{ acao: 'CONDICOES_ALTERADAS_API', descricao: `Condições alteradas pela API: ${Object.keys(b).join(', ')}.`, detalhes: { origem: 'API_V1', campos: Object.keys(b) } }]);
      return orcamentoApi(db, req, doc.c.id);
    });
  });

  // ---------------------------------------------------------------- duplicar e nova versão
  /** Copia os itens (recalculados pelo catálogo de hoje) para um orçamento NOVO em rascunho, do mesmo cliente ou de outro. */
  r.post<{ Params: { ref: string } }>('/api/v1/orcamentos/:ref/duplicar', orc, async (req, res) => {
    const b = ler(z.object({ clienteId: uuid.optional(), titulo: z.string().trim().max(120).optional() }), req.body ?? {});
    const origem = await documentoDe(req, req.params.ref);
    let clienteId = origem.c.clienteId;
    if (b.clienteId) {
      const { rows: [cli] } = await db.execute<{ ativo: boolean; nome: string }>(sql`SELECT ativo, nome_completo AS nome FROM clientes WHERE id = ${b.clienteId} AND loja_id = ${u(req).lojaId}`);
      if (!cli) throw new ErroApi('Cliente não encontrado.', 404, 'NAO_ENCONTRADO');
      if (!cli.ativo) throw new ErroApi(`O cliente ${cli.nome} está inativo. Reative o cadastro na tela antes de abrir um orçamento.`, 409, 'CLIENTE_INATIVO');
      clienteId = b.clienteId;
    }
    return criando(req, res, req.body ?? {}, async () => {
      const id = randomUUID();
      const { produtos } = await contexto(db, origem.c.lojaId);
      const itens = itensDoDocumento(origem).map((i) => ({ ...i, id: randomUUID() })) as ItemDocumento[];
      const c0 = condicoesDoDocumento(u(req), origem);
      await salvarDocumento(db, u(req), id, {
        clienteId, titulo: b.titulo ?? origem.c.titulo, itens: distribuirControlesCasa(itens, opcoesDeControle(produtos)), atualizarPrecos: true, offline: false,
        condicoes: esquemaCondicoes.parse({ ...c0, validadeAte: null, medidasConferidas: false, oferecerLink: false }),
      });
      await auditar(db, id, u(req).id, [{ acao: 'DUPLICADO_API', descricao: `Orçamento duplicado de ${origem.c.codigo} v${origem.c.versao} pela API da Gabrielly.`, detalhes: { origem: 'API_V1', deOrcamentoId: origem.c.id } }]);
      return { status: 201, corpo: { duplicadoDe: { id: origem.c.id, codigo: origem.c.codigo, versao: origem.c.versao }, ...(await orcamentoApi(db, req, id)) } };
    });
  });

  /** Nova versão de orçamento já enviado/congelado. Se já há rascunho aberto, devolve ele (não abre outra versão). */
  r.post<{ Params: { ref: string } }>('/api/v1/orcamentos/:ref/nova-versao', orc, async (req, res) => {
    const b = ler(z.object({ motivo, atualizarPrecos: z.boolean().default(false) }), req.body);
    const doc = await documentoDe(req, req.params.ref);
    return emFila(doc.c.grupoId, async () => {
      const ultimo = await lerNoEscopo(db, u(req), doc.c.versaoMaisNovaId);
      if (ultimo.c.status === 'RASCUNHO' && !ultimo.c.congeladoEm) return res.code(200).send({ jaEraRascunho: true, ...(await orcamentoApi(db, req, ultimo.c.id)) });
      const id = await novaVersao(db, u(req), ultimo.c.id, b.atualizarPrecos);
      await auditar(db, id, u(req).id, [{ acao: 'NOVA_VERSAO_API', descricao: b.motivo, detalhes: { origem: 'API_V1' } }]);
      return res.code(201).send({ jaEraRascunho: false, ...(await orcamentoApi(db, req, id)) });
    });
  });

  // ---------------------------------------------------------------- PDF da proposta (só gera e devolve; não envia, não muda status, não congela)
  r.get<{ Params: { ref: string }; Querystring: { detalhar?: string } }>('/api/v1/orcamentos/:ref/proposta.pdf', { preHandler: exigir('proposta.pdf') }, async (req, res) => {
    const doc = await documentoDe(req, req.params.ref);
    if (situacaoLiberacao(doc.c).pendente) throw new ErroApi('Precisa da liberação do administrador antes de gerar a proposta (margem ou desconto).', 409, 'LIBERACAO_PENDENTE');
    const dados = await montarProposta(db, doc.c.id, req.query.detalhar === '1' || req.query.detalhar === 'true');
    if (!dados) throw new ErroApi('Orçamento não encontrado.', 404, 'NAO_ENCONTRADO');
    const pdf = await gerarPdfDaLoja(db, doc.c.lojaId, dados);
    return res.header('content-type', 'application/pdf')
      .header('content-disposition', contentDisposition('attachment', await nomeDoPdf(db, doc.c.id)))
      .header('x-orcamento-codigo', doc.c.codigo).header('x-orcamento-versao', String(doc.c.versao)).header('x-orcamento-status', doc.c.status)
      .header('cache-control', 'no-store').send(pdf);
  });

  // ---------------------------------------------------------------- catálogo em leitura
  const TIPOS = ['tecido', 'persiana', 'trilho', 'servico', 'componente', 'todos'] as const;
  r.get('/api/v1/catalogo', { preHandler: exigir('catalogo.ver') }, async (req) => {
    const q = ler(z.object({
      tipo: z.enum(TIPOS).default('todos'), busca: z.string().trim().max(100).optional(), situacao: z.enum(['DISPONIVEL', 'EM_FALTA', 'FORA_DE_LINHA', 'SOB_CONSULTA', 'TODAS']).default('TODAS'),
      limite: z.coerce.number().int().min(1).max(200).default(50),
    }), req.query);
    const usr = u(req);
    const verCusto = pode(usr, 'custos.ver');
    const { produtos } = await contexto(db, usr.lojaId);
    const cats = new Map((await carregarCategorias(db, usr.lojaId)).map((c) => [c.caminho, c]));
    const perfilDe = (p: Produto) => cats.get(String(p.categoria ?? ''))?.perfil ?? '';
    const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const termo = q.busca ? norm(q.busca) : null;
    const tipoDe = (p: Produto): (typeof TIPOS)[number] => {
      const perf = perfilDe(p), cat = String(p.categoria ?? '');
      if (perf === 'TECIDO' || /^tecido/i.test(cat)) return 'tecido';
      if (perf === 'PERSIANA' || /^persiana/i.test(cat)) return 'persiana';
      if (perf === 'TRILHO' || /^trilho/i.test(cat) || p.metadata?.['trilho_motorizado'] === true) return 'trilho';
      if (/^servi[cç]os/i.test(cat) || ['INSTALACAO', 'CONFECCAO'].includes(perf)) return 'servico';
      return 'componente';
    };
    const situacaoDe = (p: Produto) => String(p.disponibilidade?.status ?? 'DISPONIVEL').toUpperCase();
    const achados = produtos
      .filter((p) => (q.tipo === 'todos' || tipoDe(p) === q.tipo) && (q.situacao === 'TODAS' || situacaoDe(p) === q.situacao)
        && (!termo || [p.nome, p.sku, p.categoria].some((t) => norm(t ?? '').includes(termo))))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    if (verCusto) await registrarVisualizacaoCusto(db, usr, 'Catálogo (API)', req.ip, app.log);
    const itens = achados.slice(0, q.limite).map((p) => ({
      sku: p.sku, nome: semInterno(p.nome), tipo: tipoDe(p), categoria: p.categoria ?? null, unidade: p.unidade,
      // Persiana: o preço é por m². Serviço "a combinar" não tem preço fixo.
      precoVenda: Number(d(p.precoVendaUnitario).toFixed(2)), precoPor: p.unidade === 'M2' ? 'm²' : p.unidade === 'ML' ? 'metro linear' : 'unidade',
      ...(p.metadata?.['valor_a_combinar'] === true ? { valorACombinar: true } : {}),
      ...(verCusto ? { custo: Number(d(p.custoUnitario).toFixed(2)) } : {}),
      situacao: situacaoDe(p), ...(p.disponibilidade?.previsao ? { previsao: p.disponibilidade.previsao } : {}),
      cores: coresDoProduto(p).map((c) => (c.alerta === 'DISPONIVEL' ? c.nome : `${c.nome} (${c.alerta === 'EM_FALTA' ? 'em falta' : 'fora de linha'})`)),
    }));
    return { total: achados.length, mostrando: itens.length, mostraCusto: verCusto, itens };
  });
}
