import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { situacaoOrcamento, ordenarPorImportancia, passaNoFiltro, type FiltroSituacao } from '@sistema/motor-calculo';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import type { Banco } from '../db/conexao.js';
import { textoOpcional } from '../cadastros/campos.js';
import { condicoes as esquemaCondicoes } from '../orcamentos/esquemas.js';
import { auditar, documentoPublico, lerDocumento, salvarDocumento, situacaoLiberacao } from '../orcamentos/servico.js';
import { argsAdicionar, montarItem, validar } from '../integracao/itens.js';
import {
  contexto, emFila, exigirRascunho, gravarItens, idPorCodigo, itensDoDocumento, lerNoEscopo, type Documento,
} from '../integracao/servico.js';
import { montarPedido } from '../pedidos/servico.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { faixasApi, lancamentosApi, saldosApi, saldosDePedidosApi } from '../financeiro/leitura-api.js';
import { CANAIS, SISTEMA_ID, SISTEMA_NOME, TEM_SENHA, canaisDe, chaveDireta, ehDireta, podePostarNoCanal } from '../chat/canais.js';
import { COLUNAS, JUNCAO, aPartirDe, desde, emLista, gravarMensagem, linhas, mensagemParaTela, resolver } from './chat.js';

/**
 * API da Gabrielly, Fase 2 (Gabriel, 17/12/2026): orçamentos (só rascunho, nada enviado ao cliente), pedidos e Financeiro em LEITURA e chat interno
 * (conversas diretas, só texto). Mesma fachada da Fase 1 (/api/v1): mesmo token, mesmos limites, mesmas regras da tela.
 * O item por modelo pronto passa pelo MESMO caminho da integração do WhatsApp (montarItem + salvarDocumento): motor, catálogo, instalação, PIX,
 * semáforo e auditoria da tela. Nada de preço, custo, markup nem modelo é alterado por aqui.
 */

export interface DepsFase2 {
  app: FastifyInstance;
  r: FastifyInstance;
  ErroApi: new (message: string, status: number, codigo: string, extra?: Record<string, unknown>) => Error;
  ler: <T extends z.ZodType>(esquema: T, valor: unknown) => z.infer<T>;
  u: (req: FastifyRequest) => UsuarioSessao;
  criando: <T extends object>(req: FastifyRequest, res: FastifyReply, corpo: unknown, criar: () => Promise<{ status: number; corpo: T }>) => Promise<FastifyReply>;
}

const uuid = z.uuid();
const dataTxt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (AAAA-MM-DD).');
const semInterno = (s: string | null | undefined) => (s ?? '').replace(/\s*\[[^\]]*\]/g, '').trim();
const n2 = (v: unknown) => Number(Number(v ?? 0).toFixed(2));

class Desfazer extends Error { constructor(public readonly valor: unknown) { super('desfazer'); } }

export function registrarFase2(x: DepsFase2) {
  const { app, r, ErroApi, ler, u, criando } = x;
  const db = app.db as unknown as Banco;
  const naoAchou = (m: string) => new ErroApi(m, 404, 'NAO_ENCONTRADO');

  /** Roda a operação inteira e DESFAZ no fim: a simulação mostra o resultado real (instalação, PIX, margem) sem gravar nada. */
  async function simular<T>(f: (tx: Banco) => Promise<T>): Promise<T> {
    try {
      await app.db.transaction(async (tx) => { throw new Desfazer(await f(tx as unknown as Banco)); });
    } catch (e) {
      if (e instanceof Desfazer) return e.valor as T;
      throw e;
    }
    throw new Error('Simulação não concluída.');
  }

  // ================================================================ orçamentos
  const orc = { preHandler: exigir('orcamentos.proprios') };
  const ehUuid = (s: string) => uuid.safeParse(s).success;

  async function documentoDe(req: FastifyRequest, ref: string): Promise<Documento> {
    const id = ehUuid(ref) ? ref : await idPorCodigo(db, u(req), ref);
    return lerNoEscopo(db, u(req), id);
  }

  /** Componentes sem preço, alertas do sistema, produto fora de linha/em falta e liberação pendente: o que ela deve sinalizar antes de seguir. */
  async function atencaoDe(conn: Banco, doc: Documento, verCusto: boolean) {
    const c = doc.c;
    const semPreco = doc.itens.flatMap((i) => i.componentes
      .filter((k) => Number(k.precoTotal) === 0 && Number(k.quantidade) > 0)
      .map((k) => ({ itemId: i.id, ambiente: i.ambiente, sku: k.sku, descricao: k.descricao })));
    const alertas = doc.itens.flatMap((i) => ((i.alertas ?? []) as { codigo: string; severidade: string; mensagem: string }[])
      .map((a) => ({ itemId: i.id, ambiente: i.ambiente, codigo: a.codigo, severidade: a.severidade, mensagem: a.mensagem })));
    let disponibilidade: { sku: string; situacao: string }[] = [];
    if (doc.itens.length) {
      const { rows } = await conn.execute<{ sku: string; situacao: string }>(sql`
        SELECT DISTINCT p.sku, p.disponibilidade AS situacao FROM orcamento_componentes oc
          JOIN orcamento_itens_compostos i ON i.id = oc.item_composto_id
          JOIN produtos p ON p.sku = oc.sku_snapshot AND p.loja_id = ${c.lojaId}
         WHERE i.orcamento_id = ${c.id} AND p.disponibilidade <> 'DISPONIVEL' ORDER BY p.sku`);
      disponibilidade = rows;
    }
    const lib = situacaoLiberacao(c);
    const motivos = verCusto ? lib.motivos : lib.motivos.map((m) => (m.startsWith('Margem') ? 'Margem vermelha.' : m));
    return {
      precisaAtencao: semPreco.length > 0 || alertas.length > 0 || disponibilidade.length > 0 || lib.pendente,
      componentesSemPreco: semPreco, alertasDoSistema: alertas, produtosIndisponiveis: disponibilidade,
      liberacaoPendente: lib.pendente, motivosLiberacao: lib.pendente ? motivos : [],
    };
  }

  /** Orçamento como a API entrega: totais, margem % (só com "Pode ver custos"), semáforo e a lista de atenção. Nunca devolve entrada de cálculo nem custo sem permissão. */
  async function orcamentoApi(conn: Banco, req: FastifyRequest, id: string) {
    const doc = (await lerDocumento(conn, id))!;
    const verCusto = pode(u(req), 'custos.ver');
    const pub = documentoPublico(u(req), doc);
    const itens = pub.itens.map((i) => {
      const it = i as unknown as Record<string, unknown> & { componentes: Record<string, unknown>[] };
      return {
        id: it['id'], ambiente: it['ambiente'], tipo: it['tipo'], descricao: it['descricaoComercial'], valor: it['vendaTotal'],
        ...(verCusto ? { custo: it['custoTotal'] } : {}),
        alertas: it['alertas'],
        componentes: it.componentes.map((k) => ({
          sku: k['sku'], descricao: k['descricao'], quantidade: k['quantidade'], unidade: k['unidade'], precoUnitario: k['precoUnitario'], precoTotal: k['precoTotal'], origem: k['origem'],
          ...(verCusto ? { custoUnitario: k['custoUnitario'], custoTotal: k['custoTotal'] } : {}),
        })),
      };
    });
    return {
      orcamento: {
        id: pub.id, codigo: pub.codigo, versao: pub.versao, status: pub.status, titulo: pub.titulo,
        cliente: { id: pub.clienteId, nome: pub.clienteNome }, vendedor: pub.vendedorNome,
        editavel: pub.editavel, versaoMaisNovaId: pub.versaoMaisNovaId, validadeAte: pub.condicoes.validadeAte, prazoEntregaDias: pub.condicoes.prazoEntregaDias,
        condicoes: pub.condicoes, itens, totais: pub.totais, liberacao: pub.liberacao,
        pedido: pub.pedidoId ? { id: pub.pedidoId, numero: pub.pedidoNumero } : null,
        atualizadoEm: pub.atualizadoEm, enviadoEm: pub.enviadoEm,
      },
      atencao: await atencaoDe(conn, doc, verCusto),
      mostraMargem: verCusto,
    };
  }

  async function listarOrcamentos(req: FastifyRequest, f: { situacao: FiltroSituacao; clienteId?: string; busca?: string; limite: number }) {
    const usr = u(req);
    const like = f.busca ? `%${f.busca}%` : null;
    const { rows } = await db.execute<LinhaOrc>(sql`
      SELECT o.id, o.codigo_sequencial AS codigo, o.versao, o.status, o.titulo, o.cliente_id AS "clienteId",
             c.nome_completo AS "clienteNome", us.nome AS "vendedorNome", o.valor_total_venda AS total, o.semaforo,
             o.data_criacao AS "dataCriacao", o.atualizado_em AS "atualizadoEm", to_char(o.validade_ate, 'YYYY-MM-DD') AS "validadeAte",
             o.enviado_em AS "enviadoEm", o.motivo_perda AS "motivoPerda", o.quente,
             p.id AS "pedidoId", p.numero_pedido AS "pedidoNumero", p.status_operacional AS "pedidoStatus",
             p.data_instalacao_realizada AS "instalacaoRealizada",
             (SELECT COUNT(*)::int FROM orcamento_itens_compostos i WHERE i.orcamento_id = o.id) AS "qtdItens",
             FLOOR(EXTRACT(EPOCH FROM (NOW() - GREATEST(o.atualizado_em, COALESCE(o.enviado_em, o.atualizado_em)))) / 86400)::int AS "diasParado"
        FROM orcamentos o
        JOIN clientes c ON c.id = o.cliente_id
        JOIN usuarios us ON us.id = o.vendedor_id
        LEFT JOIN pedidos p ON p.grupo_orcamento_id = o.grupo_id
       WHERE o.loja_id = ${usr.lojaId}
         AND (${pode(usr, 'orcamentos.todos')}::boolean OR o.vendedor_id = ${usr.id})
         AND o.versao = (SELECT MAX(versao) FROM orcamentos x WHERE x.grupo_id = o.grupo_id)
         AND (${f.clienteId ?? null}::uuid IS NULL OR o.cliente_id = ${f.clienteId ?? null})
         AND (${like}::text IS NULL OR f_busca(c.nome_completo || ' ' || o.codigo_sequencial || ' ' || COALESCE(o.titulo, '') || ' ' || COALESCE(p.numero_pedido, '')) LIKE f_busca(${like}))
       ORDER BY o.atualizado_em DESC LIMIT 2000`);
    const lista = rows
      .map((x) => ({ ...x, ...situacaoOrcamento(x as never) }))
      .filter((x) => passaNoFiltro(x, f.situacao));
    return ordenarPorImportancia(lista).slice(0, f.limite);
  }

  type LinhaOrc = {
    id: string; codigo: string; versao: number; status: string; titulo: string | null; clienteId: string; clienteNome: string; vendedorNome: string;
    total: string; semaforo: string | null; atualizadoEm: string; validadeAte: string | null; enviadoEm: string | null; quente: boolean;
    pedidoId: string | null; pedidoNumero: string | null; pedidoStatus: string | null; instalacaoRealizada: string | null; qtdItens: number; diasParado: number;
  };
  const filtroSituacao = z.enum(['ATIVOS', 'ARQUIVADOS', 'TODOS', 'NAO_ENVIADO', 'AGUARDANDO_RETORNO', 'PEDIDO_FECHADO', 'NAO_FECHOU']);
  const resumoLista = (x: Awaited<ReturnType<typeof listarOrcamentos>>[number]) => ({
    id: x.id, codigo: x.codigo, versao: x.versao, status: x.status, situacao: x.situacao, etapa: x.etapa, quente: Boolean(x.quente), titulo: x.titulo,
    cliente: { id: x.clienteId, nome: x.clienteNome }, vendedor: x.vendedorNome, total: x.total, semaforo: x.semaforo, qtdItens: x.qtdItens,
    validadeAte: x.validadeAte, atualizadoEm: x.atualizadoEm, enviadoEm: x.enviadoEm, diasParado: x.diasParado,
    pedido: x.pedidoId ? { id: x.pedidoId, numero: x.pedidoNumero } : null,
  });

  r.get('/api/v1/orcamentos', orc, async (req) => {
    const q = ler(z.object({
      situacao: filtroSituacao.default('ATIVOS'), cliente: uuid.optional(), busca: z.string().trim().min(2).max(100).optional(),
      limite: z.coerce.number().int().min(1).max(200).default(50),
    }), req.query);
    const lista = await listarOrcamentos(req, { situacao: q.situacao, clienteId: q.cliente, busca: q.busca, limite: q.limite });
    return { total: lista.length, orcamentos: lista.map(resumoLista) };
  });

  /** Parados: rascunho que não foi enviado ou proposta enviada sem retorno, sem mexer há N dias. */
  r.get('/api/v1/orcamentos/parados', orc, async (req) => {
    const q = ler(z.object({ dias: z.coerce.number().int().min(1).max(365).default(7), limite: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
    const todos = [...await listarOrcamentos(req, { situacao: 'NAO_ENVIADO', limite: 2000 }), ...await listarOrcamentos(req, { situacao: 'AGUARDANDO_RETORNO', limite: 2000 })];
    const parados = todos.filter((x) => Number(x.diasParado) >= q.dias).sort((a, b) => Number(b.diasParado) - Number(a.diasParado)).slice(0, q.limite);
    return { diasParado: q.dias, total: parados.length, orcamentos: parados.map(resumoLista) };
  });

  /** Modelos prontos aprovados (só leitura): é o que ela usa em "incluir item". */
  r.get('/api/v1/modelos', orc, async (req) => {
    const q = ler(z.object({ tipo: z.enum(['CORTINA', 'PERSIANA']).optional(), busca: z.string().trim().max(100).optional() }), req.query);
    const lojaId = u(req).lojaId;
    const { ctx } = await contexto(db, lojaId);
    const obter = (sku: string | null | undefined) => { if (!sku) return undefined; try { return ctx.catalogo.obter(sku); } catch { return undefined; } };
    const status = (sku: string | null | undefined) => String(obter(sku)?.disponibilidade?.status ?? 'DISPONIVEL');
    const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const termo = q.busca ? norm(q.busca) : null;
    const casa = (...t: (string | null | undefined)[]) => !termo || t.some((v) => norm(v ?? '').includes(termo));
    const cortinas = q.tipo === 'PERSIANA' ? [] : (await db.execute<{ id: string; nome: string; confeccao: string; tecidoSku: string; secundarioSku: string | null; trilhoSku: string }>(sql`
      SELECT id, nome, confeccao, tecido_sku AS "tecidoSku", secundario_sku AS "secundarioSku", trilho_sku AS "trilhoSku"
        FROM modelos_cortina WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' ORDER BY nome`)).rows
      .filter((m) => casa(m.nome, obter(m.tecidoSku)?.nome))
      .map((m) => ({
        id: m.id, tipo: 'CORTINA', nome: semInterno(m.nome), confeccao: m.confeccao,
        tecido: { sku: m.tecidoSku, nome: semInterno(obter(m.tecidoSku)?.nome), situacao: status(m.tecidoSku) },
        forro: m.secundarioSku ? { sku: m.secundarioSku, nome: semInterno(obter(m.secundarioSku)?.nome), situacao: status(m.secundarioSku) } : null,
        motorizado: obter(m.trilhoSku)?.metadata?.['trilho_motorizado'] === true,
      }));
    const persianas = q.tipo === 'CORTINA' ? [] : (await db.execute<{ id: string; nome: string; sku: string; acionamento: string; modoMedida: string; possuiBando: boolean }>(sql`
      SELECT id, nome, sku, acionamento, modo_medida AS "modoMedida", possui_bando AS "possuiBando"
        FROM modelos_persiana WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' ORDER BY nome`)).rows
      .filter((m) => casa(m.nome, obter(m.sku)?.nome))
      .map((m) => ({
        id: m.id, tipo: 'PERSIANA', nome: semInterno(m.nome), persiana: { sku: m.sku, nome: semInterno(obter(m.sku)?.nome), situacao: status(m.sku) },
        acionamento: m.acionamento, medidaPadrao: m.modoMedida, bando: m.possuiBando,
      }));
    return { total: cortinas.length + persianas.length, modelos: [...cortinas, ...persianas] };
  });

  r.get<{ Params: { ref: string } }>('/api/v1/orcamentos/:ref', orc, async (req) => {
    const doc = await documentoDe(req, req.params.ref);
    return orcamentoApi(db, req, doc.c.id);
  });

  /** Cria só o RASCUNHO. Enviar proposta, gerar link e mudar o status continuam fora da API. */
  r.post('/api/v1/orcamentos', orc, async (req, res) => {
    const b = ler(z.object({
      clienteId: uuid, titulo: z.string().trim().max(120).optional(),
      observacoesCliente: textoOpcional(4000), observacoesInternas: textoOpcional(4000),
    }), req.body);
    const { rows: [cli] } = await db.execute<{ ativo: boolean; nome: string }>(sql`SELECT ativo, nome_completo AS nome FROM clientes WHERE id = ${b.clienteId} AND loja_id = ${u(req).lojaId}`);
    if (!cli) throw naoAchou('Cliente não encontrado.');
    if (!cli.ativo) throw new ErroApi(`O cliente ${cli.nome} está inativo. Reative o cadastro na tela antes de abrir um orçamento.`, 409, 'CLIENTE_INATIVO');
    return criando(req, res, req.body, async () => {
      const id = randomUUID();
      await salvarDocumento(db, u(req), id, {
        clienteId: b.clienteId, titulo: b.titulo ?? null, itens: [], atualizarPrecos: false, offline: false,
        condicoes: esquemaCondicoes.parse({ observacoesCliente: b.observacoesCliente, observacoesInternas: b.observacoesInternas }),
      });
      await auditar(db, id, u(req).id, [{ acao: 'CRIADO_API', descricao: 'Orçamento aberto em rascunho pela API da Gabrielly.', detalhes: { origem: 'API_V1' } }]);
      return { status: 201, corpo: await orcamentoApi(db, req, id) };
    });
  });

  // ---- item por modelo pronto
  const numero = z.union([z.number(), z.string()]);
  const corpoItem = z.object({
    tipo: z.enum(['CORTINA', 'PERSIANA']),
    ambiente: z.string().trim().min(1, 'Informe o ambiente (ex.: Sala).').max(100),
    modeloId: uuid,
    larguraM: numero, alturaM: numero,
    cor: z.string().trim().max(60).optional(),
    acionamento: z.enum(['MANUAL', 'MOTORIZADO']).optional(),
    cortina: z.object({
      folhas: z.union([z.literal(1), z.literal(2)]), barraCm: numero, tipoBarra: z.string().trim().max(40), fatorFranzimento: numero,
      trilhoSku: z.string().trim().max(30), corForro: z.string().trim().max(60), corTrilho: z.string().trim().max(60),
    }).partial().optional(),
    persiana: z.object({
      tipoMedida: z.enum(['MEDIDA_FINAL', 'VAO_BRUTO_DENTRO', 'VAO_BRUTO_FORA', 'VAO_BRUTO_TETO']),
      ladoComando: z.enum(['DIREITO', 'ESQUERDO']), alturaComando: numero, enrolamento: z.enum(['NORMAL', 'REVERSO']), corComponentes: z.string().trim().max(40),
      bando: z.boolean(), guiaLateral: z.boolean(), hubWifi: numero, dividirPecas: numero,
    }).partial().optional(),
  });
  const TIPO_MEDIDA_TEXTO = { MEDIDA_FINAL: 'medida final', VAO_BRUTO_DENTRO: 'vao bruto dentro', VAO_BRUTO_FORA: 'vao bruto fora', VAO_BRUTO_TETO: 'vao bruto teto' } as const;

  function pedidoDoItem(corpo: unknown) {
    const b = ler(corpoItem, corpo);
    const c = b.cortina ?? {};
    const p = b.persiana ?? {};
    const bruto = {
      tipo_item: b.tipo, ambiente: b.ambiente, modelo_id: b.modeloId, largura_m: b.larguraM, altura_m: b.alturaM, cor: b.cor, acionamento: b.acionamento,
      ...(b.tipo === 'CORTINA' ? {
        dados_cortina: { folhas: c.folhas, tamanho_barra_cm: c.barraCm, tipo_barra: c.tipoBarra, fator_franzimento: c.fatorFranzimento, trilho_sku: c.trilhoSku, cor_forro: c.corForro, cor_trilho: c.corTrilho },
      } : {
        dados_persiana: {
          tipo_medida: p.tipoMedida ? TIPO_MEDIDA_TEXTO[p.tipoMedida] : undefined, lado_comando: p.ladoComando, altura_comando: p.alturaComando, enrolamento: p.enrolamento,
          cor_componentes: p.corComponentes, incluir_bando: p.bando, incluir_guia_lateral: p.guiaLateral, hub_wifi_qtd: p.hubWifi, dividir_pecas: p.dividirPecas,
        },
      }),
    };
    return validar(argsAdicionar, bruto);
  }

  /** Mesmo cálculo da gravação, com a gravação DESFEITA: mostra totais, margem e atenção do orçamento COMO FICARIA com o item. */
  r.post<{ Params: { ref: string } }>('/api/v1/orcamentos/:ref/itens/simular', orc, async (req) => {
    const p = pedidoDoItem(req.body);
    const doc0 = await documentoDe(req, req.params.ref);
    return emFila(doc0.c.grupoId, async () => {
      const doc = await lerNoEscopo(db, u(req), doc0.c.id);
      exigirRascunho(doc);
      const { ctx, produtos } = await contexto(db, doc.c.lojaId, doc.c.tabelaComercial === 1);
      const itemId = randomUUID();
      const item = await montarItem(ctx, itemId, p);
      const resp = await simular(async (tx) => {
        await gravarItens(tx, u(req), doc, [...itensDoDocumento(doc), item], produtos, null);
        return { simulacao: true, gravado: false, itemId, ...(await orcamentoApi(tx, req, doc.c.id)) };
      });
      return resp;
    });
  });

  r.post<{ Params: { id: string } }>('/api/v1/orcamentos/:id/itens', orc, async (req, res) => {
    const p = pedidoDoItem(req.body);
    // Escrita só por id (UUID): o log de auditoria guarda o antes/depois deste orçamento.
    if (!ehUuid(req.params.id)) throw new ErroApi('Para incluir item, use o id (UUID) do orçamento.', 400, 'VALIDACAO');
    return criando(req, res, req.body, async () => {
      const doc0 = await documentoDe(req, req.params.id);
      return emFila(doc0.c.grupoId, async () => {
        const doc = await lerNoEscopo(db, u(req), doc0.c.id);
        exigirRascunho(doc);
        const { ctx, produtos } = await contexto(db, doc.c.lojaId, doc.c.tabelaComercial === 1);
        const itemId = randomUUID();
        const item = await montarItem(ctx, itemId, p);
        await gravarItens(db, u(req), doc, [...itensDoDocumento(doc), item], produtos, null);
        await auditar(db, doc.c.id, u(req).id, [{
          acao: 'ITEM_INCLUIDO_API', descricao: `Item "${p.ambiente}" incluído pela API da Gabrielly (modelo pronto).`, detalhes: { origem: 'API_V1', itemId, modeloId: p.modelo_id },
        }]);
        return { status: 201, corpo: { itemId, ...(await orcamentoApi(db, req, doc.c.id)) } };
      });
    });
  });

  // ================================================================ pedidos (só leitura)
  const ped = { preHandler: exigir('pedidos.proprios') };

  r.get('/api/v1/pedidos', ped, async (req) => {
    const q = ler(z.object({
      busca: z.string().trim().min(2).max(100).optional(), status: z.string().trim().max(30).optional(), abertos: z.coerce.boolean().default(false),
      limite: z.coerce.number().int().min(1).max(200).default(50),
    }), req.query);
    const usr = u(req);
    const like = q.busca ? `%${q.busca}%` : null;
    const { rows } = await db.execute(sql`
      SELECT p.id, p.numero_pedido AS numero, p.titulo, p.status_operacional AS status, c.nome_completo AS "clienteNome", c.id AS "clienteId",
             us.nome AS "vendedorNome", p.valor_total_final AS "valorTotal", p.data_compra AS "dataCompra",
             to_char(p.data_previsao_entrega, 'YYYY-MM-DD') AS "previsaoEntrega", p.data_instalacao_agendada AS "instalacaoAgendada",
             p.data_instalacao_realizada AS "instalacaoRealizada",
             (p.status_operacional = 'INSTALADO_CONCLUIDO' AND p.nfe_numero IS NULL AND p.nfse_numero IS NULL) AS "semNota",
             (p.data_previsao_entrega < CURRENT_DATE AND p.status_operacional NOT IN ('INSTALADO_CONCLUIDO', 'CANCELADO')) AS atrasado
        FROM pedidos p JOIN clientes c ON c.id = p.cliente_id JOIN usuarios us ON us.id = p.vendedor_id
       WHERE p.loja_id = ${usr.lojaId}
         AND (${pode(usr, 'pedidos.todos')}::boolean OR p.vendedor_id = ${usr.id})
         AND (${q.abertos}::boolean IS FALSE OR p.status_operacional NOT IN ('INSTALADO_CONCLUIDO', 'CANCELADO'))
         AND (${q.status ?? null}::text IS NULL OR p.status_operacional::text = ${q.status ?? null})
         AND (${like}::text IS NULL OR f_busca(c.nome_completo || ' ' || p.numero_pedido || ' ' || COALESCE(p.titulo, '')) LIKE f_busca(${like}))
       ORDER BY p.data_compra DESC LIMIT ${q.limite}`);
    return { total: rows.length, pedidos: rows };
  });

  r.get<{ Params: { id: string } }>('/api/v1/pedidos/:id', ped, async (req) => {
    if (!ehUuid(req.params.id)) throw naoAchou('Pedido não encontrado.');
    const p = await montarPedido(db, u(req), req.params.id);
    if (!p) throw naoAchou('Pedido não encontrado.');
    const x = p as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const fin = x['financeiro'] as { lancamentos: unknown[] } | null;
    return {
      pedido: {
        id: x['id'], numero: x['numero'], titulo: x['titulo'], status: x['status'], statusNome: x['statusNome'], orcamentoCodigo: x['orcamentoCodigo'],
        cliente: { id: x['clienteId'], nome: x['clienteNome'], telefone: x['clienteTelefone'], endereco: x['clienteEndereco'] }, vendedor: x['vendedorNome'],
        dataCompra: x['dataCompra'], previsaoEntrega: x['previsaoEntrega'], prazoEntregaDias: x['prazoEntregaDias'],
        instalacaoAgendada: x['instalacaoAgendada'], duracaoHoras: x['duracaoHoras'], instalacaoRealizada: x['instalacaoRealizada'],
        formaPagamento: x['formaPagamento'], valorTotal: x['valorTotal'], valorOriginal: x['valorOriginal'],
        sinal: { valor: x['sinalValor'], forma: x['sinalForma'], recebidoEm: x['sinalRecebidoEm'] }, saldoAReceber: x['saldo'],
        notaFiscal: { nfe: x['nfeNumero'], nfse: x['nfseNumero'] },
        cancelado: x['canceladoEm'] ? { em: x['canceladoEm'], motivo: x['motivoCancelamento'] } : null,
        itens: (x['itens'] as { id: string; ambiente: string; tipo: string; descricaoComercial: string; vendaTotal: string }[])
          .map((i) => ({ id: i.id, ambiente: i.ambiente, tipo: i.tipo, descricao: i.descricaoComercial, valor: i.vendaTotal })),
        // Lançamentos do pedido (a receber/pago), só para quem tem Financeiro. Lucro e custo nunca saem por aqui.
        lancamentos: fin ? fin.lancamentos : null,
        atualizadoEm: x['atualizadoEm'],
      },
    };
  });

  // ================================================================ financeiro (só leitura, sem dado bancário)
  const fin = { preHandler: exigir('financeiro.gerenciar') };
  const limiteFin = z.coerce.number().int().min(1).max(500).default(200);

  r.get('/api/v1/financeiro/resumo', fin, async (req) => {
    const lojaId = u(req).lojaId;
    return { ...(await faixasApi(db, lojaId)), ...(await saldosApi(db, lojaId)), pedidosComSaldoAReceber: await saldosDePedidosApi(db, lojaId) };
  });

  r.get('/api/v1/financeiro/a-receber', fin, async (req) => {
    const q = ler(z.object({
      situacao: z.enum(['ABERTO', 'VENCIDO']).default('ABERTO'), de: dataTxt.optional(), ate: dataTxt.optional(),
      busca: z.string().trim().min(2).max(100).optional(), limite: limiteFin,
    }), req.query);
    return lancamentosApi(db, u(req).lojaId, { tipo: 'RECEITA', ...q });
  });

  /** Vencimentos: por N dias (padrão 7, inclui atrasados) OU por período (de/ate). Cada linha traz cliente, fornecedor e origem. */
  r.get('/api/v1/financeiro/vencimentos', fin, async (req) => {
    const q = ler(z.object({
      dias: z.coerce.number().int().min(0).max(90).optional(), de: dataTxt.optional(), ate: dataTxt.optional(),
      situacao: z.enum(['ABERTO', 'VENCIDO', 'PAGO', 'TODOS']).default('ABERTO'),
      tipo: z.enum(['RECEITA', 'DESPESA']).optional(), limite: limiteFin,
    }), req.query);
    if (q.de || q.ate) {
      if (q.de && q.ate && q.ate < q.de) throw new ErroApi('A data final não pode ser antes da inicial.', 400, 'VALIDACAO');
      const r3 = await lancamentosApi(db, u(req).lojaId, { tipo: q.tipo, situacao: q.situacao, de: q.de, ate: q.ate, limite: q.limite });
      return { ...r3, periodo: { de: q.de ?? null, ate: q.ate ?? null } };
    }
    const dias = q.dias ?? 7;
    const hoje = hojeLoja();
    const limite = new Date(`${hoje}T00:00:00Z`);
    limite.setUTCDate(limite.getUTCDate() + dias);
    const ate = limite.toISOString().slice(0, 10);
    const r2 = await lancamentosApi(db, u(req).lojaId, { tipo: q.tipo, situacao: 'ABERTO', ate, limite: q.limite });
    return { ...r2, ate, dias };
  });

  r.get('/api/v1/financeiro/lancamentos', fin, async (req) => {
    const q = ler(z.object({
      tipo: z.enum(['RECEITA', 'DESPESA']).optional(), situacao: z.enum(['ABERTO', 'VENCIDO', 'PAGO', 'TODOS']).default('ABERTO'),
      de: dataTxt.optional(), ate: dataTxt.optional(), busca: z.string().trim().min(2).max(100).optional(), pedidoId: uuid.optional(), limite: limiteFin,
    }), req.query);
    return lancamentosApi(db, u(req).lojaId, q);
  });

  // ================================================================ chat interno (conversas diretas e canais do cargo, só texto)
  const chat = { preHandler: exigir('chat.usar') };
  const conversaDe = async (usr: UsuarioSessao, chave: string) => {
    const conv = await resolver(db, usr, chave);
    if (!conv) throw new ErroApi('Acesso não autorizado a esta conversa.', 403, 'SEM_PERMISSAO');
    return conv;
  };

  r.get('/api/v1/chat/conversas', chat, async (req) => {
    const usr = u(req);
    const dsd = await desde(db, usr);
    const canais = canaisDe(usr).map((c) => c.id as string);
    const info = await linhas(db, sql`
      SELECT m.conversa, MAX(m.id) AS ultima_id,
        COUNT(*) FILTER (WHERE m.id > COALESCE(l.ate_id, 0) AND m.autor_id <> ${usr.id} AND m.apagada_em IS NULL) AS nao_lidas,
        COUNT(*) FILTER (WHERE m.id > COALESCE(l.ate_id, 0) AND m.autor_id <> ${usr.id} AND m.apagada_em IS NULL AND ${usr.id}::uuid = ANY(m.mencoes)) AS mencoes
      FROM chat_mensagens m LEFT JOIN chat_leituras l ON l.usuario_id = ${usr.id} AND l.conversa = m.conversa
      WHERE m.loja_id = ${usr.lojaId} AND ${aPartirDe(dsd)} AND (m.conversa IN (${emLista(canais)}) OR (m.conversa LIKE 'd:%' AND POSITION(${usr.id} IN m.conversa) > 0))
      GROUP BY m.conversa`);
    const ultimas = info.length
      ? await linhas(db, sql`SELECT id, conversa, autor_nome, texto, tem_anexo, apagada_em, em FROM chat_mensagens WHERE id IN (${sql.join(info.map((n) => sql`${n.ultima_id}`), sql`, `)})`)
      : [];
    const por = new Map(info.map((n) => {
      const ult = ultimas.find((y) => String(y.id) === String(n.ultima_id));
      return [n.conversa as string, {
        naoLidas: Number(n.nao_lidas), mencoesNaoLidas: Number(n.mencoes),
        ultima: ult ? { autor: ult.autor_nome as string, texto: ult.apagada_em ? 'Mensagem apagada' : (ult.texto as string) || (ult.tem_anexo ? '[anexo]' : ''), em: new Date(ult.em).toISOString() } : null,
      }];
    }));
    const pessoas = await linhas(db, sql`
      SELECT us.id, us.nome, us.cargo FROM usuarios us
       WHERE us.loja_id = ${usr.lojaId} AND us.ativo AND us.excluido_em IS NULL AND us.id <> ${usr.id}
         AND NOT (${usr.perfil === 'ATENDENTE'}::boolean AND us.perfil = 'ATENDENTE') ORDER BY us.nome`);
    const item = (id: string, nome: string, cargo: string | null, podeResponder: boolean) => ({
      conversa: `d:${id}`, usuarioId: id, nome, cargo, podeResponder, ...(por.get(chaveDireta(usr.id, id)) ?? { naoLidas: 0, mencoesNaoLidas: 0, ultima: null }),
    });
    // Canais que o cargo dela enxerga (o Funcionário comum não tem nenhum; "Lê avisos financeiros" libera só #Financeiro, só leitura).
    const canal = (c: (typeof CANAIS)[number]) => ({
      conversa: c.id as string, tipo: 'canal' as const, nome: c.nome as string, descricao: c.descricao as string,
      podeResponder: podePostarNoCanal(usr.perfil, c.id, pode(usr, 'chat.avisos')), ...(por.get(c.id) ?? { naoLidas: 0, mencoesNaoLidas: 0, ultima: null }),
    });
    return {
      conversas: [
        ...CANAIS.filter((c) => canais.includes(c.id)).map(canal),
        ...(usr.perfil === 'ATENDENTE' ? [] : [item(SISTEMA_ID, SISTEMA_NOME, 'Avisos automáticos', false)]),
        ...pessoas.map((p) => item(p.id as string, p.nome as string, (p.cargo as string | null) ?? null, true)),
      ],
    };
  });

  r.get('/api/v1/chat/mensagens', chat, async (req) => {
    const usr = u(req);
    const q = ler(z.object({
      conversa: z.string().min(3).max(60), antes: z.string().regex(/^\d+$/).optional(), depois: z.string().regex(/^\d+$/).optional(),
      limite: z.coerce.number().int().min(1).max(100).default(50),
    }), req.query);
    const conv = await conversaDe(usr, q.conversa);
    const dsd = await desde(db, usr);
    let rows;
    if (q.depois) {
      rows = await linhas(db, sql`SELECT ${COLUNAS} ${JUNCAO} WHERE m.loja_id = ${usr.lojaId} AND m.conversa = ${conv} AND ${aPartirDe(dsd)} AND m.id > ${q.depois} ORDER BY m.id LIMIT 200`);
      return { conversa: q.conversa, temMais: false, mensagens: rows.map((m) => mensagemApi(m, usr.id)) };
    }
    rows = await linhas(db, sql`SELECT ${COLUNAS} ${JUNCAO} WHERE m.loja_id = ${usr.lojaId} AND m.conversa = ${conv} AND ${aPartirDe(dsd)}
      ${q.antes ? sql`AND m.id < ${q.antes}` : sql``} ORDER BY m.id DESC LIMIT ${q.limite + 1}`);
    return { conversa: q.conversa, temMais: rows.length > q.limite, mensagens: rows.slice(0, q.limite).reverse().map((m) => mensagemApi(m, usr.id)) };
  });

  const deTela = (t: ReturnType<typeof mensagemParaTela>) => ({
    id: t.id, conversa: t.conversa, autorId: t.autorId, autor: t.autor, texto: t.texto, em: t.em, minha: t.minha, respostaA: t.respostaA,
    sistema: t.sistema, apagada: Boolean(t.apagada), temAnexo: t.anexo || Boolean(t.arquivo), mencionaMim: t.mencionaMim, resolvida: Boolean(t.resolvida),
  });
  const mensagemApi = (m: Record<string, unknown>, euId: string) => deTela(mensagemParaTela(m, euId));

  /** Responde em conversa direta, só texto. Mesmas regras da tela: Sistema não recebe resposta, senha no texto é barrada, menção avisa o colega. */
  r.post('/api/v1/chat/mensagens', chat, async (req, res) => {
    const usr = u(req);
    const b = ler(z.object({
      conversa: z.string().min(3).max(60), texto: z.string().trim().min(1, 'Escreva a mensagem.').max(4000), respostaA: z.string().regex(/^\d+$/).optional(),
    }), req.body);
    const conv = await conversaDe(usr, b.conversa);
    if (conv.includes(SISTEMA_ID)) throw new ErroApi('O Sistema só envia avisos; não dá para responder.', 403, 'SEM_PERMISSAO');
    if (!ehDireta(conv) && !podePostarNoCanal(usr.perfil, conv, pode(usr, 'chat.avisos'))) {
      throw new ErroApi('Seu cargo lê este canal, mas não escreve nele.', 403, 'SEM_PERMISSAO');
    }
    if (TEM_SENHA.test(b.texto)) throw new ErroApi('Por segurança, não é permitido compartilhar senhas no chat.', 422, 'NAO_PROCESSAVEL');
    return criando(req, res, req.body, async () => {
      const g = await gravarMensagem(db, usr, conv, { texto: b.texto, respostaA: b.respostaA });
      if ('erro' in g) throw new ErroApi(g.erro, 400, 'VALIDACAO');
      return { status: 201, corpo: { mensagem: deTela(g.mensagem) } };
    });
  });

  /** Marca a conversa como lida (até a última mensagem ou até `ateId`). Não é uma escrita de negócio: não entra na auditoria. */
  r.post('/api/v1/chat/leituras', chat, async (req) => {
    const usr = u(req);
    const b = ler(z.object({ conversa: z.string().min(3).max(60), ateId: z.string().regex(/^\d+$/).optional() }), req.body);
    const conv = await conversaDe(usr, b.conversa);
    await db.execute(sql`INSERT INTO chat_leituras (usuario_id, conversa, ate_id)
      VALUES (${usr.id}, ${conv}, COALESCE(${b.ateId ?? null}::bigint, (SELECT MAX(id) FROM chat_mensagens WHERE loja_id = ${usr.lojaId} AND conversa = ${conv}), 0))
      ON CONFLICT (usuario_id, conversa) DO UPDATE SET ate_id = GREATEST(chat_leituras.ate_id, EXCLUDED.ate_id)`);
    return { lida: true };
  });

}
